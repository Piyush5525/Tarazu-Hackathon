# B3.6.1 — Native Android deployment assessment

**No Android project, build or device run exists. Nothing below is implemented; it is an assessment of what would have to be done.** The worker in `tools/asr` is a desktop/shop-machine tool and is not a mobile runtime.

## What the repository actually is
A Next.js PWA served by the shop machine (`npm run serve`; the build output marks routes as server-rendered on demand), with offline caching in a service worker. There is no Capacitor/Cordova/Gradle project and no native code. The mic is not captured by the app itself: the only audio path is the browser recogniser (`getUserMedia`, `MediaRecorder` and `AudioContext` appear nowhere in `shared`, `frontend/src` or `backend/src`).
Consequence: a native speech runtime needs **a native shell first**. A Capacitor-style wrapper would either load the PWA from the shop server (then the app is still shop-server dependent for its UI, as today) or require a static export that the current server-rendered routes do not provide. Which one is acceptable is a product decision not taken here. ASR itself must not depend on the shop server.

## Model-by-model
| Model | Candidate runtime on Android | Conversion needed | Notes |
|---|---|---|---|
| Whisper Base INT8 (en) and specialised Whisper Tiny INT8 (hinglish) | whisper.cpp-style native (ggml), or ONNX Runtime Mobile with an exported encoder/decoder | **Yes.** A CTranslate2 `model.bin` is CTranslate2's own serialisation and cannot be loaded by whisper.cpp or onnxruntime. Start from the original Hugging Face / OpenAI checkpoint, convert (ggml → quantise; or ONNX export → quantise), then re-test. For the Hinglish model the original fine-tuned checkpoint (not only its CT2 conversion) must be obtained, and its provenance/licence confirmed. | Running CTranslate2 itself on Android would need a custom NDK build; Android is not among the targets I could confirm in its documentation, so treat as unverified and high-effort. |
| IndicConformer 120M hi / bn | ONNX Runtime Mobile | The FP32 ONNX (≈470 MiB) must be quantised to INT8 (target ≈188.52 MiB, B3.4) and converted to ORT format; operator coverage of the mobile build must be checked. The CTC/RNNT decode loop and the log-mel front end must be re-implemented natively (Kotlin/C++). | Needs the missing Colab contract. NeMo/Python cannot run on the phone. |

**Parity testing is mandatory after every conversion:** same recordings through the reference pipeline and the mobile build; compare (a) front-end features numerically, (b) transcripts (WER delta, exact match on digits, number words, negations, payment words). No conversion is assumed lossless.

## Requirements to design for (none measured)
* **Audio:** `RECORD_AUDIO` runtime permission; push-to-talk in the foreground only; 16 kHz mono capture (the B3.5 audio contract already defines clip rules); no foreground-service/background recording needed for push-to-talk.
* **Storage:** language packs in app-private storage (no storage permission); the B3.5 pack manager's atomic install, resume and SHA-256 verification map directly onto a native `PackStorage`; free-space check via the platform's file-system stats; one pack per language, installed on demand.
* **Lifecycle:** load lazily on first use, keep one model resident, unload on memory-trim callbacks and after an idle timeout, never load in the background; re-verify checksums on load (≈1 s per 190 MiB on a desktop; a phone is unmeasured).
* **Airplane mode:** the ASR module must need no network permission of its own; verify with airplane mode on, an empty network allow-list, and a packet capture on a test device.
* **RAM / battery / thermal:** unknown. B3.1's RSS is not a model figure. Needed on real devices: cold/warm load time, peak RSS, real-time factor for 3/10/30 s clips, battery per 100 commands, thermal throttling after repeated use, behaviour under low-memory kill.

## Recommended order (proposal)
1. Decide the native shell. 2. Whisper (Hindi-hint and en) via whisper.cpp or ORT Mobile: smallest conversion risk. 3. IndicConformer ORT-Mobile after the contract is recovered and parity shown. 4. Only then physical-device measurements (list in `B3_6_ANDROID_AND_RUNTIME_STRATEGY.md`).
