# A3 integration guide

## What exists and what does not
Exists: typed engine, tests, fixtures, adapters. **Not done: live ledger integration.** Nothing here reads a batch table from the app, because the app has none yet (see `A3_BATCH_MANAGEMENT.md` section 4). `legacy-adapter.ts` reads the current ledger projection and creates flagged legacy batches; that is the only bridge.

## Calling it
```ts
import { createDefaultEngine } from "../A2_Inventory_Optimization/src/a1-default";
import { analyzeCatalogue, redactCatalogue, planWithExpiry, generateAlerts, reconcileAlerts,
         expiringWithin, sellFirst, stockAtRisk, shelfRearrangement, purchasesToReduce } from "./src";

const engine = createDefaultEngine();                       // loads A1 assets already bundled with A2
const ctx = { asOf: "2024-12-02", engine };                 // always pass the date in; A3 never reads the clock
const out = analyzeCatalogue(products, ctx, { viewer: "owner", withA2: true });
// out.reports (per product), out.alerts, out.recommendations, out.a2Plans, out.advice, out.totals
```
- `products: A3ProductInput[]` = A2's `ProductInput` fields (history, supplier, category, `shelfLifeDays`) plus `shopId`, `batches: BatchRecordV1[]`, optional `incoming`, `expiryRequired`.
- `viewer: "helper"` strips every cost, value and money total (keys absent, `totals.atRiskValuePaise` null) and A2 plan costs.
- Alerts: persist `out.alerts` state per device, then each morning `reconcileAlerts(saved, generateAlerts(shopId, batches, today), batches, today)` -> show `notify`, store `state`.
- Sales: show `suggestAllocation`; after the person confirms the batches they took, call `applyConfirmedSale` and **append** the returned audit entries as ledger events. Do not call it from a model.
- Tara: pass reports/recommendations/advice to the five functions in `tara.ts`; they return codes and numbers (`answerCode`, `params`, `items`), `readOnly: true`, `withheld`. The app translates codes through `useT()` (en/hi/bn); A3 contains no display prose except warning text meant for logs. Tara must not compute or write anything from them.

## Order of work in the app
1. Add the batch store and events (schema list in the batch doc), including an "enter expiry" step when receiving stock, with a pack photo and large month/day/year pickers (no typed free text for dates).
2. Run `migrateUnbatched` once per shop (owner device), review the report, keep legacy batches.
3. Wire the daily alert job (offline, on app open).
4. Show the expiry queue, shelf recommendations and sell-first list; read-back before any confirmed sale or write-off; Listen on every alert (project UI rules).
5. Pass `shelfLifeDays` per product to A2 only when it is real data; otherwise A2 applies no shelf-life ceiling.

## Permissions
Owner: everything. Helper: quantities, dates, alerts, shelf actions; no cost, value, supplier price or purchase advice cost. Only the owner resolves a conflicting date or writes off a disputed quantity. A3 enforces the helper redaction in code; the app must still keep cost data off helper devices at the storage layer.

## Reproduction
`npm run test:a3`, `npm run sim:a3`, `npm run bench:a3`, `npm run example:a3`, `npm run typecheck`. Examples in `examples/`: `batch-input.example.json`, `catalogue-output.{owner,helper}.example.json`, `tara-answers.example.json` (all invented data).

## Readiness for A4 (product performance analysis)
Ready: a stable per-product, per-batch report (sold, unsold, loss, urgency), `observed` expiry loss, shelf codes and the shared FEFO projection. Missing for a real A4: actual sales-by-batch and write-off history (needs the batch events), margin per product (owner cost data), and a way to tell a lost sale from no demand (A2's stockout flag helps; shortage tracking is not stored). A4 should consume `ProductExpiryReport` and A2 plans, not re-derive them.
