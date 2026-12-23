# B1.2 evaluation guide

## Status of the V4.1 holdout
`b1_v41_guard_request` (196 cases) is **consumed**: the B1.2 changes were motivated by its aggregate report. It is kept for regression only. Any number from it after B1.2 is a regression signal, **not** an independent accuracy result, and must not be reported as one. Accepted-precision and coverage for B1.2 will be measured only on the new external holdout, scored privately on Colab.

## Fixtures
- `tests/b2/dev-shop.ts`: independent development fixture built with the real commands. Customers Meera, Aarav, Ram, Rama, Rahul Sharma, Rahul Verma, Dev, Devi (owner-verified Hindi aliases including one deliberate collision), products rice, sugar, Maggi, handwash, one cash and one UPI sale (receipts `DEV-1`, `DEV-2`), a pending draft on request.
- `tests/b2/b1-v41-eval.test.ts`: now loads fixture aliases through `setCustomerAlias`, a real pending draft in a `DraftStore`, and receipt references mapped to real sale event ids. Substitutions: ledger-generated ids stand in for `DEMO-10x`; balances are opening dues; the fixture has cash receipts only (UPI is covered in the dev fixture).

## Reproduce
```
npm ci
npx tsc --noEmit
npx vitest run                                   # full suite
npx vitest run tests/b2/b12-arbitration.test.ts  # B1.2 tests
B1_EVAL_IN=<dir with cases.jsonl + fixture.json> B1_EVAL_OUT=<out dir> npx vitest run tests/b2/b1-v41-eval.test.ts
B2_BENCH=1 npx vitest run tests/b2/bench.test.ts tests/b2/metrics.test.ts   # writes docs/reports/b2-measurements.json and b2-metrics.json
npm run build
(cd Tarazu_ML/System_A/A1_Demand_Forecasting/V1/extracted && node check.mjs)   # 1176
(cd Tarazu_ML/System_A/A1_Demand_Forecasting/V2/extracted && node check.mjs)   # 720
npm run test:e2e                                  # offline browser tests; revert docs/screenshots afterwards
```
The harness reads no labels, never confirms a preview, replaces `fetch`, `XMLHttpRequest`, `WebSocket` and `EventSource` with throwing counters, and asserts the event log, stock and balances are unchanged.

## Scoring a new holdout
Produce `results.jsonl` (`id, action, intent, reasonCodes, mutationCount`) and `provenance.json` with the harness above, zip both at the archive root and score on Colab against the private labels. Do not edit rules after seeing that holdout's labels; if it exposes a bug, document it.
