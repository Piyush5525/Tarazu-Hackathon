# System architecture

How Tarazu is put together on the `main` branch. The [interactive map](../showcase/README.md) shows the same parts and lets you follow each connection.

Other guides: [Data flow](DATA_FLOW.md) · [Routes and API](API_ROUTING.md) · [ML architecture](ML_ARCHITECTURE.md) · [Offline sync](OFFLINE_SYNC.md)

## The main idea

Each phone holds the full list of entries for the shop and works out its own book from them. The shop computer stores entries and passes them on. It is useful, but no phone has to wait for it.

## Layers

```mermaid
flowchart TB
  subgraph L1["People"]
    OW[Owner]
    HE[Helper]
  end
  subgraph L2["Screens"]
    PH[Phone layout]
    DE[Computer layout]
    SC["Counter, Stock, Scan, Udhaar,<br/>Report, Tara, Phones"]
  end
  subgraph L3["Shop rules"]
    CO[Shop commands]
    PR[Preview and Yes]
    RI[Permission rules]
    ST[Entry stamp]
  end
  subgraph L4["Intelligence on the phone"]
    SA[System A forecasts]
    SB[Tara rules]
    BC[Barcodes]
    FE[Nearest date first]
    SP["Offline speech<br/>experimental"]
  end
  subgraph L5["Storage on the phone"]
    LO[(Entry log)]
    BO[The book]
    CA[(Product list)]
  end
  subgraph L6["Sync"]
    SY[Sync loop]
    SV[Shop computer]
    DB[(SQLite)]
    HU["Owner's phone<br/>as server"]
  end
  OW --> PH
  OW --> DE
  HE --> PH
  PH --> SC
  DE --> SC
  SC --> CO
  SC --> BC
  SC --> SB
  SC --> SP
  SP --> SB
  BC --> CA
  SB --> CO
  FE --> CO
  CO --> PR --> RI --> ST --> LO
  LO --> BO
  BO --> SC
  BO --> FE
  LO --> SA
  SA --> SC
  LO <--> SY
  SY <--> SV
  SV --> DB
  SY <-.-> HU
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef trial fill:#fdf0cc,stroke:#a87400,color:#10231c
  class LO,DB go
  class OW,HE,PH,DE,SC,CO,PR,RI,ST,SA,SB,BC,FE,BO,CA,SY,SV,HU soft
  class SP trial
  classDef zone fill:transparent,stroke:#7d9a8f
  class L1,L2,L3,L4,L5,L6 zone
```

## What runs where

| Place | Runs there | Never |
|---|---|---|
| Phone | All screens, shop rules, the book, forecasts, Tara, barcodes, speech | Sends data to a cloud service |
| Shop computer | Login, entry checks, storage, voice pack downloads | Does the counter's arithmetic for a phone |
| Cloud | Nothing in the normal setup | |

Two optional setups exist. A [Docker file](../../Dockerfile) can run the shop computer's server on a host you control. A reset email needs an SMTP account set in `.env`.

## Every part

| Part | What it does | Status | Works offline | Source |
|---|---|---|---|---|
| Phone layout | The installable web app on a phone: bottom menu, big buttons, read aloud, Hindi, English and Bengali. | Working in the app | Yes, after the first visit | [components/Shell.tsx](../../frontend/src/components/Shell.tsx) |
| Computer layout | The same data at 1024 px and wider, with a Mac look and a Windows look, Ctrl K search and Ctrl B to fold the menu. | Working in the app | Yes, after the first visit | [desk/Desk.tsx](../../frontend/src/components/desk/Desk.tsx), [deskwin/Desk.tsx](../../frontend/src/components/deskwin/Desk.tsx) |
| Counter and billing | Sale, stock in, credit and payment. Every save is read back first. | Working in the app | Yes | [counter/page.tsx](../../frontend/src/app/counter/page.tsx), [retail/Txn.tsx](../../frontend/src/components/retail/Txn.tsx) |
| Stock and batches | Items, counts, batches, expiry dates and write-offs. | Working in the app | Yes | [stock/page.tsx](../../frontend/src/app/stock/page.tsx), [batches/page.tsx](../../frontend/src/app/stock/batches/page.tsx) |
| Scan | Camera or typed barcode. A person confirms the item before anything is saved. | Working in the app | Yes | [scan/page.tsx](../../frontend/src/app/scan/page.tsx), [tarazu/Camera.tsx](../../frontend/src/components/tarazu/Camera.tsx) |
| Customers | Who owes how much, new customers, edited details, credit and repayments. | Working in the app | Yes | [customers/page.tsx](../../frontend/src/app/customers/page.tsx), [ledger/customer.ts](../../shared/core/ledger/customer.ts) |
| Reports | Sales, payment modes, what to order and what is close to its date. The owner also gets profit and the UPI check. | Working in the app | Yes | [insights/page.tsx](../../frontend/src/app/insights/page.tsx), [owner/page.tsx](../../frontend/src/app/owner/page.tsx), [upi/page.tsx](../../frontend/src/app/owner/upi/page.tsx) |
| Tara panel | The assistant button on every page. Type a sentence, read the preview, press Yes or No. | Working in the app | Yes | [components/TaraLocal.tsx](../../frontend/src/components/TaraLocal.tsx) |
| Phones and backup | Add helpers, remove phones, save and restore a backup, install voice packs. | Working in the app | Backup yes. Adding or removing a phone needs the shop computer | [devices/page.tsx](../../frontend/src/app/devices/page.tsx) |
| Login | Email or mobile number with a password. Passwords are stored as salted scrypt hashes on the shop computer. Eight wrong tries lock the account for five minutes. | Working in the app | Already signed in phones keep working. A new login needs the shop computer | [src/store.ts](../../backend/src/store.ts), [\[op\]/route.ts](../../frontend/src/app/api/auth/%5Bop%5D/route.ts) |
| Shop commands | Turns a confirmed sale, receipt, return or count into ledger entries. One operation id per save, so a double tap saves once. | Working in the app | Yes | [shop/commands.ts](../../shared/core/shop/commands.ts), [ledger/commands.ts](../../shared/core/ledger/commands.ts) |
| Preview and Yes | Shows the exact figures before saving. For Tara the Yes carries a hash of that preview, so an old preview cannot be saved. | Working in the app | Yes | [shop/tara-commands.ts](../../shared/core/shop/tara-commands.ts), [retail/forms.tsx](../../frontend/src/components/retail/forms.tsx) |
| Permission rules | What each role may write and see. Checked again by whoever stores the entry, not only by the screen. The owner can switch adding and editing customers off for a helper. | Working in the app | Yes | [ledger/permissions.ts](../../shared/core/ledger/permissions.ts), [ledger/schema.ts](../../shared/core/ledger/schema.ts), [shop/policy.ts](../../shared/core/shop/policy.ts) |
| Entry stamp | Gives each entry an id, the phone's next sequence number and a vector clock of what that phone had seen. | Working in the app | Yes | [ledger/device.ts](../../shared/core/ledger/device.ts), [ledger/types.ts](../../shared/core/ledger/types.ts) |
| System A: forecasts | Expected sales, what to reorder, what may expire, fast and slow items. Runs in a background worker so a sale never waits. | Working in the app | Yes | [live/worker.ts](../../Tarazu_ML/System_A/live/worker.ts), [orchestration/pipeline.ts](../../Tarazu_ML/System_A/orchestration/pipeline.ts), [lib/system-a.ts](../../frontend/src/lib/system-a.ts) |
| System B: Tara | Understands a sentence with fixed rules: a safety check, then names, numbers and payment mode. It is not a language model. | Working in the app | Yes | [b2/assistant.ts](../../shared/ai/tara/b2/assistant.ts), [b2/gateway.ts](../../shared/ai/tara/b2/gateway.ts), [tara/safety.ts](../../shared/ai/tara/safety.ts) |
| Offline speech | Hindi and Bengali speech to text on the phone, after a voice pack is installed. The words are shown for correction first. Bengali can ask but not write. | Experimental | Yes, once the pack is installed | [browser/ort-provider.ts](../../shared/ai/speech/browser/ort-provider.ts), [speech/flow.ts](../../shared/ai/speech/flow.ts) |
| System C: barcodes | Reads EAN, UPC, Code 128, Code 39 and ITF, and checks the check digit. | Working in the app | Yes. The camera has not been tried on a real phone | [tarazu/reader.ts](../../frontend/src/components/tarazu/reader.ts), [shop/gtin.ts](../../shared/core/shop/gtin.ts), [shop/gs1.ts](../../shared/core/shop/gs1.ts) |
| Nearest date first | Suggests which batch to sell from: earliest date first, never a passed date. The person confirms. | Working in the app | Yes | [shop/fefo.ts](../../shared/core/shop/fefo.ts), [shop/batches.ts](../../shared/core/shop/batches.ts) |
| Local model route | A developer option that parses a sentence with a model on the shop computer. No screen calls it. | Optional | Needs the shop computer | [src/tara-model.ts](../../backend/src/tara-model.ts), [tara/route.ts](../../frontend/src/app/api/tara/route.ts) |
| Entry log | Every sale, payment and correction, kept in order on the phone. Entries are added, never edited. | Working in the app | Yes | [ledger/client.ts](../../shared/core/ledger/client.ts) |
| The book | Stock, dues and conflicts, worked out from the entries. Two phones with the same entries always show the same book. | Working in the app | Yes | [ledger/project.ts](../../shared/core/ledger/project.ts) |
| Product list | 22,008 Indian products that can suggest a name for an unknown barcode. It never sets a price. | Working in the app | Yes, after the first visit | [lib/catalogue.ts](../../frontend/src/lib/catalogue.ts), [shop/catalogue.ts](../../shared/core/shop/catalogue.ts) |
| Saved app files | Keeps the app itself on the phone so it opens with no network. | Working in the app | Yes | [scripts/gen-sw.mjs](../../frontend/scripts/gen-sw.mjs) |
| Voice packs | Speech model files, checked by SHA-256 when they load. About 203 MB for each language. | Experimental | Yes, once installed | [browser/opfs-storage.ts](../../shared/ai/speech/browser/opfs-storage.ts), [backend/speech-packs.mjs](../../backend/speech-packs.mjs) |
| Sync loop | Pushes waiting entries, then pulls new ones. Runs about every 15 seconds and when the phone comes back online. | Working in the app | Waits and tries again | [ledger/syncer.ts](../../shared/core/ledger/syncer.ts), [ledger/client.ts](../../shared/core/ledger/client.ts) |
| Shop computer | Checks and stores entries, then passes them on. It never does the shop's arithmetic for a phone. | Working in the app | Works on the local network with no internet | [backend/server.mjs](../../backend/server.mjs), [src/store.ts](../../backend/src/store.ts), [\[op\]/route.ts](../../frontend/src/app/api/sync/%5Bop%5D/route.ts) |
| Shop database | The shared copy of all entries, with automatic snapshots. | Working in the app | Local to the shop | [src/store.ts](../../backend/src/store.ts), [backend/backup.mjs](../../backend/backup.mjs) |
| Phone as server | With no computer, the owner's phone does the server's job and the helper's phone connects straight to it. | Working in the app | Yes, on the same Wi-Fi or hotspot | [ledger/hub.ts](../../shared/core/ledger/hub.ts), [lib/p2p.ts](../../frontend/src/lib/p2p.ts) |
| Conflicts | Two different counts stay side by side until the owner decides. The decision is a new entry. | Working in the app | Yes | [ledger/project.ts](../../shared/core/ledger/project.ts), [review/page.tsx](../../frontend/src/app/review/page.tsx) |
| Signed entries | Ed25519 signatures, and relay through another phone. The server and tests support them, but the app does not register a key yet. | Written, not connected to the app yet | Tested in code only | [sync/crypto.ts](../../shared/core/sync/crypto.ts), [sync/nearby.ts](../../shared/core/sync/nearby.ts) |
| Bluetooth link | Direct phone to phone sync over Bluetooth or Wi-Fi Direct. The native part has never been compiled or run. | Written, not connected to the app yet | Not available yet | [sdk/nearby-bridge.ts](../../shared/sdk/nearby-bridge.ts) |

## Shop database

SQLite holds these main tables. The entry log is the source of truth, and `day_summary` can be rebuilt from it.

```mermaid
erDiagram
  shops ||--o{ members : has
  members ||--o{ devices : "signs in on"
  members ||--o{ resets : "asks for"
  shops ||--o{ events : stores
  devices ||--o{ events : writes
  shops ||--o{ quarantine : "sets aside"
  shops ||--o{ audit : records
  shops ||--o{ day_summary : totals
  members {
    text id PK
    text role "owner or helper"
    text login
    text pass_hash "scrypt"
    text denied "rights switched off"
  }
  devices {
    text id PK
    text token_hash "SHA-256"
    int last_seq
    int revoked
  }
  events {
    int cursor PK
    text event_id UK
    text op_id UK
    int device_seq
    text kind
    text body
  }
```

## Security

- Passwords are salted scrypt hashes. Eight wrong tries lock an account for five minutes. The app asks for 15 characters or more, and the server refuses fewer than 6.
- Each phone holds its own random token. The server stores only a hash of it.
- The API uses no cookies, checks the browser's origin and limits each caller to 600 requests a minute.
- HTTPS uses a private certificate made for the shop. Certificate checks are never turned off.
- Cost prices are removed before entries are sent to a helper.

**Written but not connected.** Entries can carry an Ed25519 signature, and one phone can relay sealed entries for another. The server and tests support both. The app's screens do not register a key or sign entries yet, so do not count on this protection today.
