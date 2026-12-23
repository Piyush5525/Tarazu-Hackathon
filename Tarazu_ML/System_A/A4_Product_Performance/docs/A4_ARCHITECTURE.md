# A4 architecture

```
ledger events ──► facts.ts ──► FactTable (columns per product per day)
                                   │
        ┌──────────────┬───────────┼────────────┬───────────────┐
     period.ts      classify.ts  metrics.ts   recommend.ts    tara.ts
     sales.ts       ABC/XYZ/FSN  inventory,   advice, reason   read-only
                                 GMROI        codes, conflicts  answers
                                   └──── analyze.ts ──► Analysis ──► redact.ts (helper)
A2 plans + A3 expiry reports ──(types only)──► metrics / recommend
```

## Versioned contract
`ANALYTICS_SCHEMA = "tarazu.analytics/1"` (input facts) and `tarazu.analytics.result/1` (output). `src/contract.ts` is the only place the shape is defined. Columns are typed arrays; `rowsOf()` gives the same data as plain rows with nulls for anything not observed.

## What a day can be
`sold`, `zero_sale` (in stock at least 90% of the day, shop active), `stockout`, `closed` (dates the caller supplies), `no_shop_activity` (inferred, treated as not open), `not_listed`, `missing` (before the first record). Zero sales and a stockout are never the same thing, and neither is a missing day.

## Money rules
* Credit sales count as sales on the day recorded. Later udhaar collections (`PAYMENT`) are cash flow, never sales. `FactTable.cash` keeps `salesPaid`, `creditExtended` and `collections` apart from revenue.
* Revenue is `sum(linePaise) − discount`; discount is derived (`max(0, sum(lines) − total)`). The ledger has no refund amount, so it is null, not guessed.
* Cost uses a **costed pool**: receipts with a cost add units and value; a sale draws units from the pool at its average; outflows shrink it proportionally. `STOCK_IN.costPaise` is the **total** paid for the receipt. Coverage = costed revenue / revenue; profit is reported only when coverage ≥ 90%. The product master's current cost is *not* used for history.
* All money is integer paise; statistics (CV, velocity) are floats and are never turned back into money.

## Time
Sales, purchases and cash go to the event's **own local day**. Stock uses a separate per-product monotone clock so a late-synced event moves stock *timing*, not totals. Closing stock always equals the ledger.

## Permissions
A helper's `FactTable` has no cost columns filled. `redactAnalysis` nulls cost/profit/margin fields and owner-only actions (`REVIEW_LOW_MARGIN`). Tara answers list what they withheld.

## Dependencies
A1/A2/A3/shared never import A4 or orchestration (tested by source scan). A4 takes only types from A3 and types plus calendar helpers from A2. `orchestration/` imports all of them; nothing imports it.

## Orchestration
`orchestration/pipeline.ts` owns the shared forecast cache and a per-product result cache. See SYSTEM_A_OPTIMIZATION_REPORT.md.
