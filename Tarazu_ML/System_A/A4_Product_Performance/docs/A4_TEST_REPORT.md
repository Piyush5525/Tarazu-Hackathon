# A4 test report

Run: `npm run test:a4` (A4 + orchestration) · `npm run test:system-a` (everything under `Tarazu_ML`).

| Suite | Tests | Covers |
|---|---|---|
| `a4-facts` | 19 | day kinds (sold, zero, stockout, closed, not listed, missing), own-day attribution, late sync, returns and reversals, udhaar then collection, duplicate replay (idempotent `opId`), pack conversions, closing stock = ledger, cost pool and coverage |
| `a4-analytics` | 21 | 7/15/30/90/custom/today reports, growth withheld cases, observed vs estimated, lowest-seller exposure rule, missing cost, zero denominators, helper redaction |
| `a4-classes` | 29 | ABC boundaries (exactly 80%, exactly 95%, ties, total 0), XYZ (X/Y/Z edges, too little data, intermittent weekly view), FSN (fast, slow, non-moving, new, stockout-aware, few peers), GMROI, recommendations and conflict suppression, Tara answers |
| `a4-large-property` | 5 | 2,000-product reconciliation and insertion-order independence, weekly seasonality, property tests: revenue = sum of sale records, payments never become sales, closing stock = ledger, day-to-day stock continuity, replay-stable, ABC partition |
| `orchestration` | 21 | cached = uncached output (owner and helper), fewer backtests/predictions, second run does no work, one sale recomputes one product and equals a full recompute, each invalidation kind, removed products dropped, helper cost isolation, cache holds no money, offline source scan, network primitives disabled, no import cycles, determinism |

## Results (this machine)
* `npx vitest run Tarazu_ML`: **247 passed, 11 files** = A2 72 + A3 80 + A4 74 + orchestration 21.
* `npm test` (whole repo): 310 passed; one file fails: `tests/tara-freehand.test.ts`.
* A1 parity: V2 `check.mjs` **720/720**, V1 `check.mjs` **1176/1176**.
* `npx tsc --noEmit`: clean.

## The one failing file is not from this work
`tests/tara-freehand.test.ts` reads `ml/tara/data/freehand.jsonl`. `ml/tara` is deleted in the working tree (the handwriting dataset is missing), so the file cannot load. It is left failing on purpose: not disabled, not stubbed.

## Honest gaps
* Tests use invented shops; no real shop ledger was available.
* The date-attribution rule is tested for late sync, but the stock-timing limitation (see ALGORITHMS/ARCHITECTURE) is documented, not eliminated.
* No phone was available; no test is a mobile measurement.
