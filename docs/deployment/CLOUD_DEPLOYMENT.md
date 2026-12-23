# Cloud deployment

Goal: a shop server that runs without the laptop. **Nothing here has been deployed. No account was created and nothing was bought.** The container files were written but **not built or run**, because Docker's engine was not running on this PC (the Docker CLI is installed; the daemon was off). Treat `Dockerfile`, `deploy/docker-compose.yml` and `deploy/Caddyfile` as untested until you build them once.

## What the server needs (facts from the code)

* One long-running Node 24 process (`node backend/server.mjs`). It holds open connections (live updates), so it is **not** suited to serverless/function hosts (Vercel functions, Netlify functions, Cloud Run with scale-to-zero cuts live streams).
* **A persistent disk** mounted at the data directory (`TARAZU_DATA_DIR`, default `./data`) holding `tarazu.sqlite` and `backups/`. If the disk is lost, so is the book (phones still hold their own copy and re-upload, but do not rely on that).
* Exactly **one instance** (SQLite is a single-writer file). Do not run two copies against one disk.
* HTTPS in front (phones need HTTPS to install the app and for the secure context). Either the platform's TLS, the bundled Caddy (automatic Let's Encrypt), or `certs/` for a LAN.

## Environment

| Variable | Value | Notes |
|---|---|---|
| `TARAZU_DATA_DIR` | `/data` (container) or a mounted-disk path | must be persistent |
| `TARAZU_DB` | `tarazu.sqlite` | default |
| `PORT` / `HOST` | `8080` / `0.0.0.0` | |
| `TARAZU_HTTP` | `1` when TLS is terminated by a proxy/platform | otherwise the server uses `certs/` |
| `TARA_PROVIDER` | `rules` | Ollama is not available on a small host; the rules parser needs no model |
| `TARAZU_RATE_LIMIT` | default 600/min per token | |
| `TARAZU_BACKUP_KEEP` | default 14 | newest snapshots kept in `backups/` |
| `TARAZU_NO_AUTO_MIGRATE` | unset | set to `1` to forbid automatic schema upgrades (see below) |
| `TARAZU_LOG` | `off` to silence request logs | one JSON line per request, no tokens/bodies |
| `TARAZU_HARNESS` | leave unset in production | exposes the test page at `/harness/` |

No secrets are required by the server itself. Tokens are created per phone at pairing and stored hashed.

## Health, logging, recovery

* `GET /api/v1/health` (no auth): `{ok, schemaVersion, uptimeSec}`, `503` if the database does not answer. The Dockerfile's `HEALTHCHECK` uses it.
* Logs: structured JSON lines on stdout (`{"t","m","p","s","ms","e"}`); errors as `{"level":"error",...}`. Ship stdout with the host's log feature.
* Backups: automatic snapshot 30 s after start, every 6 h, and on shutdown (SIGTERM folds the WAL in first). Manual: `POST /api/v1/backups` (owner) or `node backend/scripts/backup.mjs`. **Copy `backups/` off the machine** (a backup on the same disk does not survive losing the disk).
* Restore: stop the server, `node backend/scripts/restore.mjs data/backups/<file>.sqlite --yes` (checks integrity, keeps the replaced database as `.before-restore-…`).
* Schema upgrades: on start, a database with data is first copied to `backups/pre-upgrade-vX-to-vY-….sqlite` and **checked**; if the copy does not verify the upgrade does not run. Upgrades so far only add columns/tables. To rehearse on a copy without touching the real file: `npm run db:check -- data/tarazu.sqlite`.

## Options (prices are what I recall and are NOT verified; check the vendor page before relying on them)

| Option | Persistent disk | HTTPS | Cost | Fit |
|---|---|---|---|---|
| **A spare computer / old phone / Raspberry Pi at the shop + Cloudflare Tunnel** | its own disk | free from Cloudflare (needs a free account and a domain you own) | electricity only | best for "free"; works when the shop's own internet is up; phones elsewhere reach it through the tunnel |
| **Oracle Cloud "Always Free" VM** | block volume | Caddy (compose file) | free tier, requires a card for sign-up | free and always on; sign-up/availability varies |
| **Fly.io** (one small machine + volume) | volume | platform TLS | low, pay-as-you-go | simple; no free allowance I can confirm |
| **Render / Railway** web service with a disk | paid disk | platform TLS | low monthly | simple; disk is a paid add-on on Render |
| **Any small VPS (about 4-5 EUR/month class)** | local disk | Caddy | low | most predictable |
| Supabase / PostgreSQL | managed | managed | free tier exists | **not adopted** (below) |

### SQLite vs PostgreSQL/Supabase: decision

Keep SQLite. One shop = one writer; the measured push rate is about 4,500 unsigned / 440 signed events per second on one core (`bench:backend`), far above a shop's needs; backup is one verified file; there is no second service to pay for or secure. PostgreSQL/Supabase would add a network hop, an account, a connection pool and a migration for no measured benefit at this scale. Revisit when one deployment must serve many shops with many concurrent writers, or when a managed, replicated database is itself the requirement. The store is a single class (`backend/src/store.ts`) behind a small API, so a later move is a contained change.

## Deploy steps (when you decide)

1. Build once locally: `docker build -t tarazu .` then `docker run -p 8080:8080 -v tarazu-data:/data tarazu`, open `http://localhost:8080/api/v1/health`. (Untested here.)
2. Pick a host, create its volume, mount at `/data`, set the env above, expose 8080, enable its HTTPS.
3. Open `https://<host>/api/v1/health`. Pair the owner phone by creating the shop in the app, then copy `data/backups` somewhere safe.
4. Do not point two servers at one disk. Do not scale above one instance.

## What I need from you (manual)

* Choose a host (or tell me to prepare for a specific one).
* An account on that host, and (for tunnel/Caddy options) a domain name.
* A place to copy backups to (a Google Drive folder, another disk, an object bucket).
* A decision on who may reach the server: it is public on the internet once deployed; the only protection is the per-phone tokens and the per-IP rate limit.
