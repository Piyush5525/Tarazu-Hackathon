# Tarazu local ASR worker (B3.6.1) — EXPERIMENTAL, desktop / shop-machine only

A persistent Python process that the Node-side `LocalWorkerProvider` (`shared/ai/speech/runtime/`) talks to over **stdin/stdout JSON lines** (`tarazu.asr-worker/1`).
It is not an Android runtime, not approved for production, and ships **no models**. It never downloads anything and cannot open a network connection.

## What it can run
| engine | for | status |
|---|---|---|
| `faster_whisper` (CTranslate2, INT8, CPU) | en, hinglish (and hi/bn as in the B3.1 baseline) | implemented with the B3.1 decode contract; **not executed here** (package and model not present) |
| `ort_ctc` (onnxruntime CPU + CTC greedy) | hi, bn IndicConformer exports | contract-file driven runner. **B3.7.1:** front end `indicconformer_logmel_v1` (`tools/asr/indic_frontend.py`) reproduces the Colab benchmark preprocessing: feature parity 8/8 and reference-logit decoding 8/8 on the eight reference vectors. **Real-model parity (2026-12-23):** with the real INT8 weights, the model fed the reference features reproduces the reference exactly (8/8 logits, tokens, transcripts); from raw audio 6/8 transcripts (the strict test keeps failing on purpose; the result moves with the platform and the onnxruntime version: 5/8 with 1.32.0). Analysis in `docs/OFFLINE_VOICE_RELEASE_REPORT.md`; licences in `docs/VOICE_MODEL_LICENCE_AUDIT.md`. Legacy `nemo_logmel` (unverified) and `frames` (synthetic test) are kept. |

## Set-up (you run these; nothing here runs them for you)
```
python -m pip install numpy onnxruntime          # ort_ctc
python -m pip install faster-whisper             # faster_whisper (pulls ctranslate2)
```
Check licences of the packages and of every model before use (see `Tarazu_ML/System_B/B3_Speech_Recognition/B3.6_Integration/B3_6_1_REAL_RUNTIME_REPORT.md`).

## Supplying a model
1. Put the model files in a directory (for `ort_ctc` also a `contract.json`, see `make_synthetic_ctc.py` for the schema, and the vocab file).
   For the IndicConformer INT8 exports use exactly:
   `{"schema":"tarazu.ctc-contract/1","model":"model.onnx","vocab":"vocab.json","sampleRate":16000,"frontend":{"type":"indicconformer_logmel_v1"},"input":"audio_signal","lengthInput":"length","output":"logprobs","blank":5632}`
   with the 5,632-entry vocabulary (blank = 5632). The worker refuses the contract if blank ≠ len(vocab) or the model output size ≠ vocab + 1.
2. `python tools/asr/make_manifest.py DIR --id … --lang … --family … --quantization … --runtime … --license-name "…" [--license-reviewed]`
3. The pack manager installs from that directory through an injected fetcher (`tools/asr/eval.ts` and `tests/speech/real/whisper-indic.real.test.ts` show how), verifying SHA-256 per file. The worker verifies the hashes again before loading.

## Commands
```
npm run test -- tests/speech                                  # mocks + mock-worker process tests (always run)
B3_REAL_ASR=1 npx vitest run tests/speech/real                # (B3_PARITY_DIR=<vectors+vocab> adds the B3.7.1 parity check) REAL worker + onnxruntime on a SYNTHETIC technical model; real Whisper/IndicConformer test runs only if B3_REAL_PACK_DIR and B3_REAL_WAV are set
npx tsx tools/asr/eval.ts --items items.jsonl --packs <dir> --out <dir outside the repo>    # batch evaluation bridge
```
## Guarantees (and how they are enforced / tested)
* stdout carries protocol lines only; stray prints go to stderr. No listening socket; `socket.connect/bind/listen/getaddrinfo` are patched to raise.
* `HF_HUB_OFFLINE=1`, proxy and token variables removed; Whisper loads with `local_files_only=True`; the worker contains no download code (static test).
* Native packages are imported before the stdin reader thread starts (importing numpy from the main thread while another thread was blocked on a Windows pipe deadlocked during development).
* Cancel is honoured between Whisper segments; an ONNX `run` cannot be interrupted, so the provider kills the worker after a grace period and reloads the verified model for the next command.
* Memory: the worker reports resident memory after load and after every run and unloads when a configured limit is exceeded. Where the OS gives no reading the limit is not enforceable and `rssBytes` is `null`.
