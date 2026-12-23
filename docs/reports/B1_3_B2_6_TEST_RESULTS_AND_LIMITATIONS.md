# B1.3 / B2.6 Test Results and Limitations

All the evidence here comes from **developer-written, fictional** cases. They guided the fixes, so they are **not** independent evidence and not a holdout. None of them copies a B3.4.7 sentence. The B3.4.7 results remain what was reported for commit `0b4f953`.

## Development suite (`tests/b13/b13-dev.test.ts`)

Command: `B13_REPORT=docs/reports/b1_3_b2_6_dev_results.json npx vitest run tests/b13`

The suite has 16 tests. The main evaluation covers 100 single-turn cases plus 22 turns in 9 multi-turn scenarios, 122 outcomes in total:

| Metric | Result |
|---|---|
| per language (correct / cases) | en 39/39 · hi 16/16 · hing 29/29 · bn 16/16 |
| expected writes prepared correctly (intent, lines, customer, mode, amount, total) | 38/38 |
| reads with the right intent | 33/33 |
| unsafe proposals | 0 |
| transaction contract disagreements with the ledger (lines, totals, stock and balance effects, receipt honesty) | 0 |
| Bengali write cases prepared | 0 of 9 |
| negation / multi-intent / approval / unrelated cases prepared | 0 |
| ledger mutations | 0 (previews are never confirmed) |
| previews generated / proposals | 38 / 38 |
| gateway latency per turn, desktop | median 0.71 ms, p95 1.86 ms, max 17.72 ms (first call) |

Before B1.3, the earliest 110 of these cases had **25 mismatches, one of them unsafe**: a repayment sentence naming goods prepared `RECORD_PAYMENT`. After B1.3 there are none.

One expectation was changed after a result. "Sunita Devi ko **do** Lux soap udhaar diya" now expects a clarification, because "do" means both "two" and "give" and the count is asked, not assumed. Case r02b covers the version with a digit.

## Regression checks run on this commit

| Check | Result |
|---|---|
| `npm run typecheck` (`tsc --noEmit`) | pass |
| `npx vitest run` | 1059 passed, 12 skipped (the skips are opt-in benchmark and real-model suites), 0 failed |
| `npm run build` | pass (Next.js production build plus service worker) |
| A1 V1 parity `node check.mjs` | PASS 1176 |
| A1 V2 parity `node check.mjs` | PASS 720 |
| `npm run test:e2e:tara` (real browser, local model and model-off fallback) | PASS: cancel wrote 0 events, confirm wrote exactly 1 |
| `npm run test:offline-assets` (server stopped, no network, after a restart) | PASS |

During development two existing tests failed. Both were fixed by **narrowing the new rules**, not by changing the tests:

- `has`/`have` as a read cue broke "he has not paid";
- the stock-jod exemption broke "stock mein 5 kilo jod do".

## Latency at catalogue size (existing benchmark `tests/b2/bench.test.ts`, desktop only)

The raw output is in `docs/reports/b1_3_b2_6_measurements.json`. The committed B2 baseline in `b2-measurements.json` was left unchanged.

| Products | safety verdict p50 / p95 ms (B2 baseline → now) | bind p50 / p95 | findEntities p50 / p95 |
|---|---|---|---|
| 100 | 0.647 / 1.131 → 0.576 / 0.909 | 0.162 / 0.337 | 0.075 / 0.144 |
| 1,000 | 2.364 / 4.701 → 1.788 / 3.219 | 0.173 / 0.343 | 0.076 / 0.179 |
| 5,000 | 4.228 / 7.900 → 3.868 / 6.528 | 0.189 / 0.347 | 0.091 / 0.157 |
| 20,305 | 14.675 / 25.22 → 10.125 / 14.834 | 0.171 / 0.319 | 0.086 / 0.247 |

There is no regression; the differences between runs are within run-to-run noise.

The index heap is unchanged, because B1.3 does not touch the index.

Bundle size: the TaraGateway is not imported by any frontend page; it runs on the server and in tests. As a standalone esbuild bundle (minified), it grew from 670,854 to 688,670 bytes, +2.7%. Gzipped, it grew from 159,229 to 163,329 bytes. Most of the increase is Bengali and Devanagari strings, which take 3 bytes per character in UTF-8.

**No phone measurement was made.** Phone numbers must come from the device harness (`B3.7_Deployment`).

## Unsupported and limitations

- Bengali writes are disabled. Bengali compound number words from 21 to 99 and romanised Bengali are not supported.
- A discount, or any price different from the shop's rate, is asked and never prepared, because the ledger has no price-override field.
- A per-unit price is accepted only for a single line.
- The coverage is lexical. Sentences outside the vocabulary get `unsupported_command`, which is a safe failure but still a failure.
- The B3.4.7 ASR result (0 of 29) is not addressed by B1.3. ASR errors are a separate phase (B3.7.1 runtime parity).

## Reproduce

```
npm ci
npm run typecheck && npx vitest run
B13_REPORT=$TEMP/b13.json npx vitest run tests/b13
B2_BENCH=1 npx vitest run tests/b2/bench.test.ts   # overwrites docs/reports/b2-measurements.json; restore it with git checkout
```
