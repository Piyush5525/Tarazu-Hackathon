# Routes and API

All 14 pages and 37 endpoints on `main`, read from the code. `node docs/showcase/tools/check.mjs` compares these lists with the folders. The [routing explorer](../showcase/README.md) lets you search them.

Operations such as a sale have no endpoint. They run on the phone, and only the finished entry is synced.

## How a request is handled

```mermaid
flowchart TD
  R[Request] --> L["Rate limit<br/>600 a minute"]
  L --> G[Origin check]
  G --> A{Needs a token?}
  A -->|"login, create,<br/>health"| H[Handler]
  A -->|Yes| T{Token valid?}
  T -->|"No: 401"| X[Refused]
  T -->|"Phone removed: 403"| X
  T -->|Yes| P{Role allowed?}
  P -->|"No: 403"| X
  P -->|Yes| H
  H --> S[(SQLite)]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef stop fill:#f3e4de,stroke:#b0432b,color:#10231c
  class S go
  class R,L,G,A,T,P,H soft
  class X stop
```

There is no Next.js middleware file. These checks are in [`http.ts`](../../backend/src/http.ts), and the rules are in [`store.ts`](../../backend/src/store.ts). Voice packs and `/ca.crt` are served by [`server.mjs`](../../backend/server.mjs) before Next.js sees the request.

## Which routes lead where

```mermaid
flowchart LR
  C["The app"] --> S1["/api/auth<br/>login, password reset"]
  C --> S2["/api/shop<br/>shop, helpers, phones"]
  C --> S3["/api/sync<br/>push, pull"]
  C --> S4["/speech-packs<br/>voice files"]
  C -->|"helper rights only"| S5
  K["Tests and client library"] --> S5["/api/v1<br/>helper rights, reports,<br/>live notices, keys, relay"]
  K --> S6["/api/tara<br/>optional local model"]
  S1 --> ST["Store<br/>backend/src/store.ts"]
  S2 --> ST
  S3 --> ST
  S5 --> ST
  ST --> DB[(SQLite)]
  S6 --> OL["Ollama on this computer"]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef trial fill:#fdf0cc,stroke:#a87400,color:#10231c
  class DB go
  class C,K,S1,S2,S3,S4,S5,ST soft
  class S6,OL trial
```

## Login and adding a phone

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner's phone
  participant S as Shop computer
  participant H as Helper's phone
  O->>S: Create the shop with login and password
  S-->>O: Token for this phone
  O->>S: Add helper: name, login, password
  S-->>O: Helper added
  H->>S: Log in
  S->>S: Compare scrypt hash, count wrong tries
  S-->>H: Token for this phone
  H->>S: Pull entries
  S-->>H: Entries without cost prices
  O->>S: Remove a phone
  H->>S: Next request
  S-->>H: 403, removed by the owner
```

With no shop computer, the owner's phone shows a connect code. The helper's phone scans it and shows a code back, and the two phones link directly. See [no computer mode](../no-computer-mode.md).

## Pages

| Page | Purpose | Who | Handlers | Storage | Works offline | Source |
|---|---|---|---|---|---|---|
| `/` Join or log in | Create a shop, log in, reset a password, or use this phone as the main phone. | Anyone | [client.ts](../../shared/core/ledger/client.ts), [LoginCards.tsx](../../frontend/src/components/auth/LoginCards.tsx) | IndexedDB: login details | Opens offline. Logging in needs the shop computer | [app/page.tsx](../../frontend/src/app/page.tsx) |
| `/counter` Counter | Today's sales and the four big buttons. | Owner, helper | [Txn.tsx](../../frontend/src/components/retail/Txn.tsx), [commands.ts](../../shared/core/shop/commands.ts), [client.ts](../../shared/core/ledger/client.ts) | IndexedDB: entry log, The book | Yes | [counter/page.tsx](../../frontend/src/app/counter/page.tsx) |
| `/stock` Stock | Items, counts, prices and barcodes. Buying cost is shown to the owner only. | Owner, helper | [batch.tsx](../../frontend/src/components/retail/batch.tsx), [commands.ts](../../shared/core/shop/commands.ts), [barcode.ts](../../shared/core/ledger/barcode.ts) | IndexedDB: entry log, The book | Yes | [stock/page.tsx](../../frontend/src/app/stock/page.tsx) |
| `/stock/batches` Batches | Batches by date: passed, close, fine, no date. | Owner, helper | [batches.ts](../../shared/core/shop/batches.ts), [fefo.ts](../../shared/core/shop/fefo.ts) | The book | Yes | [batches/page.tsx](../../frontend/src/app/stock/batches/page.tsx) |
| `/scan` Scan | Read a barcode, confirm the item, then sell or add stock. | Owner, helper | [reader.ts](../../frontend/src/components/tarazu/reader.ts), [gtin.ts](../../shared/core/shop/gtin.ts), [catalogue.ts](../../frontend/src/lib/catalogue.ts) | Product list, IndexedDB: entry log | Yes, after the first visit | [scan/page.tsx](../../frontend/src/app/scan/page.tsx) |
| `/customers` Udhaar | Customers, their details, what they owe, credit and repayments. The owner can switch adding and editing off for a helper. | Owner, helper | [Txn.tsx](../../frontend/src/components/retail/Txn.tsx), [CustomerEdit.tsx](../../frontend/src/components/retail/CustomerEdit.tsx), [customer.ts](../../shared/core/ledger/customer.ts) | IndexedDB: entry log, The book | Yes | [customers/page.tsx](../../frontend/src/app/customers/page.tsx) |
| `/history` History | Every entry: who wrote it, on which phone, and whether it has synced or waits for another entry. Returns and cancellations start here. | Owner, helper | [ReturnFlow.tsx](../../frontend/src/components/retail/ReturnFlow.tsx), [returns.ts](../../shared/core/shop/returns.ts), [policy.ts](../../shared/core/shop/policy.ts) | IndexedDB: entry log | Yes | [history/page.tsx](../../frontend/src/app/history/page.tsx) |
| `/review` Review | Different counts side by side, and the owner's decision. | Both see it, the owner decides | [project.ts](../../shared/core/ledger/project.ts), [client.ts](../../shared/core/ledger/client.ts) | The book: conflicts, IndexedDB: entry log | Yes | [review/page.tsx](../../frontend/src/app/review/page.tsx) |
| `/insights` Report | Sales, payment modes, what to order and what is close to its date. | Owner, helper | [system-a.ts](../../frontend/src/lib/system-a.ts), [worker.ts](../../Tarazu_ML/System_A/live/worker.ts), [payments.ts](../../shared/core/shop/payments.ts) | The book, Background worker | Yes | [insights/page.tsx](../../frontend/src/app/insights/page.tsx) |
| `/owner` Owner | Sales, cost, gross profit, losses, returns and the refund rule for helpers. | Owner | [MoneyReport.tsx](../../frontend/src/components/retail/MoneyReport.tsx), [profit.ts](../../shared/core/shop/profit.ts) | The book | Yes | [owner/page.tsx](../../frontend/src/app/owner/page.tsx) |
| `/owner/upi` UPI check | The owner looks in their own UPI app and marks each payment found or not received. No bank is contacted. | Owner | [payments.ts](../../shared/core/shop/payments.ts), [returns.ts](../../shared/core/shop/returns.ts) | IndexedDB: entry log | Yes | [upi/page.tsx](../../frontend/src/app/owner/upi/page.tsx) |
| `/devices` Phones and backup | Helpers and their right to edit customers, phones, backup, voice packs and the no-computer mode. | All. Adding and removing phones is owner only | [client.ts](../../shared/core/ledger/client.ts), [PeerConnect.tsx](../../frontend/src/components/retail/PeerConnect.tsx), [HelperPermissions.tsx](../../frontend/src/components/retail/HelperPermissions.tsx), [VoicePacks.tsx](../../frontend/src/components/tarazu/VoicePacks.tsx) | IndexedDB: entry log, Voice pack files | Backup works offline. Accounts and downloads need the shop computer | [devices/page.tsx](../../frontend/src/app/devices/page.tsx) |
| `/import` Import | Excel or CSV to a preview, then saved once. | Owner | [tabular.ts](../../shared/core/import/tabular.ts), [map.ts](../../shared/core/import/map.ts), [stage.ts](../../shared/core/import/stage.ts) | IndexedDB: entry log | Yes | [import/page.tsx](../../frontend/src/app/import/page.tsx) |
| `/voice-check` Voice check | Tests the installed voice pack and its speed on this phone. | All | [speech.ts](../../frontend/src/lib/speech.ts), [host.ts](../../shared/ai/speech/browser/host.ts) | Voice pack files | Yes, once a pack is installed | [voice-check/page.tsx](../../frontend/src/app/voice-check/page.tsx) |

## Endpoints the app uses

| Method and path | Purpose | Who | Handler | Database | Source |
|---|---|---|---|---|---|
| POST `/api/shop/create` | Create a shop and its owner | No token | `createShop` | Writes shops, members, devices | [\[op\]/route.ts](../../frontend/src/app/api/shop/%5Bop%5D/route.ts) |
| POST `/api/shop/credentials` | Set your own login and password | Any phone | `setCredentials` | Writes members | [\[op\]/route.ts](../../frontend/src/app/api/shop/%5Bop%5D/route.ts) |
| POST `/api/shop/helper` | Add a helper, or reset a helper's password | Owner | `addHelper` | Writes members | [\[op\]/route.ts](../../frontend/src/app/api/shop/%5Bop%5D/route.ts) |
| POST `/api/shop/revoke` | Remove a phone | Owner | `revoke` | Writes devices | [\[op\]/route.ts](../../frontend/src/app/api/shop/%5Bop%5D/route.ts) |
| GET `/api/shop/me` | Who this phone is signed in as | Any phone | `auth, myLogin` | Reads members | [\[op\]/route.ts](../../frontend/src/app/api/shop/%5Bop%5D/route.ts) |
| GET `/api/shop/devices` | List phones | Owner | `devices` | Reads devices | [\[op\]/route.ts](../../frontend/src/app/api/shop/%5Bop%5D/route.ts) |
| POST `/api/auth/login` | Log in with email or mobile number and password | No token | `login` | Writes devices | [\[op\]/route.ts](../../frontend/src/app/api/auth/%5Bop%5D/route.ts) |
| POST `/api/auth/reset-request` | Email a six digit reset code | No token | `requestReset` | Writes resets | [\[op\]/route.ts](../../frontend/src/app/api/auth/%5Bop%5D/route.ts) |
| POST `/api/auth/reset-confirm` | Check the code and set a new password | No token | `confirmReset` | Writes resets, members | [\[op\]/route.ts](../../frontend/src/app/api/auth/%5Bop%5D/route.ts) |
| POST `/api/sync/push` | Upload entries, up to 500 at a time | Any phone | `push` | Writes events, quarantine | [\[op\]/route.ts](../../frontend/src/app/api/sync/%5Bop%5D/route.ts) |
| GET `/api/sync/pull` | Entries after a cursor, with owner-only data removed for helpers | Any phone | `pull` | Reads events | [\[op\]/route.ts](../../frontend/src/app/api/sync/%5Bop%5D/route.ts) |
| GET `/api/v1/members` | People in the shop | Owner | `members` | Reads members | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| POST `/api/v1/members/permissions` | Switch a helper's rights on or off | Owner | `setPermissions` | Writes members | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/speech-packs/*` | Voice pack list and files, resumable | No token | `serveSpeechPacks` | Reads the pack folder | [backend/speech-packs.mjs](../../backend/speech-packs.mjs) |

## Endpoints for tests and the client library

No screen calls these. The client library is [`tarazu-api.ts`](../../shared/sdk/tarazu-api.ts).

| Method and path | Purpose | Who | Handler | Database | Source |
|---|---|---|---|---|---|
| GET `/api/shop/quarantine` | Entries that were refused | Owner | `quarantined` | Reads quarantine | [\[op\]/route.ts](../../frontend/src/app/api/shop/%5Bop%5D/route.ts) |
| GET `/api/health` | Is the shop computer reachable | No token | `Route itself` | None | [health/route.ts](../../frontend/src/app/api/health/route.ts) |
| GET `/api/tara` | Is a local model available | No token | `status` | None | [tara/route.ts](../../frontend/src/app/api/tara/route.ts) |
| POST `/api/tara` | Parse a sentence. It never writes | Any phone | `parseRules, extract` | None | [tara/route.ts](../../frontend/src/app/api/tara/route.ts) |
| GET `/api/v1/health` | Database ready and schema version | No token | `health` | Reads schema version | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/stream` | Live notice that something is new, with no content | Any phone | `subscribe` | Reads cursor | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/wait` | The same notice by long polling | Any phone | `wait` | Reads cursor | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/server-key` | The server's public key | Any phone | `serverKey` | Reads meta | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/me` | What this person may do and see | Any phone | `me` | Reads members | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/summary` | Daily totals | By permission | `summary` | Reads day_summary | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/customers` | Customers and dues | By permission | `customers` | Reads events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/inventory` | Stock | By permission | `inventory` | Reads events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/catalog` | Items, categories and suppliers | By permission | `catalog` | Reads events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/export` | Records for export | Owner, or by permission | `exportRecords` | Reads events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/directory` | Phones in the shop and their public keys | Any phone | `directory` | Reads devices | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/activity` | Account and security activity | Owner | `activity` | Reads audit | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/reports` | Sales report for a period | By permission | `report` | Reads events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/conflicts` | Open conflicts | By permission | `conflicts` | Reads events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| GET `/api/v1/backups` | List snapshots | Owner | `backups` | Reads backups | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| POST `/api/v1/backups` | Make a snapshot now | Owner | `makeBackup` | Writes backups | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| POST `/api/v1/devices/key` | Register a public key once | Any phone | `registerKey` | Writes devices | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| POST `/api/v1/relay/push` | Upload signed entries for another phone | Any phone | `relayPush` | Writes events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |
| POST `/api/v1/relay/pull` | Fetch a sealed page for another phone | Any phone | `relayPull` | Reads events | [\[...path\]/route.ts](../../frontend/src/app/api/v1/%5B...path%5D/route.ts) |

"By permission" means the owner can switch the right off for a helper, or on for costs, profit and export.

## Errors

Errors are JSON: `{ "error": "code", "message": "optional text" }`. Common codes: 400 `bad_input`, 401 `no_token` or `bad_token`, 403 `owner_only` or `revoked`, 404 `unknown`, 409 `login_taken`, 413 `too_large`, 429 `rate_limited` or `locked`. The machine-readable contract is [openapi.yaml](../openapi.yaml).
