# Tarazu relay

A post box for sealed messages between the phones of one shop. Cloudflare Worker + D1. It cannot read a message and approves nothing.

| Command | Does |
|---|---|
| `npm ci` | Installs the tools |
| `npm run dev` | Runs it on this computer, no account needed |
| `npm run login` | Signs in to Cloudflare in your browser |
| `npm run db:create` | Makes the database, once |
| `npm run db:migrate` | Makes the tables |
| `npm run deploy` | Publishes it |
| `npm run smoke -- ADDRESS` | Tests a running relay with made-up phones |
| `npx wrangler rollback` | Goes back to the version before |

Setup, rollback and phone test: [Cloudflare setup](../../docs/CLOUDFLARE_SETUP.md).

## Requests

All but `/health` are signed with the phone's own key.

| Request | Who | Does |
|---|---|---|
| `GET /health` | Anyone | Says whether the relay and database work |
| `POST /v1/rooms` | Owner's key | Opens the shop's room |
| `POST /v1/rooms/close` | Owner | Deletes the room and everything in it |
| `POST /v1/invites`, `/cancel` | Owner | Opens or ends an invitation |
| `POST /v1/invites/find` | New phone | Finds the room for a typed code |
| `POST /v1/join` | New phone | Leaves one sealed request |
| `GET`, `POST /v1/devices` | Owner | Lists, allows or removes phones |
| `GET`, `POST /v1/mail` | Members | Fetches or leaves sealed letters |
| `POST /v1/mail/confirm` | Addressee | "Saved": the letter is emptied |
| `POST /v1/mail/status` | Sender | Asks whether a letter was collected |

A phone waiting for the owner's yes can fetch only its own letters.

## Kept for how long

| | Time |
|---|---|
| Letter nobody has collected | Until collected, the phone is removed or the shop closes its room |
| Collected letter | Emptied at once. Its number and signature stay 30 days, to notice repeats |
| Invitation | Works for 15 minutes, deleted a day later |
| Unanswered request to join | 7 days |

Design: [architecture](../../docs/INTERNET_SYNC_ARCHITECTURE.md) · [security](../../docs/REMOTE_SYNC_SECURITY.md) · [cost](../../docs/SCALABILITY_AND_COST_REPORT.md)
