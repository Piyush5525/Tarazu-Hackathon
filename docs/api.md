# API summary

> **Older summary.** `/api/shop/join` and `/api/shop/invite` below no longer exist. Helpers now log in with a password. The current list is in [architecture/API_ROUTING.md](architecture/API_ROUTING.md).

Machine-readable contract: [openapi.yaml](openapi.yaml). Verified against the real server by `npm run test:api` (34 checks).

| Method and path | Auth | Purpose |
|---|---|---|
| GET `/api/health` | none | shop computer reachable? `{ok:true,app:"tarazu"}` |
| POST `/api/shop/create` | none | create a shop, returns session with `token` |
| POST `/api/shop/join` | none (invite code) | pair a phone |
| POST `/api/shop/invite` | owner | single-use code, valid 15 minutes |
| POST `/api/shop/revoke` | owner | remove a phone |
| GET `/api/shop/me` | any | identity of the token |
| GET `/api/shop/devices` | owner | list phones |
| GET `/api/shop/quarantine` | owner | refused events |
| POST `/api/sync/push` | any | upload up to 500 events |
| GET `/api/sync/pull?after=&limit=` | any | events after a cursor, redacted by role |
| GET `/api/tara` | none | model status |
| POST `/api/tara` | any | sentence to a validated parse (never writes) |

Auth: `Authorization: Bearer <device token>`. Errors: `{error, message?}`. Common: 400 `bad_input` / `bad_json` / `bad_batch` / `empty`, 401 `no_token` / `bad_token`, 403 `owner_only` / `revoked` / `bad_origin`, 404 `unknown` / `bad_code` / `no_such_device`, 410 `code_used` / `code_expired`, 413 `too_large`, 429 `slow_down`, 500 `server_error`.
Every other behaviour (money, stock, udhaar, conflicts) is computed on the phone from the event log by `shared/core/ledger`; the server stores and relays events and never does arithmetic.
