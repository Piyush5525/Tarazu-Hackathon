# Backend progress (session continuity)

Branch: `backend/phase1`. Rule: do not edit frontend presentation files. Phase 2 not started.

## Done
- Audit of existing backend: Store (SQLite), ledger, sync, hub, backups, migrations already present from earlier sessions.
- Schema v2: device keys, member permissions, relay column, meta, audit, backups.
- `ingest()` single judging path; `relayPush/relayPull`, `registerKey`, `directory`, `setPermissions`, `members`, `activity`, `report`, `conflicts`, `makeBackup`, `backups`.
- `shared/core/sync/crypto.ts`, `nearby.ts`; `shared/core/ledger/permissions.ts`, `reports.ts`; `shared/sdk/tarazu-api.ts`.
- `frontend/src/app/api/v1/[...path]/route.ts` (new API route only); rate limiter in `backend/src/http.ts`.
- Tests: `phase1-relay` (16), `phase1-conflicts` (7), `backend-v1-http` (4), migrations updated. Benchmark `tests/bench/bench-backend.ts`.
- Docs: the seven required files, OpenAPI v0.2.0, Postman collection.

## Bugs found by the tests and fixed
- A relay could burn an origin's sequence number with a tampered copy (now: signature failure never consumes a sequence).
- Legacy-database migration test was unrealistic (re-migrated a v2 database); now builds a real v1 file.

## Next (not started)
Native Nearby plugin and hardware test; WebSocket/SSE push; hub signature and permission checks; report caching; suppliers/purchases/categories as entities; view permissions.

## Gotchas
Run suites sequentially (port 3555/3571/3572/3573). `npm run build` before `vitest` HTTP suites and e2e. After e2e: `git checkout -- docs/screenshots`.
