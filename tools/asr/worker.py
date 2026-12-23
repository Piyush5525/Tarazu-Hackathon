#!/usr/bin/env python3
"""Tarazu B3.6.1 local ASR worker  (protocol tarazu.asr-worker/1).

EXPERIMENTAL, DEVELOPMENT / SHOP-MACHINE ONLY. Not a mobile runtime. Not approved for production.

* One persistent process, one model resident at a time. Talks JSON lines on stdin/stdout ONLY: no socket is ever opened or listened on.
* Offline by construction: sockets are patched to raise, HF/transformers offline env is forced, models load from a local directory only
  (`local_files_only=True`). It never downloads anything.
* Every model file is re-hashed (SHA-256, size) before load, independent of the caller's own verification.
* Engines:
    faster_whisper : CTranslate2 INT8, decode contract copied from the B3.1 Colab notebook
                     (beam_size=1, temperature=0.0, condition_on_previous_text=False, vad_filter=False,
                      task=transcribe, cpu_threads=2, num_workers=1, language hint hi/bn/en and hinglish->hi).
    ort_ctc        : onnxruntime CPU + CTC greedy decoding, driven by a hashed contract file (tarazu.ctc-contract/1).
                     The IndicConformer Colab code is NOT in this repository, so its contract is not guessed here: it must be supplied and
                     parity-tested against the B3.1 predictions before any claim is made.
* stdout carries protocol lines only; anything else goes to stderr.
"""
import base64, gc, hashlib, json, os, platform, queue, socket, sys, threading, time, unicodedata

PROTOCOL = "tarazu.asr-worker/1"

# Native extensions are imported BEFORE the stdin reader thread starts. On Windows, loading a DLL (numpy, onnxruntime, ctranslate2, ctypes)
# in the main thread while another thread is blocked reading a pipe deadlocked in testing (B3.6.1). Missing packages are simply absent.
PRELOADED = {}
for _m in ("ctypes", "psutil", "numpy", "onnxruntime", "faster_whisper"):
    try:
        PRELOADED[_m] = __import__(_m)
    except Exception as _e:  # not installed, or fails to import: reported by hello / load as runtime_unavailable
        PRELOADED[_m] = None

# ---- offline guarantees (must run before any engine import) ----
for _k in ("HF_HUB_OFFLINE", "TRANSFORMERS_OFFLINE", "HF_DATASETS_OFFLINE"):
    os.environ[_k] = "1"
for _k in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "HF_TOKEN", "HUGGING_FACE_HUB_TOKEN"):
    os.environ.pop(_k, None)


def _blocked(*_a, **_k):
    raise RuntimeError("network operation attempted inside the offline ASR worker")


socket.create_connection = _blocked
socket.getaddrinfo = _blocked
socket.socket.connect = _blocked
socket.socket.connect_ex = _blocked
socket.socket.bind = _blocked
socket.socket.listen = _blocked

_out = sys.stdout
sys.stdout = sys.stderr  # stray prints can never corrupt the protocol
_out_lock = threading.Lock()


def send(obj):
    obj["v"] = PROTOCOL
    line = json.dumps(obj, ensure_ascii=False, separators=(",", ":"))
    with _out_lock:
        _out.write(line + "\n")
        _out.flush()


def ok(rid, **kw):
    send({"id": rid, "ok": True, **kw})


def fail(rid, code, detail=""):
    send({"id": rid, "ok": False, "code": code, "detail": str(detail)[:500]})


class Err(Exception):
    def __init__(self, code, detail=""):
        super().__init__(f"{code}: {detail}")
        self.code, self.detail = code, detail


def rss_bytes():
    try:
        import psutil  # optional
        return int(psutil.Process().memory_info().rss)
    except Exception:
        pass
    try:
        with open("/proc/self/statm") as f:
            return int(f.read().split()[1]) * os.sysconf("SC_PAGE_SIZE")
    except Exception:
        pass
    if os.name == "nt":
        try:
            import ctypes
            from ctypes import wintypes

            class PMC(ctypes.Structure):
                _fields_ = [("cb", wintypes.DWORD), ("PageFaultCount", wintypes.DWORD), ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                            ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t), ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t),
                            ("QuotaNonPagedPoolUsage", ctypes.c_size_t), ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t)]
            pmc = PMC()
            pmc.cb = ctypes.sizeof(PMC)
            h = ctypes.windll.kernel32.GetCurrentProcess()
            ctypes.windll.psapi.GetProcessMemoryInfo.argtypes = [wintypes.HANDLE, ctypes.POINTER(PMC), wintypes.DWORD]
            if ctypes.windll.psapi.GetProcessMemoryInfo(h, ctypes.byref(pmc), pmc.cb):
                return int(pmc.WorkingSetSize)
        except Exception:
            pass
    return None


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_files(root, files):
    if not files:
        raise Err("model_missing", "no files listed")
    rootp = os.path.realpath(root)
    for f in files:
        p = os.path.realpath(os.path.join(rootp, f["path"]))
        if not (p == rootp or p.startswith(rootp + os.sep)):
            raise Err("model_corrupt", f"path escapes the model directory: {f['path']}")
        if not os.path.isfile(p):
            raise Err("model_missing", f"missing file {f['path']}")
        if os.path.getsize(p) != f["bytes"]:
            raise Err("model_corrupt", f"wrong size for {f['path']}")
        if not f.get("sha256"):
            raise Err("model_corrupt", f"no sha256 supplied for {f['path']}")
        if sha256_file(p) != f["sha256"].lower():
            raise Err("model_corrupt", f"checksum mismatch for {f['path']}")


def module_version(name):
    try:
        import importlib, importlib.metadata as md
        if importlib.util.find_spec(name) is None:
            return None
        try:
            return md.version(name.replace("_", "-"))
        except Exception:
            return "unknown"
    except Exception:
        return None


# ------------------------------- engines -------------------------------
class Cancelled(Exception):
    pass


class WhisperEngine:
    name = "faster_whisper"
    HINT = {"hi": "hi", "bn": "bn", "en": "en", "hinglish": "hi"}  # B3.1: hinglish was decoded with the Hindi hint

    def __init__(self, root, cfg, lang):
        from faster_whisper import WhisperModel  # ImportError -> runtime_unavailable
        self.lang = lang
        self.model = WhisperModel(root, device="cpu", compute_type=cfg.get("computeType", "int8"), cpu_threads=int(cfg.get("cpuThreads", 2)),
                                  num_workers=1, local_files_only=True)

    context_supported = True

    def transcribe(self, x, lang, cancelled, context=None):
        import numpy as np
        t0 = time.perf_counter()
        # `context` = local shop vocabulary (product / customer names only, built and filtered in shared/ai/speech/vocab.ts); faster-whisper `hotwords`
        extra = {"hotwords": context} if context else {}
        segments, _info = self.model.transcribe(np.asarray(x, dtype=np.float32), language=self.HINT[lang], task="transcribe", beam_size=1, temperature=0.0,
                                                condition_on_previous_text=False, vad_filter=False, **extra)
        parts, lps = [], []
        for seg in segments:  # generator: decoding happens here, so cancel is honoured between segments
            if cancelled():
                raise Cancelled()
            parts.append(seg.text.strip())
            lps.append(float(seg.avg_logprob))
        text = " ".join(p for p in parts if p).strip()
        score = {"name": "mean_segment_avg_logprob", "value": sum(lps) / len(lps)} if lps else None
        return text, score, {"preprocessMs": 0.0, "inferMs": (time.perf_counter() - t0) * 1000, "decodeMs": 0.0}

    def close(self):
        self.model = None


class OrtCtcEngine:
    name = "ort_ctc"

    def __init__(self, root, cfg, lang):
        import numpy as np
        import onnxruntime as ort
        self.np = np
        cpath = os.path.join(root, cfg.get("contractFile", "contract.json"))
        if not os.path.isfile(cpath):
            raise Err("model_missing", "contract.json is required for ort_ctc (see tools/asr/README.md)")
        c = json.load(open(cpath, encoding="utf8"))
        if c.get("schema") != "tarazu.ctc-contract/1":
            raise Err("manifest_invalid", "unsupported contract schema")
        self.c = c
        so = ort.SessionOptions()
        so.intra_op_num_threads = int(cfg.get("cpuThreads", 2))
        so.inter_op_num_threads = 1
        self.sess = ort.InferenceSession(os.path.join(root, c["model"]), sess_options=so, providers=["CPUExecutionProvider"])
        vocab = json.load(open(os.path.join(root, c["vocab"]), encoding="utf8"))
        self.vocab = vocab if isinstance(vocab, list) else [t for t, _ in sorted(vocab.items(), key=lambda kv: kv[1])]
        self.blank = int(c["blank"])
        self.sr = int(c.get("sampleRate", 16000))
        self.fe = c["frontend"]
        if self.fe["type"] == "nemo_logmel":
            self._mel = self._mel_filters(int(self.fe.get("nMels", 80)), int(self.fe.get("nFft", 512)))
        if self.fe["type"] == "indicconformer_logmel_v1":
            # B3.7.1: the Colab benchmark front end (tools/asr/indic_frontend.py, 8/8 feature parity on the reference vectors). Fixed parameters:
            # a contract may not override them, and the real vocabulary/blank are checked against the model output size at load.
            sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
            import indic_frontend
            self._indic = indic_frontend
            if self.blank != len(self.vocab) or self.sr != 16000:
                raise Err("manifest_invalid", f"indicconformer_logmel_v1 needs blank == len(vocab) and 16 kHz (blank {self.blank}, vocab {len(self.vocab)})")
            outs = {o.name: o.shape for o in self.sess.get_outputs()}
            v = outs.get(c["output"], [None])[-1]
            if isinstance(v, int) and v != len(self.vocab) + 1:
                raise Err("manifest_invalid", f"model output size {v} != vocab + blank {len(self.vocab) + 1}")
        self.last_raw = None

    # --- front ends ---
    def _mel_filters(self, n_mels, n_fft):
        np = self.np
        sr = self.sr
        mel = lambda f: 2595.0 * np.log10(1.0 + f / 700.0)
        inv = lambda m: 700.0 * (10 ** (m / 2595.0) - 1.0)
        pts = inv(np.linspace(mel(0.0), mel(sr / 2), n_mels + 2))
        bins = np.floor((n_fft + 1) * pts / sr).astype(int)
        fb = np.zeros((n_mels, n_fft // 2 + 1), dtype=np.float32)
        for m in range(1, n_mels + 1):
            l, c, r = bins[m - 1], bins[m], bins[m + 1]
            for k in range(l, c):
                fb[m - 1, k] = (k - l) / max(c - l, 1)
            for k in range(c, r):
                fb[m - 1, k] = (r - k) / max(r - c, 1)
        return fb

    def _features(self, x):
        np = self.np
        fe = self.fe
        if fe["type"] == "frames":  # technical test front end: raw non-overlapping frames (used by the synthetic model only)
            n, hop = int(fe["frame"]), int(fe.get("hop", fe["frame"]))
            count = max(1, 1 + (len(x) - n) // hop) if len(x) >= n else 1
            pad = np.zeros(((count - 1) * hop + n,), dtype=np.float32)
            pad[:len(x)] = x
            return np.stack([pad[i * hop:i * hop + n] for i in range(count)])[None, :, :].astype(np.float32)  # [1,T,F]
        if fe["type"] == "indicconformer_logmel_v1":
            return self._indic.features(x)[None, :, :]  # [1,80,T]
        if fe["type"] == "nemo_logmel":  # UNVERIFIED reference implementation of NeMo-style features; parity with the real model is NOT established
            n_fft, win, hop = int(fe.get("nFft", 512)), int(float(fe.get("winMs", 25)) * self.sr / 1000), int(float(fe.get("hopMs", 10)) * self.sr / 1000)
            pre = float(fe.get("preemph", 0.97))
            if pre:
                x = np.concatenate([x[:1], x[1:] - pre * x[:-1]])
            w = np.hanning(win + 1)[:-1].astype(np.float32)
            frames = [np.pad(x[i:i + win] * w, (0, n_fft - win)) for i in range(0, max(1, len(x) - win + 1), hop)]
            spec = np.abs(np.fft.rfft(np.stack(frames), axis=1)) ** 2
            feats = np.log(spec @ self._mel.T + 2 ** -24).astype(np.float32)  # [T,n_mels]
            if fe.get("normalize", "per_feature") == "per_feature":
                feats = (feats - feats.mean(0)) / (feats.std(0) + 1e-5)
            return (feats.T[None] if fe.get("channelFirst", True) else feats[None]).astype(np.float32)
        raise Err("manifest_invalid", f"unknown frontend {fe['type']}")

    context_supported = False  # greedy CTC has no biasing hook: a context is ignored and reported as not applied, never simulated

    def transcribe(self, x, lang, cancelled, context=None):
        np = self.np
        t0 = time.perf_counter()
        feats = self._features(x)
        t1 = time.perf_counter()
        feeds = {self.c["input"]: feats}
        if self.c.get("lengthInput"):
            ch_first = self.fe.get("channelFirst") or self.fe["type"] == "indicconformer_logmel_v1"
            feeds[self.c["lengthInput"]] = np.array([feats.shape[2 if ch_first else 1]], dtype=np.int64)
        if cancelled():
            raise Cancelled()
        out = self.sess.run([self.c["output"]], feeds)[0]  # [1,T',V]; one uninterruptible call (the caller kills the worker for a hard cancel)
        t2 = time.perf_counter()
        if self.fe["type"] == "indicconformer_logmel_v1":
            _ids, raw, text = self._indic.greedy_ctc(out, self.vocab, self.blank)  # reference decoder; raw kept separately from the NFC/whitespace form
            self.last_raw = raw
            probs = np.exp(out[0] - out[0].max(-1, keepdims=True))
            probs /= probs.sum(-1, keepdims=True)
            score = {"name": "mean_max_frame_posterior", "value": float(probs.max(-1).mean())}
            return text, score, {"preprocessMs": (t1 - t0) * 1000, "inferMs": (t2 - t1) * 1000, "decodeMs": (time.perf_counter() - t2) * 1000}
        ids = out[0].argmax(-1)
        toks, prev = [], self.blank
        for i in ids:
            i = int(i)
            if i != prev and i != self.blank:
                toks.append(self.vocab[i])
            prev = i
        text = "".join(toks).replace("\u2581", " ")
        text = " ".join(unicodedata.normalize("NFC", text).split())
        probs = np.exp(out[0] - out[0].max(-1, keepdims=True))
        probs /= probs.sum(-1, keepdims=True)
        score = {"name": "mean_max_frame_posterior", "value": float(probs.max(-1).mean())}
        return text, score, {"preprocessMs": (t1 - t0) * 1000, "inferMs": (t2 - t1) * 1000, "decodeMs": (time.perf_counter() - t2) * 1000}

    def close(self):
        self.sess = None


ENGINES = {"faster_whisper": WhisperEngine, "ort_ctc": OrtCtcEngine}


# ------------------------------- request handling -------------------------------
class Worker:
    def __init__(self):
        self.engine = None
        self.lang = None
        self.max_rss = None
        self.cancel_ids = set()
        self.lock = threading.Lock()

    def cancelled(self, rid):
        with self.lock:
            return rid in self.cancel_ids

    def hello(self, rid, _m):
        eng = {"faster_whisper": {"available": module_version("faster_whisper") is not None, "version": module_version("faster_whisper"), "ctranslate2": module_version("ctranslate2")},
               "ort_ctc": {"available": module_version("onnxruntime") is not None and module_version("numpy") is not None, "version": module_version("onnxruntime"), "numpy": module_version("numpy")}}
        ok(rid, op="hello", env={"HF_HUB_OFFLINE": os.environ.get("HF_HUB_OFFLINE"), "HTTPS_PROXY": os.environ.get("HTTPS_PROXY"), "HF_TOKEN": os.environ.get("HF_TOKEN")}, python=platform.python_version(), platform=platform.platform(), pid=os.getpid(), engines=eng, rssBytes=rss_bytes(), offline=True)

    def load(self, rid, m):
        self.unload_engine()
        eng = m.get("engine")
        if eng not in ENGINES:
            raise Err("runtime_unavailable", f"unknown engine {eng}")
        root = m["dir"]
        if not os.path.isdir(root):
            raise Err("model_missing", "model directory does not exist")
        verify_files(root, m.get("files", []))
        self.max_rss = m.get("maxRssBytes")
        t = time.perf_counter()
        try:
            self.engine = ENGINES[eng](root, m.get("config", {}), m["lang"])
        except ImportError as e:
            raise Err("runtime_unavailable", f"{eng} is not installed: {e}")
        except Err:
            raise
        except Exception as e:
            self.unload_engine()
            raise Err("model_corrupt" if "load" in str(e).lower() or "parse" in str(e).lower() else "transcription_failed", f"{type(e).__name__}: {e}")
        self.lang = m["lang"]
        r = rss_bytes()
        if self.max_rss and r and r > self.max_rss:
            self.unload_engine()
            raise Err("low_memory", f"resident memory {r} exceeds the configured limit {self.max_rss} after load")
        ok(rid, op="load", loadMs=(time.perf_counter() - t) * 1000, rssBytes=r, engine=eng)

    def unload_engine(self):
        if self.engine is not None:
            try:
                self.engine.close()
            except Exception:
                pass
        self.engine, self.lang = None, None
        gc.collect()

    def transcribe(self, rid, m):
        if self.engine is None:
            raise Err("model_not_loaded", "no model loaded")
        if m.get("lang") != self.lang:
            raise Err("model_not_loaded", f"loaded for {self.lang}, asked for {m.get('lang')}")
        try:
            import numpy as np
            raw = base64.b64decode(m["samplesB64"], validate=True)
            x = np.frombuffer(raw, dtype="<f4").astype(np.float32)
        except Exception as e:
            raise Err("invalid_audio", f"bad audio payload: {e}")
        if x.size != int(m["nSamples"]) or x.size == 0 or int(m.get("sampleRate", 0)) != 16000 or not np.isfinite(x).all():
            raise Err("invalid_audio", "sample count, rate or values are invalid")
        t = time.perf_counter()
        try:
            ctx = (m.get("context") or None) if os.environ.get("TARAZU_ASR_EXPERIMENTAL_CONTEXT") == "1" else None  # B3.4.5: hints degraded real models catastrophically; off unless a developer sets this
            text, score, tm = self.engine.transcribe(x, m["lang"], lambda: self.cancelled(rid), ctx)
        except Cancelled:
            raise Err("cancelled", "cancelled by caller")
        except Err:
            raise
        except Exception as e:
            raise Err("transcription_failed", f"{type(e).__name__}: {e}")
        r = rss_bytes()
        if self.max_rss and r and r > self.max_rss:
            self.unload_engine()
            raise Err("low_memory", f"resident memory {r} exceeds the configured limit {self.max_rss}; model unloaded")
        extra = {"rawText": self.engine.last_raw, "frontend": "indicconformer_logmel_v1"} if getattr(self.engine, "last_raw", None) is not None else {}
        ok(rid, op="transcribe", contextApplied=bool(ctx and getattr(self.engine, "context_supported", False)), text=text, **extra, providerScore=score, timing={**tm, "workerMs": (time.perf_counter() - t) * 1000}, rssBytes=r, audioMs=x.size / 16.0)


def main():
    w = Worker()
    q = queue.Queue()

    def reader():
        for line in sys.stdin:
            line = line.strip()
            if not line:
                continue
            try:
                m = json.loads(line)
            except Exception:
                send({"id": None, "ok": False, "code": "manifest_invalid", "detail": "request is not JSON"})
                continue
            if m.get("op") == "cancel":
                with w.lock:
                    w.cancel_ids.add(m.get("target"))
                continue
            q.put(m)
        q.put(None)

    threading.Thread(target=reader, daemon=True).start()
    while True:
        m = q.get()
        if m is None:
            break
        rid = m.get("id")
        op = m.get("op")
        try:
            if m.get("v") != PROTOCOL:
                raise Err("manifest_invalid", f"protocol must be {PROTOCOL}")
            if op == "hello":
                w.hello(rid, m)
            elif op == "load":
                w.load(rid, m)
            elif op == "transcribe":
                w.transcribe(rid, m)
            elif op == "unload":
                w.unload_engine()
                ok(rid, op="unload", rssBytes=rss_bytes())
            elif op == "shutdown":
                w.unload_engine()
                ok(rid, op="shutdown")
                break
            else:
                raise Err("manifest_invalid", f"unknown op {op}")
        except Err as e:
            fail(rid, e.code, e.detail)
        except Exception as e:  # never let one request kill the worker
            fail(rid, "transcription_failed", f"{type(e).__name__}: {e}")
        finally:
            with w.lock:
                w.cancel_ids.discard(rid)


if __name__ == "__main__":
    main()
