# B3.7 — Native Android proof-of-concept plan

**PROPOSED ONLY. No Android project, build, conversion or device run exists.** Written 2026-12-23 from the actual model formats in this project, not from assumptions of interchangeability.

## 1. Format facts that drive the plan
| Fact | Consequence |
|---|---|
| The B3.1 Whisper baselines are `Systran/faster-whisper-*`: **CTranslate2** serialisation (`model.bin`). | CTranslate2 `model.bin` cannot be loaded by whisper.cpp (ggml) or onnxruntime. I found no official Android distribution of CTranslate2 and have **not** verified one; treat "run CTranslate2 on Android" as unproven and do not plan on it. |
| whisper.cpp builds ggml models from **OpenAI PyTorch checkpoints** (`models/convert-pt-to-ggml.py`), quantises with its `quantize` tool (e.g. `q5_0`), and ships an Android JNI example (CMake builds a native library for arm64-v8a and armeabi-v7a). *(Confirmed from the whisper.cpp documentation read on 2026-12-23.)* | Whisper route = start from the original checkpoint for each model, convert to ggml, quantise, run natively. For the **specialised Hinglish models** the original (Hugging Face / PyTorch) checkpoint is required; whether a conversion path exists for that exact fine-tune is **unverified** and its repo is unknown. |
| ONNX Runtime has an Android package (AAR, Maven `onnxruntime-android`), converts models to ORT format with `python -m onnxruntime.tools.convert_onnx_models_to_ort`, and supports a reduced-operator build from a config generated from the models. *(Confirmed from the ONNX Runtime documentation read on 2026-12-23.)* | IndicConformer route = an ONNX export (FP32 ≈ 470 MiB) → quantise → ORT format → check operator coverage / optional reduced build. |
| IndicConformer's published models are hybrid CTC/RNNT; B3.1's Colab code and export are **not in this repository**. | The export, its input/output names, front end and decoder loop must be re-established before anything is ported. The Python `ort_ctc` worker cannot be assumed correct for it (see the deployment document). |
| Whisper is an encoder–decoder model with autoregressive decoding; there is **no single ONNX graph** equivalent to a CTC model. | An ONNX route for Whisper needs a decoder loop with KV-cache implemented natively; this is heavier than whisper.cpp. Not recommended for the first PoC. |

## 2. Scope of the PoC (smallest thing that answers the deployment question)
Goal: on one physical Android phone, in airplane mode, transcribe push-to-talk Hindi/Hinglish/English recordings with one model, and measure the checklist in `B3_7_DEVICE_HARNESS_AND_CHECKLIST.md`. Out of scope: UI work, Bengali, the gateway, any claim of accuracy. The PoC app is a separate throwaway module; it does not touch the PWA or the frozen gateway.

## 3. Stages and exit criteria (each stage ends in a written, hashed artefact)
1. **Licence gate.** Close the OPEN rows of `B3_7_MODEL_LICENCE_REVIEW.md` for the exact model chosen. *Exit:* a person signs the review for that file set. Nothing is converted or shipped before this.
2. **Reference pipeline on desktop.** Run the exact checkpoint with the existing worker (smoke suite) on a fixed set of consented/synthetic recordings; keep the transcripts and feature dumps as the parity reference. *Exit:* reference results stored outside the repo with hashes.
3. **Conversion.** Whisper candidate: checkpoint → ggml → quantised ggml (q5_0 / q8_0, choose by measurement). IndicConformer candidate: NeMo/transformers export → ONNX → INT8 → ORT format. *Exit:* converter versions, input/output hashes recorded.
4. **Parity tests (desktop, before any phone).** Requirements in the deployment document, section 6: feature parity, token/logit parity, transcript parity incl. digits/number words/negations/payment words, INT8 vs FP32 delta; thresholds fixed before running. *Exit:* parity report; failure stops the stage.
5. **Native shell + runtime.** A minimal Android app (Kotlin) with `RECORD_AUDIO` runtime permission, 16 kHz mono capture, push-to-talk in the foreground, model files in app-private storage, hash verification at install and load, lazy load / unload on memory trim, **no INTERNET permission in the manifest** for the PoC build. *Exit:* installs and transcribes a bundled test clip offline.
6. **Device measurement.** Run the checklist. *Exit:* a filled results file (`device-results-template.json`) per device, with the build's git SHA and model hashes.
7. **Decision.** Compare the numbers to limits written down in advance (RAM headroom, latency target for a 3–10 s command, install size, battery, thermal). Write go / no-go. Only then consider integrating with the Tara flow, which already treats a transcript as untrusted text.

## 4. Recommended first candidate (a proposal, not a decision)
Whisper-family via whisper.cpp for English/Hinglish: the toolchain, Android example and quantiser are documented and the conversion starts from a standard checkpoint. IndicConformer on ORT Mobile comes second, gated on recovering its export and decoder contract. Neither is validated by anything in this repository.

## 5. Risks
Conversion of the specialised Hinglish fine-tune may not be possible or may change accuracy; ORT mobile operator coverage for a Conformer export is unchecked; INT8 on a Conformer can degrade numbers and short words; low-RAM phones may be killed during load; thermal throttling after repeated commands; hotword biasing must stay off (it failed on desktop models and no Android implementation exists).
