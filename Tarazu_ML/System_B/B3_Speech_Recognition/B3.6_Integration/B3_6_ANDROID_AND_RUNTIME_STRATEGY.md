# B3.6 — Runtime compatibility findings and Android strategy

Everything below marked PROPOSED is a plan, not an implementation. No phone measurement exists.

## Findings from this repository
1. **No ASR runtime exists.** `package.json` has no onnxruntime/whisper/wasm-ASR dependency; `backend/server.mjs` has none; there is no Android/Capacitor project.
2. **The existing app voice is not offline.** `shared/ai/voice/voice.ts` (used by the Tara UI) calls the browser Web Speech API. On Chrome that recogniser sends audio to a cloud service. That conflicts with "no audio upload" and is untouched here (UI frozen by instruction). The new path must replace it behind the frontend handover below.
3. **IndicConformer is a Python/NeMo model.** It cannot run on a phone as-is; it needs an export (ONNX) and a native or wasm runtime. Export quality, INT8 accuracy and operator support are unverified.
4. Whisper has mature ONNX/ggml ports, which makes it the easier runtime target; Whisper-Tiny/Base accuracy on Hindi/Hinglish money phrases is a B3.1/B3.4 question, not decided here.

## Options (all PROPOSED)
| Option | For | Against |
|---|---|---|
| Native Android (ONNX Runtime Mobile / ggml in a Capacitor plugin) | Best latency, mic control, no browser limits | Needs an Android project; per-ABI builds; the most work |
| Browser WASM (onnxruntime-web in a Worker) | Same code on both phones, installable PWA | Memory cap on low-end phones (≈190 MiB model + runtime), slower, WASM threads need cross-origin isolation |
| Shop-server inference (helper phone → owner's machine over LAN) | Heavy model on a PC | Not "two phones, no PC"; audio crosses the LAN; the server then holds audio, so loopback/LAN rules must be designed |

Recommendation to be tested, not asserted: native plugin for Hindi/English/Hinglish first, with the `SpeechProvider` interface already written for it.

## Android implementation outline (PROPOSED)
- A native plugin implementing `SpeechProvider` (`load/unload/transcribe`, abort via a cancel token) and an `AudioSource` (`AudioRecord`, 16 kHz mono, push-to-talk, `RECORD_AUDIO` runtime permission).
- Pack storage in app-private files via a `PackStorage` implementation; free space from `StatFs`; memory probe from `ActivityManager.MemoryInfo`.
- Foreground only; release the mic in `onPause`.

## Physical Android testing required before any claim
Low/mid-range devices (≤3 GB RAM); cold-load time; peak RSS; real-time factor on 3/10/30 s clips; battery per 100 commands; thermal throttling; behaviour with another app holding the mic; pack install on a nearly full disk; kill during install and resume; Hindi/Bengali/English/Hinglish money phrases in shop noise; permission-denied and revoke-while-recording. None has been done.
