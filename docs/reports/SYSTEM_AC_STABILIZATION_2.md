# System A + C stabilization, round 2

Branch `system-ac/stabilization`, remote `origin` = Tarazu-Hackathon. The older repo is the remote `tarazu-backup` (nothing deleted there, nothing merged into main).

## 1. Idempotency
Every Tara write needs an `idempotencyKey`. The server fingerprints `{command, input}` (key order does not matter) and stamps it into each event it creates (`[tara:<fp>]`).
- Same key, same request: `already_done`. Nothing is written twice, on one phone or after a retry.
- Same key, different request: `refused idempotency_conflict`. Nothing is written.
- A return whose reversal exists but whose kept sale does not: `partial_transaction` (never silently completed).
- Two phones using one key: the server keeps the first event and quarantines the second ("operation already recorded"). `sync.status` warns `DUPLICATE_OPERATION_KEY`. The losing phone keeps its own rejected event locally (existing behaviour).
Tests: `tests/shop/idempotency.test.ts`.

## 2. Intent to command mapping (System B1, 18 intents)
| B1 intent | Command | Kind |
|---|---|---|
| ADD_STOCK | stock.receive | write |
| CREATE_SALE | sale.cash | write |
| CREDIT_SALE | sale.credit | write |
| RECORD_PAYMENT | payment.record | write |
| RETURN_SALE | sale.return (needs exact `saleEventId`) | write |
| GET_BALANCE | customer.balance | read |
| GET_STOCK | stock.report | read |
| GET_SALES | report.sales (default today) | read |
| GET_EXPIRY | alerts.expiry (refuses honestly when System A is not attached) | read |
| GET_REORDER | reorder.recommend | read |
| GET_PRODUCT_PERFORMANCE | product.performance (default last 30 days) | read |
| LOOKUP_PRODUCT | product.lookup | read |
| SEND_REMINDER | reminder.draft (a draft only, never sent) | read |
| GET_PROFIT | report.profit (owner only) | read |
| GET_SYNC | sync.status | read |
| HELP | help (lists only what the role may do) | read |
| CANCEL | cancel (changes nothing) | none |
| UNKNOWN | none: refused `unsupported_intent` | none |

`policy.helper_refund` is owner-only and reachable by no intent (a shop setting, not a spoken action).
Unknown intent strings, `negated`, `ambiguous`, an unmatched name (`not_found`), equal-score names (`ambiguous` with candidates) and missing details (`missing_slot`) are all refused before any event is created. Writes need preview, the person's confirmation hash, a key, the right role and a valid entity. Tests: `tests/shop/tara-intents.test.ts`.
Caveat: B1 is a classifier notebook (V4, untracked, not modified); its mandatory human holdout is not done. This repo maps its labels to commands, it does not claim B1 accuracy. The path text to proposal today uses the rules parser (`shared/ai/tara/bridge.ts`).

## 3. Refund policy
Helper cash refunds are OFF by default. Only the owner can write `POLICY_SET {helperRefund:{enabled,maxPaise}}` (disabled implies limit 0). The policy in force for a refund is the latest owner policy the refund event causally knew; none means off. A helper refund above the limit, or any helper refund while off, is blocked at:
- local device: `ShopCommands.refundSale` (`refund_not_allowed`), the ledger client `command()`, and the Tara `sale.return` preview;
- server and cloud sync: `Store.push` quarantines and rejects it (the shop server and the cloud run the same `Store`);
- peer sync / ingest: the event cannot be refused there, so it is flagged (`policyViolations`, `sync.status` warning `REFUND_POLICY_VIOLATION`). Nothing is deleted.
Owner refunds are never limited. Tests: `tests/shop/refund-policy.test.ts`. Frontend note: a blocked helper Cancel now surfaces as a generic save failure; the UI was not touched, and needs a "not allowed" message.

## 4. Parser regression set
`tests/tara-parser-recovery.test.ts` is NEW: English, Hindi and Hinglish phrasings written fresh for negation, ambiguity, permission bypass/injection and unsupported requests. **It is not the original 70 freehand cases. Those were never committed and are not recovered.** Phrasings are author-written, so it guards regressions and is not an accuracy measure. Seven phrasings the rules parser does not understand are pinned as UNKNOWN in "known parser gaps". Short names that exactly match one customer ("Ram" with a customer called Rama) resolve to that customer; it is still preview and confirm only.

## 5. Preservation
`ml/` kept as is (`ml/tara`: Modelfile, prompt, LoRA scripts, results; `ml/handwriting`: placeholders). It is the earlier on-device Tara work; it has NOT been reviewed against System B requirements, which is still to do. Demo media is git-ignored and outside the build. System A/C artifacts, System B notebooks, the frontend UI and all models were untouched; nothing was trained.

## 6. Verification
`tsc --noEmit` clean; `vitest run`: 36 files, 527 tests pass; A1 check 1176 and 720 pass; build, offline-assets, install and journey e2e pass.
## 7. Not verified / limits
Physical camera/barcode, real phones, real two-device Wi-Fi/Bluetooth sync, B1 human holdout, the 1,000-product sale commit (59 ms measured on one laptop only), peer-sync refund enforcement is flag-only.
