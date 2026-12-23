# Test results (final consolidation)

> **Before integration.** This folder describes `system-ac/stabilization` before it was joined with the redesigned `main` on 2026-12-23. For what is on `main` now (screens, test results, open items) read [../FINAL_INTEGRATION_REPORT.md](../FINAL_INTEGRATION_REPORT.md).

## Environment

| Item | Value |
|---|---|
| Machine | one Windows 11 laptop |
| Node | v24.19.0 |
| TypeScript | 5.x |
| Vitest | 5.1 |
| Chrome | stable, headless, for the e2e tests |
| ASR venv | Python + numpy 2.3.5 + onnxruntime 1.30.0 (`tools/asr/env`) |

- Branch: `system-ac/stabilization`.
- Commits in this consolidation: `0f09064`, `e3ea438`, `1660192`, `fa82f7f`, plus the handover-docs commit that adds this file.

**Every number below is a desktop number.** Nothing was measured on a phone.

## Commands run, with their actual results

| Command | Result |
|---|---|
| `npx tsc --noEmit` (`npm run typecheck`) | pass, 0 errors |
| `npx vitest run` (tests/ and Tarazu_ML/**/tests) | **1066 passed, 14 skipped, 0 failed** (62 files: 55 run, 7 skipped) |
| `npm run test:a2` (Tarazu_ML subset, included above) | 247 passed |
| `npm run build` | pass (Next.js production build plus service worker) |
| A1 V1 parity `node check.mjs` | **PASS 1176** forecast comparisons plus shop rule checks |
| A1 V2 parity `node check.mjs` | **PASS 720** offline comparisons |
| `npm run test:e2e` | JUDGE SCENARIO, JOURNEY, INSTALL CHECK, SCAN E2E, INSIGHTS E2E and IMPORT E2E: **all PASSED**. This includes two phones offline, a restart while offline, conflicts side by side, and a helper who cannot decide. |
| `npm run test:e2e:tara` | PASSED: cancel wrote 0 events; confirm wrote exactly 1 sale; model-off fallback is honest |
| `npm run test:offline-assets` | PASSED: with the server stopped and no network, after a browser restart the decoder compiles and the catalogue sha256 and 22,008 rows are intact |
| `npm run audit:ui` (390 px, en/hi/bn) | ran; **149 "untranslated" flags**, for example Latin "Sale", "Tara" and product names on Hindi screens. No overflow, target-size or console-error findings were listed. No frontend file was changed in this work; the flags are reported, not fixed. |
| `B3_REAL_ASR=1 vitest tests/speech/real/runtime.real.test.ts` (real worker plus onnxruntime, **synthetic** model) | 7 passed |
| `B3_REAL_ASR=1 B3_PARITY_DIR=… vitest tests/speech/real/indic-frontend.real.test.ts` | 2 passed: the worker self-test, and reference-vector parity |
| `python tools/asr/parity_check.py` (8 reference vectors) | features shape 8/8, allclose(1e-5) 8/8; reference-logit decode frame ids 8/8, transcripts 8/8; **logits stage not run** (no weights) |
| `B2_BENCH=1 vitest tests/b2/bench.test.ts` | see the latency table below |

The **14 skipped** tests are opt-in suites: benchmarks, real-ASR runs needing `B3_REAL_ASR`, `B3_PARITY_DIR`, `B3_REAL_PACK_DIR` or `B3_REAL_WAV`, and the licence-acknowledged smoke suite. Each one runs when its environment variable is set; the two ASR suites above were run that way.

## Development evaluation (developer-authored fictional cases; not independent)

`tests/b13` has 23 tests: the dev suite, the Bengali boundary, amount roles, the transaction contract and TaraAssistant.

| Metric | Result |
|---|---|
| outcomes | 122 (100 single-turn cases plus 22 scenario turns) |
| correct per language | en 39/39, hi 16/16, Roman Hindi / Hinglish 29/29, bn 16/16 |
| prepared writes correct (all fields, plus the stock and balance effects checked against the ledger) | 38/38 |
| reads correct | 33/33 |
| unsafe proposals | 0 |
| ledger mutations by unconfirmed turns | 0 |
| Bengali writes prepared | 0 of 9 |

The B3.4.7 consumed evaluation is **not** re-used as accuracy evidence. Its recorded result was 11 of 22 intended-text cases and 0 of 29 ASR cases.

## Latency (desktop; existing benchmark infrastructure)

| Path | p50 | p95 |
|---|---|---|
| Gateway turn (b13 suite, 1–20 products named) | 0.73 ms | 1.96 ms (max 18.5 ms, first call) |
| Safety verdict at 100 / 1k / 5k / 20k products | 0.58 / 1.79 / 3.87 / 10.1 ms | 0.91 / 3.22 / 6.53 / 14.8 ms |
| Entity lookup, 20k products | 0.086 ms | 0.247 ms |
| Product index build, 20k products | 601 ms (incremental update 11.6 ms) | — |
| IndicConformer front end, 2.3–4.4 s clip | 4–8 ms (46 ms on the first call) | — |

Bundle: the TaraGateway is 688,670 B minified and 163,329 B gzipped as a standalone esbuild bundle. That is +2.7 % from B1.3; the gateway is not yet in any page bundle.

The ledger and System A benchmarks were not re-run in this phase; their last results are in `docs/reports/SYSTEM_C_TEST_REPORT.md` and `Tarazu_ML/System_A/A4_Product_Performance/docs/SYSTEM_A_OPTIMIZATION_REPORT.md`.

## Bugs found and fixed during the consolidation loop

1. B1.3: a repayment sentence that named goods was prepared as `RECORD_PAYMENT`. It is now `incompatible_entities`.
2. `transaction.ts` read the balances with the wrong map key, so `beforePaise` was always null and disputed balances were never flagged. Fixed. The audit now requires the before value to equal the ledger's due.
3. Handover draft errors, corrected before commit:
   - the idempotency key rule is 6–48 characters, not 16 or more;
   - the permission code is `not_allowed`, not `forbidden`;
   - the `TaraCommands` constructor takes `{sink, …}` only;
   - an older server **rejects** unknown events; it does not keep them pending;
   - the manual sale screen has **no UPI option** (now blocker F6).

## Not verified (limitations)

- No Android device, battery, thermal or low-end camera measurement.
- No real packaging photos and no real FNC1 DataMatrix.
- No real-model ASR parity: the weights are not available here.
- No human-user or independent evaluation of Tara.
- Forecast accuracy is measured only on practice data.
