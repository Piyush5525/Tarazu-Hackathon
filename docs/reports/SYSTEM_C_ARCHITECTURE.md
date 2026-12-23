# System C architecture — barcode, catalogue, batches (C4 + C5)

Everything here runs on the phone with no network. The only model-like component is the ZXing decoder (a fixed algorithm, not a trained model that writes anything). No arithmetic comes from a model.

## Layers

```
camera frame ──▶ Scanner (2 stage) ──▶ ScanSession (draft lines, dedupe, review list)
                                           │ codes
                       normaliseGtin / interpretText (GS1)
                                           │
                       resolveScan(book, catalogue)  ──▶ Lookup {shop | public | unknown | invalid | restricted | conflict}
                                           │ person confirms
                       ShopCommands  ──▶ Sink.create(event)  ──▶ DeviceCore (append-only) ──▶ sync (unchanged)
                                           │
                       project(events) ──▶ projectBatches(book) ──▶ LiveSystemA ──▶ A1 / A2 / A3 / A4
```

| Part | File | Role |
|---|---|---|
| GTIN | `shared/core/shop/gtin.ts` | strings only, canonical GTIN-14, EAN-8/13, UPC-A, UPC-E (only when the decoder says UPC-E), restricted prefixes 02/04/2x |
| GS1 | `shared/core/shop/gs1.ts` | element strings (parenthesised or FNC1/GS) and Digital Link. Dates become `DateRec` with source `barcode`, never verified. URL host is ignored and never fetched |
| Catalogue | `shared/core/shop/catalogue.ts` | `parseCatalogue`, `MemoryCatalogue`, `IdbCatalogue` (Dexie DB `tarazu-public-catalogue`, separate from the private DB `tarazu-retail-v1`) |
| Batches | `shared/core/shop/batches.ts` | `projectBatches`, conflicts, `barcodeIndex`, `toBatchRecord` for A3 |
| FEFO | `shared/core/shop/fefo.ts` | `suggestAllocation` |
| Commands | `shared/core/shop/commands.ts` | `ShopCommands` (all writes) |
| Scanner | `shared/core/shop/scanner.ts`, `camera.ts`, `scan-session.ts` | frame pipeline, camera lifecycle, draft |
| Phone sink | `shared/core/shop/client-sink.ts` | wraps `shared/core/ledger/client.ts` |
| System A | `Tarazu_ML/System_A/live/` | `LiveSystemA`, worker protocol |

## Events added (all in `shared/core/ledger/types.ts`, strict zod in `schema.ts`)

| Event | Author | Meaning |
|---|---|---|
| `BARCODE_LINKED {gtin14, productId, symbology?, origin, catalogueRef?}` | owner or helper | a code now names a product |
| `BATCH_OPEN {batchId, productId, lot?, expiry?, bestBefore?, manufactured?, noDate?, receivedOn, openingLot?}` | **owner only** | a batch with no stock-in (opening lots, migration) |
| `BATCH_DATE_SET {batchId, which, date \| null, reason?}` | owner or helper | a date proposal. Concurrent proposals stay side by side |
| `BATCH_RESERVE {batchId, qty, ref?}` | owner or helper | units held back from sale |
| `BATCH_STATUS {batchId, status}` | owner or helper | available / quarantined / damaged / written_off |

Existing events gained optional fields: `STOCK_IN.batch` (receipt + batch in one atomic event), `SaleLine.alloc` (sale + batch allocation in one atomic event), `STOCK_ADJUST.{why: write_off|expired, batchId}`, `PRODUCT_SAVED.{category, shelfLifeDays, expiryTracked}`.
`deltasOf` is unchanged: batch events never change the stock figure, so the ledger totals and every older event still project exactly as before. No SQLite migration is needed; the server stores any `ev.data.k`.

## Rules that are enforced in code

- Remaining of a batch = received + adjustments − confirmed allocations. It can go negative and is then flagged `batch_oversold`. It is never clamped and never topped up from another batch.
- Stock not covered by any batch is shown as an explicit pseudo batch `unbatched:<productId>`.
- Dates: `DateRec {kind: expiry|best_before|manufacture, raw, source, verified}`. A month-only date stays month-precision and is never marked verified. Expiry and best-before are separate fields. `noDate:true` is an explicit "this has no date". Nothing is ever guessed.
- FEFO: earliest date first, undated batches last (with a warning). Expired, held, damaged, written-off, quarantined or conflicting-date batches are skipped. Selling an expired batch needs `overrideBatchIds` and a `reason`.
- Concurrent date corrections (`resolveHeads`): only an owner event that covers every head closes the conflict. A helper's later event is another proposal.
- Barcode identity: if two devices link one code to different products, `barcode_identity` conflict, owner resolves. A shop link always beats the public catalogue.
- Catalogue category is never used for forecasting. A1 gets a category only from the shop's own `PRODUCT_SAVED.category` when it exactly matches an A1 category.
- A helper never receives cost (`toBatchRecord` writes cost 0 for helper; `redactFor` is unchanged on the server).

## Atomicity and idempotency

A sale is one `SALE` event carrying lines, allocations, paid and credit. A receipt is one `STOCK_IN` carrying the batch. Both are created with a deterministic `opId` derived from the draft id, and `DeviceCore.create` is idempotent on `opId`, so a double tap, a replayed scan or a retry after a crash writes one event. Draft ids must match `/^[A-Za-z0-9_-]{6,48}$/`.

## Scan → transaction

A scan only produces a `Lookup`. Nothing is written until a person confirms and the UI calls a command. Unknown codes: manual product setup. Public catalogue hits are suggestions with `needsConfirmation: true`; the person confirms name, unit and price (the catalogue has no MRP, price, expiry or stock, and none is invented). Images are never stored.
