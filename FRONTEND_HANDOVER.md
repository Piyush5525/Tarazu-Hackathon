# Frontend handover (Phase 1)

No presentation file was changed in Phase 1. Everything below is for the frontend developer to wire up. Backend behaviour is already there and tested.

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
`GET /api/v1/members` (owner) and `POST /api/v1/members/permissions {memberId, denied}`. A screen can offer a switch per ability in `PERMISSIONS`. A switched-off ability is refused by the server: the event comes back `rejected` with a reason. Hide the buttons **and** expect refusals. Not enforced yet: hiding stock or customer lists from a helper (view permissions).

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
