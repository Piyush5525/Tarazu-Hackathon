# System A + C stabilization report

Branch `system-ac/stabilization`. Nothing was merged into `main`. No model was trained. No frontend presentation, styling, layout or UI/UX file was changed (the only frontend-folder files touched are two build scripts: `frontend/scripts/gen-sw.mjs` and the new `frontend/scripts/prep-barcode.mjs`, plus `frontend/scripts/sw-assets.src.js`).
All timings are from one desktop (AMD Ryzen 7 7435HS, 16 threads, 25 GB, Node 24, Chrome headless). **None is a phone number.** No physical-device test was run.

## 1. What was reviewed and how it is organised

| Area | Where | Committed? |
|---|---|---|
| System A (A1 to A4, orchestration, live adapter) | `Tarazu_ML/System_A/` | yes, with the result zips and extracted artifacts |
| System C (C1 recognition, C3 catalogue, ODbL licence file) | `Tarazu_ML/System_C/` | yes |
| Shop logic (GTIN, GS1, catalogue, batches, FEFO, scanner, commands, accounting, Tara commands) | `shared/core/shop/` | yes |
| Ledger changes | `shared/core/ledger/` | yes |
| Tests | `tests/`, `tests/shop/`, `Tarazu_ML/**/tests/` | yes |
| Docs | `docs/reports/`, `docs/retired/` | yes |
| Generated assets (`frontend/public/vendor`, `frontend/public/data`, `sw.js`) | built by `npm run prep:barcode` / `build` | no (ignored) |
| `Tarazu-App-Demo.mp4`, `Tarazu-Explainer.mp4`, `Tarazu-Pitch-Deck.pptx` (62 MB of demo media at the repo root) | | **not committed**, left as they were. Your call. |
| Deletion of `ml/` (Tara training scripts, Modelfile, system prompt, handwriting folders) | | **not committed**. Your working tree has them deleted; the branch still contains them in history. Tara integration may want `ml/tara/system_prompt.txt` and `Modelfile`, so I did not record that deletion without asking. |

Secret scan over everything committed (private keys, `sk-`, `AKIA`, `ghp_`): no hits. `.env` is ignored; I did not open it. `.gitignore` additions: Python caches and virtual environments, notebook checkpoints, model weights (`*.safetensors *.gguf *.ckpt *.pth *.pt`), `.env.*` (keeping `.env.example`), the generated asset folders.

## 2. `tests/tara-freehand.test.ts`: retired, but not because of handwriting

Your assumption was that this test belongs to the discontinued handwriting pipeline. It does not. It runs 70 phrasings through Tara's **rules parser** (`shared/ai/tara/rules.ts`), which is active and needed for the Tara integration. It was failing because its data files (`ml/tara/data/freehand*.jsonl`) were **never in git**: the `data/` rule in `.gitignore` matched them, and the `ml/` folder is now gone from disk. The data cannot be recovered.
Action: the test file is archived at `docs/retired/tara-freehand.test.ts.txt` with `docs/retired/README.md` explaining that 70 regression cases for an active module are lost, what coverage remains (`tara-rules`, `tara-mass-regressions`, `tara-commands` tests), and how to rebuild it. It is not hidden; it is documented as lost coverage.

## 3. Sale commit latency (405 ms at 1,000 products)

**Profile (62,000 events, `node --cpu-prof`).** The cost is a full replay of every event after every local save. Top self-times over three replays: `project` 257 ms, its inner closures 173 ms, garbage collection 119 ms, `walk` 89 ms, `deltasOf` 66 ms (about 215-330 ms per replay, the first being slowest). The comparator recomputed each event's clock sum on every comparison. IndexedDB writes and analytics scheduling were not the cause here (analytics already runs deferred).
**Fixes, both consistency-checked:**
1. `project()` computes each event's logical-clock sum once instead of per comparison (same order, same result).
2. **Incremental append** (`extendProjection` in `shared/core/ledger/project.ts`, used by `DeviceCore.create`). A freshly created local event has seen everything the phone holds, so it sorts last and is concurrent with nothing. For plain movements (sale, stock-in, stock adjust, credit given, and the barcode/batch events) on entities that have no conflict and stay non-negative, the new book is the previous book plus that one movement. Anything else (payments, counts, balance sets, reversals, resolutions, saves of products or customers, anything that would make stock or due negative, any entity with a conflict) falls back to the full replay. Older book objects are never mutated.
**Evidence it is the same book:** `tests/ledger-incremental.test.ts` runs 8 seeded random sessions of 400 steps on two phones with every event kind, and after every single event compares the incremental book with a full replay (events, maps, conflicts, status, effects). 9/9 pass, plus all 31 earlier ledger, property and sync tests.

| Products (events) | Sale commit before to after (median) | Receipt commit | One sale to analytics refresh |
|---|---|---|---|
| 100 (6,200) | 15.1 to 2.7 ms | 21.4 to 4.8 ms | 19.5 to 20.4 ms |
| 500 (31,000) | 131 to 18.9 ms | 208 to 27.4 ms | 138.6 to 93.2 ms |
| 1,000 (62,000) | **405 to 59 ms** | 457 to 83 ms | 369 to 208 ms |

The p95 at 1,000 products is still about 400 ms because the first save after opening has no book to extend and does one full replay (it is the max of 20 samples). Remaining median cost (about 59 ms) is the batch projection (`projectBatches`, 54 ms at this size), which still runs once per new book; making that incremental is the next step and was not done. Cold analytics start at 1,000 products is 3.3 s on this desktop and belongs in the worker.

## 4. Offline scanner and catalogue after install

Large assets (decoder 959 KB wasm, catalogue 411 KB gzip) now live in their own cache `tarazu-assets-v1` keyed by SHA-256, separate from the per-build shell cache, so a new build does not re-download them. A download is read fully, size-checked and hash-checked before it is stored; an interrupted or corrupt download keeps the old copy; assets no longer listed are removed.
Evidence:
* `tests/sw-offline.test.ts` (7): install, offline serving with zero network calls, unchanged assets fetch nothing, only the changed asset is fetched, truncated/corrupt/offline update keeps the old copy and a later good connection completes it, wrong size or 404 refused, removal of unlisted assets.
* `e2e/offline-assets.mjs` (`npm run test:offline-assets`), **real Chrome, real production build, real service worker**: after one online visit the browser is closed, the shop server is **stopped**, the browser is reopened with the same profile, the app opens, the wasm compiles, and the catalogue's SHA-256 equals the shipped file with 22,008 rows. PASSED. `e2e/install.mjs` and `e2e/journey.mjs` also still pass.
* Not verified: a service-worker upgrade across two real builds in a browser (the logic is unit-tested), Safari/iOS, Android WebView, storage eviction under low disk.

## 5. Catalogue install and update strategy (`shared/core/shop/catalogue-update.ts`)
1. Read the manifest (about 500 bytes, never cached). It carries the content hash and size.
2. Same hash as what is installed: stop. Nothing else is downloaded.
3. Metered or slow connection (`saveData`, `2g`, `slow-2g`): return `wait / slow_connection_needs_yes` with the byte count; the UI asks, then calls again with `allowLarge`.
4. Download in 128 KB ranges; progress is kept in IndexedDB (`IdbParts`), so a dropped connection or a restart resumes where it stopped (tested: only the missing bytes are fetched again). A server that ignores `Range` still works.
5. Whole-file SHA-256 check, then the existing transactional install. Corrupt: the partial is discarded and the installed catalogue is untouched. A hostile manifest cannot choose the download URL.
Tests: `tests/shop/catalogue-update.test.ts` (7). Not built: row-level delta patches (they would need a diff format and a signed delta chain; today an update re-downloads the file, 411 KB, only when the hash changed).

## 6. Payments, refunds and udhaar
Review findings:
* The ledger has no hidden clamps; a payment above the due creates an advance (negative due), allowed by design. The Tara layer blocks it unless `allowAdvance` is set and warns on a payment identical to one just recorded (the ledger flags such pairs as a duplicate-payment conflict).
* **Refund amounts were only free text** in the event reason. Fixed: `REVERSAL.refund` (optional, strict) holds `amountPaise`, `method`, `dueChangePaise`, original and kept totals/paid, returned lines and the replacement bill's opId. The schema refuses a refund that does not equal original paid minus kept paid, or whose method disagrees with the amount.
* `shared/core/shop/accounting.ts`: `refundsOf(book)` (one audit row per cancelled bill, flags problems) and `auditAccounts(book)`, an independent re-addition of every effective event compared with the projection (customer dues, stock, refund consistency). Entities that carry a count, balance-set or resolution, or are disputed, are skipped and counted, not forced.
* **Compatibility.** The field is optional and old events are untouched; no migration. Old reversals show as `structured:false`, never guessed. A server or phone still running the previous code would reject the new field, so deploy the server before phones, then phones. `parseEv` on backup restore accepts both.
Tests: `tests/shop/accounting-audit.test.ts` (7): 6 random sessions of 80 operations (cash and credit sales, payments, credit given, partial refunds, syncs on two phones) after which both phones are identical and the independent audit finds nothing; and a test proving the audit does flag a bad refund.
Business decisions left open: whether a helper may issue cash refunds (today the ledger allows it, as the existing app does; `policy.helperMaxRefundPaise` can cap it); whether the shop wants a refund method other than cash/none (store credit).

## 7. Typed command interface for Tara (`shared/core/shop/tara-commands.ts`)

```ts
const t = new TaraCommands({ sink, catalogue?, now?, tzOffsetMin?, shopName?, sync?: () => SyncSnapshot, analytics?: AnalyticsPort, policy?: { helperMaxRefundPaise? } });
await t.execute({ command, input, idempotencyKey?, confirmation?: { previewHash } }): Promise<Reply>
```
`Reply` is one of: `ok {data}` (reads) · `needs_confirmation {preview, previewHash}` · `done {eventIds, result}` · `already_done {eventIds}` · `refused {code, detail?, preview?, previewHash?}`. `preview = {title, numbers, lines?, warnings[], blocking[]}`; every number comes from the ledger or System A, never from a model.

| Command | Kind | Roles | Input (strict; unknown fields refused) | Notes |
|---|---|---|---|---|
| `product.lookup` | read | owner, helper | `{query?, barcode?:{text,format}, productId?}` | cost shown to owner only |
| `stock.receive` | write | owner, helper | `{productId, qtyBase, costPaise?(owner), supplier?, batch?}` | uses `ShopCommands.receive` |
| `sale.cash` | write | owner, helper | `{customerId?, lines[{productId,qtyBase}], allowUnbatched?, overrideBatchIds?, reason?}` | FEFO allocation shown in the preview |
| `sale.credit` | write | owner, helper | `{customerId, paidPaise=0, lines, ...}` | customer required |
| `payment.record` | write | owner, helper | `{customerId, amountPaise, allowAdvance?, note?}` | shows due before and after |
| `customer.balance` | read | owner, helper | `{customerId? | query? | top?}` | dues, advance, last payment |
| `sale.return` | write | owner, helper | `{saleEventId, returns[{productId,qtyBase}]}` | writes structured refund |
| `alerts.expiry` | read | owner, helper | `{maxRows?}` | System A through `AnalyticsPort` |
| `reorder.recommend` | read | owner, helper | `{maxRows?}` | cost nulled for helper (twice) |
| `report.sales` | read | owner, helper | `{from,to,by?}` | equals the ledger summary; adds refunds |
| `report.profit` | read | **owner** | `{from,to}` | costs from real receipts; lines with no cost are listed, not guessed |
| `sync.status` | read | owner, helper | `{}` | host-provided state plus open conflicts |
| `reminder.draft` | read | owner, helper | `{customerId?, minDuePaise?, top?, lang}` | text only (en/hi/bn); never sent; skips disputed dues |

Rules enforced for every command:
* **Validation**: strict schema, ids, integer paise/units; domain checks reuse `ShopCommands` (credit needs a customer, overpaying, batch availability, expired stock override).
* **Roles**: refused with `not_allowed`; helper never receives cost.
* **Confirmation**: a write returns a preview and a hash; only a call carrying the same hash writes. If the shop changed in between, the hash differs and the reply is `stale_preview` with the new preview. Tara cannot confirm on the person's behalf; the UI owns the green button.
* **Idempotency**: every write needs a key (6-48 characters); the key becomes the operation id. A repeated key (double tap, crash, restart, after a sync) returns `already_done`. Limitation: reusing a key with *different* input returns the first transaction and writes nothing; it does not report the mismatch.
* **Conflicts**: disputed stock or dues appear as warnings; the command still requires confirmation. There is no command that writes a `RESOLUTION`; `resolve` is `unknown_command`. Tested with two offline phones selling the last packet: both writes survive, the conflict is open and visible through `sync.status`.
Tests: `tests/shop/tara-commands.test.ts` (17).

## 8. Test results (final run)
* `npx vitest run`: **32 files, 424 tests, all pass** (includes 247+ System A/C tests, 76+ shop tests, 9 incremental-ledger, 7 service-worker, 7 catalogue-update, 17 Tara-command, 7 accounting).
* `npx tsc --noEmit`: clean.
* A1 parity: V1 `check.mjs` 1176/1176, V2 720/720.
* `node e2e/offline-assets.mjs`, `e2e/install.mjs`, `e2e/journey.mjs`: all PASSED in real Chrome (desktop).
* `npm run audit:ui` was not run: no UI file changed.
* One earlier flake fixed: `a2-system.test.ts` "a large catalogue stays correct and fast" timed out at vitest's default 5 s under whole-repo load; the test's own 8 s bound is unchanged, the vitest timeout is 30 s.

## 9. Unresolved issues
1. Sale commit median is 59 ms at 1,000 products and 62k events (down from 405); the rest is `projectBatches` running once per new book. First save after opening is a full replay (about 300 ms at that size).
2. Cold System A refresh 3.3 s at 1,000 products (desktop); must run in the worker, not on the main thread.
3. 70 Tara-rule regression cases are permanently lost (section 2).
4. `ml/` deletion and the three demo media files were left uncommitted for you to decide.
5. Idempotency key reuse with different input is not detected (section 7).
6. No row-level catalogue delta; no signed catalogue (integrity is a hash from the same origin, which protects against corruption, not against a hostile server).
7. Real GS1 DataMatrix with FNC1 and the 13 real packaging photos remain unverified (carried over).
8. Refund method is cash or none; store credit and partial-cash-plus-credit are not modelled.
9. The Tara command layer is not yet wired to any UI or to the rules parser: it takes ids, not spoken text. Name-to-id resolution is `product.lookup` / `customer.balance` with a query; the existing `shared/ai/tara/resolve.ts` can feed it.

## 10. Remaining manual device tests (not run)
Install on two real phones including a low-end Android; airplane mode after install and after a phone restart; camera permission flows; real scanning of EAN-13/8, UPC-A/E, QR, GS1 DataMatrix on real packs; Bluetooth HID scanner; service-worker upgrade across two builds on a phone; catalogue update on a throttled 2G/3G link and a dropped connection; storage-low behaviour; two phones offline selling the same last item; kill the app during a sale; backup and restore; memory with 1,000 products. The checklist is in `OFFLINE_DEVICE_TESTING_GUIDE.md`.

## 11. Reproduce
```
npm install && npm run prep:barcode
npx tsc --noEmit
npx vitest run                       # 424 tests
npm run build && npm run test:offline-assets && node e2e/install.mjs && node e2e/journey.mjs
npm run bench:shop                   # tests/shop/bench/bench-shop-results.json (before: ...before-incremental.json)
(cd Tarazu_ML/System_A/A1_Demand_Forecasting/V1/extracted && node check.mjs)
(cd Tarazu_ML/System_A/A1_Demand_Forecasting/V2/extracted && node check.mjs)
```
