# Batch ledger migration

## Principle
Existing shops have stock but no batches. Migration only **adds** events. No original event is edited or removed, and `deltasOf` is unchanged, so the stock total of every product is identical before and after.

## Steps
1. `cmd.planOpeningLots()` (owner or helper, read-only) returns
   `{ lots: [{productId, batchId, qtyBase}], skipped: [{productId, reason}] }`.
   Skip reasons: `stock_disputed` (the ledger itself has a stock conflict, so no number to open), `already_has_batches`, `no_stock`.
2. The owner shows the plan and confirms. `cmd.applyOpeningLots()` (owner only; `owner_only` otherwise) writes one `BATCH_OPEN` per lot with `openingLot: true`, `noDate: false`, no dates. Batch ids are derived from the product id, so running it twice writes nothing new.
3. Opening lots are shown as **date unknown**. They are allocated last by FEFO (undated) with a warning, and System A reports `NO_BATCH_DATA` / `DATE_UNVERIFIED`. Dates are added later with `correctDate`; a date is never invented by the migration.
4. Products that are not perishable can be marked `noDate: true` through the same events; that is an explicit statement, different from "unknown".

## Verified (tests/shop/batch-ledger.test.ts)
- totals per product equal before and after
- the original events are still present and unchanged
- idempotent re-run
- disputed stock is skipped, not guessed
- a recount after migration is flagged, not forced

## Rollback
Nothing is deleted. The stock figure never depended on the batch layer, so the layer can be ignored without changing any total. Do not use `BATCH_STATUS written_off` as an undo: that removes sellable stock from the batch view. If a whole device must go back, use `exportBackup` / `restoreBackup` (every event is re-validated with `parseEv`).
