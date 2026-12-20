# Phase 1 report: backend foundation

> **Updated in Phase 1.5** (see `PHASE_1_5_REPORT.md`). Items below listed as pending or simulated that Phase 1.5 changed: hub signature/permission checks (now done), polling only (SSE/long-poll added), report caching (done), suppliers/purchases/categories/variants/units (done), view-level permissions (done), native nearby module (source written, **still unbuilt and unrun**), hosted cloud (deployment files written, **nothing deployed**). The numbers in this file are the Phase 1 numbers and are kept as history.

Branch `backend/phase1` (cut from `main`). Date: 2026-12-20. Phase 2 (AI, voice, OCR, prediction) was **not** started.

## Verified results (run sequentially on this Windows PC, Node 24.19)
| Check | Result |
|---|---|
| `tsc --noEmit` | pass |
| `npx vitest run` | **119 passed**, 1 skipped file (`tara-freehand`: its data files were lost earlier, not in Git) |
| `npm run test:api` | 34 checks passed (real server) |
| `npm run test:https` | passed |
| `npm run test:peer` | passed (real WebRTC between two browser profiles, zero server calls) |
| `npm run test:e2e` | judge, journey, install, scan, insights, import: all passed |
| `tests/backend-v1-http.test.ts` | 4 passed: keys, relay over real HTTP, permissions, reports, backups, rate limit |

## Implemented and verified
- **Roles and permissions**: owner, helper; owner can switch single helper abilities off; enforced by the server, by nearby phones (`acceptFromPeer`) and recorded to the activity history. Owner-only: disputes, cost/profit, people and devices, permissions.
- **Schema versions and migrations**, automatic and manual backups (consistent `VACUUM INTO`), graceful stop.
- **Device keys, event signatures, sealed envelopes** (Ed25519, X25519, XChaCha20-Poly1305).
- **Relay sync** through a nearby phone in both directions with server proofs; **loop prevention**; **tamper, forgery, removed-phone, no-key, other-shop** cases rejected; a relay cannot burn a sequence number (a real flaw found and fixed during this phase).
- **Conflict cases 1 to 6** from the brief, each in 40 delivery orders: identical books.
- **Reports** (daily sales, outstanding by customer, cash collected, low stock, valuation, profit where cost exists, per person) and **conflicts** endpoints, same code as the phones.
- **Rate limiting**, request validation (strict schema), shop isolation, audit history.
- **API**: OpenAPI (24 operations), Postman collection, typed SDK.
- Owner's phone as the shop server (earlier work, `docs/no-computer-mode.md`).

## Simulated (logic tested, radio not)
Scenarios 3, 4, 5A: the "nearby link" is a function call that copies JSON. Real server, real SQLite, real cryptography; no Bluetooth.

## Measured performance (this PC, not a phone)
`npx tsx tests/bench/bench-backend.ts 100000` on a SQLite file, WAL, `synchronous=FULL`:
| Measure | Result |
|---|---|
| 100,200 events pushed (500 per batch, each a transaction) | 30.7 s, about 3,260 events/s; batch median 157 ms, max 288 ms |
| Pull all 100,200 events | 0.90 s |
| Full report over 100,200 events | 1.4 s (recomputed each call, no cache) |
| Conflicts over 100,200 events | 1.1 s |
| Duplicate batch of 500 | 53 ms |
| Sign / verify one event | 0.64 ms / 2.3 ms |
| Database file | 85.6 MB |
| Ledger `create()` for one event (10,500-event book) | p99 0.006 ms |
Reports and conflicts at 100k events take over a second: fine for an owner's dashboard, too slow to call per screen; cache or compute incrementally if needed (pending).
**Not measured:** the 200 ms phone save target (needs IndexedDB on a real low-end phone), 2 GB RAM behaviour, battery, bandwidth.

## Pending (not built)
- Native Android connectivity module (Nearby Connections / Bluetooth) and any hardware test.
- Real-time server push (WebSocket/SSE) for "both online" (phones poll every 15 s today).
- A hosted "cloud" server: the shared copy is the shop's own server or the owner's phone. Nothing is deployed anywhere.
- The owner's phone hub (`hub.ts`) does not yet verify signatures or apply the switched-off abilities; only the server and nearby paths do.
- Separate entities not modelled: suppliers, purchases, categories, variants, explicit discounts and refunds (see DATABASE_SCHEMA.md).
- View-level restrictions (hide stock or customers from a helper).
- Incremental report caching; automated restore (manual procedure only).
- Frontend wiring of keys, signing, permission screens (FRONTEND_HANDOVER.md). Until a phone registers a key it cannot be relayed.

## Blocked
Physical Bluetooth verification (needs two Android phones and the plugin). No credentials are needed for anything built; a hosted server would need an account the owner chooses.

## Files changed outside backend and shared
Only one **new** file under the frontend tree: `frontend/src/app/api/v1/[...path]/route.ts` (an API route, no UI). No page, component, style or asset was modified; `git diff --name-status main` shows none under `frontend/` except that file.
