# A3 architecture: expiry risk and batch management

Offline TypeScript on top of A1 (forecast) and A2 (inventory). It reads batches and a forecast and returns advice. It never writes stock, sells, discounts or buys. Every number a person sees is integer arithmetic (`mulDiv`, half-up) or a counted quantity; the forecast is the only estimate and is labelled as one.

## Layers and dependency direction

```
A1 models (V2 tree bundle, V1 forest)          unchanged, not retrained
        |
A2 forecast adapter (tiers + backtest selection) ---> A2 optimizer
        |                                                |
        +--------> shared/batch-projection <-------------+
                          ^
                          |
                  A3 (demand path, risk, alerts, shelf, bridge, tara)
```

A3 imports A2 and the shared module. A2 imports only the shared module. The shared module imports nothing. A test (`A2 and the shared module do not import A3`) fails if the cycle is ever closed. This is how A2 can ask "how much of this order will expire" without depending on A3.

## Files (`src/`)

| File | Job |
|---|---|
| `contract.ts` | Versioned `tarazu.batch/1` record, date, status, issue types |
| `dates.ts` | Parse and merge label dates; calendar helpers |
| `config.ts` | Thresholds and policy defaults |
| `classify.ts` | One batch to one state; FEFO ordering |
| `batchbook.ts` | Pure batch operations (suggest, confirm sale, receive, reserve, write off, correct date) returning new records plus audit entries |
| `demand-path.ts` | Forecast to a non-decreasing cumulative demand path |
| `risk.ts` | Per-batch and per-product expiry risk |
| `alerts.ts` | Threshold alerts, stable ids, lifecycle |
| `shelf.ts` | Shelf recommendations with reason codes |
| `a2-bridge.ts` | A3 batches to A2 input; expiry-aware order advice |
| `tara.ts` | Read-only, permission-aware answers for Tara |
| `legacy-adapter.ts` | Read the current ledger, create legacy batches, reconcile |
| `catalogue.ts` | Whole-shop run and helper redaction |
| `../../shared/batch-projection.ts` | The one FEFO daily projection both A2 and A3 use |

## Invariants

1. **Nothing is mutated.** Inputs may be deep-frozen; every operation returns new records. Prediction functions return reports, never batches.
2. **Suggested is not sold.** `suggestAllocation` proposes; `applyConfirmedSale` records what was physically taken, all-or-nothing, never substituting another batch. A different choice from the suggestion is stored as `FEFO_DEVIATION`.
3. **One place excludes unsellable stock.** `classify.ts` decides state. A2 receives expired and held batches *with a status* and excludes them once. Reservations on batches that cannot be sold are not passed on, so they are not subtracted a second time.
4. **Demand is shared, not duplicated.** All batches of a product draw on one cumulative demand path in FEFO order, so 20 + 28 = 48 = 4 x 12, never 4 x 5 + 4 x 12.
5. **Observed is separate from estimated.** `observed` (expired units and value) are facts. `estimated` (at-risk units and value) come from a forecast and carry a confidence.
6. **No invented dates.** A month-only date keeps its range; an unknown date stays unknown and is flagged.
7. **Cost is owner-only.** Helper views remove cost keys entirely (not set to null) and Tara answers list `withheld: ["costs","values"]`.
8. **Offline.** No network, timers, randomness, storage or clock access in `src/` or `shared/` (a test scans the source and a second test runs the pipeline with `fetch`/`XMLHttpRequest`/`WebSocket` replaced by throwing stubs).

## Data flow for one product

`BatchRecordV1[]` -> `classifyBatch` (state, sellable, cutoff) -> `buildDemandPath` (A2 forecast engine, 7/15/30-day checkpoints, interpolated, monotone) -> FEFO queue (sellable batches + confirmed incoming) -> `projectBatches` -> per-batch sold/unsold, cost at risk, urgency, shelf action, warnings -> `ProductExpiryReport`. Alerts do not need a forecast; they come from dates alone.
