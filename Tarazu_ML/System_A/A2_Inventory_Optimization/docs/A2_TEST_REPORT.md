# A2 test report

Run on a desktop (Windows 11, Ryzen 7 7435HS, Node 24, Vitest 5). Date of run: 2026-12-23. Nothing here was run on a phone.

## 1. Automated tests: 72 / 72 pass
`npm run test:a2` (about 1.7 s). Seven backtest-selection tests were added in A3 Stage 1 (selection, no future leakage, limited evidence, no history). Repo-wide `npm test` after A3: 215 tests pass (A2 72, A3 80, other 63); **1 test file fails before and after this work**: `tests/tara-freehand.test.ts` cannot open `ml/tara/data/freehand.jsonl`, which is absent from the working tree (git shows `ml/tara` deleted). It is unrelated to A2. `npm run typecheck` is clean.

| Required scenario | Test | Result |
|---|---|---|
| New shop, no history | no forecast, qty 0; low-stock-mark variant is labelled an estimate | pass |
| Fast mover | trained A1 model, formula identities (ROP = D(L)+SS, Target = ceil D(P)+SS), pack multiple, cost = packs x price | pass |
| Slow mover | statistical fallback, small pack-multiple order | pass |
| Zero stock | out_of_stock, urgent, score 100 | pass |
| Zero demand | `expected = 0`, status no_demand, no order, days-remaining null | pass |
| Missing observations | holes are unknown not zero: rate within 15% of full series | pass |
| Historic stockout | lifted demand > unlifted; `STOCKOUT_CENSORED` | pass |
| Sudden increase | rate > 1.3x, bigger order | pass |
| Seasonal reduction | annual model follows last year's dip (30-day exact) | pass |
| Long supplier delay | 28-day horizon `interpolated` from 15 and 30; ROP > 2x | pass |
| Lead-time variability | larger sd -> larger safety stock; 4 past deliveries -> mean 6.5 | pass |
| Confirmed incoming | order reduced by >= 48; unconfirmed ignored | pass |
| Incoming too late | not counted; order unchanged; reason code | pass |
| Overdue / 1 day late incoming | not trusted / assumed today | pass |
| Expired, damaged, quarantine | excluded from usable; held and expired reported; expiry date is last sellable day | pass |
| Multiple batches (FEFO) | 100 expiring in 3 d at 10/day -> 40 sellable, 60 at risk | pass |
| Insufficient budget | spent <= budget, `spent + remaining = budget`, unmet listed, urgent funded, unpriced excluded, survival before buffer | pass |
| Supplier minimum | 95 -> 100 (pack 10); partial funding below MOQ refused | pass |
| Pack rounding | multiples of pack; overshoot < 1 pack | pass |
| Missing price / cost | quantity given, cost null, warning; flat-price forecast warning | pass |
| Invalid numerics | NaN/Infinity/negative/fractional inputs ignored with warnings; outputs still non-negative integers | pass |
| Negative inventory conflict | status conflict, error warning, no order, priority high; disputed stock likewise | pass |
| Large catalogue | 1,000 products, all invariants hold, < 8 s limit (measured ~0.4 s) | pass |
| Model bundle unavailable | statistical fallback; status reported | pass |
| Corrupt bundle | cyclic tree rejected up front (a walk would never end); junk inputs rejected | pass |
| Unsupported / missing category | statistics; wrong-volume category rejected by sanity guard | pass |
| Network disconnection | `fetch`/`XMLHttpRequest`/`WebSocket` replaced with throwing stubs: full run, zero calls; source scan for network/timer/random/storage APIs | pass |

Extra: reservations counted once (duplicate id ignored; included-in-forecast mode); helper redaction (no cost, no budget, no rupee text, price absent from serialised JSON); shelf-life and storage caps; MOQ blocked by a cap; horizon labelling for 3/7/11/15/22/30/45 days; demand monotone in horizon; closed future days; determinism (identical output twice); local-date handling (IST vs UTC at midnight); two property tests with fast-check (300 random stock/supplier/history cases, 200 random budgets); ledger bridge (read-only, stockout days, owner-only cost).

## 2. A1 integration checks
- A1 V2 `check.mjs`: **PASS 720 offline comparisons** (re-run from the extracted zip; also re-run inside the A2 test suite).
- A1 V1 `check.mjs`: PASS 1176 forecast comparisons plus shop rule checks.
- Adapter vs direct call on a fixture: same horizon labelling, same order of magnitude (it may choose a different tier than the fixture's, for example short rather than annual).

## 3. Simulation (SIMULATED, not shop performance)
`npm run sim:a2`. Real daily demand from the A1 fixture series (20 series stitched from the 366-day fixture windows; 16 have 519 days, 4 have 396), last 90 days replayed. **Simulated**: supplier delivery (stated 3 days, actual drawn from 1,2,3,3,3,4,5,7), start stock (7 days of average demand), price (Rs 60 a unit), pack 12, review every 7 days, lost sales. 5 seeds x 20 series = 100 runs per policy. A2 used the annual model in 1,060 of 1,300 reviews, the short model in 126 and weekday statistics in 114 (the backtest sends products the model does not beat to statistics). 5 seeds x 20 series = 100 runs per policy. Rerun after the backtest layer; raw in `bench/simulation-results.json`.

| Policy | Mean fill rate | Worst run | Stockout days / 90 | Avg stock (days of demand) | Spend / run |
|---|---:|---:|---:|---:|---:|
| **A2** | **87.9%** | 74.4% | 10.7 | 10.8 | Rs 108,943 |
| Fixed lean (up to 14 d, order at 7 d) | 71.0% | 58.3% | 25.4 | 4.4 | Rs 85,594 |
| Fixed generous (21 d / 10.5 d) | 82.1% | 67.0% | 15.4 | 8.0 | Rs 102,614 |
| Fixed matched (26 d / 13 d) | 88.4% | 74.8% | 9.7 | 11.0 | Rs 111,737 |

**Honest reading.** A2 beats the two fixed policies that hold less stock, but it also holds more stock than them; that is a trade, not a free win. The "matched" fixed policy, sized in advance to carry about the same stock as A2, **performs the same or slightly better** (88.4% vs 87.9%; fewer stockout days). The backtest layer cost half a point of fill rate here (88.4% before) in exchange for protecting out-of-range products; this simulation's series are mostly inside the model's range, so it cannot show that benefit. On this fairly stable practice data A2's real advantage is that it chooses the level per product automatically from the product's own history, supplier delay and pack, whereas the fixed policies were given the pre-window average demand and would need hand-tuning per product. The data is stationary and the baselines know the true pre-window mean, which favours them. No claim is made about improvement in a real shop. Phone testing is still pending.

Limits of the simulation: one dataset of unverified origin; 90 days; A2 sees stated lead time 3 days but real arrivals vary; only one price/pack; no promotions or spoilage; baselines are plain (s,S) rules, not tuned optima.

## 4. Performance
See `bench/benchmark-results.json`. Desktop only.

| Products | Median time | ms / product | Heap growth in run |
|---:|---:|---:|---:|
| 100 | 114 ms | 1.14 | 4 MB |
| 500 | 547 ms | 1.09 | 19 MB |
| 1,000 | 1.08 s | 1.08 | 16 MB |
| 5,000 | 5.33 s | 1.07 | 116 MB (mostly the returned plans) |

Re-measured after the backtest selection layer was added. It made A2 about 2.5 times slower per product (0.4 -> 1.1 ms); it was 45 ms / 209 ms / 392 ms / 2.8 s before. Mix on this synthetic workload: 22% A1 V2 short, 63% weekday statistics, 15% recent-mean statistics (the benchmark's random demand has no signal for the model to beat, so the backtest correctly prefers statistics; this mix says nothing about real shops). Desktop only. A mid-range phone is typically several times slower; **not measured**. Memory after GC stays at 0.4-8 MB retained.

Size: A2 minified 38.5 KB (14.6 KB gzip); with the embedded A1 assets 243 KB (89 KB gzip). Limit was 5 MB. A1 + A2 + A3 together: 298 KB (108 KB gzip), see `A3_TEST_REPORT.md`.

## 5. Defects found and fixed during testing
1. Ledger stock lookup used the entity id instead of the product id, so ledger stock fell back to the opening quantity (found by the bridge test).
2. Catalogue run crashed on a `null` product before its try/catch.
3. The first model range guard allowed 28-day means up to 60/day although the model was trained to 44.8; a 50/day milk item got a forecast of 23/day. Guard tightened to 45 and a plausibility check (0.33x-3x of recent sales) added; this also caught category-volume mismatch.

## 6. Not tested / needs outside input
Real phone speed and memory; real shop data; real supplier lead times; calibration of the A1 error figures on this shop; unit-pack handling for g/ml products with a real `mlUnitBase`; Hindi/Bengali text of explanations (codes are provided, strings are English).
