# Frontend handover (no UI was changed by this work)

All logic is headless. Import from `shared/core/shop/*`. Every user-visible string the UI shows for a problem code or quality code must go through `useT()` (en/hi/bn). CLAUDE.md UI rules apply (48 px targets, Listen button, read-back before every save, green yes / red no).

## Assets
`npm run prep:barcode` (also run by `dev` and `build`) writes `frontend/public/vendor/zxing_reader.wasm`, `frontend/public/data/india_catalogue.json.gz`, `LICENSE_AND_SOURCE.txt`, `catalogue.manifest.json`. These folders are git-ignored. **The service worker generator (`gen-sw.mjs`) precaches everything in `public/` except `/ocr/`**, so the wasm and catalogue will be precached (about 1.4 MB). If that is too heavy for first install, exclude `/vendor/` and `/data/` in `gen-sw.mjs` the same way `/ocr/` is handled and fetch on first use. Decision for the frontend owner.
**Show the ODbL attribution** (text in the manifest `note` and `LICENSE_AND_SOURCE.txt`) somewhere reachable, e.g. settings → About.

## Setup on the phone
```ts
import { clientSink } from "shared/core/shop/client-sink";
import { ShopCommands } from "shared/core/shop/commands";
import { IdbCatalogue } from "shared/core/shop/catalogue";
const cat = new IdbCatalogue();                       // DB "tarazu-public-catalogue"
// first run: const bytes = new Uint8Array(await (await fetch("/data/india_catalogue.json.gz")).arrayBuffer()); await cat.install(bytes);
const cmd = new ShopCommands(clientSink(), cat, { tzOffsetMin: 330 });
```
`install` is transactional; same hash is a no-op; a corrupt or foreign file throws `CatalogueError` (`not_gzip_or_json | wrong_schema | missing_attribution | bad_rows | unsorted | bad_field_layout`) and the old catalogue stays. `cat.verify()` and `cat.count()` exist for a health screen.

## Scanner lifecycle
```ts
const engine = zxingEngine(() => import("zxing-wasm/reader"), { url: "/vendor/zxing_reader.wasm" });   // lazy, no CDN
const scanner = new Scanner(engine);            // DEFAULT_SCAN: preview 640 px, 120 ms min gap, retry every 1200 ms, max 2 retries/attempt, max 16 MP
const camera = new CameraController(adapter);  // adapter.open({facing, ideal}) => {stop(), setTorch?()}
camera.on(state => ...)   // idle | starting | scanning | paused | denied | unavailable | in_use | error
await camera.start();  camera.stop();  camera.onVisibility(document.hidden);   // pauses and RELEASES the camera when hidden
```
Per frame: `const out = await scanner.scanFrame({data,width,height})` → `{skipped?: "too_soon"|"busy"|"same_frame"|"retry_budget", stage: 0|1|2, codes: Decoded[], ms}`. Call `scanner.newAttempt()` when the shopkeeper aims at a new pack. Stage 2 (bounded high-resolution retry) only runs after stage 1 misses. Only EAN-13, EAN-8, UPC-A, UPC-E, QR, DataMatrix are read; anything else is not reported as a product.
Then: `res = cmd.scan({text, format, symbologyId?})` and `session.add([{code, res}], Date.now())`. Never open a URL found in a QR code. Digital Link hosts are ignored.

## ScanSession
`add(resolved[], nowMs) → SessionView`, `bump(gtin14, by)`, `setQty(gtin14, n)` (explicit quantity; repeated frames do not add), `remove`, `dismiss(code, gtin14?)`, `clear`, `view()`.
`SessionView = {lines: DraftLine[], review: Review[], ignoredDuplicates}`.
`Review.code`: `MULTIPLE_CODES_IN_FRAME | INVALID_CODE | UNSUPPORTED_CODE | CONFLICTING_IDENTITIES | RESTRICTED_NUMBER | UNKNOWN_PRODUCT | NEEDS_CONFIRMATION`. Anything in `review` must be shown for a person to decide; none of it is auto-accepted. A bare manual-entry fallback is `cmd.scan({text: digits, format: "EAN13"})`.

## Lookup (response of `cmd.scan(...)`: `{symbology, lookup, gs1?, dates?, lot?, warnings}`)
| `lookup.status` | Meaning | UI |
|---|---|---|
| `shop` | known shop product (`productId`, `origin`, `publicHint`) | add to bill |
| `public` | in the public catalogue; `suggestion`, `needsConfirmation: true` | confirm name/unit/price, then `setupProduct` |
| `unknown` | nowhere | manual `setupProduct` |
| `invalid` | `reason` (bad check digit, length, characters, `unsupported_payload`) | ask to rescan or type |
| `restricted` | in-store number (prefix 02/04/2x); never matched to the catalogue | link manually |
| `conflict` | two products claim this code (`productIds`) | owner resolves |
`dates` read from GS1 codes are **unverified**, source `barcode`; show them as "from the pack, please check".

## Commands (all `Promise<{ok:true, events, ...} | {ok:false, problem, detail?}>`)
IDs: `draftId`, `saleId`, `returnId`, `countId`, `opId` must match `/^[A-Za-z0-9_-]{6,48}$/`. Generate one per screen visit and **reuse it on retry** (idempotency); a new id means a new transaction.
| Method | Input | Extra result |
|---|---|---|
| `setupProduct` | `{draftId, name, baseUnit, unitLabel, ratePaise, rateBase, gtin14?, origin?, category?, shelfLifeDays?, expiryTracked?, aliases?, costPaise? (owner)}` | `productId` |
| `linkBarcode` | `{draftId, productId, gtin14, symbology?, origin?, catalogueRef?}` | |
| `receive` | `{draftId, productId, qtyBase, costPaise?, supplier?, batch?: {mode:"existing",batchId} \| {mode:"new", lot?, expiry?, bestBefore?, manufactured?, noDate?, receivedOn?} \| {mode:"none"}}` (`DateIn = {raw, source?, verified?}`) | `batchId?`, `needsVerification[]` |
| `previewSale` | `lines:[{productId, qtyBase}]` | per line `fefo` suggestion, `tracked`, `totalPaise` (read-only) |
| `completeSale` | `{saleId, customerId?, paid: "full"\|"none"\|paise, lines:[{productId, qtyBase, alloc?:[{batchId,qty}]}], allowUnbatched?, overrideBatchIds?, reason?}` | `totalPaise`, `creditPaise` |
| `refundSale` | `{returnId, saleEventId, returns:[{productId, qtyBase}]}` | `refundPaise`, `dueChangePaise` |
| `returnToStock` | `{returnId, productId, qtyBase, batchId?}` | |
| `recountProduct` / `recountBatches` | `{countId, productId, countedBase}` / `{countId, productId, counts:[{batchId, counted}]}` | `deltas` |
| `writeOff` | `{opId, productId, batchId, qtyBase, why: "write_off"\|"expired"\|"damaged", reason?}` | |
| `correctDate` | `{opId, productId, batchId, which: "expiry"\|"best_before"\|"manufacture", date: DateIn\|null, reason?}` | `needsVerification` |
| `reserve`, `setBatchStatus` | see types in `commands.ts` | |
| `planOpeningLots` / `applyOpeningLots` | none (owner) | see BATCH_LEDGER_MIGRATION.md |

Sale flow: `scan` → `previewSale` (shows FEFO batches, warnings) → person edits/confirms read-back → `completeSale` with the confirmed `alloc`. A scan never writes.

## Problem codes
`no_lines, bad_qty, unknown_product, unknown_customer, unknown_batch, bad_amount, credit_needs_customer, paid_too_much, batch_not_enough, batch_not_sellable, allocation_too_big, allocation_incomplete, batch_belongs_to_other_product, invalid_date, date_before_receipt_warning, owner_only, name_needed, bad_rate, barcode_invalid, barcode_taken, draft_needed, sale_not_found, sale_already_reversed, return_too_big, nothing_to_open, stock_disputed, new_batch_needs_choice`. Each needs a three-language message and a plain next step.

## Permissions
- Owner only: `BATCH_OPEN` (opening lots), `RESOLUTION`, any cost field. Helper calls return `owner_only`; if a forged helper event reaches the server it is rejected by `allowed()`.
- Helper reads: `cmd.batches("helper")` and `LiveSystemA.setViewer("helper")` give cost 0 / no cost data. Do not render cost for the helper.
- Server `redactFor` still strips helper costs on sync.

## Conflicts to display
`projectBatches(book).conflicts: ShopConflict[]` with `kind: batch_date | batch_oversold | barcode_identity | batch_exceeds_stock`, `open`, `entity`. Show them side by side. Owner closes with the existing resolve flow: a `RESOLUTION` ack for entity `batch:<id>` or `product-batches:<pid>` (oversold / exceeds), or an owner `correctDate` that covers all competing proposals (dates). Never auto-pick.

## System A
Instantiate `Tarazu_ML/System_A/live/worker-entry.ts` as a Web Worker, post `init` then `events` and `refresh` messages (SYSTEM_A_LIVE_INTEGRATION.md). Show each product's `quality` codes beside its number.

## Remaining native / device work
Bluetooth HID scanner entry, real camera adapter (`getUserMedia` → `CameraAdapter`, `ImageCapture` for stage 2), torch UI, attribution screen, i18n strings for all codes above, physical tests (OFFLINE_DEVICE_TESTING_GUIDE.md).

---

# Addendum (stabilization): what changed for the frontend

No presentation file was touched. These are the new headless pieces the UI will call.

## Service worker and offline assets
`gen-sw.mjs` now keeps `/vendor/` (decoder) and `/data/` (catalogue) **out of the per-build shell cache**. They live in `tarazu-assets-v1`, keyed by content hash, and survive app updates. The worker syncs them on activation and when it receives the message `"sync-assets"`; it replies `{type:"assets", report:[{url, action:"kept"|"downloaded"|"failed", error?}]}`. The app should post `"sync-assets"` once after start when online and show a "scanner not ready" state if a report entry says `failed`. A partial or corrupt download never replaces a good copy.

## Catalogue install and update (`shared/core/shop/catalogue-update.ts`)
```ts
const r = await updateCatalogue({ fetch, store: idbCatalogue, parts: new IdbParts(Dexie), net: {online, saveData, effectiveType}, allowLarge?: boolean, onProgress? });
// r = { plan: {action:"none"|"wait"|"download", reason, bytes, resumeFrom?}, installed: boolean, error?: string }
```
`plan.action === "wait"` with `reason: "slow_connection_needs_yes"` means ask the person ("download 411 KB?") and call again with `allowLarge: true`. `reason: "offline"`: try later. When already current only the ~500 byte manifest is read.

## Refunds are structured
`REVERSAL.refund` = `{amountPaise, method:"cash"|"none", dueChangePaise, originalTotalPaise, originalPaidPaise, keptTotalPaise, keptPaidPaise, lines, keptSaleOpId?}`. Read with `refundsOf(book)`; check with `auditAccounts(book)` (`shared/core/shop/accounting.ts`). Older reversals have no `refund` and are listed with `structured:false`; show them as "older entry, no refund detail".

## Tara commands (`shared/core/shop/tara-commands.ts`)
See SYSTEM_AC_STABILIZATION_REPORT.md for the full contract. The UI owns the confirmation: show `preview`, and only when the person presses the green button call again with `confirmation: {previewHash}`.
