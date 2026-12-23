# Frontend handover (Phase 1 and 1.5)

No presentation file was changed in Phase 1 or 1.5. **Phase 1.5 additions are in section 7 at the end** (read it: some items below are superseded). Everything below is for the frontend developer to wire up. Backend behaviour is already there and tested.

## Files you can import (no UI inside)
`shared/sdk/tarazu-api.ts` (typed API client), `shared/core/sync/crypto.ts` (keys, signing, sealing), `shared/core/sync/nearby.ts` (nearby exchange and relay), `shared/core/ledger/permissions.ts` (ability names), `shared/core/ledger/reports.ts` (report type), `shared/core/ledger/hub.ts` (owner phone as server).

## 1. Sign every event and register the phone's key (needed for relay and nearby sync)
At pairing (after `create`/`join`):
```ts
const id = newIdentity();                       // keep id.seed secret on the phone (IndexedDB), never send it
await api.registerKey(id.pub);                  // once; cannot be replaced
```
When saving an event in `command()` (`shared/core/ledger/client.ts`): `const signed = signEvent(ev, id.seed)` and store/send `signed`. Unsigned events still sync directly with the phone's token; they can **not** be relayed or accepted from a nearby phone. Phones already paired before this change have no key: register one the next time they connect, existing events stay unsigned and travel directly only.

## 2. Show who can do what
`GET /api/v1/members` (owner) and `POST /api/v1/members/permissions {memberId, denied}`. A screen can offer a switch per ability in `PERMISSIONS`. A switched-off ability is refused by the server: the event comes back `rejected` with a reason. Hide the buttons **and** expect refusals. View abilities ARE now enforced: see section 7.

## 3. Reports and conflicts
`api.report(from, to)` (owner: complete; helper: no cost, valuation or profit: `profit === null`). `api.conflicts()` returns the same conflict objects the phone computes. Phones keep computing from local events; the server report is for the owner's dashboard when online and for Phase 2.

## 4. Sync status words (map to your design)
`delivery` per entry: `local` (saved on this phone), `synced` (the server has it), `rejected`, `quarantined`. Add your own "linked to a nearby phone" flag when a nearby or relay exchange succeeded. "Pending" = `local` count; "conflict" = `book.conflicts` with `open`. Never show "all synced" when the last attempt had no channel (`syncOnce` returns `offline`).

## 5. Wiring a nearby/relay session (when a native transport exists)
```ts
// both phones, after the radio link is open and the pairing code confirmed:
send(makeSummary(core, shopId));                                     // peer replies with theirs
send(envelopesFor(core, theirSummary, { serverKey: directory.serverKey }));
const r = acceptFromPeer(core, received, { directory });             // persist r.accepted via your IndexedDB writer; keep r.rejected for review
// the phone that has internet:
const up = await api.relayPush(relayBatch(held, myDeviceId));        // held = accepted envelopes you stored
const proven = verifyAcks(shopId, up.acks, up.serverKey);            // send `proven` back over the link
const page = await api.relayPull(offlineDeviceId, offlineCursor);    // send `page` over the link
acceptRelayedPage(core, page, { seed, serverKey, shopId });          // on the offline phone
```
Refresh the directory (`api.directory()`) whenever online and cache it with its time; it is what a phone uses to trust another with no server.
Events the native module should expose: `peerFound`, `linkOpened`, `linkClosed`, `bytesReceived`, `error`. Methods: `startDiscovery`, `stopDiscovery`, `connect`, `send`, `close` (see BLUETOOTH_INTEGRATION.md).

## 6. Things that behave differently now
- New routes under `/api/v1/*`; the old `/api/*` paths are unchanged.
- Rate limit: 429 `rate_limited` after 600 requests a minute per token. The 15-second poll is far below that.
- Server database now has a schema version and automatic snapshots (every 6 hours and on clean stop); nothing to change in the UI.

## 7. Phase 1.5 additions

**Rights.** `api.setPermissions(memberId, denied, granted)`.
* `denied` (switched OFF; default is on): write abilities `sell stock_in stock_adjust stock_count give_credit receive_payment set_balance reverse edit_product edit_customer edit_supplier record_purchase`, and view abilities `view_customers view_balances view_inventory`.
* `granted` (switched ON; default off): `view_costs view_profit export_records`.
* `api.me()` returns `{ role, denied, granted, view: {customers, balances, inventory, costs, profit, export} }`: use it to hide controls. The server refuses regardless (403 `not_allowed`, or the entry comes back `rejected`). Entries a person may not see are simply not delivered (cloud) or arrive as empty placeholders (nearby); your projection must tolerate stock/customer data being absent (`WITHHELD` entries; `describe()` already has a sentence for them).
* Once a phone has called `registerKey`, **every** entry it pushes must be signed (`signEvent`); unsigned entries are refused. Phones that never registered a key keep working unsigned.

**New business entries** (all in `EventData`, all offline, all synced, signed, audited): `SUPPLIER_SAVED`, `PURCHASE` (lines with `qtyBase`, optional `unit`/`unitQty`; `lineCostPaise`, `totalPaise`, `paidPaise` are owner-only unless `view_costs` is granted), `SUPPLIER_PAYMENT` (owner only), `CATEGORY_SAVED`, `UNIT_CONVERSION` (1 carton = 24 pc; never guessed), and on `PRODUCT_SAVED`: `categoryId`, `variantOf`, `variantLabel` (a variant is a product with its own stock). A purchase adds stock automatically in `project()`; a `REVERSAL` of it removes it. Build lists with `buildCatalog(book, withMoney)` from `shared/core/ledger/catalog.ts` on the phone, or `api.catalog()` online.

**Read models (online):** `api.summary()` (cheap daily totals), `api.customers()`, `api.inventory()`, `api.catalog()`, `api.exportRecords()`, `api.report()` (cached per newest entry).

**Live updates instead of polling.** `const stop = api.watch(cursor, (c) => syncOnce(...), { onState })`. States: `live` (SSE), `long-poll`, `polling`, `offline`, `revoked`. The notice carries only a cursor number; call your normal `syncOnce` on it. Keep the old 15 s poll as a fallback only when `onState` reports `polling`/`offline`. Measured: about 23 ms from "server accepted" to the other phone's notice on a PC (`tests/phase15-http.test.ts`, see PHASE_1_5_REPORT.md).

**Nearby sync.** `shared/sdk/nearby-bridge.ts`: `nearbySync(plugin, { core, shopId, shopTag: await shopTagOf(shopId), identity, directory, onProgress })`. `onProgress.stage`: `permissions searching found connecting syncing done failed`. Result fields in BLUETOOTH_INTEGRATION.md. Persist `result.receivedNew` entries through your normal writer (the session merges into the `DeviceCore`; save its `events`), keep `result.relayHeld` for upload via `api.relayPush` when online. Refresh `api.directory()` whenever online; cache it. `chooseRoute()` tells you what to try. Replaces the hand-wired steps of section 5.

**Owner phone as server (hub).** `hub.setPermissions(memberId, denied, granted)`, `hub.directory()`, and a `{op:"key", token, publicKey}` request now exist; the hub enforces signatures, rights and views like the cloud.

**SDK note.** `TarazuApi` now defaults to `fetch` correctly in browsers (it previously threw "Illegal invocation" when `fetch` was not passed in).

**Test page.** `native/harness/` and `/harness/` (server with `TARAZU_HARNESS=1`): copy its calls (`pair`, `seed`, `cloudSync`, `nearby`, `watch`) as working examples.
