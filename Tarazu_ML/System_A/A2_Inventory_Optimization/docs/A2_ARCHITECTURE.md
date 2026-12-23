# A2 Inventory Optimization: architecture

Status: implemented and tested on desktop. **Not validated on a phone or in a real shop.**

## What it does
For each product, A2 answers: how much will sell before the next delivery could land, how much stock can I really count on, and how much should I buy, within pack sizes, minimum orders, shelf life, storage and a budget. It **proposes**; a person confirms. `BudgetPlan.autoOrder` is typed `false` and nothing in A2 writes an event.

## Layout (`Tarazu_ML/System_A/A2_Inventory_Optimization/`)
| Path | Role |
|---|---|
| `src/types.ts` | Typed contract for every input and output (frontend can import it as is) |
| `src/calendar.ts` | Local `YYYY-MM-DD` keys; all day maths in UTC-midnight, so no DST or zone drift |
| `src/history.ts` | Classifies each day: sold / zero_demand / stockout / closed / missing; lifts censored days; fills gaps |
| `src/bundle.ts` | Structural validation of the A1 V2 / V1 bundles (rejects corrupt or cyclic trees) |
| `src/a1-adapter.ts` | `createForecastEngine`: tier choice, horizon combination, sigma, statistical fallback |
| `src/a1-default.ts` | Wires the shipped A1 files in with static imports (only file that touches A1 paths) |
| `src/position.ts` | Usable stock, FEFO sellable stock, reservations, incoming orders, inventory position |
| `src/optimize.ts` | `optimizeProduct`: lead time, safety stock, ROP, target, quantity, caps, status, priority |
| `src/budget.ts` | `planBudget`: two-pass greedy within a budget, integer paise |
| `src/catalogue.ts` | `optimizeCatalogue`: all products, optional budget, owner/helper view |
| `src/redact.ts` | Strips cost, price, budget and rupee text for a helper |
| `src/explain.ts` | One plain sentence per product for Tara (numbers copied from the plan) |
| `src/ledger-bridge.ts` | Read-only: ledger projection -> `ProductInput` |
| `tests/` `sim/` `bench/` `examples/` | 65 tests; simulation; benchmark; example I/O |

A1 files are untouched. Added beside them: `V1/extracted/` and `V2/extracted/` (the zips, unzipped as-is) and two one-line `.d.mts` type declarations.

## Data flow
```
ledger events --(ledger-bridge, read-only)--> DayRecord[] + stock
caller (supplier terms, batches, POs, reservations, budget)
        |
        v
cleanHistory -> ForecastEngine.forecast(H = L+R) and (H = L)
        |            tiers: A1 V2 annual -> A1 V2 short -> A1 V1 forest (30 d only) -> statistics -> none
        v
computePosition (FEFO, reservations, incoming)  ->  optimizeProduct  ->  ProductPlan
        v
optimizeCatalogue -> planBudget (owner only) -> redact (helper)
```

## Non-negotiables honoured
- **Offline.** No network, no env, no timers, no randomness, no storage in `src/`; a test scans the source and a second test runs the full engine with `fetch`/`XMLHttpRequest`/`WebSocket` replaced by throwing stubs.
- **No LLM and no arithmetic by a model.** Tara only reads `explanation`, built from plan numbers.
- **Integers.** Quantities and paise are integers; money uses `packs x packCostPaise` and the ledger's `mulDiv` (half-up). Forecast demand is a real-valued estimate and is rounded **up** before it becomes a quantity.
- **Conflicts are shown, not clamped.** A negative or disputed stock figure gives `stockStatus: "conflict"`, an error-severity warning, priority `high` and **no order**; the owner settles it in the existing review flow.
- **Helper never sees cost.** `viewerRole: "helper"` removes cost, price, budget and rupee text.
- **Append-only ledger untouched.** The bridge reads `Projection`; a test checks the event count is unchanged.

## Size and dependencies
A2 source minified: 34 KB (13 KB gzip). With the embedded A1 V2 bundle and V1 forest: 239 KB (88 KB gzip). Zero new npm packages. Budget was 5 MB.

## Changes made during A3 Stage 1
- `a1-adapter.ts` gained backtest selection (model versus statistic per product, chronological, cached); see `A2_ALGORITHMS.md` section 2. New types `SelectionInfo` and `A2Config` backtest fields.
- FEFO sellable-quantity calculation in `position.ts` now calls `../../shared/batch-projection.ts`, the same daily projection A3 uses. The shared module imports nothing, A2 imports only it, and A3 imports both: there is no A2/A3 cycle (a test enforces it).
- History cap 400 -> 480 days; model range guard 2.5-45 units/day.

## Forecast cache (added with A4)
`createForecastEngine` now memoises the forecast, the rolling backtest and the model prediction in a content-addressed LRU (`shared/forecast-cache.ts`). The key is a hash of the cleaned series, date, horizon, category, `mlUnitBase` (undefined is distinct from 1), closed dates and the model version plus settings, so a changed input or setting can never read an old answer. `cache:false` switches it off. Outputs are identical with it on or off (tested). See `A4_Product_Performance/docs/SYSTEM_A_OPTIMIZATION_REPORT.md`.
