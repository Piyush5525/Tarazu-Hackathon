# Running without a computer (owner's phone is the shop server)

Two ways to run Tarazu. Both keep every phone fully usable with no internet.

| | Shop computer (original) | **No computer** (new) |
|---|---|---|
| Who holds the shared book | `backend/server.mjs` + SQLite on a computer | **the owner's phone** (IndexedDB) |
| How phones meet | HTTPS over the shop Wi-Fi | **direct phone-to-phone link (WebRTC data channel)**, same Wi-Fi or one phone's hotspot |
| Start | Owner: "start my shop" | Owner: "No computer: use this phone as the main phone" |
| Add helper | invite code typed on helper phone | owner's phone shows a code (QR), helper scans it, helper's phone shows a code back, owner scans it |

Same rules in both: append-only events, per-device sequence numbers, duplicate and gap handling, quarantine, owner-only `RESOLUTION`, no cost data to a helper, competing absolute edits kept side by side. The owner's phone runs `shared/core/ledger/hub.ts`, which mirrors `backend/src/store.ts`; the helper uses the unchanged `syncOnce`.

**Phones in different places:** the owner can also switch on an internet connection. See [sync between phones that are far apart](INTERNET_SYNC_ARCHITECTURE.md).

## How it works
1. `hub.ts` (pure): invites, devices, push/pull over the owner's own event log. The log cursor is the owner's IndexedDB row number.
2. `frames.ts` (pure): the connect code (compressed offer/answer, about 700 characters, fits a QR) and message framing.
3. `frontend/src/lib/p2p.ts`: `RTCPeerConnection` with **no STUN/TURN servers**, so nothing leaves the local network.
4. `client.ts`: modes `server | hub | peer`. In `hub` mode the owner's own entries are stored as already "synced"; helper requests are answered by the hub; the owner's phone pokes a connected helper when something new is saved.
5. UI: `components/retail/PeerConnect.tsx`, used on the first screen and on **Phones & backup**.

## What was tested
- `tests/hub.test.ts` (10) and `tests/frames.test.ts` (4): both offline then meeting, conflicts on both phones, owner-only resolve, helper never gets cost data, lost-reply retry stored once, revoked helper, forged actor and skipped sequence refused, 400 events with concurrent requests.
- `npm run test:peer` (`e2e/peer.mjs`): two isolated Chromium profiles, real WebRTC, real UI. The owner starts the shop on the phone, the helper joins through the codes, both work unlinked (sales, payment), they re-link and converge (stock 70, due 800), "what changed" names the other person, competing edits to the same stock item and balance become two conflicts, only the owner decides, the decision reaches the helper, and the owner's app restarts and serves the same helper again. **Every `/api` call is blocked and counted: zero.** The server process only delivered the app files at the start.

## NOT tested yet (do this on the two real phones before relying on it)
- Real phones. The test ran two browser profiles on one PC with Chrome's local-address masking turned off (`--disable-features=WebRtcHideLocalIpsWithMdns`). On phones Chrome hides addresses behind `.local` names, which need multicast on the Wi-Fi. Some routers and hotspots block multicast or isolate clients; the link may then fail with "Could not connect". Try both phones on one router, then one phone's hotspot.
- Camera scanning (uses the browser's `BarcodeDetector`, present in Chrome on most Android phones, not in iPhone Safari or Firefox; the code can always be pasted instead).
- Low-end phone speed of the link.
- Bengali and Hindi wording on the new screens was written by me and has not been read by a native speaker.

## Known limits
- **The link ends when the page reloads or the app is closed.** A phone cannot listen for connections in the background, so each time the two meet, they swap two codes again (about 20 seconds). Entries made in between are safe on each phone and go across then.
- **Getting the app onto the first phone** still needs it to be opened once from a web address (the shop computer, or any static host) while it has a connection. After that it runs offline. This change does not solve that.
- The owner's phone holds the shop's only shared copy. Use **Save a backup file** on Phones & backup. A helper's phone has its own entries and everything it last synced, but not entries only the owner's phone had.
- iPhone: untested, and Safari has no `BarcodeDetector`.
