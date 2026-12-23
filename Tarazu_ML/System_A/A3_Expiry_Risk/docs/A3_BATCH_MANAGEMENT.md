# A3 batch management

## 1. Contract `tarazu.batch/1`

One record per received batch. A product and a barcode can have many batches. **An ordinary retail barcode (EAN-13, UPC-A, EAN-8) identifies the product and carries no date**, so for most packs the date comes from the label (typed, or read from a photo and confirmed). Some supported GS1 formats (GS1-128, GS1 DataMatrix, GS1 QR with Application Identifiers) *can* carry batch/lot (AI 10), expiry (AI 17), best-before (AI 15) and production date (AI 11). A date taken from such a code is still validated like any other date and keeps `source: "barcode"`, so the owner can see where it came from. Nothing in A3 assumes a barcode has, or lacks, a date; it only records what was read and from where.

| Field | Meaning |
|---|---|
| `schema` | must be `"tarazu.batch/1"`; any other value is rejected by `parseBatchRecord` |
| `shopId`, `productId`, `variantId?`, `barcode?`, `batchId`, `mfrBatchNo?` | identity; `batchId` unique per shop |
| `manufacturedOn?`, `expiry?`, `bestBefore?` | `BatchDate` (below) |
| `receiptDate` | ISO date goods arrived (FEFO tie-break) |
| `qtyReceived`, `qtyRemaining`, `qtyReserved` | integers in base units. Reserved is **part of** remaining, never added on top |
| `costPaise` | integer paise for the whole `qtyReceived` (owner-only) |
| `supplierId?`, `status` | `available`, `quarantined`, `damaged`, `written_off`, `consumed` |
| `modified` | `{at, byActorId, byRole, rev}` |

`BatchDate` keeps `raw` text, `precision` (`day`/`month`/`year`), `verification` (`unverified`/`verified`/`conflict`/`invalid`), `source`, `earliest`, `latest`, `alternates`, `problem`, `assumptions`.

### Date cases

| Input | Result |
|---|---|
| `14/03/2025`, `2025-03-14`, `14 Mar 2025`, Hindi/Bengali digits | day precision. `DAY_FIRST_ASSUMED` is recorded for slash dates |
| `03/2025`, `Feb 2024` | month precision: earliest = 1st, latest = last day (leap-aware) |
| `2026` | year precision |
| `30/02/2025`, `29/02/2025`, `13/13/2025` | `invalid` (`DAY_NOT_IN_MONTH`, `MONTH_OUT_OF_RANGE`), no date kept |
| `03/25`, `14/03/25` | `invalid` (`TWO_DIGIT_YEAR_AMBIGUOUS`), never guessed |
| year outside 2000-2100, empty, free text | `invalid` with a reason |
| two readings that disagree | `conflict`: both kept in `alternates`, nothing auto-resolved |
| no date | unknown: sellable, last in FEFO, flagged `NO_EXPIRY_DATE` |

A month-only or year-only date is planned from its **earliest** possible day (pessimistic) and flagged for review. Between earliest and latest the batch is `date_uncertain_window`: held, not sellable, until someone checks the pack. After latest it is expired.

## 2. States and policy

`available`, `expired` (last day sellable, next day expired), `past_best_before`, `date_uncertain_window`, `quarantined`, `damaged`, `written_off`, `consumed`, `conflict` (negative remaining or invalid quantities, counted as zero and shown).

Best-before is a quality date, expiry a safety date. `afterBestBefore` is `block`, `review` (default, held for the owner) or `allow` (sellable with a warning). Expired or use-by stock is never sellable under any setting. Prediction never recommends selling stock that is not sellable.

## 3. FEFO

Order: earliest cutoff, then earliest receipt date, then `batchId`; unknown dates last. The order does not depend on input order (property-tested). `suggestAllocation` skips unsellable and reserved stock and may span batches. `applyConfirmedSale` takes the batches the person actually picked.

## 4. Persistent schema changes the app still needs (not done)

**A3 is not wired into the live ledger.** The ledger today has `book.stock` per product and `SALE` lines with no batch id. Fixtures and the adapter contract exist; storage does not. To go live:

1. A `batches` store (IndexedDB table or event-derived projection) keyed `(shopId, batchId)`, indexed by `productId` and `barcode`.
2. New append-only events: `BATCH_RECEIVED`, `BATCH_DATE_SET` / `BATCH_DATE_CORRECTED`, `BATCH_STATUS_SET` (damaged, quarantined), `BATCH_WRITTEN_OFF`. Corrections are new events, never edits.
3. `SALE` lines gain an optional `allocations: [{batchId, qty}]`; stock per product must equal the sum of batch remainders (the adapter reports a `BATCHES_DISAGREE_WITH_LEDGER` issue when not).
4. `PURCHASE` / receipt events gain an optional batch block (expiry text, manufacturer batch number, cost for that batch, owner-only).
5. Alert state (`AlertState[]`) persisted per device; ids are stable so two devices converge.
6. Sync: batch events merge like other events; competing absolute date edits stay side by side as a conflict and only the owner resolves.
7. A helper device never stores or receives `costPaise`.

## 5. Migration of unbatched inventory

Existing shops have stock but no batches. `migrateUnbatched(book, shopId, asOf, actor)` reads the projection (read-only) and:

1. For every product with positive stock creates one batch `legacy:<productId>` with quantity = ledger stock, **unknown expiry**, cost = stock x current cost **only when the actor is the owner** (helpers get 0).
2. Products with negative or disputed stock are returned in `negative` and not turned into batches; the conflict stays visible.
3. `reconcileWithLedgerStock` checks batch totals against the ledger and reports a difference instead of absorbing it.
4. The legacy batch is flagged for review (`NO_EXPIRY_DATE`) and sorts last in FEFO, so it neither hides nor invents anything.
5. As real batches are received or the owner counts the shelf, the legacy batch is reduced by write-off/adjustment events and real batches take over. Only products that carry an expiry need this (`expiryRequired`).

Rollout order: expiry-bearing categories first (dairy, bakery, packaged food), owner enters dates while receiving new stock, old stock stays in the legacy batch until sold.
