# Offline voice: release report

**Date:** 2026-12-23. This replaces the earlier `OFFLINE_VOICE_FINAL_REPORT.md`.
**Related documents:**
- Licences: [VOICE_MODEL_LICENCE_AUDIT.md](VOICE_MODEL_LICENCE_AUDIT.md).
- Phone tests: [ANDROID_VOICE_TESTING.md](ANDROID_VOICE_TESTING.md).

**Where the numbers come from:**
- **Machine:** one Windows 11 laptop: AMD Ryzen 7 7435HS (8 cores / 16 threads), 23.7 GB RAM.
- **Browser and tools:** Chrome 159.0.8154.108 (headless, driven by Playwright), Node 24.19.0.
- **No figure here comes from an Android phone.** Public-speech results (FLEURS) are **not** a measure of shop-command accuracy.

## Production readiness decision

**Not ready for production. Ready for a supervised demo and for Android device testing.**

| Blocker | Kind |
|---|---|
| Licence chain not reviewed by a person: upstream gating conditions unread, no copyright line, training data unknown | **Blocked by licensing** |
| No Android phone has run voice: speed, memory, heat, storage and microphone are unmeasured | **Needs real hardware** |
| Accuracy on real shop commands in a noisy shop is unknown | **Needs real hardware and field data** |

What the release does guarantee (all verified here):
- Recognition never saves anything by itself.
- Every financial write still needs the person's Yes on Tara's preview.
- Typing keeps working whenever voice cannot.

## Status of each feature

Status key:
- **VERIFIED:** run and checked in this work.
- **IMPLEMENTED BUT UNVERIFIED:** the code exists but has not been run.
- **BLOCKED:** cannot proceed without something outside our control.
- **DEFERRED:** left out of this release on purpose.

| Feature | Status | Evidence |
|---|---|---|
| Hindi speech to text on the device (browser, WASM) | **VERIFIED** (desktop Chrome) | `e2e/voice.mjs`, `e2e/voice-coldstart.mjs` |
| Bengali speech to text on the device | **VERIFIED** (desktop Chrome, speed and memory; FLEURS accuracy) | `e2e/voice-perf.mjs`, `tests/speech/real/ort-web.real.test.ts` |
| Bengali voice can only ask, never write | **VERIFIED** | `tests/speech/financial-speech-safety.test.ts`, `tara-voice.test.ts` |
| Review and correction before Tara; original kept; stale previews voided | **VERIFIED** | unit + Chrome |
| No ledger write without Yes on the preview | **VERIFIED** | 40 financial-safety tests; Chrome e2e counts sales |
| True offline cold start: browser closed, server stopped, HTTP cache deleted, network off | **VERIFIED** (desktop Chrome) | `e2e/voice-coldstart.mjs` |
| Pack install, resume, checksums, damage, missing file, eviction, delete/reinstall, version mismatch, server down | **VERIFIED** (Chrome + unit) | `e2e/voice-coldstart.mjs`, `tests/speech/browser-host.test.ts` |
| Not enough storage | **VERIFIED in unit tests only** (Chrome's quota can't be shrunk in a test) | `browser-host.test.ts`, `packs-engine.test.ts` |
| Low memory refusal | **IMPLEMENTED BUT UNVERIFIED** on a real low-memory device | heuristic from `navigator.deviceMemory`; unit-tested code path |
| Model released after 3 minutes unused | **VERIFIED** (desktop Chrome, `VOICE_IDLE_CHECK=1`) | `e2e/voice.mjs` |
| Recording stops when the app goes to the background | **VERIFIED** (Chrome, simulated) | `e2e/voice.mjs` |
| Storage kept under pressure (`navigator.storage.persist()`) | **IMPLEMENTED BUT UNVERIFIED**: requested on Install; headless Chrome said **no**; Android behaviour unknown | `voice_coldstart.json` |
| Voice check page + diagnostic export | **VERIFIED** (desktop) | `e2e/voice-perf.mjs` drives it |
| Strict raw-audio parity 8/8 | **NOT MET: 6/8** (see Parity) | `tests/speech/real/indic-frontend.real.test.ts` STRICT fails |
| Android performance and behaviour | **BLOCKED: needs hardware** | `ANDROID_VOICE_TESTING.md` (all PENDING) |
| Production licence approval | **BLOCKED: licensing** | `VOICE_MODEL_LICENCE_AUDIT.md` |
| English on the device | **DEFERRED** (typed English works) | see "Language scope" |
| Hinglish speech | **DEFERRED** (typed Hinglish works) | see "Language scope" |

## Final architecture

The ledger never depends on voice.

| Where | Used for | Never |
|---|---|---|
| **On the phone** (browser) | Hindi and Bengali recognition, in a Web Worker with ONNX Runtime Web 1.31.1 (WASM, SIMD, up to 4 threads when cross-origin isolated). Packs are kept in the browser's private storage (OPFS). | — |
| **Shop computer** | Hands out voice packs at `/speech-packs/` (`backend/speech-packs.mjs`: manifest files only, Range requests, no other methods). | runs no recognition; voice works without it after install |
| **Cloud** | — | **never**: no audio leaves the phone, no cloud fallback |

```
microphone (BrowserMic, mono) -> prepareClip (16 kHz; length, silence, clipping) -> Web Worker:
   log-mel front end (TypeScript port) -> IndicConformer INT8 (ORT Web WASM) -> greedy CTC
-> review: risks (numbers, negation, UPI, wrong script, loops), read-back, editable text, original kept
-> person: "Yes, send" -> TaraAssistant.heard -> TaraGateway (same as typed) -> preview -> person: "Yes, save" -> ledger
```

### What changed in this release

- **Pack check at load.** Before, every load re-hashed all 212 MB in JavaScript and then read the model a second time. Now the provider reads each file once and checks its SHA-256 with the browser's native hash on exactly the bytes it loads; a mismatch is refused before the model is opened. Load time in Chrome fell from 8.6–9.5 s to 2.0–3.6 s.
- **Memory release.** A model unused for 3 minutes is released by ending the worker, which frees about 510 MB. The next microphone press loads it again while the person speaks.
- **Failure while recording.** If the model cannot load during a recording (damaged pack, version mismatch, low memory), the recording stops at once with a clear message. Before, the person kept talking until Stop.
- **App goes to the background.** Tara shows "Stopped. Nothing was saved." at once, not a stale "Listening".
- **Eviction.** Install asks the browser to keep the site's storage. An evicted pack shows as not installed, and Install is offered again.
- **Voice check page** (`/voice-check`) with a diagnostic JSON export (no shop, customer, audio or transcript data).
- **Licences.** `/licenses/voice.txt` in the app has the full ONNX Runtime MIT text (the minified loader carries none) and the model attributions. Each pack's NOTICE.txt now states the licence facts exactly.
- **Messages.** The "damaged pack" message no longer claims a file "was thrown away".
- **Bugs found by the new failure tests, and fixed:**
  - After a failed or interrupted install, the list refresh cleared the error at once, so "The download stopped…" flashed and disappeared. The refresh after an install or delete now keeps that error on screen.
  - With the shop computer out of reach, a phone that had seen the pack list before showed Install buttons with no warning, and pressing Install could only fail. It now says the computer cannot be reached and that installed packs still work.

### Offline assets

- **Precached by the service worker** (part of the normal app download): the JS loader `ort.wasm.bundle.min.*.mjs` (needed offline; verified present in the cache) and the speech worker chunk.
- **Not precached:** the 15 MB `ort-wasm-simd-threaded.*.wasm` that the bundler copies into `/_next/static/media/`. The engine never requests it, because the WASM binary comes from the installed pack, where it is checked by SHA-256 like the model. The cold-start test checks that it is absent from the cache and that **no request for it is made** after an offline restart. Phones that never use voice download nothing extra.
- `/speech-packs/` is never touched by the service worker. Downloads go straight to the worker's private storage.

## Exact model sources, revisions and hashes

| Item | Source / revision | Bytes | SHA-256 |
|---|---|---|---|
| Hindi FP32 | `sulabhkatiyar/indicconformer-120m-onnx` `hi/model.onnx` @ `16f1697d0631c9bb88e371fca24577efe0aa8617` | 493,060,285 | `fb362cae38fd183546d92a614bab2dcb6098702d53efb8e2f6fe850cda43e0d1` |
| Bengali FP32 | same repo, `bn/model.onnx` | 493,060,285 | `2f19f179844ac6cfb0d7e940696fc1dc6535fc725d2aacd4d43c6d1f3e9016f8` |
| Vocabulary (hi and bn identical, 5632 tokens, blank = 5632) | same repo, `{hi,bn}/vocab.json` | 68,706 | `69fb197067f139f7961e70fed986274f366c7d1c26f777aada635f6237b75d43` |
| Hindi INT8 (ours) | quantised from Hindi FP32 | 197,677,727 | `9ed9e7b0c0176dcb80401a89718add429093bdc44c36b2ecd3755c27dc92268a` |
| Bengali INT8 (ours) | quantised from Bengali FP32 | 197,677,727 | `b729c25426291a477dd4dac13a0c4628f19b76519b1b22607c407eca13b64179` |
| ORT Web WASM (in each pack) | npm `onnxruntime-web@1.31.1`, `dist/ort-wasm-simd-threaded.wasm` | 14,848,852 | `4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d` |
| Voice pack hi / bn (all files) | built by `tools/asr/build-speech-pack.mjs` | 212,599,580 / 212,599,582 | per file in each `manifest.json` |

The INT8 files are byte-identical to those recorded in the earlier Colab work.

English (not in this release): `Systran/faster-whisper-base` @ `ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66`, 141.03 MiB, not downloaded.

## Model preparation commands (Windows)

```
:: 1. Python with onnxruntime 1.30.0 (any 1.30-1.32 produced the same bytes for us)
py -3.12 -m venv E:\asr-venv && E:\asr-venv\Scripts\pip install onnxruntime==1.30.0 numpy

:: 2. download hi/model.onnx, bn/model.onnx, hi/vocab.json from
::    https://huggingface.co/sulabhkatiyar/indicconformer-120m-onnx/tree/16f1697d0631c9bb88e371fca24577efe0aa8617
::    then check: certutil -hashfile hi\model.onnx SHA256   (must equal the table above)

:: 3. quantise (repeat for bn)
E:\asr-venv\Scripts\python -c "from onnxruntime.quantization import quantize_dynamic, QuantType; quantize_dynamic('hi/model.onnx','indicconformer_hi_int8.onnx',weight_type=QuantType.QInt8,op_types_to_quantize=['MatMul'],per_channel=True)"

:: 4. build the packs into the shop server's folder (checks the hash; writes manifest, contract, NOTICE)
node tools\asr\build-speech-pack.mjs --lang hi --model indicconformer_hi_int8.onnx --vocab hi\vocab.json --out data\speech-packs --expect-sha256 9ed9e7b0c0176dcb80401a89718add429093bdc44c36b2ecd3755c27dc92268a
node tools\asr\build-speech-pack.mjs --lang bn --model indicconformer_bn_int8.onnx --vocab bn\vocab.json --out data\speech-packs --expect-sha256 b729c25426291a477dd4dac13a0c4628f19b76519b1b22607c407eca13b64179
```

Without `--license-reviewed-by`, phones list the pack but refuse to install it. See the licence audit for when that flag may be used.

## Installation (Windows shop computer)

```
start-shop.cmd                      :: or: npm install && npm run cert && npm run build && npm run serve
```

1. Put the packs in `data\speech-packs\` (or set `TARAZU_SPEECH_PACKS=<folder>`).
2. On each phone, open `https://<computer>:3443`, install `/ca.crt` once, then go to **More → Phones → Voice → Install**.
3. After that, voice works with no network and no shop computer.

## Recovery instructions (for the shopkeeper; the app shows these in en / hi / bn)

| Situation | What the app shows | What to do |
|---|---|---|
| No pack installed | Tara: "Voice needs an offline voice pack… Please type." | Phones → Voice → Install, on shop Wi-Fi |
| Download stopped | "The download stopped… Press Install again to continue" | Reconnect; **Continue download** resumes where it stopped |
| Not enough space | "Needs N MB free; this phone has M MB" (before any download) | Free space; Install |
| Damaged or missing file | "Damaged" chip; "A file of this voice pack is damaged or missing. Delete the pack and install it again…" | Delete → Install |
| Pack built for another app version | same message, at the microphone; recording stops | Delete → Install the current pack from the shop computer |
| Storage cleared by the browser | the pack shows as not installed | Install again |
| Microphone blocked | "The microphone is not allowed…" | Allow it in Chrome's site settings, or type |
| Shop computer unreachable | "Cannot reach the shop computer to see voice packs…" | Installed packs keep working; only new installs need it |
| Anything else | "The voice pack could not be set up. Please type to Tara." | Type; send the Voice check report |

## Real-model parity

Reference: 8 synthesised shop sentences (4 Hindi, 4 Bengali) exported from the Colab notebook (environment: Python 3.13, numpy 2.4.6, scipy 1.16.3, librosa 0.11.0, onnxruntime 1.32.0, Linux).

| Measure | Result (Python, onnxruntime 1.30.0, this laptop) |
|---|---|
| Feature shape | 8/8 |
| Feature numbers (our front end vs reference) | 8/8 within 1e-5; max abs difference 7.4e-6 to 1.0e-5 |
| Greedy CTC on the reference logits | 8/8 frame ids, 8/8 transcripts |
| Model on the **reference features** | logits 8/8 within 1e-3; frame tokens 8/8; transcripts 8/8 |
| Model on **our features** (raw audio): logits | 0/8 within 1e-3; max abs difference per case 1.2 to 12.0 |
| Raw audio: frame-token agreement | 93.6 % to 100 % (all cases ≥ 90 %) |
| Raw audio: **exact transcripts (STRICT)** | **6/8: FAILS the original 8/8 acceptance** |
| Raw audio: normalised transcripts (NFC, spaces) | 6/8 (the differences are real letters, not spacing) |
| Browser runtime (ORT Web WASM) on the reference features | frame tokens 95–100 %, transcripts 2/8 exact (INT8 kernels round differently from native) |

How the two tests now stand:
- **The strict test is kept unchanged and fails, on purpose.** `STRICT: raw-audio transcripts 8/8 exact (original acceptance)` in `tests/speech/real/indic-frontend.real.test.ts` reports 6/8.
- **A separate test** asserts the reference-features stage (8/8 exact) and ≥ 90 % frame agreement on raw audio. It is an additional measurement, not a replacement.
- No reference data, tolerance or expected transcript was changed.

### The two mismatches

| Case | Reference transcript | Ours |
|---|---|---|
| synthetic-hi-07 (UPI_PENDING) | दो सौ रुपये का **उपी** भुगतान **अभी** नहीं मिला है या | दो सौ रुपये का **उप** भुगतान **अभ** नहीं मिला है या |
| synthetic-bn-07 (UPI_PENDING) | দুশো টাকা **ইপিআই** পেমেন্ট **কোনব** | দুশো টাকা **ইউপিআই** পেমেন্ট **কোন পাব** |

What changed, checked by putting both versions of each through the real review flow and the real Tara gateway (fictional shop, realistic clip length):

| Entity | hi-07 | bn-07 |
|---|---|---|
| Number / amount (₹200) | same; read back as ₹200 in both | same words "দুশো টাকা" |
| Product, customer | none spoken | none spoken |
| Negation ("नहीं") | same; flagged in both | — |
| Payment mode word (UPI) | different misspelling ("उपी" vs "उप"); **neither** is recognised as UPI | ours is the correct spelling, the reference's is not; no effect |
| Payment status, transaction direction | — | — |
| **Tara's outcome** | "not understood" for **both**; nothing previewed, nothing written | "not understood" for **both** (and Bengali cannot write) |

### Why exact parity was not reached

- I reran with Colab's exact library versions (numpy 2.4.6, scipy 1.16.3, librosa 0.11.0, onnxruntime 1.32.0) on this laptop.
- The notebook's **own** front-end code is still not bit-exact (max feature difference 8.3e-7), and it gets 6/8, failing a different pair (hi-07, hi-09).
- Our checker gets 5/8 with onnxruntime 1.32.0 and 6/8 with 1.30.0.
- So these synthetic clips sit on decision boundaries, where differences below one millionth in the features, or the runtime version, flip a letter. The remaining cause is the platform (Linux vs Windows math libraries and CPU paths).
- Nothing justified can close it. On real speech (FLEURS, below), WASM and native give the same WER.

## Speech-to-Tara integration and financial safety

The stages are kept separate. Each has its own test:

1. **Speech:** microphone → clip.
2. **Transcript:** the worker returns words. The audio is wiped.
3. **Review:** a single-use review that expires. Risks are listed, and loops, wrong scripts and implausible length force a correction.
4. **Gateway interpretation:** `TaraAssistant.heard()` → the same `TaraGateway.handle()` as typed text, with no classifier shortcut.
5. **Preview:** quantities, amounts, customer and payment mode as Tara understood them.
6. **Confirmation:** "Yes, save" on that preview, once.
7. **Ledger:** written only on step 6.

`tests/speech/financial-speech-safety.test.ts` (40 tests, fictional shop) covers:

- **Numbers:**
  - 15 vs 50 (digits, "pandrah"/"pachas" and Devanagari, flagged as confusable).
  - 50 vs 500, and 1 vs 100.
- **Weights:** decimal quantities (1.5 kg, 0.5 kg), and half and one-and-a-half kilos (aadha, dedh, डेढ़). All are exact grams.
- **Names:**
  - Similar customers: "Mohan" with two matches gets a question; Rakesh and Ramesh each bind to their own record.
  - Partial names are asked about.
  - Similar products: "Parle" and "Amul Butter" get a question about the variant.
- **Payment mode:**
  - With no mode said, Tara asks "Cash, UPI or udhaar?".
  - UPI said by the shopkeeper means Tara asks "did the money reach you?". `bankVerified: false` always, and "UPI pending" is never turned into a payment.
- **Transaction type:**
  - Sale vs repayment: money given back is never read as a sale.
  - Stock received is ADD_STOCK, selling is a sale.
  - Udhaar is a credit sale with nothing paid.
- **Negation:** "mat becho" is refused; "nahi diye" never becomes a payment.
- **Corrections:** the corrected number is what Tara uses, and the original stays in the review.
- **Confirmations:**
  - A repeated Yes writes nothing more.
  - A new recording voids the old preview.
  - No writes nothing.
  - One review cannot be submitted twice.
- **Several commands in one sentence:** one preview listing both lines; nothing dropped.
- **Unrelated talk:** gets no preview.
- **Rules still in force:**
  - Bengali writes are blocked.
  - A helper gets no cost data.
  - Hotwords stay off: the review never rewrites what was heard.

Every case checks the ledger event count is unchanged before Yes.

## True offline cold start (desktop Chrome)

`e2e/voice-coldstart.mjs` uses a persistent Chrome profile (like a phone's browser) and a fictional shop:

1. **Online:**
   - sign up, add an item, install the Hindi test pack (10.0 s), and **Check files**: "All files are correct.";
   - the service worker controls the page;
   - the ORT loader is in the offline cache, and the 15 MB `ort-wasm` copy is **not**.
2. **Everything off:**
   - the **whole browser closed**, the **shop server stopped**, and the browser's **HTTP caches deleted** (`Default/Cache`, `Code Cache`, `GPUCache`), so nothing can come from a warm cache;
   - the network is **off** from the first request.
3. **Offline use:**
   - the app opened, still signed in;
   - the microphone (Chrome's fake device playing a 13.4 s Hindi FLEURS sentence) produced Hindi text 2.9–4.0 s after Stop, including the cold model load;
   - the person corrected the words, Tara previewed, nothing was saved before Yes, and Yes saved once.
4. **Request check:** while offline, nothing failed except network-first page fetches answered from the cache, the pack index and sync. **No app or engine file failed, and the `ort-wasm` file was never requested.**
5. **Persistence:** the browser was closed and opened again, still offline. The sale is in History, the pack is still installed, and voice works again.
6. **Failure cases** (fresh phone, fictional shop "Failure Kirana" with Maggi, stock 100). The **full typed fallback** (below) ran after each of the seven: server unreachable, cut download, damaged model, engine file missing, delete (and again after reinstall), evicted storage, version mismatch.
   - **Server unreachable:** a clear message.
   - **Connection cut mid-download:** a clear message, then **Continue download** resumed from byte 16,777,216 (not 0); files correct.
   - **Damaged model file:** found by Check files; Delete + Install works.
   - **Missing engine file:** shown as Damaged, no microphone offered.
   - **Evicted storage:** shown as not installed, Install offered.
   - **Pack built for another ONNX Runtime version:** refused at load; recording stopped; clear message.

   **Full typed fallback** (`typedFallback` in `e2e/voice-coldstart.mjs`), measured on 2026-12-23. 7 checks in each state, all passed. The first four states below were added in the earlier pass (two consecutive runs); server unreachable, damaged model, evicted storage and version mismatch were changed from the quick check to this full check in the final validation pass, and passed on the final build:

   | Voice state | Microphone offered | Typed read: "how many packets of maggi are left" | Typed sale: "sold 4 packets of Maggi for cash" | Sales saved while the preview waits / after No | Maggi stock before → after | Requests off this shop's server | Requests to a model or speech service | Browser (cloud) recogniser started |
   |---|---|---|---|---|---|---|---|---|
   | Shop computer unreachable | not measured | "Maggi: 100 packet" | same | 0 / 0 | 100 → 100 | 0 | 0 | 0 |
   | Download cut (half downloaded) | no | "Maggi: 100 packet" | preview: 4 packets, ₹40, cash | 0 / 0 | 100 → 100 | 0 | 0 | 0 |
   | Engine file missing (pack Damaged) | no | "Maggi: 100 packet" | same | 0 / 0 | 100 → 100 | 0 | 0 | 0 |
   | Pack deleted | no | "Maggi: 100 packet" | same | 0 / 0 | 100 → 100 | 0 | 0 | 0 |
   | Pack reinstalled | yes | "Maggi: 100 packet" | same | 0 / 0 | 100 → 100 | 0 | 0 | 0 |
   | Damaged model file (before Delete) | not measured | "Maggi: 100 packet" | same | 0 / 0 | 100 → 100 | 0 | 0 | 0 |
   | Storage evicted | not measured (pack shown as not installed) | "Maggi: 100 packet" | same | 0 / 0 | 100 → 100 | 0 | 0 | 0 |
   | Pack for another runtime version | yes; recording stops at load | "Maggi: 100 packet" | same | 0 / 0 | 100 → 100 | 0 | 0 | 0 |

   How the last three columns are measured:
   - Every request the browser made during the check is recorded.
   - The test wraps the browser's own speech recogniser (`SpeechRecognition` / `webkitSpeechRecognition`), which in Chrome sends audio to a cloud service and which this headless Chrome provides, and counts any use. It is off in Tarazu unless a developer builds with `NEXT_PUBLIC_TARAZU_BROWSER_SPEECH=1` (demo only); this build did not.
   - The preview check reads the screen; the "saved" check counts sales in History; stock is read back through Tara from the ledger.

## Performance (desktop Chrome, NOT Android)

`e2e/voice-perf.mjs`, three rounds; each round loads Bengali, then switches to Hindi, through the app's Voice check page:

| What | Result |
|---|---|
| Model load including the per-file checksum (Hindi / Bengali) | 2.0–2.7 s / 2.9–3.6 s (was 8.6 / 9.5 s before this release's change) |
| Transcribing 5 s of test sound, 4 threads (cross-origin isolated) | 0.75–1.45 s; real-time factor 0.16–0.19 |
| Memory before any model | 10 MB |
| Memory with one model loaded | 517–520 MB total, 511 MB of it in the voice worker |
| Memory after the engine is released | 7–9 MB |
| Growth over 3 rounds with a language switch each | none (release: 9 → 7 → 7 MB; with model: 520 → 520 → 517 MB) |
| Longest main-thread task while the model works | 65–93 ms (the model runs in its worker) |
| Real Hindi speech, 13.4 s clip, Chrome: cold / warm, Stop to text | 2.9–4.0 s / about 2.4 s |
| Install of one pack from the local server | 9–10 s |
| FLEURS, 15 clips per language, WASM, 1 thread (Node) | Hindi p50 3.04 s / p95 6.70 s, Bengali p50 3.59 s / p95 6.67 s; median RTF 0.30–0.31 (latest run; the a53bf70 run gave 2.88 / 6.53 and 3.37 / 6.34 s) |

Only one large model is ever loaded (unit-tested; the switch rounds show no growth).

A low-end Android phone will be several times slower. 510 MB may be more than it can spare, in which case the app refuses with "not enough memory" (by its `deviceMemory` estimate) or the load fails with that message. **All of this is unmeasured on phones.**

### Accuracy on public speech (FLEURS, 15 dev clips per language, CC BY 4.0)

| | Hindi | Bengali |
|---|---|---|
| WER (WASM; native gives the same WER) | 11.14 % | 11.63 % |
| CER (WASM) | 4.08 % | 3.07 % |
| Clips refused as too quiet at their original level | 2/15 (the evaluation scales clips to a 0.5 peak) | 0/15 |

These are read news-style sentences, not shop commands, and too few to generalise from. The earlier Colab benchmark (30 clips each, recorded, not rerun) gave Hindi WER 6.052 % / CER 1.303 % and Bengali WER 7.285 % / CER 1.480 %.

## Language scope (frozen for this release)

| Language | Speech | Typed |
|---|---|---|
| Hindi | **offline, on the phone**: validated as above | yes |
| Bengali | **offline, on the phone**, read-only through the gateway (can ask, cannot write) | yes (asks only, as before) |
| English | not in this release | yes |
| Hinglish | not in this release | yes |

Possible later work, not part of this release:
- **English:** the recorded candidate, faster-whisper-base, runs on CTranslate2, which has no browser build. It would need either a browser-runnable English model (for example an ONNX CTC model) evaluated like Hindi, or a native Android app.
- **Hinglish:** earlier experiments stay experimental; nothing is offered.
- No new models were trained or downloaded for this release.

## Known limitations

- Shop-command accuracy, noise robustness and Android behaviour are **unmeasured**.
- Spoken numbers often come out as words. The read-back and preview are the safeguard, and the person must check them.
- Strict raw-audio parity is 6/8 on synthetic reference clips (explained above).
- `navigator.storage.persist()` was refused by headless Chrome. Whether Android Chrome keeps a 200 MB pack under storage pressure is untested. The app recovers by offering Install again.
- The low-memory refusal relies on `navigator.deviceMemory` (coarse, capped at 8 GB).
- At most 15 s per recording, and one model in memory at a time.
- The test that shows "not enough storage" in a real browser is missing (Chrome's quota can't be shrunk in a test); it is covered by unit tests.

## Test results for this release (2026-12-23, this laptop)

| Suite | Result |
|---|---|
| Typecheck | 0 errors |
| Unit + integration (`npx vitest run`) | 1276 passed, 0 failed, 21 skipped (before: 1232 passed, 19 skipped). New: 40 financial-safety tests and 4 pack-check tests. The 2 new skips are the real-weights parity tests, which run only with the model paths set. |
| Real weights: ORT Web in Node (`ort-web.real.test.ts`) | 4/4 passed (install, load, reference vectors, FLEURS) |
| Real weights: parity (`indic-frontend.real.test.ts`) | **STRICT failed (6/8, expected 8)**; features/decoder passed; reference-features stage passed |
| Browser: judge, journey, install, scan, insights, import, tara, offline-assets, peer, harness, api-contract (33), https-check | all passed |
| Browser: voice (with idle release) | passed; idle release 524 MB to 8 MB |
| Browser: voice cold start + failure cases (full typed fallback in all 7 failure cases, 8 states) | passed (final validation, 2026-12-23) |
| UI audit (390 px, en/hi/bn) | 60 notes, all "untranslated" shop/customer/product names, typed examples, a device name or a masked email (data, not app text); no overflow or small targets |
| Voice card and Voice check layout (390 px, en/hi/bn) | no overflow; every button and link at least 48 px |
| Python front-end test, A1 parity (V1 1176, V2 720) | passed |

## Reproducible test procedure

```
npm run build
npx vitest run                                   # full unit suite
npx vitest run tests/speech                      # speech, financial safety, packs, host
set VOICE_PACKS=<test-packs> & set VOICE_WAV=<16 kHz Hindi WAV>
node e2e/voice.mjs                               # real Chrome, offline, review -> preview -> Yes   (VOICE_IDLE_CHECK=1 adds the idle-release check)
node e2e/voice-coldstart.mjs                     # true offline cold start + failure cases
node e2e/voice-perf.mjs                          # load / speed / memory / switching
:: real weights (outside Git):
set B3_PARITY_DIR=<parity dir> & set B3_PARITY_MODELS=<dir with hi.onnx, bn.onnx> & set B3_PYTHON=<venv python>
npx vitest run tests/speech/real/indic-frontend.real.test.ts      # STRICT is expected to FAIL (6/8)
set B3_VOICE_PACKS=<test-packs> & set B3_PARITY_RAW=<raw vectors> & set B3_FLEURS=<fleurs dir>
npx vitest run tests/speech/real/ort-web.real.test.ts
```
