# System A optimisation report

**All timings are desktop (AMD Ryzen 7 7435HS, 16 threads, 25 GB, Node 24). They are not phone numbers.** No 2–4 GB Android device was available. Workload is an invented catalogue (1–4 batches per product, 10/70/120-day histories). Reproduce: `npm run bench:system-a`. Raw results: `orchestration/bench/benchmark-results.json`.

## Duplication found
* `cleanHistory` ran 3× per product (A2 `optimize`, A3 `a2-bridge`, A3 `risk`), producing fresh objects each time, so the old object-identity backtest cache never hit across modules.
* A2 and A3 asked for forecasts at different horizons, but the backtest and the model prediction do not depend on the horizon, and were recomputed.

## What changed
1. `shared/forecast-cache.ts`: content-addressed LRU cache (20,000 entries). Key = hash of the cleaned series + date + horizon + category + `mlUnitBase` + closed dates + hash of (model version + settings). Memoises the whole forecast, the backtest, and the model predict call.
2. `a1-adapter.ts`: uses it; `cache:false` restores the old path (used for "before"). `stats()` reports forecast calls, forecasts computed, backtests and predictions.
3. `A3 catalogue.ts`: split into `analyzeOne` / `assembleCatalogue` with no behaviour change, so one product can be recomputed.
4. `orchestration/pipeline.ts`: per-product result cache keyed by an input fingerprint, explicit invalidation hooks, helper pipelines that strip costs before computing.

## Before / after (identical inputs; outputs compared byte for byte)
| Products | Cold before | Cold after | Cached run | One sale, before (full) | One sale, after | Output identical |
|---|---|---|---|---|---|---|
| 100 | 356 ms | 268 ms | 3.1 ms | 315 ms | 5.6 ms | yes |
| 500 | 1,715 ms | 1,200 ms | 12.4 ms | 1,790 ms | 5.7 ms | yes |
| 1,000 | 4,657 ms | 4,458 ms | 29.3 ms | 4,833 ms | 16.9 ms | yes |
| 5,000 | 32,525 ms | 21,009 ms | 131.6 ms | 31,200 ms | 44.9 ms | yes |

**Be clear about what improved.** A *cold start* (nothing cached) improved only 1.0–1.6×; the big wins are the repeat run (about 115–250× faster) and a single sale (about 55–700× faster, one product recomputed, 7 forecasts instead of thousands). The brief's ~3.4 s at 1,000 products was a different machine/run; we measured 4.7 s before on this one, so compare ratios, not absolutes.

## Duplicate computations (1,000 products)
| | Before | After |
|---|---|---|
| Forecast questions asked | 6,489 | 6,489 |
| Distinct questions | 5,976 | 5,976 |
| Forecasts computed | 6,489 | 5,976 |
| **Duplicate forecast computations** | **513** | **0** |
| Backtests run | 2,418 | 1,276 |
| Model predictions | 14,781 | 6,371 |

At 5,000 products the "after" shows 19 duplicates (29,625 computed vs 29,606 distinct) because the 20,000-entry LRU evicts some entries before they are reused. Raise the capacity if memory allows.

Whole-forecast reuse is small because A2 and A3 ask different horizons; most of the saving is in the backtests (−47%) and predictions (−57%).

## Memory
Heap growth after a cold run (GC'd before and after): 1.7 → 7.9 MB (500), −3.1 → 15.7 MB (1,000), 15.4 → 50.7 MB (5,000), before → after. The cache does cost memory; at 5,000 products that is ≈ 35 MB more on desktop. The "before" figures are noisy (GC timing), treat as approximate.

## Bundle size
Minified, with the A1 model weights embedded: A2 40 KB, A3 57 KB, A4 36 KB, orchestration 69 KB (includes the others); **everything together 343 KB (124 KB gzip) = 6.6% of the 5 MB budget.** A1 assets on disk: V2 `bundle.json` 203 KB, V1 `experiment.json` 23 KB.

## Invalidation (tested)
Accepted sale, return, stock correction, batch change, supplier change: that product only. Date rollover, settings or model change, permission change: everything. Settings/model also clear the forecast cache. A changed input is detected by fingerprint even if the caller forgot to invalidate. A permission change drops owner results, and owner-only data is never held in a helper pipeline.

## Not done
* No worker thread is started; the pipeline is built to run in one (no globals, deterministic).
* A4 `analyze` is still recomputed whole (≈ 0.23 s at 1,000, 2.4 s at 5,000 on synthetic facts); incremental A4 is a follow-up.
* `cleanHistory` is still called 3× per product (cheap compared to the forecasts now that they are shared).
