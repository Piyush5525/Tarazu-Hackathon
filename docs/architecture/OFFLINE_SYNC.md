# Offline sync

How two phones that worked apart end up with the same book. Seven of these situations can be replayed in the [showcase](../showcase/README.md).

<img src="../showcase/assets/animations/sync.svg" width="1000" alt="Two phones start with 100 packets, sell 10 and 20 while offline, then exchange entries through the shop computer and both show 70.">

## Four ways to connect

| Way | Needs | Status |
|---|---|---|
| Shop computer | The shop's Wi-Fi or the laptop's hotspot. No internet | Working in browser tests |
| Owner's phone as server | Both phones on the same Wi-Fi or hotspot | Working in browser tests |
| Internet relay | Internet on each phone, not at the same time. For shops where the owner's phone is the main phone ([design](../INTERNET_SYNC_ARCHITECTURE.md)) | Working in browser tests, also on Cloudflare |
| Bluetooth or Wi-Fi Direct | A native module | Simulated in tests only. Never compiled or run |

None of these has been tried on two real phones yet.

## One sync

```mermaid
sequenceDiagram
  autonumber
  participant P as Phone
  participant S as Shop computer
  Note over P: Entries are already saved here
  P->>S: Push waiting entries, oldest first
  S->>S: Check format, person, role and number
  alt New
    S-->>P: Accepted
  else Sent before
    S-->>P: Duplicate, already stored
  else An earlier one is missing
    S-->>P: Gap, send from this number
  else Not allowed
    S-->>P: Rejected, with the reason
  end
  P->>S: Pull entries after my last cursor
  S-->>P: One page, cost removed for a helper
  P->>P: Save the page and the cursor together
  P->>P: Work out the book again
```

- Each phone numbers its own entries, so a missing one is noticed.
- If an answer is lost, the phone sends the entry again and is told it is a duplicate.
- An entry with the same id but different content is set aside and never replaces the first.
- A push never moves the pull cursor, so nothing is skipped.
- The app syncs about every 15 seconds, and when it comes back online or into view. After a failure it waits longer each time, up to a minute.

Code: [`syncer.ts`](../../shared/core/ledger/syncer.ts), [`client.ts`](../../shared/core/ledger/client.ts), [`store.ts`](../../backend/src/store.ts) and [`hub.ts`](../../shared/core/ledger/hub.ts).

## States of an entry

```mermaid
stateDiagram-v2
  [*] --> Waiting: Saved on this phone
  Waiting --> Synced: Accepted or duplicate
  Waiting --> NeedsALook: Rejected or set aside
  Synced --> [*]
```

With no connection, an entry stays in "Waiting" and is tried again. Over the internet relay it says "Sent, waiting for the owner's phone" until that phone accepts it.

## Worked example

Recorded from the real code: 100 Maggi at ₹10, and Ramesh owes ₹1,000.

| Step | Owner's phone | Helper's phone |
|---|---|---|
| Both offline. Owner sells 10 on udhaar | Stock 90, due ₹1,100 | Stock 100, due ₹1,000 |
| Helper sells 20 for cash and takes ₹300 | Stock 90, due ₹1,100 | Stock 80, due ₹700 |
| Both reconnect and sync | Stock 70, due ₹800 | Stock 70, due ₹800 |
| Sync again | No change | No change |

## When two people count differently

```mermaid
flowchart TD
  A["Owner counts 98<br/>while offline"] --> C{"Had either phone<br/>seen the other's count?"}
  B["Helper counts 97<br/>while offline"] --> C
  C -->|Yes| L[The later count stands]
  C -->|No| K["Keep both.<br/>The book stays at 100"]
  K --> R[Review shows both names and figures]
  R --> O["Owner chooses 97.<br/>This is a new entry"]
  O --> D[Both phones show 97]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  class D go
  class A,B,C,L,K,R,O soft
```

The same rule covers a customer's details. If two phones change the same field, both versions wait for the owner. Different fields are both kept. See [customer editing](../CUSTOMER_EDITING_IMPLEMENTATION.md).

Sales and payments never conflict in this way. They are movements, so both are added. Selling more than is in stock and possible double payments are flagged and shown, not changed silently.

## When a change arrives before its customer

A phone can receive an edit to a customer whose own entry is still on another phone. The edit is kept and marked as waiting. It is not shown as a customer and changes no figure. **Phones & backup** says how many are waiting, and **History** can list them. When the customer's entry arrives, the edit applies by itself.

## Known limits

- **Rights reach a phone when it syncs.** After the owner switches off customer changes for a helper, that phone hides the buttons and refuses the entry itself, but only from its next sync. Anything saved before then is refused by the shop computer or the owner's phone.
- **A customer who never arrives.** If the phone that added a customer is lost before it syncs, an edit from another phone stays waiting.

- **Wiped before syncing.** If a phone is wiped before its entries reached the shop computer, restoring its backup after a new login does not bring them back. A new login is a new phone, and a phone does not send another phone's entries. If the original phone still exists, its entries arrive when it syncs. Fixing this needs a change to the sync rules.
- **Phone as server.** The direct link ends when the page closes, so the two phones swap codes again each time they meet, unless the internet connection is on. The owner's phone then holds the only shared copy, so save a backup file.
- **UPI answers.** Two different answers about one UPI payment stay side by side. The owner can cancel the entry.
- **Live notices.** The server can send live notices of new entries. The app does not use them yet and checks on a timer instead.
