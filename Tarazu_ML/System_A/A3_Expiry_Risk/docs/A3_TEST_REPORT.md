# A3 test report

Run on this laptop (Windows 11, Node, Vitest 5, TypeScript 5.9). Commands are at the end.

## Results

| Check | Result |
|---|---|
| A1 V2 `check.mjs` parity | PASS 720 comparisons |
| A1 V1 `check.mjs` parity | PASS 1176 comparisons |
| `tsc --noEmit` | clean |
| A3 tests (`tests/a3-*.test.ts`) | **80 / 80** (batches 25, risk 24, alerts/shelf/A2/Tara/migration/offline 31) |
| A2 tests (regression, plus 7 new selection tests) | **72 / 72** |
| All `Tarazu_ML` tests | 152 / 152 |
| Whole repo `npm test` | 215 tests pass; **1 file fails to load**: `tests/tara-freehand.test.ts` |

### The one failing file (recorded separately, not touched)
`tests/tara-freehand.test.ts` fails with `ENOENT ... ml/tara/data/freehand.jsonl`. The dataset is not in the working tree (git status shows `ml/tara` deleted on this branch). It fails the same way without any A1/A2/A3 change. No test was disabled or edited to hide it.

## Mandatory cases

| Case | Expectation | Result |
|---|---|---|
| 1 | 30 units / 5 days and 50 / 12 days at 4 per day: sold 20 and 28, at risk 10 and 22, total 32; demand 48 counted once | pass |
| 2 | confirmed sale of 4 from batch 1: remaining 26 and 50; input untouched (deep-frozen) | pass |
| 3 | zero demand: all 80 at risk, every number finite, no divide by zero | pass |
| 4 | expired batch: excluded from sellable and FEFO order, flagged `EXPIRED_ON_SHELF`, counted as observed not estimated | pass |

## Coverage of the requested scenarios
Single and multiple batches; identical expiry dates (tie-break by receipt date, then id); month-only, unknown, conflicting and invalid dates; leap-year and month-end thresholds; best-before versus expiry under block/review/allow; damaged, quarantined, reserved, consumed, expired stock; negative stock shown as a conflict; confirmed, unconfirmed, cancelled and too-late incoming; missing forecast and insufficient history; forecast beyond 30 days (low confidence, non-decreasing cumulative path); alert thresholds on every boundary, deduplication, supersede/resolve/reopen, expired alert until write-off; shelf recommendations never touching unsellable stock; A2 consistency (usable stock agrees, reservation subtracted once, expired excluded once, A2 and A3 expiry numbers agree, no import cycle); owner versus helper (no cost keys, no currency text, Tara answers flagged `withheld`); migration of the current ledger; versioned reader; no network and no banned APIs; determinism.

### Property tests (fast-check, 200 to 300 runs each)
Allocation conserves quantity (`allocated + shortfall = requested`), picks are positive and never exceed sellable stock, no batch picked twice, only available batches used, applying a suggestion reduces the total by exactly the allocation and never makes stock negative; FEFO picks are identical for any input order; the shared projection never sells more than demand, keeps `sold + unsold = qty` for assessed batches, and is deterministic.

## What testing found (fixed)
1. A negative zero (`-0`) leaked out of the projection rounding into `expectedUnsold`.
2. Product-level confidence ignored low-confidence batches whose expected loss was exactly zero.
3. An alert closed because its date was corrected was reported as `superseded`.
4. Five of my own test expectations were wrong (calendar levels, a 40-day expiry being the 3-month level, a count of 2, a regex matching the word "costs" in a `withheld` label, a cumulative-difference example). They were corrected after reading the code, not loosened.

## Simulation (SIMULATED, not shop performance)
Real daily demand from the A1 fixtures (SmartMart practice data, real-world origin unverified); simulated lead times, simulated shelf life of each delivery (10 to 21 selling days left on arrival) and simulated prices. 20 series x 8 seeds = 160 runs per policy, 90 days, same demand and seeds for every policy. Raw: `bench/simulation-results.json`.

| Policy | Fill rate | Expired units / run | Expired value / run | Avg inventory | Shortage units / run | Spend / run |
|---|---|---|---|---|---|---|
| unordered picking | 84.38% | 125.0 | Rs 7,499 | 120.4 | 328.6 | Rs 112,302 |
| FIFO | 84.37% | 107.0 | Rs 6,419 | 120.6 | 327.6 | Rs 111,321 |
| FEFO | 84.40% | 103.1 | Rs 6,183 | 120.4 | 326.4 | Rs 111,029 |
| FEFO + expiry-aware purchasing | 81.65% | 5.8 | Rs 349 | 69.7 | 366.0 | Rs 99,990 |

How to read it:
- **Picking order (rows 1 to 3) is a like-for-like comparison**: the orders are nearly identical. FEFO expires about 18% fewer units than unordered (91 runs better, 59 equal, 10 worse) and about 4% fewer than FIFO (14 better, 146 equal, 0 worse). FEFO helps but still lost about 103 units a run. It does not prevent expiry.
- **Row 4 is not a free win.** It holds 42% less stock, and fill rate falls 2.7 points (shortage up 40 units a run). Almost all of the change is A2's own shelf-life ceiling (`CAPPED_BY_SHELF_LIFE`, about 8 days of demand here), which A3 switches on by passing shelf life; the A3 advice step itself trimmed about 3.5 units a run. It trades sales for less waste. The planner was told 10 days while deliveries carried 10 to 21, so the ceiling is conservative. Whether that trade is right depends on the margin lost on a missed sale versus the cost of a write-off; the simulation does not decide that.
- Spread across seeds: fill-rate sd 0.8% to 1.9%; expired-units sd about 24 to 26 for rows 1 to 3.
- Same limitation as A2: with ordinary ordering A2 is about equal to a matched fixed-stock policy in fill rate (87.9% vs 88.4%). Nothing here is evidence of real-shop savings.

## Performance (desktop only, not a phone)
16-core laptop, Node. 1 to 4 batches per product (about 2.5 on average), mixed date quality. Median of 5 runs.

| Products | Batches | A3 only | A3 + A2 plan and order advice | Heap retained after GC (A3 only / with A2) |
|---|---|---|---|---|
| 100 | 250 | 193 ms | 375 ms | 0.7 / 0.4 MB |
| 500 | 1,250 | 896 ms | 1,733 ms | 1.3 / 1.0 MB |
| 1,000 | 2,500 | 1.65 s | 3.44 s | 0.8 / 1.9 MB |
| 5,000 | 12,500 | 8.09 s | 17.31 s | 11.7 / 9.4 MB |

About 1.6 ms (A3) and 3.5 ms (with A2) per product, linear. Most of it is the A2 forecast backtest, not batch logic; it runs once per product with a cached result, but A3 and A2 each build their own clean history, so with A2 the forecast is paid twice. Sharing that cache is an easy optimisation not done yet. Alerts need no forecast and are cheap. Peak heap growth during a 5,000-product run: 126 MB (A3) / 153 MB (with A2). A phone will be several times slower and has not been measured.

Bundle (esbuild, minified, ESM): A3 source 56.5 KB (20.3 KB gzip); A2 38.5 KB; **A1 + A2 + A3 with the embedded A1 assets 298 KB (108 KB gzip), 5.7% of the 5 MB budget.** Zero runtime npm dependencies.

## Offline evidence
1. Source scan test: no `fetch`, `XMLHttpRequest`, `WebSocket`, `navigator`, `process.env`, `require`, dynamic `import()`, storage, `setTimeout`/`setInterval`, `Math.random`, `Date.now`, `new Date()` in `src/` or `shared/`.
2. The full catalogue pipeline (analysis, A2 plans, advice, alerts, recommendations) runs with `fetch`, `XMLHttpRequest`, `WebSocket` replaced by stubs that throw; none was called.
3. Two runs on the same input are deeply equal (no clock or randomness).
4. The clock is never read: `asOf` is always passed in.

## Limits to keep in view
- Simulation only; no real shop data; A1's training data origin is unverified.
- A3 is not connected to the live ledger; the batch store and events do not exist yet.
- Expected loss uses a point forecast; confidence beyond 30 days is low by design.
- Phone performance and low-end Android memory are untested.

## Reproduce
```
npm run test:a3        # 80 A3 tests (plus A2 via npm run test:a2)
npm run test:a2        # all Tarazu_ML tests, 152
npm run typecheck
npm test               # whole repo; tara-freehand fails (missing dataset)
npm run sim:a3         # about 1 minute
npm run bench:a3       # a few minutes
npm run example:a3
node Tarazu_ML/System_A/A1_Demand_Forecasting/V2/extracted/check.mjs
node Tarazu_ML/System_A/A1_Demand_Forecasting/V1/extracted/check.mjs
```
