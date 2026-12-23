# A4 integration guide

## Standalone vs connected
| Piece | State |
|---|---|
| Ledger → facts (`buildFacts`) | **Connected**: reads a real `Projection` from `shared/core/ledger` |
| Reports, ABC/XYZ/FSN, metrics, recommendations, Tara answers | **Connected** through the facts; pure functions |
| A2 plans and A3 expiry in recommendations | **Standalone input**: pass `plans` / `expiry` (the orchestration `withA4` does this) |
| Batches, expiry, supplier lead time, closed days, categories | **Not in the ledger today.** The app must supply them |
| Frontend / Tara UI | **Not wired.** Contracts only; no UI file was changed |

## Calling it
```ts
const facts = buildFacts(book, { shopId, from, to, viewer: "owner", categoryOf, closedDates, tzOffsetMin: 330 });
const analysis = analyze(facts, { plans, expiry });          // owner
const safe = redactAnalysis(analysis);                       // before anything a helper sees
topSellers(analysis, { role: "helper" });                    // read-only answer with answerCode + params
```
Every Tara answer is `{ answerCode, params, items, readOnly: true, confidence, withheld, notes }`. The UI turns `answerCode` into text through `useT()` (en/hi/bn); A4 never writes prose or arithmetic into a sentence.

For the full pipeline use `createSystemA({ engine: createDefaultEngine(), withA2: true, viewer })` and call `invalidate(...)` on each event (below).

## Hooks the backend should call
`sale`, `return`, `stock_correction`, `batch_change`, `supplier_change` (with `productIds`) · `date_rollover` · `settings_change` / `model_change` · `permission_change` (with the new viewer). Pass `changed` to `run()` when you know it; otherwise every product is fingerprint-checked, which is still correct, just slower.

## Backend requirements before this is trusted with real money
1. A `batches` store (A3 contract) and a way to record batch changes.
2. Observed supplier lead time per receipt (ordered date vs received date).
3. Refund amount on returns; write-off / expiry-loss events; confirmed incoming orders.
4. Closed-day calendar.
5. Product category field (`ProductData` has none).
6. Cost on every receipt, and opening-stock cost, otherwise profit stays "unreliable".
7. Server-side role check: helper responses must be produced from `viewer:"helper"` facts, never by hiding fields in the UI.
8. Run the pipeline in a worker, off the main thread, and call `invalidate` from the event handler.
