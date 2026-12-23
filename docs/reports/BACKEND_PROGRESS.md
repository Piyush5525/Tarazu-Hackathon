# Backend progress (session continuity)

Branch: `backend/phase1-5` (from `backend/phase1`). Rules: do not edit frontend presentation files; do not merge to `main`; do not start Phase 2.
Note: GitHub `main` already contains `backend/phase1` (it was merged through PR #4 on GitHub before the Phase 1.5 instruction arrived); nothing was pushed or merged by me after that instruction.

## Phase 1 (done, earlier)
Schema v2, signatures, sealed envelopes, relay, nearby rules, permissions (denied list), reports/conflicts endpoints, audit, backups, rate limiter, SDK, OpenAPI 0.2, Postman, 16+7+4 tests, benchmark.

## Phase 1.5 (done in this branch)
- Security: hub parity (signatures, keys, denied, views); unsigned entries from keyed phones refused; relay cannot burn a sequence (malformed case found and fixed); view permissions (customers, balances, inventory off; costs, profit, export on) on every path; supplier payments owner-only.
- Business modules as events: suppliers, purchases, supplier payments, categories, variants, unit conversions; `catalog.ts` projection; stock effect in `project()`.
- Real-time: SSE + long-poll + incremental pull, `TarazuApi.watch`, revoked-stream cut-off. Latency measured.
- Nearby: `session.ts` (auth, encryption, batches, resume, retry), `route.ts`, `nearby-bridge.ts`, Android plugin source (unbuilt), test harness page.
- Performance: event cache, memoised report, incremental day summary equal to full rebuild; benchmark extended.
- Migration safety: pre-upgrade verified copy, `TARAZU_NO_AUTO_MIGRATE`, `migrate-check.ts`, `restore.mjs`.
- Cloud: `/api/v1/health`, JSON request logs, graceful WAL checkpoint, Dockerfile, compose + Caddy (container files unbuilt: Docker engine was off).
- Docs: PHASE_1_5_REPORT, CLOUD_DEPLOYMENT, DEVICE_TESTING_GUIDE, SECURITY_VERIFICATION, plus updates to handover/bluetooth/API/schema/sync docs; OpenAPI 0.3.0; Postman.

## Bugs found by tests and fixed in Phase 1.5
- Relay could burn an origin's next sequence with a malformed forged entry.
- Keyed phones could still push unsigned entries.
- `TarazuApi` default `fetch` threw "Illegal invocation" in browsers (found by the browser harness).
- Bench pushed unsigned events after registering a key (would now be refused); bench split into unsigned and signed paths.

## Not done / blocked
Android module compile and hardware tests; Docker image build; any real deployment; phone RAM/CPU/battery measurements; incremental projection for the full report (still O(events) after each new entry: 554 ms at 100k); hub-level read models.

## Gotchas
Run suites sequentially (ports 3555/3571/3572/3573/3574). `npm run build` before HTTP suites and e2e. After e2e: `git checkout -- docs/screenshots`. `native/harness/www/harness.js` is a build artifact (gitignored): `npm run harness:build`.
