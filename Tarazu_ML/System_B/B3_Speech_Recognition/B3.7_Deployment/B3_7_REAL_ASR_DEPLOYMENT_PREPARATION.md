# B3.7 — Real ASR deployment preparation (desktop smoke path)

Frozen gateway: commit `8a188ce`. **Nothing in `shared/ai/tara/**` was changed for this work** (checked at the end of this file). No model, weight or recording is in the repository. **No real Whisper or IndicConformer inference has been executed anywhere in this repository.**

## 1. Status vocabulary used here
| Label | Meaning |
|---|---|
| **REAL, synthetic model** | real worker process + real onnxruntime, on a hand-built technical model (`make_synthetic_ctc.py`). Proves plumbing, says nothing about ASR. |
| **MOCK** | Node script `tests/speech/fake-worker.mjs` or the scripted `mock-provider`. Proves protocol/process handling. No inference. |
| **REAL, supplied model** | a person supplied a licence-reviewed model + recording. **None has happened.** |
| **PROPOSED** | designed or written down, not built (all Android work). |

## 2. Audit of the existing implementations
`shared/ai/speech/runtime/{protocol,worker-provider,node-spawner}.ts` (Node side) and `tools/asr/worker.py` (Python side), strict JSON-line protocol `tarazu.asr-worker/1` over stdin/stdout.

What I verified by reading the code and running it (Windows 11, Python 3.12.10, isolated venv, see `tools/asr/env/README.md`):
| Area | Finding | Evidence |
|---|---|---|
| Both engines importable with pinned packages | yes (`faster_whisper 1.2.1`/`ctranslate2 4.9.4`, `onnxruntime 1.30.0`/`numpy 2.3.5`); `hello` reports `offline:true` | worker `hello`, `check_env.py --strict` |
| Whisper decode contract | `language` hint (hinglish→`hi`), `task=transcribe`, `beam_size=1`, `temperature=0`, `condition_on_previous_text=False`, `vad_filter=False`, INT8, `cpu_threads=2`, `num_workers=1`, `local_files_only=True` — copied from the B3.1 notebook; `hotwords` exists in the installed signature but is **gated off** (`TARAZU_ASR_EXPERIMENTAL_CONTEXT`, provider flag, policy) | signature inspection; B3.4.6 tests |
| ONNX/CTC engine | runs a **contract-file driven** single-input/single-output graph with CTC greedy decoding | synthetic-model run |
| Protocol validation | responses are zod-validated; a response that does not match is an error, never a transcript | `runtime-worker.test.ts` (MOCK worker) |
| Cancellation | honoured between Whisper segments; an ONNX `run` is uninterruptible, so the provider kills the worker after a grace period and reloads the hash-verified model | MOCK + REAL synthetic ("killing the worker mid-session is recovered") |
| Timeouts | engine timeout stops a stuck worker; engine usable afterwards | MOCK; also covered by the new smoke suite on any supplied model |
| Unload / reload / failure recovery | failed load leaves nothing loaded; worker crash → next command restarts and reloads; memory limit → `low_memory` and model dropped; a worker that keeps dying is not restarted forever; a file changed after install is refused by the worker's own re-hash | MOCK + REAL synthetic |
| Offline | HF offline env, proxy/token removed, no socket may be opened (patched to raise), no download code (static test) | tests + `hello` |

**Findings that need action before real use (not fixed here; the worker was deliberately not changed beyond B3.4.6):**
1. **`nemo_logmel` front end is an unverified reference implementation.** It uses a plain triangular mel bank (HTK mel formula, no Slaney area normalisation), a Hann window, pre-emphasis 0.97 and per-feature normalisation, and no dither. NeMo's own pre-processor uses a librosa-style Slaney mel bank. **Parity with the real IndicConformer features has not been shown and may well fail**; feature parity must be tested numerically (section 6).
2. **The IndicConformer decoding contract is not recovered.** B3.1 ran it in Colab with code that is not in this repository. The public IndicConformer releases are hybrid CTC/RNNT models loaded through NeMo/transformers code; whether a single ONNX graph with one CTC output exists, its input/output names, length input, blank id and per-language vocabulary masking are all **unknown**. The `ort_ctc` engine will only be valid if such an export is produced and described by `contract.json`.
3. **Model identity is unrecorded** for IndicConformer (only a revision hash) and for the specialised Hinglish models (nothing). See the licence review.
4. RSS reporting needs `psutil`; it is not in the pinned environment, and where the OS gives no reading `rssBytes` is `null` and the memory limit cannot be enforced. (`psutil` is not part of the exercised pins; adding it requires re-running the checks.)
5. The worker handles one job at a time (by design); the whole 30 s Whisper window is processed per segment, so latency on a long clip is not linear in a way that has been measured.
6. `huggingface_hub`/`httpx` are installed as transitive dependencies of faster-whisper; they are neutralised but present.

## 3. Reproducible environment
`tools/asr/env/requirements-desktop.txt` (exact pins), `requirements-desktop.lock.txt` (full resolved set), `check_env.py`, `README.md`. Built and verified on this machine (see its README for exactly what was exercised). Not yet exercised: Linux, macOS, Python 3.10/3.11/3.13.

## 4. Model asset layouts, manifests, hashes
Every pack is a directory plus a `manifest.json` (`tarazu.langpack/1`, `parseManifest`): `version, id, packVersion, lang, model{family, quantization, runtime, sourceRevision?}, files[{path, bytes, sha256}], license{name, reviewed, restrictions[]}, approvedForProduction:false`. The pack manager verifies each file's SHA-256 on install and again on open; the worker re-hashes every file before loading. Create it with `tools/asr/make_manifest.py DIR --id … --lang … --family … --quantization … --runtime … --license-name "…" [--license-reviewed]` — pass `--license-reviewed` only after the licence review is closed for that exact file set.

**A. `faster_whisper` pack (CTranslate2), engine `faster_whisper`, languages en / hinglish (hi/bn as in B3.1):** the directory is the converted model directory as published for `Systran/faster-whisper-*`: `model.bin`, `config.json`, `tokenizer.json`, the vocabulary file and `preprocessor_config.json` (the exact file list differs by revision: **list the actual files with their hashes in the manifest; do not assume**). B3.1 used `Systran/faster-whisper-tiny` rev `d90ca5fe260221311c53c58e660288d3deb8d356` (78,203,619 bytes snapshot) and `-base` rev `ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66` (147,882,941 bytes). Per-file hashes are **not recorded** in the repository; they must be computed on the files you supply. Preprocessing is done inside faster-whisper (16 kHz mono float32 → 80-bin log-mel, 30 s windows; the worker passes the samples straight in). Decoding: section 2.

**B. `ort_ctc` pack, engine `ort_ctc` (hi / bn):** `model.onnx` (path set by `contract.json`), a vocabulary JSON (list, or token→id map), and `contract.json`:
```
{ "schema": "tarazu.ctc-contract/1", "model": "model.onnx", "vocab": "vocab.json", "blank": <id>, "sampleRate": 16000,
  "input": "<input name>", "lengthInput": "<optional length input name>", "output": "<log-prob output name>",
  "frontend": { "type": "nemo_logmel", "nFft": 512, "nMels": 80, "winMs": 25, "hopMs": 10, "preemph": 0.97, "normalize": "per_feature", "channelFirst": true } }
```
All fields beyond the schema marker are **placeholders until recovered from the real model**; `frontend.type "frames"` is the synthetic technical front end only. Recorded integrity data for the B3.1 IndicConformer FP32 artefacts is in the licence review (hashes of `hi`, `bn`, shared vocabulary; revision `16f1697d…`). INT8 artefacts (≈188.52 MiB target, B3.4) have **no recorded hashes or files**.

## 5. Opt-in real-model smoke suite
`tests/speech/real/smoke-suite.real.test.ts` runs only if **all** of `B3_REAL_ASR=1`, `B3_REAL_LICENSE_ACK=1`, `B3_REAL_PACK_DIR`, `B3_REAL_WAV` are set (plus optionally `B3_REAL_ENGINE`, `B3_PYTHON`, `B3_REAL_OUT` (refused inside the repo), `B3_REAL_INCLUDE_TRANSCRIPT=1`). Nothing is downloaded. It checks: offline worker environment; hash-verified install; load; transcription of the supplied recording; deterministic repeat; unload → `model_not_loaded` → reload gives the same text; forced 1 ms timeout then recovery; cancel then recovery; a 5-run latency/RSS/RTF series; the pathology check on the output; contextual biasing is never enabled. The result JSON holds hashes, versions and timings; the transcript only on request.
```
B3_PYTHON=<venv python> B3_REAL_ASR=1 B3_REAL_LICENSE_ACK=1 B3_REAL_ENGINE=faster_whisper B3_REAL_PACK_DIR=<dir> B3_REAL_WAV=<wav> B3_REAL_OUT=<file outside repo> npx vitest run tests/speech/real/smoke-suite.real.test.ts
```
**Harness check (REAL, synthetic model, not ASR):** run against the synthetic pack and a generated two-tone WAV in the isolated venv, it passed: deterministic repeat true, reload same text true, timeout recovered, cancel recovered, `model_not_loaded` after unload. It shows the suite works; it says nothing about Whisper or IndicConformer.

## 6. Conversion and parity requirements (any model moved to another runtime)
No conversion is assumed lossless or format-compatible. For each (model, target runtime): (1) record source repo/revision/licence and the converter version; (2) hash the output; (3) **front-end parity**: same recordings → reference features vs target features, report max/mean absolute difference; (4) **logit/token parity**: first-token and full greedy token sequence agreement on a fixed set of recordings; (5) **transcript parity**: WER delta and exact-match rate on digits, number words, negations and payment words (the words that cost money); (6) INT8 vs FP32 delta measured, not assumed; (7) a documented go/no-go threshold **set before** the run, and no tuning on the evaluation recordings.

## 7. Android and devices
See `B3.7_Deployment/B3_7_ANDROID_POC_PLAN.md` and `B3_7_DEVICE_HARNESS_AND_CHECKLIST.md`. All PROPOSED; nothing built or run on a phone.

## 8. Contextual hotwords
Remain **disabled** for every model/runtime pair (`VALIDATED_CONTEXT_CONFIGS` is empty, three gates, tests in `tests/retail/context-policy.test.ts`). The smoke suite never enables them.

## 9. Frozen gateway check
`git diff 8a188ce -- shared frontend backend` produced **no output** (zero changed lines) before this commit; nothing under `shared/`, `frontend/` or `backend/` differs from the frozen commit. The deployment commit adds only the files listed below, so the frozen gateway files are unchanged. Verify at any time with that command. Files touched by this work: `tools/asr/env/*`, `tests/speech/real/smoke-suite.real.test.ts`, and documents under `Tarazu_ML/System_B/B3_Speech_Recognition/`.
