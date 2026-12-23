# B3.6 — B1/B2 integration contract and frontend handover

## Contract
1. Text from speech is **untrusted input**, identical to typed text, with extra risk flags.
2. `SpeechCommandFlow.review(transcript)` → `{reviewId, heard, risks[], readback{amountsPaise, quantities}}`. Risk codes: `very_short, amount_heard, quantity_heard, negation_heard, confusable_number, payment_word_heard, upi_not_bank_verified, bengali_commands_not_ready`.
3. The UI must show `heard` as editable text and the readback, and the person must press confirm to call `submit(reviewId, text)`. A review id is single-use, expires (default 5 min) and is required (`review_required / review_used / review_expired / text_invalid`).
4. `submit` calls only `TaraGateway.handle(text)`. No classifier intent is passed: the unapproved B1 classifier is not integrated. Result adds `source:"speech"`, `transcriptEdited`, `bankVerified:false`, `requiresPreviewAndConfirmation`.
5. A proposal then goes through the existing `TaraGateway.run` preview (previewHash, idempotency key) and explicit confirmation. Permissions (helper vs owner, no cost data to helper), entity resolution, negation/ambiguity handling and the cash/UPI/udhaar rules are enforced by the gateway, not re-implemented.
6. UPI is always `shopkeeper_attested`, never bank-verified.
7. **Bengali:** transcription may work, command processing is not production-ready; a Bengali `proposal` is withheld (`status:"not_ready"`). Do not present Bengali voice commands as supported.

## Frontend handover (no UI was changed)
- Replace the Web Speech path in `shared/ai/voice/voice.ts` consumers with: PushToTalk button (hold to talk, ≥48 px, icon+label) → engine → review screen (big editable text, readback via Listen, green yes / red no) → existing Tara preview.
- Show language-pack state from `engine.availability(lang)` and let the owner install/delete packs with sizes from `plan()`; show "download interrupted — resume".
- Map `SpeechError.code` to `useT()` strings (en/hi/bn): permission_denied, low_memory, storage_full, audio_silent, audio_clipped, audio_too_short, timeout, model_missing, etc.
- Label every transcript "heard by the phone — check it".
