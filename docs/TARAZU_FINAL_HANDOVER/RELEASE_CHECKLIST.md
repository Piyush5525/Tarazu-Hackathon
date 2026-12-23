# Release checklist

> **Before integration.** This folder describes `system-ac/stabilization` before it was joined with the redesigned `main` on 2026-12-23. For what is on `main` now (screens, test results, open items) read [../FINAL_INTEGRATION_REPORT.md](../FINAL_INTEGRATION_REPORT.md).

## Safe to integrate now

- [ ] TaraGateway for typed Tara commands, with preview and confirmation (FRONTEND_INTEGRATION_GUIDE §1–2, §6).
- [ ] `tarazu.tx/1` transaction summary shown on the preview screen.
- [ ] Manual fallback buttons from Tara clarifications and refusals.
- [ ] `paymentSummary` and `upiReconciliation` on the owner screens.
- [ ] Sync status, conflicts, backup and restore (already partly on screen).

## Suitable for experimental use only

- [ ] `ShopCommands` batches, FEFO and write-offs on the sale and stock screens (tested; screens not wired).
- [ ] LiveSystemA forecasts and reorder in a Web Worker, with `DataQuality` labels.
- [ ] Desktop speech through the local worker. It needs a licence-reviewed pack, so it is not available today.
- [ ] Optional Ollama parse mode.

## Production release blockers

- [ ] **F1.** Replace `TaraLocal.tsx` `parseRules`/`resolve` with TaraGateway. Today assistant suggestions skip the independent safety layer.
- [ ] **F6.** Add the CASH / UPI / UDHAAR choice to the manual sale sheet; UPI only when the money has arrived (FRONTEND_INTEGRATION_GUIDE F6).
- [ ] **F2.** Keep the browser recogniser disabled: `NEXT_PUBLIC_TARAZU_BROWSER_SPEECH` unset. Any voice input must go through `SpeechCommandFlow` review; never auto-submit.
- [ ] Speech packs:
  - licence review of the IndicConformer conversion, the AI4Bharat upstream and the Whisper training data, by a person;
  - real-model logits parity (`parity_check.py --models`) at 8/8.
- [ ] Bengali writes stay disabled until a separate validated phase.
- [ ] Show the ODbL catalogue attribution in the UI.
- [ ] Update the server before the phones; check `sync.rejected` is 0 afterwards.

## Manual Android and two-device tests (not done here)

- [ ] Two phones offline:
  - sell the same item on both;
  - reconnect;
  - check conflicts appear side by side and only the owner resolves them.
- [ ] Airplane mode for a whole shop day, then sync.
- [ ] Camera scanning on a low-end phone, with real packaging photos and a real FNC1 DataMatrix.
- [ ] Storage full, app killed mid-save, restore from backup on a new phone.
- [ ] Hindi and Bengali TTS voices: are they present and local (`localService`)? Without one, the Listen button stays silent.
- [ ] Speech: latency, RAM, battery and heat (`B3_7_DEVICE_HARNESS_AND_CHECKLIST.md`), if a native runtime is built.

## Licence-dependent

- [ ] IndicConformer hi/bn (OPEN), faster-whisper-base training data (OPEN), Hinglish models (OPEN, excluded).
- [ ] CoSHE-500 evaluation data is non-commercial: never use it for training or commercial claims.
- [ ] Kaggle SmartMart (A1 training) is MIT and practice data only. Do not claim real-shop accuracy.

## Future optional improvements

- A price-override field in the ledger, so that discounts can be recorded.
- Bengali compound numbers 21–99.
- Validated Bengali writes.
- Hotword biasing, only with a new validated config.
- A native Android speech runtime.
