// REAL-RUNTIME tests (opt-in: B3_REAL_ASR=1). Needs Python with numpy + onnxruntime. NO MOCKS in this file: the real tools/asr/worker.py runs as a child process
// and a real .onnx file is executed by onnxruntime on CPU.
// IMPORTANT: the model used here is a SYNTHETIC TECHNICAL TEST MODEL (tools/asr/make_synthetic_ctc.py): sine-template weights, not speech recognition.
// It proves the runtime path (spawn, hash check, ONNX load, CPU inference, CTC decode, timing, cancel, recovery). It says NOTHING about ASR accuracy.
// Whisper / IndicConformer smoke tests live in whisper-indic.real.test.ts and run only when licence-reviewed assets are supplied.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { prepareClip } from "@/ai/speech/audio";
import { SpeechError } from "@/ai/speech/contract";
import { SpeechEngine } from "@/ai/speech/engine";
import { NodeFsPackStorage } from "@/ai/speech/fs-storage";
import { PackManager, parseManifest, type Manifest } from "@/ai/speech/packs";
import { nodeWorkerSpawner } from "@/ai/speech/runtime/node-spawner";
import { LocalWorkerProvider } from "@/ai/speech/runtime/worker-provider";
import { LANGPACK_VERSION } from "@/ai/speech/contract";

const ROOT = path.resolve(import.meta.dirname, "../../.."), WORKER = path.join(ROOT, "tools/asr/worker.py"), python = process.env.B3_PYTHON ?? (process.platform === "win32" ? "python" : "python3");
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SpeechError ? e.code : "other:" + String(e); } };
const seq = (parts: [number, number][]) => { const out: number[] = []; for (const [hz, ms] of parts) { const n = Math.round(ms * 16); for (let i = 0; i < n; i++) out.push(0.3 * Math.sin((2 * Math.PI * hz * i) / 16000)); } return Float32Array.from(out); };
const clip = (parts: [number, number][]) => prepareClip({ samples: seq(parts), sampleRate: 16000, channels: 1 });

describe.runIf(process.env.B3_REAL_ASR)("REAL worker + REAL onnxruntime on a SYNTHETIC technical model (not ASR)", { timeout: 90_000 }, () => {
  let tmp = "", store = "", manifest: Manifest, mgr: PackManager, prov: LocalWorkerProvider, eng: SpeechEngine; const evidence: Record<string, unknown> = {};
  beforeAll(async () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-real-")); const src = path.join(tmp, "src"); execFileSync(python, [path.join(ROOT, "tools/asr/make_synthetic_ctc.py"), src], { stdio: "pipe" });
    const files = JSON.parse(fs.readFileSync(path.join(src, "files.json"), "utf8")) as { path: string; bytes: number; sha256: string }[];
    manifest = parseManifest({ version: LANGPACK_VERSION, id: "synthetic-ctc-technical-test", packVersion: "1", lang: "hi", model: { family: "synthetic-technical-test-NOT-ASR", quantization: "fp32", runtime: "onnxruntime-cpu" }, files, license: { name: "generated locally; no third-party weights", reviewed: true, restrictions: ["not a speech model"] }, approvedForProduction: false });
    store = path.join(tmp, "store"); const st = new NodeFsPackStorage(store, async () => 10 ** 12); mgr = new PackManager(st, async (f, r) => new Uint8Array(fs.readFileSync(path.join(src, f.path)).subarray(r.start, r.end))); await mgr.install(manifest);
    prov = new LocalWorkerProvider(nodeWorkerSpawner({ python, script: WORKER }), { resolveDir: (m) => path.join(store, m.dir), engines: { hi: "ort_ctc" }, maxRssBytes: 4 * 2 ** 30, cancelGraceMs: 500 });
    eng = new SpeechEngine(prov, mgr, { manifests: { hi: manifest } }, { availableBytes: async () => null });
  }, 60_000);
  afterAll(async () => { await prov?.dispose(); fs.rmSync(tmp, { recursive: true, force: true }); if (process.env.B3_REAL_OUT) fs.writeFileSync(process.env.B3_REAL_OUT, JSON.stringify({ label: "SYNTHETIC TECHNICAL MODEL, NOT ASR", ...evidence }, null, 2)); });

  it("the real worker starts, reports its environment, and is offline with no proxy or token", async () => {
    expect(await prov.available()).toBe(true); const h = prov.hello!; expect(h.offline).toBe(true); expect(h.engines.ort_ctc.available).toBe(true); expect(h.env).toMatchObject({ HF_HUB_OFFLINE: "1", HTTPS_PROXY: null, HF_TOKEN: null });
    evidence.worker = { python: h.python, platform: h.platform, onnxruntime: h.engines.ort_ctc.version, faster_whisper: h.engines.faster_whisper };
  });
  it("loads the .onnx through onnxruntime CPU and decodes real inference output (400 Hz → a, 800 Hz → b)", async () => {
    await eng.load("hi"); expect(prov.lastLoad?.engine).toBe("ort_ctc"); const r = await eng.transcribe(clip([[400, 700], [800, 700]]), { lang: "hi" }); expect(r.text).toBe("ab"); expect(r.experimental).toBe(true); expect(r.runtime.kind).toBe("local_worker");
    expect(prov.lastRun!.inferMs).toBeGreaterThan(0); expect(prov.lastRun!.rssBytes ?? 1).toBeGreaterThan(0); expect(r.providerScore?.name).toBe("mean_max_frame_posterior");
    evidence.firstRun = { text: r.text, loadMs: prov.lastLoad!.loadMs, inferMs: prov.lastRun!.inferMs, preprocessMs: prov.lastRun!.preprocessMs, decodeMs: prov.lastRun!.decodeMs, audioMs: r.timing.audioMs, rtf: prov.lastRun!.inferMs / r.timing.audioMs, rssBytes: prov.lastRun!.rssBytes };
  });
  it("is persistent: repeated commands reuse the loaded model in the same process (no reload)", async () => {
    const pid = prov.hello!.pid, t: number[] = []; for (let i = 0; i < 5; i++) { const s = performance.now(); expect((await eng.transcribe(clip([[800, 500]]), { lang: "hi" })).text).toBe("b"); t.push(performance.now() - s); } expect(prov.hello!.pid).toBe(pid);
    evidence.persistentRoundTripMs = t.map((x) => +x.toFixed(1));
  });
  it("a one-byte change to a model file is refused by the pack check, and by the worker itself when the pack check is bypassed", async () => {
    const ref = await mgr.open(manifest), f = path.join(store, ref.dir, "model.onnx"), good = fs.readFileSync(f), bad = Buffer.from(good); bad[bad.length - 1] ^= 1;
    fs.writeFileSync(f, bad); try { expect(await code(() => mgr.open(manifest))).toBe("model_corrupt"); expect(await code(() => prov.load(ref, {}))).toBe("model_corrupt"); await eng.unload(); expect(await code(() => eng.load("hi"))).toBe("model_corrupt"); } finally { fs.writeFileSync(f, good); }
    await eng.load("hi"); expect((await eng.transcribe(clip([[400, 600]]), { lang: "hi" })).text).toBe("a");
  });
  it("a missing optional runtime (faster-whisper) is reported honestly instead of faking a result", async () => {
    const e = (await prov.engines()).faster_whisper; evidence.fasterWhisperInstalled = e.available; if (e.available) return; const p2 = new LocalWorkerProvider(nodeWorkerSpawner({ python, script: WORKER }), { resolveDir: (m) => path.join(store, m.dir), engines: { hi: "faster_whisper" } });
    try { const ref = await mgr.open(manifest); expect(await code(() => p2.load(ref, {}))).toBe("runtime_unavailable"); } finally { await p2.dispose(); }
  });
  it("killing the worker mid-session is recovered by restart + verified reload", async () => {
    const before = prov.hello!.pid; process.kill(before); await new Promise((r) => setTimeout(r, 300)); const r = await eng.transcribe(clip([[800, 600]]), { lang: "hi" }).catch((e) => e); const text = r instanceof Error ? (await eng.transcribe(clip([[800, 600]]), { lang: "hi" })).text : r.text;
    expect(text).toBe("b"); expect(prov.hello!.pid).not.toBe(before);
  });
  it("audio the worker cannot accept is rejected at the audio stage, before any inference", async () => {
    expect(await code(async () => prepareClip({ samples: new Float32Array(16000), sampleRate: 16000, channels: 1 }))).toBe("audio_silent");
  });
});
