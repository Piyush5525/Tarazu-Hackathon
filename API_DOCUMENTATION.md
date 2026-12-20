# API documentation

Authoritative contract: `docs/openapi.yaml` (OpenAPI 3.0.3, 24 operations). Postman: `docs/postman/tarazu.postman_collection.json` (generated from the contract; set `baseUrl` and `token`). Typed client: `shared/sdk/tarazu-api.ts`.

**Auth.** `Authorization: Bearer <device token>` (from `POST /api/shop/create` or `/join`; only a SHA-256 of it is stored). No cookies. A browser `Origin` that differs from `Host` is refused. **Errors**: `{ "error": "<code>", "message"?: "..." }`. **Limits**: 4,000,000-character bodies (413), 600 requests per minute per caller (429 `rate_limited`, `TARAZU_RATE_LIMIT`), push batches up to 500 (400 `bad_batch`), pages up to 1000. Responses are `no-store`. **Versioning**: the original `/api/*` paths are kept as they are (the phones use them); everything new is under `/api/v1/*`.

## Original endpoints
`GET /api/health`, `POST /api/shop/create|join|invite|revoke`, `GET /api/shop/me|devices|quarantine`, `POST /api/sync/push`, `GET /api/sync/pull?after=&limit=`, `POST /api/tara`.

## Phase 1 (v1)
| Call | Who | Purpose |
|---|---|---|
| `GET /api/v1/server-key` | any paired phone | server public key (verifies proofs) |
| `GET /api/v1/directory` | any paired phone | every phone's public key, role, removed flag, switched-off abilities |
| `POST /api/v1/devices/key` `{publicKey}` | own phone | register Ed25519 key once (409 `key_exists` if different) |
| `GET /api/v1/members` | owner | people and switched-off abilities |
| `POST /api/v1/members/permissions` `{memberId, denied[], granted[]}` | owner | `denied` switches abilities OFF (write: `sell stock_in stock_adjust stock_count give_credit receive_payment set_balance reverse edit_product edit_customer edit_supplier record_purchase`; view: `view_customers view_balances view_inventory`). `granted` switches opt-in abilities ON: `view_costs view_profit export_records`. Owner cannot be restricted (400) |
| `GET /api/v1/activity?limit&before` | owner | activity history (paging by `before` id) |
| `POST /api/v1/relay/push` `{events:[envelope or event]}` | paired phone | forward another phone's entries; response acks carry a server `proof` |
| `POST /api/v1/relay/pull` `{forDeviceId, after, limit}` | paired phone | page sealed to the target phone and signed by the server |
| `GET /api/v1/reports?from&to` | owner full, helper without cost/profit | sales, cash collected, outstanding by customer, low stock, valuation, profit where cost is known, per person, per day |
| `GET /api/v1/conflicts` | any | open and settled conflicts |
| `GET/POST /api/v1/backups` | owner | list / create a consistent snapshot |

### Phase 1.5 additions (OpenAPI 0.3.0)
| Call | Who | Purpose |
|---|---|---|
| `GET /api/v1/health` | anyone (no auth) | `{ok, schemaVersion, uptimeSec}`; 503 if the database does not answer |
| `GET /api/v1/me` | any | my role, `denied`, `granted`, and `view:{customers,balances,inventory,costs,profit,export}` |
| `GET /api/v1/summary?from&to` | any (masked) | daily totals from an incrementally maintained table: sales, cash, credit, bills, repayments. O(days). Equals the full report (tested) |
| `GET /api/v1/customers` | needs `view_customers` | list with `duePaise` (null without `view_balances`) |
| `GET /api/v1/inventory` | needs `view_inventory` | products with stock; `costPaise` only with `view_costs` |
| `GET /api/v1/catalog` | needs `view_inventory` | suppliers (owed), purchases, categories, variants, unit conversions, supplier history; money null without `view_costs` |
| `GET /api/v1/export` | owner, or `export_records` | every entry this person may hold; audited |
| `GET /api/v1/wait?after&timeout` | any | long-poll: `{cursor, changed}`; fallback for live updates |
| `GET /api/v1/stream?after` | any | Server-Sent Events (`hello`, `cursor`, `revoked`, comment heartbeats). Carries no entry content. Use `fetch` (header auth), not `EventSource` |
| `GET /api/v1/reports` | masked by rights | now memoised per newest entry; `hidden:[...]` lists what was masked; helper sees outstanding only with `view_balances`, valuation with `view_costs`, profit with `view_costs` **and** `view_profit` |

Sync behaviour that changed: a phone that has registered a key must sign every pushed entry (unsigned = `rejected`); helpers do not receive entries they may not see; `403 not_allowed` for view endpoints that are switched off.

Products, customers, sales, stock, credit and repayments are **not** separate REST resources on purpose: they are events written through `/api/sync/push` (or the relay) and read back as the book (`pull`, `reports`, `conflicts`). A second write path would bypass the conflict rules. Restore of a backup is a manual administrator step (BACKEND_README.md), not an API.

## Examples
```bash
# owner creates a shop
curl -s -X POST $BASE/api/shop/create -H 'content-type: application/json' -d '{"shopName":"Gupta Kirana","ownerName":"Meena","deviceName":"Owner phone"}'
# report (token from above)
curl -s $BASE/api/v1/reports -H "authorization: Bearer $TOKEN"
```
```ts
const api = new TarazuApi("https://10.0.0.5:3443", token);
await api.registerKey(identity.pub);
const { acks, serverKey } = await api.relayPush(envelopes);   // then verifyAcks(...)
```
Verified by `tests/backend-v1-http.test.ts` (real server) and `e2e/api-contract.mjs`.
