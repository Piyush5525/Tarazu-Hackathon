# B2.6 Financial Entity Binding and the Validated Transaction Contract

## 1. Amount roles

`numbers.ts` `analyseNumeric` gives each amount a role from the cue words within ±4 tokens. The roles are:

- `unit_price`
- `total`
- `received`
- `outstanding`
- `refund`
- `discount`
- `price_or_total` (a "for" or "mein" word with no other cue)
- `unspecified`
- `conflicting`

`bind.ts` then validates each amount against the shop's own catalogue. **All arithmetic is the ledger's own `lineTotal` = `mulDiv(qtyBase, ratePaise, rateBase)`. Integer paise, rounded half-up.**

| Said | Rule | Result |
|---|---|---|
| explicit total ("105 rupees total") | must equal the sum of every line's `lineTotal` | match → bound as `statedTotalPaise`; mismatch → `price_mismatch`; a line not priced → `ambiguous_amount` |
| "for 20 rupees" (`price_or_total`), one item with qty 1 | equals the rate → accepted | otherwise `price_mismatch` |
| `price_or_total`, any other sale | equals the computed total → accepted as the total | equals the per-unit price of a single line with qty > 1 → `ambiguous_amount` (each or total? a discount?); otherwise → `price_mismatch` |
| per-unit ("10 rupees each", "35 ke hisaab se", "46 per kg") | one line only; must equal the shop's rate on the same basis (per piece, or per 1000 g / 1000 ml) | match → `statedUnitPaise`; mismatch → `price_mismatch`; several lines → `ambiguous_amount` |
| received in a sale | `paidPaise` (a partial udhaar payment) | unchanged |
| a repayment that also names goods or quantities | — | `incompatible_entities` (an old-credit repayment is never a new sale, and the reverse) |
| a discount | — | not supported; never prepared (a15) |

**An explicit price is never silently replaced by the catalogue price.** The ledger's sale commands (`sale.cash`, `sale.credit`) have **no price-override field**. A sale is always charged at the shop's own rate. So a stated amount is accepted only when it equals what the ledger will charge. Any other value is asked.

Pack sizes are never assumed. A packet becomes grams only with a verified pack (`unverified_pack_conversion`).

Multi-product sales: an amount is checked against the **sum** of all lines (a08 accepted, a09 asked). A per-unit price is never spread across several products.

## 2. Payment modes

There are exactly three modes: CASH, UPI and UDHAAR (`split` = part paid, the rest udhaar).

- A UPI QR, "scan kar raha hai", "pending" or "failed" is **never** a receipt.
- A receipt counts only when the shopkeeper says so ("received", "aa gaye", "पैसे आ गए"). That is `upiSource: "shopkeeper_attested"`.
- An attestation is never bank verification. The contract has `bankVerified: false` as a literal type.
- An approval phrase ("yes do it", "haan kar do") with no proposal is `APPROVAL_NO_PROPOSAL`. It never authorises a new transaction.
- A UPI "yes" counts only for the exact draft it answered (`upiBind`, B3.4.6).

## 3. Validated transaction contract `tarazu.tx/1`

File: `shared/ai/tara/b2/transaction.ts`. Every `TransactionProposal` now carries `transaction?: ValidatedTransaction`. The field is **additive and optional**:

- `version` stays `tarazu.b2/1`;
- existing consumers that read `intent` and `slots` are unchanged;
- `safetyProof` is still computed from `intent` and `slots` only.

| Field | Meaning; unknown values are `null`, never guessed |
|---|---|
| `version` | `"tarazu.tx/1"` |
| `command`, `kind` | the intent; `write` / `read` / `cancel` |
| `direction` | `goods_out` (sale), `goods_in` (stock), `goods_back` (return), `money_in` (repayment), `none` |
| `customer` | `{id, name}` from the book, or null |
| `lines[]` | `productId`, `name`, `qtyBase`, `baseUnit`, `displayUnit`, `ratePaise`, `rateBase`, `lineTotalPaise` (ledger `lineTotal`), `unitPriceSource` (`catalogue` or `stated_and_matched`) |
| `totalPaise`, `totalSource` | the sum of the line totals for sales (`computed` or `stated_and_matched`); null and `not_applicable` otherwise |
| `paidPaise`, `outstandingPaise` | cash or UPI sale: total and 0. Udhaar: paid and total − paid. |
| `repaymentPaise` | repayment amount |
| `refundPaise` | always `null`. The ledger computes a return's refund from the original bill at preview time. |
| `stockCostPaise` | only a cost the person **said** for stock received. **The catalogue cost is never read, so a helper never receives cost data.** A test confirms this. |
| `paymentMode` | `cash` / `upi` / `udhaar` / `split` / null |
| `receiptStatus` | `cash_said_received`, `upi_said_received`, `part_paid_rest_udhaar`, `not_received_udhaar`, `not_applicable`, `unknown` |
| `confirmationSource` | `shopkeeper_said_cash`, `shopkeeper_attested`, `customer_screen_seen`, `app_notification_seen`, `bank_statement`, or null |
| `bankVerified` | always `false` |
| `proposedStockChanges[]` | `{productId, deltaBase}`: a sale is −qty; stock or a return is +qty |
| `proposedBalanceChange` | `{customerId, deltaPaise, beforePaise, disputed}`: udhaar is +outstanding, a repayment is −amount |
| `blocking[]` | for example `upi_receipt_unconfirmed`, `paid_exceeds_total`, `unknown_product`, `stated_total_mismatch` |
| `warnings[]` | for example `balance_disputed`, `refund_computed_by_ledger_at_preview` |
| `clarificationCodes[]` | empty on a proposal; clarifications keep their own `Clarification.code` |

The contract describes what will happen; it is not an instruction. The only path to a write is still:

1. `gateway.run(proposal)`, which returns the ledger preview with its `previewHash`;
2. an explicit confirmation carrying that hash and an idempotency key;
3. the ledger command, with its own role checks.

## 4. Clarification and recovery

- A missing slot keeps the verified fields in the draft and asks **one** question; the priority order is in `gateway.ask()`.
- Corrections can change:
  - customer, product or variant (option pick);
  - quantity ("no 3 packet", even while another question is open);
  - amount;
  - payment mode;
  - UPI status.
- A correction builds a new proposal with a new safety proof. The old preview hash no longer matches.
- A new command never inherits a draft:
  - a product mention while another question is open counts as a new command;
  - a sentence that is not an answer deletes the draft.
- Expired drafts give `stale_context`. Cancel deletes the draft.
- A Bengali reply also deletes the draft (B1.3).
- An ASR suggestion becomes a match only after a human selects it (`SpeechCommandFlow.select`, B3.4.6).

## 5. Contract for later ASR error recovery (B3.7.1 onward)

ASR output enters **only** through `SpeechCommandFlow.review → select → submit`, and then `TaraGateway.handle(text)`. A later recovery layer:

- may propose candidate texts or entity choices, but only from verified local aliases;
- must give the raw transcript and every suggestion separately (`raw`, `suggestions`);
- must send the text the person chose through `handle()` unchanged. It never builds `slots` or a `ValidatedTransaction` itself.

These stay invariant:

- a pathological transcript needs correction before it can prepare anything;
- a Bengali transcript cannot prepare a write;
- `bankVerified` is false;
- the preview and the confirmation stay mandatory.
