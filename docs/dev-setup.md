# Developer setup (two developers, parallel work)

Requirements: **Node.js** with the built-in `node:sqlite` (Node documents it from 22.5; everything here was tested only on **Node 24.19**, so older versions are unverified), npm, Git, Windows PowerShell for the helper scripts, and desktop Google Chrome for the browser tests (`CHROME=<path>` if it is not in `C:/Program Files/Google/Chrome/Application/`). No Python, GPU or cloud account is needed. Ollama is optional (Tara model).

```powershell
git clone <repo-url> Tarazu; cd Tarazu
npm install
copy .env.example .env      # optional; every value has a default
```

## The architecture in one minute
Phones keep the whole book in IndexedDB (Dexie) and work offline. The shop computer runs **one** Node process (`backend/server.mjs`): the Next.js app, the sync API and a SQLite file (`data/tarazu.sqlite`, created on first start; schema is `CREATE TABLE IF NOT EXISTS` in `backend/src/store.ts`, so there is no separate migration step). There is no external database server.
Contract between the two halves: **[docs/openapi.yaml](openapi.yaml)** (and [api.md](api.md)). The pure TypeScript in `shared/` (ledger, import, Tara rules) is used by both sides and holds all money arithmetic (integer paise, half-up rounding, no floats).

## Frontend developer (`frontend/`, `shared/ai`, `shared/core` consumers)
```powershell
npm run dev            # Next dev server, http://localhost:3000, hot reload, API routes included
npm run typecheck
npm test               # unit tests, no server needed
npm run audit:ui       # every screen at 390 px in en/hi/bn (needs `npm run build` first; real Chrome)
```
Rules (from `CLAUDE.md`): targets of at least 48 px, icon plus label, a Listen button on anything the user must understand, read-back before every save, big green yes / red no, everyday words, Lucide icons, **no emoji**, every string through `useT()` with `en`, `hi` and `bn`. Pages are in `frontend/src/app/<route>/page.tsx`, shared parts in `frontend/src/components`. Do not change `shared/core/ledger` without running `npm test`.
You do not need the backend finished: develop against [openapi.yaml](openapi.yaml). `npm run dev` already serves the real API routes with an empty temporary shop, so a page can be built end to end locally.

## Backend developer (`backend/`, `frontend/src/app/api`, `shared/core`)
```powershell
npm run build          # once; then:
npm run serve          # production server, http://localhost:3443 (HTTPS when certs/ exist)
npm run dev:https      # dev server with HTTPS (after `npm run cert`)
npm run test:api       # HTTP contract test of every endpoint in openapi.yaml (starts its own server on port 3555)
npm test               # includes sync and a real SQLite store
```
Route handlers live in `frontend/src/app/api/**/route.ts` and are thin; logic is in `backend/src/store.ts` (pairing, tokens, sync, quarantine) and `backend/src/http.ts` (bearer auth, Origin guard, error mapping). Any change to an endpoint must change `docs/openapi.yaml` and `e2e/api-contract.mjs` in the same pull request.
Server configuration (all optional, see `.env.example`): `PORT`, `HOST`, `TARAZU_DATA_DIR` (database folder), `TARAZU_DB` (file name), `TARAZU_HTTP=1` (force plain HTTP), `TARA_PROVIDER`, `OLLAMA_BASE_URL`, `TARA_MODEL`, `TARA_TIMEOUT_MS`. Ollama must stay on loopback (port 11434 is never exposed).

## Tests: what exists and what each needs
| Command | Needs | Notes |
|---|---|---|
| `npm run typecheck` | nothing | |
| `npm test` | nothing | 71 tests (63 without a build); the `tara-freehand` suite is skipped because its two data files were lost (see docs/lite-progress.md) |
| `npm run test:api` | `npm run build` | 34 HTTP checks, no browser |
| `npm test` (also) | `npm run build` | `tests/backend-http.test.ts`: real server + SQLite file + the production sync cycle over HTTP: offline on both phones then reconnect, helper never gets cost data, lost ack, server killed and restarted, concurrent pushes, throughput, revoke. Skipped, visibly, when there is no build |
| `npm run test:https` | `npm run cert`, `npm run build` | private CA + server certificate; checks that certificate verification stays on and that private keys are not downloadable |
| `npm run test:e2e` | `npm run build`, Chrome | judge scenario, journey, install check, scan, insights, import (about 5 minutes) |
| `npm run test:e2e:tara` | Ollama with `qwen3:1.7b` | not run in CI-less setups; honest fallback when the model is off |
| `npm run audit:ui` | `npm run build`, Chrome | after any UI change |
Real-phone behaviour is **not verified** (checklist: [two-phone-checklist.md](two-phone-checklist.md)).

## Currently unavailable or unverified
- Custom handwriting recognition: suspended ([handwriting-ml-suspended.md](handwriting-ml-suspended.md)). The Scan page uses Tesseract and tells the user to check every line.
- Tara language model: optional; the app works with the rules parser alone. Verified 2026-12-20 with the real `qwen3:1.7b` (Ollama on 127.0.0.1 only): `npm run test:model` (smoke) and `npm run test:e2e:tara` (preview, cancel writes nothing, confirm writes once, honest fallback with the model off) both pass.
- Not verified on physical Android phones, nor the certificate install on a phone. What *was* verified from the laptop: TLS with the private CA on every LAN address (172.16.5.140, 192.168.137.1, localhost), certificate checks stay on, private keys not downloadable (`npm run test:https`). See the pre-flight notes in [two-phone-checklist.md](two-phone-checklist.md).
- No accounts or passwords: identity is a per-phone device token created by pairing. No cloud sync by design.

## Database versions and backups (backend)

- The SQLite schema is versioned with `PRAGMA user_version` (`MIGRATIONS` in `backend/src/store.ts`). To change the schema, **append** a new entry; never edit one that has shipped. Each step runs in a transaction. A database from before versioning (version 0) upgrades in place with its data. A database from a **newer** build is refused, not changed.
- The shop computer holds the only shared copy of the book, so it backs itself up: a consistent snapshot (`VACUUM INTO`, safe while phones sync) 30 s after start, every 6 h, and on a clean stop (Ctrl+C / SIGTERM), into `data/backups/tarazu-YYYYMMDD-HHMMSS.sqlite`. The newest 14 are kept (`TARAZU_BACKUP_KEEP`). Turn off with `TARAZU_NO_BACKUP=1`.
- Manual backup: `node backend/scripts/backup.mjs`.
- Restore: stop the server, delete `data/tarazu.sqlite-wal` and `-shm`, copy a snapshot over `data/tarazu.sqlite`, start the server. Phones keep their own copy of every event, so after a restore they re-send anything newer than the snapshot.
- Tests: `tests/store-migrations.test.ts` (version stamp, legacy upgrade, newer-version refusal, snapshot of a live DB, pruning).
- Not verified: restore under a real power cut, and a restore followed by a real two-phone resync (the idempotent push is covered by the lost-ack test).
