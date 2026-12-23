# B3.6.1 — Real offline ASR runtime: report

Base commit `2cacb14`, branch `system-ac/stabilization`. **Nothing here is approved for production. Nothing was trained or tuned. No weights, no personal audio and no model download are in the repository.**

## 1. What exists now
| Component | Where | State |
|---|---|---|
| Persistent local worker (Python, stdio, protocol `tarazu.asr-worker/1`) | `tools/asr/worker.py` | implemented; **desktop / shop-machine only** |
| `faster_whisper` engine (CTranslate2 INT8 CPU), B3.1 decode contract | worker | implemented; **not executed** (no `faster-whisper` package, no model on this machine) |
| `ort_ctc` engine (onnxruntime CPU + CTC greedy, hashed contract file) | worker | implemented; **executed only on a synthetic technical model** |
| `LocalWorkerProvider` (implements B3.5 `SpeechProvider`, kind `local_worker`) | `shared/ai/speech/runtime/` | implemented, tested |
| Versioned request/response schemas (zod, strict) | `runtime/protocol.ts` | implemented |
| Fail-closed cloud policy | `shared/ai/speech/policy.ts` | implemented; **not wired into the UI** (no UI edits allowed) |
| Evaluation bridge + CLI | `shared/ai/speech/eval/bridge.ts`, `tools/asr/eval.ts` | implemented; run end-to-end on the synthetic model only |
| Manifest helper | `tools/asr/make_manifest.py` | implemented |
| Native Android runtime | – | **not built, not claimed** |

## 2. Real versus mocked tests
| Suite | Runs | What is real | What is mocked |
|---|---|---|---|
| `tests/speech/*.test.ts` (B3.5) | always | pack manager, engine, audio, flow, gateway | provider = scripted test double |
| `tests/speech/runtime-worker.test.ts` | always | provider, protocol, **child-process spawning**, kill/cancel/timeout/restart/reload, memory-limit path, env hygiene | the worker is `fake-worker.mjs` (a Node script speaking the protocol): **no model, no ASR** |
| `tests/speech/policy-eval.test.ts` | always | policy, bridge, scoring, **real TaraGateway** on a fictional ledger | transcripts scripted by the test double |
| `tests/speech/real/runtime.real.test.ts` | `B3_REAL_ASR=1` | real `worker.py`, real onnxruntime, real `.onnx` file, real hashing, real kill/recovery | the model is **synthetic (sine-template weights): not speech recognition** |
| `tests/speech/real/whisper-indic.real.test.ts` | `B3_REAL_ASR=1` + `B3_REAL_PACK_DIR` + `B3_REAL_WAV` | would be real Whisper / IndicConformer | – . **Skipped: no licence-reviewed assets supplied. Real Whisper/IndicConformer inference: NOT EXECUTED.** |

## 3. Real inference evidence (synthetic model only)
`results/b3_6_1_synthetic_runtime_evidence.json`. A hand-encoded one-MatMul ONNX file (`tools/asr/make_synthetic_ctc.py`) was installed through the pack manager (SHA-256), loaded by the real worker through onnxruntime 1.30.0 on CPU, and decoded with CTC greedy: 400 Hz → `a`, 800 Hz → `b`. On this desktop the model-side inference was ≈0.4 ms and the persistent round trip ≈1.5 ms. **These figures describe a toy model and a desktop CPU. They say nothing about Whisper/IndicConformer speed, accuracy or memory, and nothing about a phone.** The same file shows the evaluation bridge running these recordings through the real gateway (both tone clips → `clarify`; a silent clip rejected with `audio_silent`).

## 4. Model compatibility
* **Whisper (en / hinglish):** decode contract copied from the B3.1 notebook: `language` hint (hinglish → `hi`), `task=transcribe`, `beam_size=1`, `temperature=0`, `condition_on_previous_text=False`, `vad_filter=False`, INT8, `cpu_threads=2`, `num_workers=1`, `local_files_only`. The B3.1 report used `Systran/faster-whisper-tiny` and `-base` at pinned revisions (CTranslate2 format). The "specialised Hinglish Whisper Tiny INT8" candidate is not identified anywhere in this repository (no repo id, revision or licence): **unverified**.
* **IndicConformer (hi / bn):** the B3.1 results (`indicconformer_*.csv`) record a 470.28 MiB model per language (revision `16f1697d…`, SHA-256s in `indicconformer_integrity.csv`) and an INT8 target of ≈188.52 MiB (B3.4, not produced or verified here). **The Colab code that ran it is not in the repository**, so its feature extraction, input/output names, blank id, vocabulary and decoder (CTC vs RNNT) cannot be copied. The worker therefore refuses to guess: `ort_ctc` needs a `contract.json` supplied with the model (schema `tarazu.ctc-contract/1`). A reference NeMo-style log-mel front end (`nemo_logmel`) is included and is **unverified**; it is not evidence of parity. **Required before any claim:** run the same recordings through the Colab pipeline and this worker and compare transcripts (WER delta and exact-match on numbers/negations), and compare the features numerically.
* The B3.1 whole-process RSS for IndicConformer (3.8–4.1 GB) included the Colab Python stack; it is not a model-memory figure and must not be reused.

## 5. Dependencies and licensing (to be verified by a person)
Runtime packages are installed by the user, not by this repository: `numpy`, `onnxruntime`, `faster-whisper` (+ `ctranslate2`). Their licences are expected to be permissive but **must be checked before redistribution**. Model licences: Whisper upstream is MIT (the exact converted artefact still needs checking); IndicConformer and the Hinglish Whisper: **unverified — review required**; CoSHE-500 (Hinglish evaluation data) is CC BY-NC 4.0, non-commercial evaluation only. `make_manifest.py` writes `license.reviewed=false` unless a person passes `--license-reviewed`; the pack manager refuses unreviewed packs; `approvedForProduction` is hard-wired `false`.

## 6. Security and offline guarantees (each has a test)
Worker: no socket opened or listened on (patched to raise); stdio only; offline env forced; proxy/token env removed by the spawner and by the worker; Whisper `local_files_only=True`; no download code (static test); every file re-hashed by the worker before load (a changed file is `model_corrupt` even if the caller skipped its own check); path-escape rejected; protocol responses schema-validated (a malformed answer is an error, never a transcript); stray prints can't corrupt the protocol. Safety flow unchanged: review, read-back, `handle()` only, preview, confirmation, B1.1/B2 validation, cash/UPI/Udhaar rules, UPI never bank-verified, Bengali writes withheld, no classifier intent. The evaluation bridge cannot call `run`, submits every transcript unedited (worst case), uses a fresh gateway per item (a pending clarification from one recording can't be answered by the next), and has a test proving the ledger event count is unchanged.

## 7. Defects found and fixed while building this (by the tests)
1. Windows deadlock: importing numpy in the worker's main thread while the reader thread blocked on stdin hung forever → native imports now happen before the thread starts.
2. After a cancelled job the worker could still be busy, so the next command would queue behind it → the provider now waits for the cancelled job to finish or kills the worker (after a grace period) and reloads the verified model.
3. Evaluation items leaked state through a shared draft store → fresh gateway per item.

## 8. Remaining blockers
No licence-reviewed Whisper/IndicConformer assets or consented recordings were available, so no real ASR output, latency, RTF or memory figure exists. The IndicConformer contract is missing. No Android project or build exists. The UI still uses the browser recogniser (see the cloud audit). None of this is production-approved.

## 9. Reproduction
```
npx tsc --noEmit
npx vitest run                                            # everything that needs no model
B3_REAL_ASR=1 npx vitest run tests/speech/real            # real worker + onnxruntime, synthetic model (needs python with numpy + onnxruntime)
# with supplied, licence-reviewed assets:
python tools/asr/make_manifest.py <model dir> --id … --lang en --family faster-whisper --quantization int8 --runtime ctranslate2 --license-name "…" --license-reviewed
B3_REAL_ASR=1 B3_REAL_PACK_DIR=<model dir> B3_REAL_WAV=<wav> B3_REAL_ENGINE=faster_whisper B3_REAL_OUT=<file outside repo> npx vitest run tests/speech/real/whisper-indic.real.test.ts
npx tsx tools/asr/eval.ts --items items.jsonl --packs <dir with hi/ bn/ en/ hinglish/ each holding manifest.json + files> --out <dir outside repo>
```
