# ML and model registry

The status words mean the following:

- **default**: shipped and used.
- **optional**: works if installed; not needed.
- **experimental**: research only; not a runtime dependency.
- **excluded**: failed its gate.

No model here is production-approved. Benchmarks are the recorded development numbers, not independent tests.

## Deterministic algorithms (not trained models)

| Component | Purpose | Code | Status |
|---|---|---|---|
| Tara safety layer (B1.1) | negation, multi-intent, approval, repeat, direction, domain | `shared/ai/tara/safety.ts` | default |
| Read arbitration (B1.2) | pick one read intent from the evidence | `shared/ai/tara/arbiter.ts` | default |
| Entity binding (B2–B2.6) | numbers, units, paise, amount roles, customers, products, dates, batches, GS1 | `shared/ai/tara/b2/*` | default (gateway); wiring into the app is pending (F1) |
| A2 reorder, A3 expiry risk and FEFO, A4 performance | business rules on ledger facts plus the A1 forecasts | `Tarazu_ML/System_A/A2…A4` | default (library); live view not wired (F5) |
| Barcode decoding | `zxing-wasm` 3.1.9 (EAN/UPC/QR/DataMatrix), GTIN and GS1 parsing | `shared/core/shop/{scanner,gtin,gs1}.ts` | default |
| Speech pathology checks, post-match suggestions | flag model failures; verified-alias suggestions | `shared/ai/speech/{pathology,post-match}.ts` | default whenever speech is used |

## Trained or third-party models

| Model | Purpose | Source / revision | Format, size | Runtime | Recorded result | Licence | Status |
|---|---|---|---|---|---|---|---|
| A1 V2 demand models (`bundle.json`) | 7/15/30-day product demand | trained in Colab on Kaggle SmartMart (MIT; **practice data**, origin unverified); source sha256 `ddf4d015…` | JSON trees, ≈205 KB inlined | JS, on the phone | parity **PASS 720**; accuracy only on practice data | data MIT | **default** |
| A1 V1 forest (`experiment.json`) | fallback forecaster | same data | JSON | JS | parity **PASS 1176** | data MIT | **default (fallback)** |
| IndicConformer hi INT8 | Hindi speech to text | `sulabhkatiyar/indicconformer-120m-onnx` @ `16f1697d0631c9bb88e371fca24577efe0aa8617`; sha256 `9ed9e7b0…268a` | ONNX INT8, ≈188.52 MiB | onnxruntime CPU via `tools/asr/worker.py`, front end `indicconformer_logmel_v1` | WER 6.052 % (30 public clips, Colab). Desktop front end: features 8/8, decode 8/8; **model logits parity pending** | **OPEN** (converter and AI4Bharat terms not reviewed) | **optional, not installable** (`license.reviewed=false`) |
| IndicConformer bn INT8 | Bengali speech to text | same repo and revision; sha256 `b729c254…4179` | ONNX INT8, ≈188.52 MiB | same | WER 7.285 % (Colab) | **OPEN** | optional, not installable; Bengali **commands** stay disabled |
| faster-whisper-base INT8 | English speech to text | `Systran/faster-whisper-base` @ `ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66` | CTranslate2 INT8, ≈141.03 MiB | faster-whisper 1.2.1 / CTranslate2 4.9.4 (desktop venv) | WER 10.468 % (30 public clips) | weights MIT shown; training data **OPEN**; MIT vs Apache discrepancy upstream | optional, not installable |
| whisper-tiny-hinglish-v2, whisper-base-hinglish | Hinglish speech | `abhishekgautamm/…` (revisions not recorded) | — | — | poor on extended Hinglish and synthetic retail audio | OPEN | **experimental, excluded** |
| B1 intent classifiers V3 / V4 / V4.1 | intent classification | Colab, research folders (untracked) | — | — | high raw accuracy but **failed independent safety gates** | — | **excluded** (not loaded) |
| B2.1 extraction model | entities | Colab | — | — | micro F1 49.90 %, complete command 14.47 % | — | **excluded** |
| Local LLM via Ollama | optional sentence parsing for `/api/tara` | whatever `TARA_MODEL` names in `.env` | — | Ollama on loopback | parse only; output re-verified | depends on the chosen model | optional, off by default for writes |

## Installation of a speech pack (desktop only today)

1. Build the venv: `tools/asr/env/README.md`. Pins: numpy 2.3.5, onnxruntime 1.30.0, faster-whisper 1.2.1, ctranslate2 4.9.4.
2. Put the model files plus a `contract.json` in one folder.
   - IndicConformer: frontend `indicconformer_logmel_v1`, `blank` 5632, input `audio_signal`, length `length`, output `logprobs`; see `tools/asr/README.md`.
3. Run `python tools/asr/make_manifest.py DIR … --license-name "…"`. Set `--license-reviewed` **only after a person has read the terms**.
4. Prove real-model parity first: `python -I tools/asr/parity_check.py --vectors … --vocab … --models DIR` must show `logits_cases_run 8` and `model_transcript_exact 8`.

Do not bundle any model with the app. Packs are optional local downloads. Only one is loaded at a time, and `SpeechEngine.unload()` frees it.
