# B3.5 — Offline speech infrastructure: architecture and engine API

Status: **infrastructure only.** No real speech-recognition runtime is implemented. No model is approved for production. Nothing was trained. Code: `shared/ai/speech/`. Tests: `tests/speech/`.

## What is implemented, proposed, and a test double

| Runtime (`RuntimeKind`) | Status | Evidence |
|---|---|---|
| `test_double` (`tests/speech/mock-provider.ts`) | **Test double.** Returns scripted text. Not ASR. Never a benchmark. | used by all speech tests |
| `local_worker` (B3.6.1: `shared/ai/speech/runtime/`, `tools/asr/worker.py`) | **Implemented, experimental, desktop/shop-machine only.** Real onnxruntime inference verified on a synthetic model only; Whisper/IndicConformer not executed. See `B3.6_Integration/B3_6_1_REAL_RUNTIME_REPORT.md`. | `tests/speech/real/` |
| `native_android` (ONNX Runtime Mobile / native inference) | **Proposed.** No Android/Capacitor project exists in the repo. | see `B3_6_ANDROID_AND_RUNTIME_STRATEGY.md` |
| `browser_wasm` (onnxruntime-web / whisper wasm) | **Proposed.** No ASR dependency in `package.json` (only `zxing-wasm`). | same |
| `shop_server` (inference on the owner's shop machine) | **Proposed.** `backend/server.mjs` has no ASR. | same |

Implemented and tested: the typed provider contract, audio preparation, push-to-talk recorder, language-pack manager, engine, and the speech-to-Tara safety flow.

## Pipeline

```
mic (push-to-talk) → PushToTalk → AudioClip (16 kHz mono, checked)
  → SpeechEngine.transcribe (offline provider, one model loaded)
  → TranscriptResult (experimental:true, no invented confidence)
  → SpeechCommandFlow.review (risk flags + numeric readback; single-use review id)
  → person edits/confirms the text
  → SpeechCommandFlow.submit → TaraGateway.handle (B1.1 safety + B1.2 arbiter + B2 entities)
  → proposal → [existing preview, previewHash, idempotency key] → explicit confirmation → write
```
`flow.ts` is the only speech module that imports Tara, and it is handed only `handle()`: it cannot call `run`, so audio can never write. The ledger is untouched until a person confirms the existing preview.

## Engine API (`tarazu.speech/1`)

`SpeechProvider`: `id, kind, supports(lang), available(), estimatedMemoryBytes(lang), load(ModelRef), unload(), transcribe(clip, {lang, signal, onProgress})`.

`SpeechEngine(provider, packs, {manifests, defaultTimeoutMs?, memoryMarginRatio?}, memoryProbe)`:
- `availability(lang)` → `{usable, reason, pack}`; reasons: `unsupported_language | model_missing | model_corrupt | runtime_unavailable`.
- `load(lang)` — checks runtime, re-hashes the pack, checks memory (`estimated × (1+margin)` vs probe; probe may return `null` = unknown, then the check is skipped and that is stated), unloads any other model first. Only one model is resident.
- `transcribe(clip, {lang, timeoutMs, signal, onProgress})` — single-flight (`busy`), timeout and cancel via `AbortController`, empty text is `transcription_failed` (never an empty command). The engine is never left busy after an error.
- `recover()` / `unload()` — drop the model after a failure.

Errors are `SpeechError(code, detail)`; codes are listed in `contract.ts`. Result objects carry `experimental: true` and the runtime kind; `providerScore` is passed through only if the provider supplies one.

## Audio rules (`audio.ts`, `recorder.ts`)
WAV PCM16/float32, 1–2 channels, 8–96 kHz, else `invalid_audio`. Mono down-mix, 16 kHz resample, NaN/Infinity rejected. Rejected with their own codes: silent (RMS < 0.003 or no speech frames), clipped (> 1 % of samples at full scale), shorter than 250 ms of speech, longer than 30 s (unless the recorder hit its own limit). Push-to-talk only: no always-listening mode, microphone released and buffers zeroed on every path including cancel-while-opening. No audio leaves the device: the speech modules contain no network primitive (enforced by a test).

## Honest limits
Silence/clipping thresholds are untuned defaults checked on synthetic signals only. Real room noise has not been tested. See `B3_5_TEST_RESULTS_AND_LIMITS.md`.
