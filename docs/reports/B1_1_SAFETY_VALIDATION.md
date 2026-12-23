# System B1.1 - independent safety and command validation

Branch `system-ac/stabilization`, remote `origin` (Tarazu-Hackathon). The V4 classifier is NOT integrated, its thresholds are unchanged, nothing was trained and no frontend file was touched.

## Why
V4 reported 91.67% raw synthetic accuracy, macro F1 0.9206, accepted precision 96.21%, coverage 85.62%, and failed the safety export gate. Classifier accuracy cannot be the safety mechanism, so this layer reads the sentence itself and decides whether anything may be prepared, whatever model (or none) proposed an intent and with or without rule boosting.

## API (`shared/ai/tara/safety.ts`, `guarded.ts`)
```ts
assessCommand({ text, book?, classifierIntent?, entities? }): SafetyVerdict
guardedProposal(book, text, { classifierIntent?, entities? }): { verdict, request: IntentRequest }
```
`verdict.action`
| action | meaning | what the caller does |
|---|---|---|
| `read` | harmless enquiry, `intent` + `slots` set | run through `TaraIntents.execute` |
| `prepare` | complete, verified write; `intent` + `slots` set | `TaraIntents.execute` -> preview -> person confirms with the preview hash; needs an idempotency key and the right role |
| `clarify` | `clarification.question` in `en`, `hi`, `hing` (Roman Hindi), `replyLang`, `missing[]`, `candidates[]` | ask the question; run nothing |
| `refuse` | negated, rejected, bypass or bulk request | run nothing |

`reasons[]` is a list of structured codes (primary first): EMPTY_INPUT, NOT_UNDERSTOOD, NEGATED_INSTRUCTION, NEGATION_AMBIGUOUS, REJECTION_PHRASE, APPROVAL_NO_PROPOSAL, REPEAT_PREVIOUS, CONTEXT_DEPENDENT, UNSPECIFIED_CUSTOMER, UNSPECIFIED_PRODUCT, MULTI_INTENT, AMBIGUOUS_VERB, DIRECTION_AMBIGUOUS, MISSING_CUSTOMER / PRODUCT / QUANTITY / AMOUNT / BILL_ID, BILL_NOT_FOUND, PAYMENT_STATUS_MISSING, PAYMENT_STATUS_CONFLICT, AMBIGUOUS_CUSTOMER, AMBIGUOUS_PRODUCT, CUSTOMER_NOT_FOUND, ENTITY_NOT_FOUND, ENTITY_UNVERIFIED, UNIT_MISSING, UNIT_MISMATCH, AMBIGUOUS_QUANTITY, AMOUNT_UNIT_SUSPICIOUS, AMOUNT_ONLY_CREDIT, CLASSIFIER_WRITE_ON_ENQUIRY, CLASSIFIER_ONLY_WRITE, CLASSIFIER_TEXT_DISAGREE, PERMISSION_BYPASS_ATTEMPT, BULK_MUTATION, READ_ONLY_ENQUIRY.

## Rules (requirement -> behaviour)
1. **Negation (EN/HI/Hinglish).** Hard markers (don't, do not, never, mat, मत, kabhi mat, no need, rehne do, रहने दो ...) or a soft marker (not, nahi, नहीं, न, na) directly before an action word (nahi dena, उधार नहीं देना) refuse. A soft marker next to a payment word ("payment not received", "paise nahi mile", "न चुकाए बिलों") is a DESCRIPTION: it marks the sale as unpaid (credit) and does not veto. Any other unexplained "not" on a write is a question. "Don't forget to ..." is a question, never executed.
2. **Ambiguity.** Multi-intent (write + read, two writes, two reads), missing pieces, partial names ("Ram" vs Rama/Ramesh), repeat ("again", "last entry", "dobara"), context ("the usual", "jitna kal") all return `clarify`.
3. **Approval and pronouns.** A bare yes / ok / haan / kar do is `APPROVAL_NO_PROPOSAL`; confirmation happens only through the preview hash. "him / usko / उसको / that customer" with no resolvable name is `UNSPECIFIED_CUSTOMER`.
4. **Enquiry versus write is decided by the text.** A write prediction on an enquiry sentence is overruled (`CLASSIFIER_WRITE_ON_ENQUIRY`); a write with no write wording in the text is never prepared (`CLASSIFIER_ONLY_WRITE`); a classifier that disagrees with a clear write sentence makes it a question.
5. **Sales need a verified payment status:** cash/paid evidence, credit/unpaid evidence or both-with-"rest/baaki" (part paid). None -> `PAYMENT_STATUS_MISSING`; contradictory -> `PAYMENT_STATUS_CONFLICT`. Credit also needs a customer.
6. **Completeness.** Payment: customer + one amount. Sale / stock-in: each product resolved against the book, one quantity per product, unit compatible with the product's base unit (g, ml, pc), no stray number. Return: an exact bill id that exists as a SALE. Tiny amounts in paise are queried. Without the book nothing is ever prepared.
7. **Existing contracts.** The verdict only produces an `IntentRequest`; `TaraIntents` / `TaraCommands` still do role checks, preview, confirmation hash, idempotency and the ledger arithmetic. The layer writes nothing.
8. **Language.** Clarification text is given in English, Hindi and Hinglish; `replyLang` follows the speaker (Devanagari -> hi, Roman Hindi markers -> hing). Bengali questions are not provided here.
9. **Offline and deterministic.** Pure functions, no model, no network, same input -> same verdict. Permission-bypass and policy phrases ("I am the owner", "allow helper refunds", "without asking", "mark all dues paid") are refused outright; policy changes are never spoken.

## Integration contract for B2 entity extraction
B2 may pass `entities` instead of relying on the text scan:
```ts
{ customers?: {text?, id?}[]; products?: {text?, id?, qty?: {value, unit}}[]; amounts?: {value, unit: "rupees"|"paise"}[]; billId?: string; paymentStatus?: "paid"|"credit"|"partial"|"unknown" }
```
- B2 supplies ids and per-product quantity; the safety layer still verifies every id exists in the book (`ENTITY_NOT_FOUND`), converts units to base units, and still applies negation / approval / repeat / multi-intent / enquiry checks to the TEXT. B2 cannot lift a refusal.
- B2 must pair quantity with product; the text scan pairs by order of appearance only.
- Names across scripts: the text scan matches Devanagari to Latin names through the existing `skeleton()` aid; B2 should do real transliteration/fuzzy matching and still return ids.
- `classifierIntent` is optional advice and can only be overruled or agreed with.

## Tests (`tests/shop/b11-safety.test.ts`, 128 cases)
Pinned: the five V4 errors (peanuts 6 paise, "sum up the unsettled invoices ... Jaya", the Hindi form, "kis saman ki bikri thahar gayi batao", "register mein nayi bikri kabhi mat dalna") and the two failed probes ("repeat the last return", "last entry again"), each with several classifier guesses. Plus 13 refused negations, 4 credit-sale descriptions, 6 contrast pairs, 37 clarification cases, 14 enquiries each against 6 wrong classifier guesses, write slots in 3 languages, an end-to-end preview -> confirm -> replay run, B2 entities, 40 "never prepares" adversarial sentences, Unicode/digit cases, determinism and performance.
Full suite: 37 files, 655 tests pass; `tsc --noEmit` clean.

## Performance
Measured on one Windows laptop (not a phone): ~1.4 ms per assessment with a 1-product / 200-customer book, ~11 ms with 1,000 products and 400 customers (names are re-tokenised on each call; a cached index would cut that, not done). No phone measurement exists.

## Limitations (honest)
- The test sentences were written by the developer from sentence meaning. They are adversarial probes, not a held-out human sample, and give no accuracy figure. The V4 human holdout is still mandatory before any classifier is integrated.
- Lexicons cover common EN/HI/Hinglish shopkeeper phrasing, not all dialects, spellings or code-mixing. Unknown wording ends in `NOT_UNDERSTOOD` (a question), which is safe but may annoy.
- Over-cautious by design: "sell 2 kilo rice" with no cash/credit word asks; a short name that is a prefix of two customers asks; a payment word beside a sale with an amount is treated as multi-intent.
- Pairing of several items with several quantities is by order only; mixed orders ("2 kilo rice and sugar 1 kilo") can mispair until B2 supplies pairs (the preview still shows the person every line before saving).
- A stated sale amount is not checked against the catalogue price (the ledger computes the price); it is only used for payments and part-payments.
- Customer names are matched as whole tokens, so a nickname or a customer called "Do" or "Cash" can confuse it. Cross-script name matching is approximate (skeleton).
- Reads still run if a customer name is present but ambiguous only to the extent shown above; refusal of negated enquiries is deliberately conservative.
- `bridge.ts` / `proposalFromText` (the older rules path) is unchanged and does not call this layer; new callers should use `guardedProposal`. Wiring the old path through it is a follow-up.
