# Phase 1.5 report: backend completion, security, real connectivity preparation

Branch `backend/phase1-5` (from `backend/phase1`). Not merged. Phase 2 not started. No frontend presentation file touched (only the backend API route file `frontend/src/app/api/v1/[...path]/route.ts`, which holds no UI, was extended).

**Correction to my Phase 1 message:** GitHub `main` already contained `backend/phase1` (it was merged by PR #4 on GitHub before your Phase 1.5 instruction). My own merge command was a no-op, and I pushed nothing to `main`.

## Verified results (sequential run, this Windows PC, Node 24.19)
| Check | Result |
|---|---|
| `tsc --noEmit` | pass |
| `npx vitest run` | **164 passed** (the 119 earlier tests unchanged and green, plus 45 new), 1 file skipped (`tara-freehand`, its data files were lost earlier) |
| `npm run test:api` | 34 checks passed |
| `npm run test:https` | passed |
| `npm run test:peer` | passed (real WebRTC, zero server calls) |
| `npm run test:harness` (new) | passed: two real browsers, real server, conflict kept on both, nothing lost |
| `npm run test:e2e` | judge, journey, install, scan, insights, import: all passed |
| New suites | `phase15-security` 23, `phase15-nearby-session` 12 (real TCP), `phase15-http` 6 (real server: SSE, long-poll, latency, permissions), `store-migrations` 11 (4 new: safety copy, refuse mode, `migrate-check`, restore) |

## Requirement-by-requirement audit (against the Phase 1 brief)

Legend: **Done+verified** (an automated test fails if it is removed) / **Partial** / **Simulated** (logic real, radio or host fake) / **Missing** / **Hardware** (needs real phones) / **Frontend** (needs the frontend developer).

| Requirement | State | Notes |
|---|---|---|
| Owner/helper roles, configurable permissions | Done+verified | write abilities, view abilities, opt-in abilities; cloud, hub, nearby |
| QR pairing, single-use invites, device revocation | Done+verified | live stream is now cut at revoke |
| Audit history | Done+verified | `audit` table, `GET /api/v1/activity` |
| Local-first database | Done+verified | phone IndexedDB (frontend code) + event log |
| Products, inventory, sales, ledger, reports | Done+verified | |
| Suppliers, purchases, categories, variants, units, conversions | **Done+verified (1.5)** | events + `catalog.ts`; offline, synced, signed, permissioned, in backups |
| Cloud sync both ways | Done+verified | |
| Relay through the other phone (both directions) | Done+verified on a PC | real server + real crypto; the link is a function call or a TCP socket |
| Scenarios 1-5 | Verified on a PC; radio is **Hardware** | scenarios 4 and 5 use TCP, no radio |
| Nearby discovery, advertising, connection | **Hardware** | Kotlin plugin written, **never compiled** |
| Secure pairing / connection verification | Done+verified (protocol) | signed-key handshake, session encryption; the first-pairing screen is Frontend |
| Incremental sync, acks, interrupted recovery, duplicates | Done+verified | over real TCP, including cut links |
| Automatic reconnection | Partial | `syncWithRetry` verified; reconnecting on radio events needs the native layer |
| Local/cloud switching | Done (decision function verified) | `chooseRoute`; wiring is Frontend |
| Real-time updates | **Done+verified (1.5)** | SSE, long-poll, incremental pull, fallback polling |
| Conflict cases 1-6 | Done+verified | 40 delivery orders each |
| Security: signatures, replay, rate limit, isolation | Done+verified | plus 7 gaps closed, see SECURITY_VERIFICATION.md |
| Owner-phone hub enforcement | **Done+verified (1.5)** | was the main gap |
| View-level permissions | **Done+verified (1.5)** | customers, balances, inventory, costs, profit, export |
| OpenAPI, Postman, SDK | Done | OpenAPI 0.3.0 (31 paths); Postman cases for the new endpoints are bare GETs |
| Performance measured | Done on a PC; **phone numbers not measured** | below |
| Migration safety, backup, restore | **Done+verified** | below |
| Cloud deployment | Files written; **not built, not deployed** | Docker engine was off |
| App wiring (keys, signing, permission screens, live watch, nearby UI) | **Frontend** | `FRONTEND_HANDOVER.md` section 7 |
| Physical Bluetooth/Nearby test | **Hardware / blocked** | `DEVICE_TESTING_GUIDE.md` |

## What changed

* **Security:** hub parity; unsigned entries refused from keyed phones; a **new relay flaw found and fixed** (a malformed forged entry could burn another phone's next sequence number); view rules on every path; supplier payments owner-only; nearby sessions authenticated and encrypted. Details and tests: `SECURITY_VERIFICATION.md`.
* **Real nearby communication:** `shared/core/sync/session.ts` is a complete session protocol over any byte link. Verified over **real TCP sockets**: a both-offline exchange converges (conflict kept); cuts at 4 KB and 9 KB then resume to the exact final state with no entry twice; strangers, removed phones, other shops and imposters are refused; nothing readable on the wire; a tampered frame applies nothing; view rules and placeholders; relay hand-off. `shared/sdk/nearby-bridge.ts` and the Kotlin plugin are written; the bridge is verified against a fake plugin; **the plugin was never compiled or run on a phone**.
* **Real time:** `/api/v1/stream` (SSE), `/api/v1/wait`, `TarazuApi.watch` with fallbacks.
* **Business modules:** see audit.
* **Migration safety:** automatic verified pre-upgrade copy (the upgrade is refused if the copy does not verify), `TARAZU_NO_AUTO_MIGRATE`, `npm run db:check` rehearsal, `npm run db:restore`.
* **Cloud preparation:** `/api/v1/health`, JSON logs, WAL checkpoint on stop, Dockerfile, compose + Caddy, `CLOUD_DEPLOYMENT.md`.
* **Two-phone test harness:** `native/harness/` and the `/harness/` page.

## Measured (this PC, not a phone)
| Measurement | Value |
|---|---|
| Live notice latency, owner to helper, real HTTP/SSE, includes the push request | median **23 ms**, p90 26 ms, max 27 ms (n=20) |
| Live notice latency, helper to owner | median **23 ms**, max 26 ms (n=10) |
| Incremental catch-up of 3 missed entries | 1,958 bytes of JSON |
| Nearby session payload (real TCP) | about **547 bytes per entry** on the wire (signed entry, framing, encryption); 501 entries in 1.1 s, dominated by signature checks |
| Push, unsigned legacy path, 100,200 events | 4,515 events/s (22.2 s); batch-500 median 116 ms, max 305 ms |
| Push, **signed** path (verification on), 5,001 events | **438 events/s** (verification 2.3 ms per entry, one core) |
| Full report, 100,200 events | Phase 1: 1,400 ms. Now: cold 977 ms (parses everything once); **warm 0.15 ms**; **after one new entry 554 ms** (still re-projects, not incremental) |
| Headline summary (`/summary`) | cold build 1.6 s; warm 0.19 ms; **after one new entry 1.5 ms**; equals the full report (checked) |
| Conflicts at 100k | 293 ms; duplicate batch of 500: 37 ms; pull of all 100k: 651 ms |
| DB size at 100k events | 89.3 MB; server heap 334 MB at the end of the run |
| Not measured | phone save time, 2 GB RAM, CPU, battery, radio throughput. `DEVICE_TESTING_GUIDE.md` section 6 says how |

The 554 ms figure is the honest limit: headline numbers are now O(days), but outstanding-by-customer and stock still run `project()` over the whole history once per change. A true incremental projection means rewriting the core, with real risk to the deterministic tests, so I did not do it. At a realistic shop (10k events) it is about 50 ms (extrapolated, not measured).

## Migration safety, shown
`npm run db:check -- data/tarazu.sqlite` on your live database (2 shops, 2 members, 2 devices, **0 events**, schema 0): integrity ok; backup identical; upgraded **copy** at schema 3 with identical counts; restore matched; the source file untouched. Because your live book holds no entries yet, the balance comparison on it is trivially equal. The same script on a populated test database (20 sales, a payment, a credit customer) proved every event byte-for-byte and every stock and due balance identical (`store-migrations` test).

The live server (port 3443) is still running the **old build**. On this build it upgrades the file itself, after writing a verified copy, the first time it starts. I did not restart it.

Rollback: stop the server, rename the broken file, copy the newest `data/backups/pre-upgrade-*.sqlite` to `data/tarazu.sqlite`, delete `-wal` and `-shm`, start the previous build (or `npm run db:restore -- <file> --yes`).

## Remaining limitations
1. **No radio has run.** The Android plugin has never been compiled; expect fixes. No phone was used.
2. Docker image not built, nothing deployed, no account created.
3. The full report is O(events) after each change (554 ms at 100k).
4. Entries a person later becomes allowed to see stay placeholders on that phone until re-pair; cost data already downloaded cannot be recalled.
5. First key registration is trust-on-first-use; phone storage is not encrypted at rest.
6. Nearby needs Google Play services (Android only); iPhone is not supported.
7. Pricing in `CLOUD_DEPLOYMENT.md` is from memory, not verified.
8. The Hindi/Bengali wording of the new `describe()` sentences is mine and unreviewed.
9. The frontend developer must wire signing, key registration, `watch`, permission switches and nearby. Until a phone registers a key, the new signing rules do not apply to it.

## Manual tasks for you
1. Decide whether to restart the old server on this build (it makes its own backup first); copy `data/backups/` somewhere off this PC.
2. For phones: Android Studio, two Android phones with Google Play services, a USB cable; follow `DEVICE_TESTING_GUIDE.md` and send back the logs.
3. For cloud: choose a host, create the account (and a domain if you want Caddy or a tunnel), and tell me which. I have not created accounts and will not deploy without you.
4. Tell your frontend developer to read `FRONTEND_HANDOVER.md` section 7.

## Is the backend ready to merge?
**The code is safe to merge.** It is additive, all 164 tests and every e2e scenario pass, upgrades make verified backups first, and no presentation file changed.

**It is not "Phase 1 complete" as you defined it**, because the radio is unproven and nothing is deployed. Merge it if you want the new API and rules on `main` for your frontend developer to build against, but keep "nearby Bluetooth sync works" off any page until the two-phone tests pass. Your call; I have not merged anything.
