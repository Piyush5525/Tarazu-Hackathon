# Sync architecture

## Model
- Every change is an **event** (`shared/core/ledger/types.ts`): `id`, `opId`, `deviceId`, per-device `seq`, actor, role, `at` (display only), `vv` (what its author had seen: the causal context), `data` (kind and payload), optional `sig`/`sigx`.
- Events are **append-only**. A correction is a new event (`REVERSAL`, `RESOLUTION`). `project(events)` is a pure function of the event **set**, so delivery order never matters.
- Money: integer paise. Stock: integer base units.

## Transports (all carry the same events, judged by the same rules)
| Path | Used when | Implemented | Verified |
|---|---|---|---|
| Direct HTTP push/pull with the phone's own token (`/api/sync/*`) | phone can reach the server | yes | real server, real SQLite, e2e |
| Owner's phone as the server over a WebRTC link (`hub.ts`) | no computer | yes | unit + browser e2e (no real phones) |
| **Relay** through a nearby phone (`/api/v1/relay/*`, `nearby.ts`) | one phone online, one not | yes | simulated nearby link, real server and crypto |
| **Nearby exchange** with no server (`nearby.ts`) | both offline, close | protocol yes | simulated link only |
| Real-time push to phones (WebSocket/SSE) | both online | **no** (phones poll every 15 s; the WebRTC link pokes) | n/a |
| Bluetooth / Nearby Connections radio | all nearby cases | **no native module** | **not tested on hardware** |

## Judging an event (`Store.ingest`, one place for every path)
1. Parse and validate (strict schema, integer money, sums must add up).
2. Origin phone: for a direct push it is the token's phone; for a relay it is the event's own `deviceId`, which must belong to this shop, not be removed, and have a registered key.
3. Signature (relay: required; direct: checked if present and a key exists). A failed signature is rejected **without** consuming the origin's sequence number, so a relay cannot burn a real entry's number with a tampered copy (regression-tested).
4. Actor, role, device name must match the origin; owner-only rules; the owner's switched-off abilities.
5. Same event id and same content = `duplicate` (counted once). Same id, different content = quarantined. Reused `opId` = quarantined.
6. Per-origin sequence: next = accepted, old = quarantined, skipped ahead = `gap` (wait for the earlier ones).
Rejected and quarantined entries are kept (`quarantine` table) for the owner; nothing is deleted.

## Keys and envelopes (`shared/core/sync/crypto.ts`, audited `@noble/*`)
- Each phone has an Ed25519 key; the **public** key is registered once (`POST /api/v1/devices/key`, never replaceable by a token alone). The directory (`GET /api/v1/directory`) lets a phone verify another with no server.
- `sig` signs the event as a helper may hold it; `sigx` signs the full event when it has owner-only data (cost). So a helper-visible copy still verifies, and a relay cannot change a cost price.
- Owner-only data travelling through a helper is **sealed to the server's key** (X25519 + XChaCha20-Poly1305); the helper carries it blind.
- Cloud changes for a phone that is not online travel as a page **sealed to that phone** and **signed by the server**; acknowledgements carry a server proof. A relay cannot invent "accepted", read a page, or forge one.
- Loop prevention: an envelope carries `hops`; the server rejects `hops > 1` (one relay only, no mesh).

## Conflicts (`project.ts`)
Movements (sale, stock in, payment, credit) add up once each. Competing absolute edits (stock count, balance set) are kept side by side as a conflict with previous value, every proposal, author, device and transaction id; the book shows the last uncontested figure; **only the owner** resolves, by a `RESOLUTION` event that syncs like any other. Also flagged, never silently fixed: oversold (negative stock), duplicate-looking payments, duplicate reversals. Tests: `tests/phase1-conflicts.test.ts` (the six cases, each in 40 random delivery orders).

## Status shown to a person (for the frontend)
local only, linked to a nearby phone, on the server, waiting, failed, conflict. The event store exposes `delivery` (`local | synced | rejected | quarantined`); the "peer synchronized" state is the caller's to track (see FRONTEND_HANDOVER.md). Sync is never reported complete without a channel: a relay or exchange call that did not happen leaves entries `local`.

## Offline revocation limit
A removed phone is blocked at the next contact with the server. Phones that are offline and only talk to each other use the directory they last downloaded, so they may keep accepting a removed phone's entries until one of them reaches the server. Those entries are still judged by the server later and rejected if the phone was removed first. This cannot be fully closed without a connection.

## Phase 1.5: live channel, phone-to-phone session, view rules
* **Live updates.** After a push is accepted (cloud or relay), the server announces only the new cursor number: SSE `GET /api/v1/stream` (heartbeat 20 s, closes with `revoked`), long-poll `GET /api/v1/wait`, and the old pull as the last fallback. The phone then pulls incrementally with its own cursor, so a missed notice costs nothing (reconnect says `changed` and the pull returns exactly what was missed). `TarazuApi.watch` implements stream -> long-poll -> polling with backoff.
* **Nearby session** (`shared/core/sync/session.ts`): authenticated, encrypted, batched, acknowledged, resumable; see BLUETOOTH_INTEGRATION.md.
* **View rules (`viewFor`)** apply on every path that hands entries to a helper: cloud pull, relay pull, hub pull, nearby session, export. Cloud/hub omit hidden entries (the cursor still advances); nearby sends content-free `WITHHELD` placeholders so per-origin sequence has no gap.
* **Signatures after registration.** A keyed phone's entries must be signed on every path; a bad or missing signature never consumes a sequence number (so neither a relay nor a stolen token can block the real phone's next entry).
* **Read models** (`day_summary`) and an in-memory event cache are derived from the log by cursor; the report is memoised per newest entry.
