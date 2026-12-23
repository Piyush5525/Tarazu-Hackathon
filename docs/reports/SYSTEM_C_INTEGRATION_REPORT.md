# System C integration report

Scope done: C4 (batch/expiry ledger) and C5 (scanner + catalogue integration), plus the System A live adapter. Not done: anything needing a physical phone, a Bluetooth scanner, or the original 13 packaging photos.

## What was connected

| Requirement | Where | Evidence |
|---|---|---|
| Local catalogue, GTIN normalisation, UPC-E, indexed lookup | `catalogue.ts`, `gtin.ts` | `tests/shop/gtin-gs1-scanner.test.ts`, `persistence.test.ts` (22,008 round trip, survives restart, corrupt/truncated/foreign/unsorted refused, interrupted install keeps the old one) |
| Shop alias beats public catalogue; confirmation required | `resolveScan`, `setupProduct` | `shop-e2e.test.ts` |
| Public data separate from private | two Dexie DBs | `persistence.test.ts` table-list check |
| Decoder: EAN-13/8, UPC-A/E, QR, GS1 DataMatrix, Digital Link | `scanner.ts` + `zxing-wasm` 3.1.9 | generated barcodes + C1 PNG fixtures |
| Two-stage scan, duplicate suppression, no URL following | `Scanner`, `ScanSession`, `gs1.ts` | scanner tests |
| Batch events, FEFO, allocations, returns, write-offs | `batches.ts`, `fefo.ts`, `commands.ts` | `batch-ledger.test.ts` (12) |
| Migration from unbatched stock | `planOpeningLots`/`applyOpeningLots` | `batch-ledger.test.ts`; see BATCH_LEDGER_MIGRATION.md |
| Sync of new events, conflicts | existing event sync, unchanged | `sync-offline.test.ts` (11) |
| System A fed from the real ledger, incremental | `LiveSystemA`, worker | `system-a-live.test.ts`, `live-incremental.test.ts`, `date-correction.test.ts` |

## Honest limits

- **Unsupported formats**: Code 128/39, ITF, Aztec, PDF417 and the rest are not enabled; they are reported as `UNSUPPORTED_CODE` for review, not read.
- **GS1 DataMatrix with real FNC1**: the writer could not generate a true FNC1 symbol, so DataMatrix tests use raw element strings. Real FNC1 symbols are **not verified**.
- **Real packaging photos**: the 13 photos are not in the repo, only `real_reads_for_review.json` (4 of 13 decoded in the earlier C1 run). They cannot be re-run here. C1/C2 earlier results (25/25 generated, 5/5 interpretation) are carried over unchanged, not re-measured against photos.
- **No physical camera**, no low-end Android measurement, no Bluetooth scanner. All numbers are desktop (see SYSTEM_C_TEST_REPORT.md).
- **Refund amount** has no ledger field. A return is a reversal plus a replacement sale at the original prices; the refund is `original paid − new paid`, written into the event reason.
- **System A inputs the ledger does not have**: purchase orders, lead times, closed days, supplier lead times, cost per unit unless a receipt carried one. These are not invented. `LiveSystemA` reports `LEAD_TIME_ASSUMED`, `COST_UNKNOWN`, `NO_FORECAST_CATEGORY`, etc.
- A late recount can leave batches adding up to more than the stock figure. That is flagged `batch_exceeds_stock`; no batch is silently reduced.
- A helper's locally created events that the server rejects stay in its local core (existing behaviour). The rejection is reported; the helper cannot create owner-only events that sync.
- Legacy `tests/tara-freehand.test.ts` still fails because `ml/tara/data/freehand.jsonl` is missing. It was left failing and not disabled.
- A1 provenance and the A2 simulation caveats from the earlier System A reports still apply.

## Licensing

The C3 catalogue is Open Food Facts data, ODbL-1.0. Source, attribution and licence ship with it (`LICENSE_AND_SOURCE.txt`, copied to `frontend/public/data/` by `npm run prep:barcode`, and the manifest repeats the attribution). The UI must show the attribution somewhere reachable (SYSTEM_AC_FRONTEND_HANDOVER.md).
