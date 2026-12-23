# Offline voice on Android phones: test checklist

**Status:** offline voice has been tested only in desktop Chrome on a Windows laptop (see `docs/OFFLINE_VOICE_RELEASE_REPORT.md`).
**Every test below is PENDING: no Android phone has run it yet.** Fill in the result columns on real phones; do not copy desktop numbers into them.

## What you need

- **Phones:**
  - a low-end Android phone (2–3 GB RAM, Android 9 or later, Chrome);
  - a mid-range Android phone (4–6 GB RAM, Chrome).
  - Note each phone's exact model and Android version.
- **The shop computer:**
  - set up with `start-shop.cmd`, or the steps in [setup-windows.md](setup-windows.md);
  - voice packs in `data\speech-packs` (see "Packs for testing" below).
- **The phones:**
  - on the shop computer's Wi-Fi or Windows Mobile Hotspot;
  - with the shop CA certificate installed (`https://<computer>:3443/ca.crt`: Settings → Security → Install certificate → CA certificate).
  - **Voice needs the https address.** On plain http, Chrome blocks the microphone, the app's private storage and the fast hash used to check packs.
- **Test material:**
  - a fictional shop (for example "Test Kirana"), never a real customer's data;
  - set up for test 5 and test 8 with these items: Parle-G (Hindi name "पारले जी", ₹10), Tata Salt, Sugar (Hindi name "चीनी", per kg), and a customer named Ramesh;
  - spoken test sentences from the team, never recordings of real customers.

### Packs for testing

The app installs only packs whose licence was reviewed (see `docs/VOICE_MODEL_LICENCE_AUDIT.md`). Until a person has done that review, phone tests need packs built for testing:

```
node tools\asr\build-speech-pack.mjs --lang hi --model <indicconformer_hi_int8.onnx> --vocab <hi\vocab.json> --out data\speech-packs ^
     --expect-sha256 9ed9e7b0c0176dcb80401a89718add429093bdc44c36b2ecd3755c27dc92268a ^
     --license-reviewed-by "TEST ONLY - device test, not a licence review"
```

Do the same for `bn` with `--expect-sha256 b729c25426291a477dd4dac13a0c4628f19b76519b1b22607c407eca13b64179`. Never give such packs to a real shop.

## The Voice check page

On each phone, open **More → Phones → Voice → Voice check** (`/voice-check`).

1. Note the facts shown: browser, system, memory, space, whether several cores are used, microphone permission, and whether the app is saved for offline use.
2. Press **Check files and speed**. The page checks every file of each installed pack, loads each model and transcribes a **made-up test sound** three times. It never uses the microphone. Note the load time, the three run times and the speed factor (below 1 means faster than speaking).
3. Press **Save report**. The JSON file contains only technical facts: no shop name, customers, sales, audio or words heard. Attach it to the results table below.

## Tests

For each phone, write PASS / FAIL and the numbers. Put the report file name in the notes.

| # | Test | Steps | Expected | Low-end | Mid-range | Notes |
|---|---|---|---|---|---|---|
| 1 | Install a pack | Phones → Voice → Hindi → Install | The size is shown first; progress; "On this phone"; Check files says "All files are correct." Note the install time. | PENDING | PENDING | |
| 2 | Interrupted install | During the download turn Wi-Fi off; then on again; press Continue download | "The download stopped…"; Continue resumes (not from 0); files correct | PENDING | PENDING | |
| 3 | Storage shortage | Fill the phone until the Voice card says "Needs … MB free" | Install is refused **before** downloading, with the sizes | PENDING | PENDING | |
| 4 | Voice check page | as above | Report saved; numbers noted | PENDING | PENDING | |
| 5 | Airplane mode | Airplane mode ON (Wi-Fi off); open the app; Tara → microphone; say "पंद्रह पारले जी बेचो नकद"; Stop | The words appear in the box, are read back, and Tara previews **15 packets**; nothing saved before Yes; Yes saves once | PENDING | PENDING | |
| 6 | Browser restart offline | Still offline: swipe Chrome away, reopen the app, repeat test 5 | Works; no download; Voice still shows "On this phone" | PENDING | PENDING | |
| 7 | Phone restart offline | Restart the phone, stay offline, repeat test 5 | Works; the earlier sale is still in History | PENDING | PENDING | |
| 8 | Shop background noise | Real shop (or a recording of one) at normal volume, phone at arm's length; 10 commands from the list below | Count words right / wrong; **no wrong number may reach a save without the person seeing it** | PENDING | PENDING | |
| 9 | Microphone permission denied | Chrome site settings → Microphone → Block; press the microphone | "The microphone is not allowed…"; typing still works | PENDING | PENDING | |
| 10 | Repeated commands | 20 commands in a row without leaving Tara | Each works; note whether it slows down; no crash; note the phone's temperature | PENDING | PENDING | |
| 11 | Switching language packs | Install Bengali too; switch Hindi ↔ Bengali 5 times in Tara | Only one model loaded at a time; Bengali can ask but not save | PENDING | PENDING | |
| 12 | Memory release | Use voice once and note how long Stop → words takes; stay in the app 4 minutes without voice; use voice again | The second use takes about as long as the very first (the model was released and loaded again); no error. (Voice check cannot show this: it loads the model itself.) For exact memory, use Chrome remote debugging (chrome://inspect) → Memory | PENDING | PENDING | |
| 13 | Background | Start recording, press Home | Recording stops; nothing is sent; on return Tara shows "Stopped" | PENDING | PENDING | |
| 14 | Damaged pack | (developer) only if a broken pack can be made on the phone: Check files | "Some files are damaged…"; Delete + Install works | PENDING | PENDING | |
| 15 | Low memory | Low-end phone with many apps open; press the microphone | Either it works, or a clear "not enough memory" message; never a silent failure | PENDING | PENDING | |

Spoken commands for test 8 (fictional shop with Parle-G, Tata Salt, Sugar, customer Ramesh):
- पंद्रह पारले जी बेचो नकद
- पचास पारले जी बेचो नकद
- डेढ़ किलो चीनी बेचो नकद
- रमेश को दो पारले जी उधार
- रमेश ने पाँच सौ रुपये दिए नकद
- दो पारले जी बेचो यूपीआई
- दो पारले जी मत बेचो
- रमेश का कितना बाकी है
- आज की बिक्री कितनी हुई
- बीस पारले जी स्टॉक में आए

For each: note what the box showed, whether you had to correct it, and what Tara previewed. **A preview showing a different number, product, customer or payment mode than you said is a FAIL, even if you caught it.** Record it so it can be fixed.

## What to send back

The JSON reports from the Voice check, this table filled in, and the phone models. Do not send recordings of customers.
