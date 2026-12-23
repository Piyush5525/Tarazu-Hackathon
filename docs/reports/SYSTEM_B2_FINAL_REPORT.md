# System B2: offline multilingual entity extraction and backend integration

Branch `system-ac/stabilization`. No ML training happened. No frontend presentation file was changed. The failed B2.1 Colab model (micro F1 49.90 %, complete-command 14.47 %) is **not integrated**; B2 is a deterministic hybrid in TypeScript.

Every sentence in the tests is a **synthetic** case written for the tests. None is a recording of a real user. The metrics below say how the code behaves on those cases and nothing about real speech or typing.

## 1. Architecture

```
sentence ──► B1.1 safety verdict (independent, final on refuse/hard clarify)
         ──► B2 bind: spans, numbers, money, units, customer, product, dates, payment mode
         ──► safety verdict AGAIN with the verified entities (ids, base-unit quantity, paise, payment status)
         ──► proposal + safety proof ──► TaraIntents(requireSafetyProof) ──► TaraCommands ──► ledger
                                          role · entity check · preview · confirmation hash · idempotency
```

`shared/ai/tara/b2/`: `contract.ts` (versioned types, `tarazu.b2/1`), `numbers.ts`, `payment.ts`, `entities.ts`, `dates.ts`, `bind.ts`, `clarify.ts`, `session.ts`, `gateway.ts`.
B2 can only make a request stricter. It never sees a refusal as something to fix, and the command layer refuses a write that has no proof (`safety_required`). The proof is a hash over the intent and slots with a per-process random nonce, so a request edited after the check is refused.

## 2. Numbers, money, units (B2.2)

Supported: ASCII, Devanagari and Bengali digits; English, Hindi (Devanagari) and Roman Hindi number words to 100 and above; hundred / sau, thousand / hazaar, lakh, crore; decimals (up to 3 places); `1,25,000` and `1,250,000` grouping (bad grouping is rejected); unicode and mixed fractions; aadha, dedh, dhai (also adhai), sawa, paune, sade, pauna. `do`, `saath` and similar words are numbers only when a unit, currency or multiplier follows; "bhej do" is a verb.
Currency: `₹500`, `Rs 500`, `Rs. 500`, `INR 500`, `500 rupees`, `500 rupaye`, `पाँच सौ रुपये`, `₹20.50`, `20 rupaye 50 paise`. Money is integer paise (1 paisa to ₹10,00,00,000), never a float. The original text and the normalised value are kept apart (`span.text` vs `paise` / `milli`).
Roles: unspecified, unit price, total, received, outstanding, refund, discount. An unspecified amount on a sale is never assumed to be the total: "5 packet Maggi ₹100 mein de do" asks (`ambiguous_amount`). A stated total or unit price that differs from the shop's rate gives `price_mismatch`. Under ₹1 gives `amount_unit_suspicious`. Refund and discount are `unsupported_command`.
Units: piece, packet, box, dozen, kg, g, litre, ml. Weight converts only to weight, volume to volume. A packet is never turned into kg, and a packet never into pieces, without a verified pack size passed in (`VerifiedPack[]`); the ledger has no such field today, so the answer is a question. A dozen is 12 of the product's own unit. Fractions are refused for counted items and below one gram/ml. Failures are structured (`dimension_mismatch`, `unit_label_mismatch`, `unverified_pack_conversion`, `fraction_not_allowed`, `quantity_out_of_range`).

## 3. Entity resolution (B2.3)

Products, in order: local id, barcode (GTIN check digit via System C parsers), exact shop alias, exact normalised local name, public catalogue suggestion, fuzzy candidates. Shop data beats the public catalogue. A public hit carries `needsLocalProduct` and can never be bound. Fuzzy never selects; Maggi 70g vs 140g is asked.
Customers: local records only. `Ram` is not `Rama`, `Rahul Sharma` is not `Rahul Verma`, two customers with one full name need an explicit choice, a name in another script is a candidate and never bound, and a name not in the book is never invented. A helper only sees what its own projection holds.
Dates use an injected `today` and timezone. `kal` is decided by tense and otherwise asked. Expiry keeps precision (day / month / year / unknown / conflicting), two-digit years are ambiguous (A3 `TWO_DIGIT_YEAR_AMBIGUOUS`), and two different expiry dates conflict. Batch ids stay whole (`LOT-A12`, `PQ-19`, `B27-01`). Retail barcode digits are never dates; only GS1 AIs give batch or expiry, through System C's parser.

## 4. Binding, payment modes and conversation state (B2.4)

Quantities bind to items only when counts match, one style holds, the gap is at most three words and no entity stands between; otherwise `association_unclear`. A leftover number with no unit beside bound quantities is asked about ("2 kg basmati rice and 3").
**Payment modes** are exactly three: cash (cash, nakad, नकद), UPI (UPI, Google Pay, PhonePe, Paytm, BHIM, all normalised to UPI) and udhaar (credit, udhar, udhaar, उधार, उधारी, khata). Card, netbanking, NEFT, wallet and cheque are `payment_mode_unsupported` and are not offered.
- Cash records the amount received and reduces stock.
- UPI reduces stock after confirmation and records the method with a source (`shopkeeper_attested`, `customer_screen_seen`, `app_notification_seen`, `bank_statement`). A link, QR, "bhej diya" or "pending" is never paid; "failed" or "nahi aaya" is never paid. The attestation is the shopkeeper's word, not a bank check, and the preview warns `UPI_NOT_BANK_VERIFIED`. The owner can later write `PAY_RECONCILE` (matched / failed). A failed one is flagged, and corrected with the existing `REVERSAL`.
- Udhaar needs a verified customer, reduces stock and raises the balance.
- A repayment by cash or UPI lowers the balance only: no sale, no stock movement.
- A paid sale or any repayment with no mode is a question. Split payments keep the existing accounting. Old events have no `pay` and are counted as "unlabelled" in `paymentSummary`; nothing was migrated.
Conversation state (`DraftStore`) is keyed by shop, device and person, holds only what was understood, and expires (default 5 min, injected clock). Every utterance goes through the safety layer first. A bare haan / yes / kar do is never authorisation; confirmation is the preview hash on the exact current preview.
Clarifications are data: a code, params and `en` / `hi` / `hing` text. No presentation is decided here.

## 5. Safety enforcement (B2.5) and bypass fix

| Entry point | Before | Now |
|---|---|---|
| `bridge.ts proposalFromText` | rules parser decided; **bypassed B1.1** | safety verdict decides; the parser only reports `parsed`; proof attached |
| `guarded.ts` | proof absent | proof attached |
| `TaraIntents` | no proof needed | `requireSafetyProof`: unproven writes refused `safety_required` |
| `/api/tara` (server) | parse only, no check | `textVerdict` first; refused or blocked text returns `unknown` |
| `TaraGateway` | n/a | the one shared door |
| `TaraLocal.tsx` | rules parse, then `ShopCommands` preview and confirm | **unchanged (presentation file)**; see limitations |

A static test pins who may construct `TaraIntents` and `TaraCommands` and who may issue a proof.
Test expectations that had to change because of the mandatory payment-mode rule, disclosed here: `b11-safety` payment sentences now state cash; `tara-intents` sale and payment sentences state cash; the parser-recovery "known gaps" block changed because the safety layer now prepares `put 1 kg rice on Suresh's account` and `restocked 10 kg rice` (both fully verified) where the old parser returned unknown; `COMMANDS.length` is 19 (`payment.reconcile`).

## 6. TypeScript API

```ts
const g = new TaraGateway({ sink, shopId, deviceId, actorId, now, tzOffsetMin, catalogue?, packs?, drafts?, draftTtlMs? });
const r = await g.handle("Suresh ko 2 kilo chawal udhaar do", { classifierIntent? }); // B2Result, never writes
// r.status: "proposal" | "read" | "clarify" | "refused"
const pre = await g.run(r.proposal, { idempotencyKey });                                // needs_confirmation + previewHash
const done = await g.run(r.proposal, { idempotencyKey, confirmation: { previewHash } }); // done | already_done | refused
```
Types in `b2/contract.ts`: `Span` (Unicode code-point offsets), `NumberEntity`, `MoneyEntity`, `QuantityEntity`, `ProductMention` / `CustomerMention` with candidates, `Association`, `ValidationError`, `Clarification`, `PendingDraft`, `TransactionProposal`, `B2Result`. `resolution` is one of exact / deterministic / ambiguous / unresolved. No confidence number exists anywhere.
Ledger side: `PayInfo`, `PAY_RECONCILE`, `ShopCommands.reconcilePayment`, command `payment.reconcile` (owner only), `paymentSummary`, `upiReconciliation`.

## 7. Frontend handover (nothing was changed)

Show `clarification.question[lang]` and `options`; send the chosen option id back as the next utterance. Show the preview and `UPI_NOT_BANK_VERIFIED`. Send `previewHash` only from the person's tap. `TaraLocal.tsx` should call `TaraGateway.handle` instead of `parseRules`. Old servers reject events with the new `pay` field; update the server before the phones.

## 8. Tests and measured results

`npx tsc --noEmit` clean. `npx vitest run`: **866 passed, 1 skipped (the opt-in benchmark)**; 42 files. The earlier 655 all still pass, with the assertion changes in section 5. New: `tests/b2/numbers` (154), `gateway` (27: all three modes, repayment, UPI reconcile, duplicates, idempotency conflict, confirmation specific to the draft, helper limits, scoped state, network primitives removed), `entities` (23, including the ten B2.1 probes and contrast pairs), `entrypoints` (7, with a property test of 800 random word salads), `metrics`. A1 parity: V1 `1176` and V2 `720` pass.

Metrics on the 336-case synthetic template set (`docs/reports/b2-metrics.json`): span precision / recall / F1 1.00 / 1.00 / 1.00; candidate recall 1.00; wrong auto-resolutions 0 of 672 plus 0 of 6 adversarial names; silently assumed amounts 0; money normalisation 20 of 20; unit conversion 12 of 12 and 4 of 4 incompatible refused; complete-command rate 1.00 on that set. **These are perfect because I wrote both the templates and the parser; they are a regression guard, not an accuracy claim.** The independent evidence is the contrast and adversarial tests, and the ten failed-model probes. The numeric property tests run 10,000 generated cases.

Performance, desktop only (`docs/reports/b2-measurements.json`, one Windows laptop, Node 24). No phone number exists.

| products | index build | heap | entity lookup p50 / p95 | bind p50 | safety verdict p50 / p95 |
|---|---|---|---|---|---|
| 100 | 6 ms | 3 MB | 0.08 / 0.11 ms | 0.11 ms | 0.45 / 0.92 ms |
| 1,000 | 31 ms | 6 MB | 0.07 / 0.17 ms | 0.21 ms | 1.6 / 2.9 ms |
| 5,000 | 166 ms | 11 MB | 0.07 / 0.14 ms | 0.15 ms | 2.9 / 5.5 ms |
| 20,305 (all distinct names in the 22,008-row catalogue) | 588 ms | 35 MB | 0.11 / 0.25 ms | 0.14 ms | 10.1 / 15.7 ms |

Public catalogue suggest p50 0.011 ms. The index is cached per projection, so the build cost recurs whenever a new projection object is made. Bundle (esbuild, minified): gateway + safety + guarded = 658 KB, **157 KB gzip**, 131 KB brotli; zod is 454 KB of that and is already in the app; B2 modules alone are 74 KB minified.

Offline evidence: all B2 code is plain TypeScript; the gateway test runs with `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource` replaced by throwing stubs; a static test finds no network primitive in `shared/ai/tara/`; the model is not used.

## 9. Limitations

- The ledger has no customer alias field and no verified pack conversion field, so nicknames and packet-to-kg need a person.
- Index rebuild on a 20k-product shop was 0.6 s on a laptop and will be slower on a phone; measure it.
- A UPI "received" is the shopkeeper's statement. Bank checking happens only through the owner's later `PAY_RECONCILE`. A failed UPI found later is corrected with `REVERSAL`, with no automatic accounting.
- `IdbCatalogue` has no `suggest`; only `MemoryCatalogue` does.
- `TaraLocal.tsx` still uses `parseRules` and previews through `ShopCommands`; it is still confirmed by a person, but it does not use the gateway until the frontend is wired.
- Hindi number words are tabled to 100, Bengali number words are not; digits in Bengali are.
- Vocabulary is what I wrote. Words nobody thought of fall to a question, not to a guess, but the question rate on real speech is unknown.
- Ten safety tests were adjusted for the payment-mode rule (section 5).

## 10. Manual work for you

Run the app on the real phones and time `handle` at your real product count; say each of the ten probe sentences and the udhaar / UPI / cash flows aloud and in typing; check Hindi and Bengali reading of every clarification; record real (consented) sentences to build an independent test set before any further model work; wire `TaraLocal.tsx` to the gateway.

## 11. More ML training and B3

More training is **not** justified yet: the deterministic layer meets the targets on its own tests and the failed model did not. Collect real sentences first; train only if the real clarification rate is high. B3 speech can feed text into `TaraGateway.handle` unchanged, since speech errors will arrive as ordinary clarifications. It needs an offline recogniser and the real-sentence set above.
