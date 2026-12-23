# B3.6.1 — Cloud-capable speech paths and fail-closed configuration

## Inventory (searched `shared`, `frontend/src`, `backend/src`; a test fails if a new file starts referencing `SpeechRecognition` or `speechSynthesis`)
| # | Path | What it does | Cloud risk |
|---|---|---|---|
| 1 | `shared/ai/voice/voice.ts` `recCtor()` / `canListen()` / `listen()` | `SpeechRecognition ?? webkitSpeechRecognition`, language `en-IN/hi-IN/bn-IN` | On Chrome-family browsers this recogniser is normally server-based, so spoken audio leaves the device. Newer Chrome versions add an on-device option; this code does not request it. Behaviour differs by browser/OS and is not controlled here. |
| 2 | `shared/ai/voice/ear.ts` `startEar()` | continuous, self-restarting recognition ("Hello Tara") | Same recogniser, and always listening. **Currently has no caller in the frontend** (only `detectLang` is imported); anyone wiring it up would violate "push-to-talk only". |
| 3 | `frontend/src/components/TaraLocal.tsx` lines 13, 112, 146 | the mic button: `canListen()` → `listen(lang, …)` | the only live recognition entry point (reaches path 1) |
| 4 | `shared/ai/voice/voice.ts` `speak()` / `pickVoice()` (used by `Shell.tsx`, `ui.tsx`, `TaraLocal.tsx`) | text-to-speech through `speechSynthesis` | `pickVoice` does not prefer `localService` voices. Chrome's "Google …" voices are network voices, so **the spoken text (which can contain customer names and amounts) may be sent to a server.** |
No other microphone code exists (`getUserMedia`, `MediaRecorder`, `AudioContext` are absent). Ollama (loopback only) is not a speech path.

## What was built (no UI file was changed)
`shared/ai/speech/policy.ts`, pure and tested:
* `resolveSpeechPolicy(setting)` → `offline_only` for **anything** except the exact string `"browser_assisted"` (fail closed).
* `chooseRecogniser(policy, offlineReady)` → `offline` | `none`; `browser` only when explicitly opted in **and** no offline runtime is ready, with a mandatory warning flag. In offline-only mode there is no fallback path to the browser recogniser.
* `blockCloudRecognisers(window)` replaces both constructors with ones that throw and are non-writable; `auditSpeechSurface`, `onlyLocalVoices` report/filter network voices.

## Exact frontend changes still required (documented, not made)
1. **Boot:** call `blockCloudRecognisers(window)` once in a client-side provider mounted from `frontend/src/app/layout.tsx` when `resolveSpeechPolicy(process.env.NEXT_PUBLIC_TARAZU_SPEECH_MODE)` is `offline_only` (the default).
2. `shared/ai/voice/voice.ts`: make `recCtor()` return `null` unless the policy permits the browser recogniser, so `canListen()` is false and `TaraLocal.tsx:146` shows its existing "typing only" state instead of a mic. Make `pickVoice()` choose only `onlyLocalVoices(voices)` in offline-only mode (silent fallback to text, which the file already does when no voice exists).
3. `TaraLocal.tsx`: when an offline runtime is available, route the mic button to PushToTalk → `SpeechEngine.transcribe` → `SpeechCommandFlow.review` (editable transcript + read-back + Listen) → `submit` → existing preview. Do not call `startEar` (always-listening) anywhere.
4. Add `useT()` strings (en/hi/bn) for the speech error codes and a "heard by the phone — check it" label.
5. An e2e check that, in offline-only mode, no `SpeechRecognition` instance is ever constructed and no request leaves for a speech host.
Until 1–2 are done the shipped UI **can** still send audio to a cloud recogniser on browsers that implement it that way.
