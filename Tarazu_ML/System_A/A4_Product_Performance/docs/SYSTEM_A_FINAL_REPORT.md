# System A final report (A1–A4 + orchestration)

## Status
| Part | State | Evidence |
|---|---|---|
| A1 demand forecasting (V2 model, V1 forest) | Unchanged | parity V2 720/720, V1 1,176/1,176 |
| A2 inventory optimisation | Cache added, numbers unchanged | 72 tests |
| A3 expiry risk | Refactor only (`analyzeOne`), barcode wording corrected | 80 tests |
| A4 product performance | New | 74 tests |
| Orchestration (shared forecast work, invalidation) | New | 21 tests |
| Total under `Tarazu_ML` | | **247/247**; `npm test` 310 pass, `tara-freehand` fails (below) |
| Typecheck | | clean |
| Combined bundle | | 343 KB (124 KB gzip) of a 5 MB budget |

## Standalone vs connected to the real ledger
* **Connected:** A4 `buildFacts` reads a real ledger projection (`shared/core/ledger`). Everything downstream of the facts is pure.
* **Standalone (needs the app to supply input):** A2/A3 take products, history, batches and supplier data as arguments; nothing in the ledger holds batches, expiry, lead times, closed days or categories. No UI, backend route or storage was wired or changed.

## Backend integration requirements
See A4_INTEGRATION_GUIDE.md: batch store, observed lead times, refund amounts, write-off/expiry-loss events, confirmed incoming orders, closed-day calendar, product category, cost on every receipt, server-side role enforcement, worker execution and the invalidation hooks.

## Limitations (kept visible, not hidden)
1. **A1 provenance is unverified.** The model assets came from notebook runs whose training data provenance has not been independently verified. This caveat is carried forward unchanged.
2. **A2 does not beat a matched fixed-stock policy in simulation** (service 87.9% vs 88.4%). Its value today is the explanation, the expiry and budget awareness, and the safety rules, not a proven service gain.
3. **No phone testing.** All timings are desktop.
4. **Profit is only as good as cost data.** Opening stock and uncosted receipts have unknown cost; profit is shown "unreliable" below 90% coverage. The product master cost is deliberately not applied to history.
5. **Late-synced events** move stock timing, not totals; closing stock still equals the ledger.
6. **No refund amount, write-off, closed-day or lead-time data** exists in the ledger; those fields are null unless supplied.
7. **Cold start gains are modest** (1.0–1.6×). The large gains are on repeat runs and single-sale updates.
8. **A4 `analyze` is not incremental yet.**
9. **Unrelated failing test:** `tests/tara-freehand.test.ts` needs `ml/tara/data/freehand.jsonl`; `ml/tara` is deleted in the working tree (missing handwriting dataset). It was already failing before this work and is not disabled.
10. Tests use invented data only.

## Barcode wording
Earlier A3 text said a barcode never carries an expiry date. Corrected: ordinary retail barcodes (EAN/UPC) identify the product; supported GS1 formats (GS1-128, DataMatrix) can carry batch and date attributes. A date read from a code is validated and stored with `source: "barcode"`.

## Reproduce
```
npm run typecheck
npm run test:system-a                 # 247 tests
npm test                              # whole repo; expect only tara-freehand failing
node Tarazu_ML/System_A/A1_Demand_Forecasting/V2/extracted/check.mjs   # run from that folder: 720/720
node Tarazu_ML/System_A/A1_Demand_Forecasting/V1/extracted/check.mjs   # run from that folder: 1176/1176
npm run bench:system-a                # desktop benchmark, ~2 min
npm run example:a4
```
(`check.mjs` was run from inside each `extracted` folder.)

## Readiness
Ready to be called by a backend that supplies the inputs above. Not ready to be shown as real shop numbers until the app records batches, costs on receipts, categories and closed days and a real ledger is replayed through it. The pipeline is advice-only: every recommendation has `autoApply: false`.
