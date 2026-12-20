# Tarazu backend (Phase 1)

Offline-first shop book for an owner and helpers. Phones keep the book (IndexedDB); a shop server or the owner's own phone is the shared copy. No paid service, no cloud AI.

## What is here
| Area | Where |
|---|---|
| Shop server (HTTP, SQLite, auth, sync, relay, reports, backups) | `backend/src/store.ts`, `backend/src/http.ts`, `backend/server.mjs`, `backend/backup.mjs` |
| API routes (thin) | `frontend/src/app/api/**` (served by Next; `v1/[...path]` is new in Phase 1) |
| Ledger rules (events, projection, conflicts, permissions, reports) | `shared/core/ledger/*` |
| Signatures, sealed envelopes, nearby/relay protocol | `shared/core/sync/crypto.ts`, `shared/core/sync/nearby.ts` |
| Owner's phone as the server (no computer) | `shared/core/ledger/hub.ts`, `docs/no-computer-mode.md` |
| Non-visual client SDK | `shared/sdk/tarazu-api.ts` |
| Contract and Postman | `docs/openapi.yaml`, `docs/postman/tarazu.postman_collection.json` |

## Run on Windows
```powershell
npm install
npm run build
npm run cert          # once: private CA and server certificate (needed for phones: HTTPS)
npm run serve         # https://<this PC's Wi-Fi address>:3443
# phones on the same Wi-Fi: first run  backend\scripts\firewall.ps1  once as Administrator
```
Data: `data\tarazu.sqlite` (override `TARAZU_DATA_DIR`). Automatic snapshots go to `data\backups\` (30 s after start, every 6 h, on clean stop; newest 14 kept). Manual: `node backend\scripts\backup.mjs`.
Environment (`.env.example`): `PORT`, `HOST`, `TARAZU_DATA_DIR`, `TARAZU_DB`, `TARAZU_RATE_LIMIT` (requests per minute per caller, default 600), `TARAZU_NO_BACKUP`, `TARA_*` (Phase 2).

## Tests
| Command | What it proves |
|---|---|
| `npx vitest run` | 119 unit and integration tests (ledger, conflicts, relay, permissions, hub, migrations, HTTP against the real server) |
| `npm run test:api` | 34 checks of the original endpoints against the real server |
| `npm run test:https` | private CA, certificate trust, keys not downloadable |
| `npm run test:peer` | two browser profiles, real WebRTC, no server calls |
| `npm run test:e2e` | judge scenario (two phones, offline, conflicts, restart), journey, install, scan, insights, import |
| `npx tsx tests/bench/bench-backend.ts 100000` | server benchmark (numbers in PHASE_1_REPORT.md) |

Rule: sequential, not in parallel (several suites use the same port).

## Decisions
- **Database:** SQLite on the server (Node's built-in driver, no native build), IndexedDB on phones. PostgreSQL/Supabase was considered and **not** adopted: one process, no database server to run or pay for, and the design is "sync through whatever is near", not "everything through a cloud". Schema versioned (`PRAGMA user_version`), migrations in `store.ts`.
- **Authority:** the server never decides who wrote an entry from the connection alone. A direct push is judged by the phone's token; a relayed entry is judged by the origin phone's Ed25519 signature.
- **Money and quantities:** integer paise and integer base units (`mulDiv`, half-up). No floats.

See SYNC_ARCHITECTURE.md, DATABASE_SCHEMA.md, API_DOCUMENTATION.md, BLUETOOTH_INTEGRATION.md, FRONTEND_HANDOVER.md, PHASE_1_REPORT.md.
