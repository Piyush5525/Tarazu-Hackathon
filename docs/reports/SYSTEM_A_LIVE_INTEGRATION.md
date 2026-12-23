# System A live integration

`Tarazu_ML/System_A/live/` feeds A1–A4 from the real ledger.

## API
```ts
const live = new LiveSystemA({ shopId, viewer: "owner"|"helper", engine, tzOffsetMin?, closedDates?: () => DateKey[], defer?: (fn)=>void, onAnalytics?: (a)=>void });
live.refresh(book: Projection, asOf: DateKey, nowTs?: number): LiveRun   // incremental forecast/plan/alerts
live.analytics(book, asOf, nowTs?): { analysis: Analysis, cached: boolean }  // A4, can be heavy
live.isAnalyticsStale(): boolean
live.invalidate(e: InvalidationEvent)   // e.g. new day, config change
live.setViewer(role)                    // helper => no cost data
live.stats
```
`LiveRun = { changed: string[]; pipeline; products: Map<productId,{name, observedDays, quality: DataQuality[]}>; batchConflicts; viewer }`.

## Data adapters (from the ledger)
daily sales, returns (reversal netting), in-stock exposure, receipts, batch quantities (`projectBatches` → A3 `BatchRecordV1`), write-offs/expired (`STOCK_ADJUST`), costs (owner only), category (shop `PRODUCT_SAVED.category`, exact match only). `closedDates` is a callback because the ledger has no closed-day event.

## Incremental behaviour
`refresh` computes a fingerprint per product and recomputes only products whose inputs changed. One sale recomputes one product (tested; benchmark below). A new day recomputes all. A viewer change recomputes (costs appear/vanish). A4 analytics is **deferred and coalesced**: `refresh` marks it stale and calls `defer` once; when the host runs the deferred function it uses the newest book it was given. The catalogue is never run synchronously after a sale.

## Quality warnings (`DataQuality`)
`INSUFFICIENT_HISTORY`, `NO_BATCH_DATA`, `STOCK_DISPUTED`, `NO_FORECAST_CATEGORY`, `LEAD_TIME_ASSUMED`, `COST_UNKNOWN`, `BATCH_CONFLICT`, `DATE_UNVERIFIED`, `BATCHES_EXCEED_STOCK`. Each has a plain message; the UI must show them, not hide them.

## Worker protocol (`worker.ts`, headless)
To worker: `init {shopId, viewer, tzOffsetMin?, events, closedDates?}`, `events {events}`, `refresh {asOf, nowTs?}`, `analytics {asOf, nowTs?}`, `invalidate {e}`, `viewer {viewer}`.
From worker: `ready {events}`, `refreshed {asOf, recomputed, reused, changed, quality, alerts…}`, `analytics {analysis, cached, ms}`, `error {message}`.
`worker-entry.ts` is the browser wiring (`self.onmessage`). The frontend has to instantiate it (SYSTEM_AC_FRONTEND_HANDOVER.md).

## Reconciliation (scenario 6)
Revenue, cash, credit, collections, due, voided sales and stock reported by A equal the ledger totals (tests/shop/system-a-live.test.ts).

## Scenario 5
Correcting an expiry date from 15 days to 6 months recomputes only that product, A3 alert `EXPIRY_15D` warning → `EXPIRY_6M` info, A2 plan changes, A4 `REVIEW_EXPIRY_LOSS` disappears (tests/shop/date-correction.test.ts).

## Desktop measurements (AMD Ryzen 7 7435HS, Node 24; NOT a phone)
| Products | Events | Cold refresh | One sale → refresh | Nothing changed | A4 build |
|---|---|---|---|---|---|
| 100 | 6,200 | 160 ms | 19.5 ms | 2.5 ms | 51 ms |
| 500 | 31,000 | 1,146 ms | 138.6 ms | 21 ms | 229 ms |
| 1,000 | 62,000 | 4,621 ms | 369 ms | 50 ms | 778 ms |
Cold refresh at 1,000 products takes 4.6 s on this fast desktop, so on a phone it must run in the worker with a progress state. Remaining cost per sale is dominated by passes over the event list, not by forecasting. Results file: `tests/shop/bench/bench-shop-results.json`.
