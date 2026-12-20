# Security verification (Phase 1.5)

What is enforced, where, and which test proves it. "Proved" means an automated test fails if the rule is removed. Nothing here was audited by a third party.

## Paths and what each one checks

| Path | Authenticates | Signature | Role / permission | View rules | Sequence / duplicates |
|---|---|---|---|---|---|
| Cloud server, direct push (`/api/sync/push`) | device token | required once the phone registered a key (unsigned = refused) | `allowed()` with the person's `denied` list | `viewFor()` on every pull | strict per-device `seq`, event-id and op-id uniqueness |
| Cloud server, relay (`/api/v1/relay/*`) | relay's token | **origin phone's** signature (the relay is never trusted) | origin's role and `denied` | `viewFor()` for the target phone; page sealed to the target's key | same; relay cannot burn an origin's sequence |
| Owner-phone hub (no computer) | device token | same rule as cloud (`key` op, unsigned refused) | `allowed()` with `denied` | `viewFor()` on pull | same |
| Phone to phone (`session.ts`) | both sides prove a directory key (signed ephemeral key), session key per meeting | origin signature per entry | origin's role, `denied` | content-free placeholder for entries the person may not see | strict per-origin order, duplicates ignored |
| Offline reconciliation (`project()`) | n/a | n/a | RESOLUTION owner-only | n/a | pure function of the event set |

## Gaps found and closed in Phase 1.5 (each has a regression test)

| # | Gap | Fix | Test |
|---|---|---|---|
| 1 | Owner-phone hub did not verify signatures or the owner's switched-off abilities | `Hub` now has `key` op, refuses unsigned entries from a keyed phone, applies `denied`, uses `viewFor` | `phase15-security` "owner-hosted server (hub)" (3 tests) |
| 2 | A phone that had registered a key could still post **unsigned** entries (a stolen token alone could forge) | unsigned entries from a keyed phone are refused on cloud and hub, and do not consume the sequence | "a phone that registered a key can no longer post unsigned entries" |
| 3 | A relay could burn an origin's next sequence number with a **malformed** forged entry (found while testing) | malformed relayed entries never consume a sequence | "a relay cannot burn an origin phone's next sequence number with a malformed forgery" |
| 4 | Cost data was the only thing hidden; customers, balances and stock were visible to any helper through sync, reports and direct calls | per-person view rules (`view_customers`, `view_balances`, `view_inventory` can be switched off; `view_costs`, `view_profit`, `export_records` can be switched on) applied to pull, relay pull, nearby sessions, reports, conflicts, customers/inventory/catalog/export endpoints | "view permissions" (8 tests), HTTP test "a helper cannot reach restricted data by calling the API directly" |
| 5 | Supplier payments and purchase costs would have been visible to helpers once suppliers existed | `redactFor` strips purchase money and replaces supplier payments by a signed placeholder; helpers cannot write either | "business modules: helpers..." |
| 6 | Nearby phones had no authentication of the other side and no link encryption | `session.ts`: mutual proof of a directory key, X25519 session key, XChaCha20-Poly1305 frames, in-order counter | `phase15-nearby-session` (stranger, removed phone, other shop, imposter, readability, tampered frame) |
| 7 | A removed phone kept a live stream open until its next request | stream checks the token on every heartbeat and sends `revoked` | HTTP test "a removed phone is cut off from the live stream" |

## Rules that hold by design

* The model never writes data; Ollama stays on loopback; no certificate checks are disabled.
* Tokens are random 256-bit values stored only as SHA-256 hashes; logs never contain tokens, bodies or query strings.
* A phone's key can be registered once and never replaced silently (`409 key_exists`).
* The owner can never be restricted; permission changes are owner-only and audited.

## Known limits (honest)

* **Placeholders are permanent for that phone.** If an owner later widens a helper's view, entries already delivered to it as placeholders stay placeholders on that phone (same event id). Re-pairing the phone fetches everything again.
* **A helper who has `view_costs` switched on and later has it switched off** keeps cost data it already downloaded. Switching off stops *future* delivery; it cannot recall data from a phone. Revoke the device if that matters.
* **Local data on a phone is not encrypted at rest by Tarazu** (IndexedDB). Anyone holding an unlocked phone can read what that person is allowed to see.
* **First key registration is trust-on-first-use.** Whoever holds a token first registers its key. A stolen token used before the real phone registers could register its own key.
* Rate limiting is per token/address, in memory, per process.
* No external security review, no penetration test, no fuzzing campaign was run.
