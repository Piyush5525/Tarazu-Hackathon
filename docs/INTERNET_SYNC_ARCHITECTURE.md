# Sync between phones that are far apart

The owner's phone and a helper's phone can be in different towns, with no shop computer, and never online at the same moment. They exchange sealed letters through a small post box on the internet, the **relay** (Cloudflare Worker + D1).

Every phone still works fully with no internet. The relay is off until the owner switches it on.

## Who does what

| Part | Job | It never |
|---|---|---|
| Owner's phone | Holds the shop's book. Accepts or refuses each helper entry | Hands this decision to anyone |
| Helper's phone | Saves its own entries, sends them, shows what the owner's phone accepted | Accepts entries from other phones |
| Relay | Holds sealed letters until the addressee has saved them | Reads, changes, approves or counts anything |

The ledger did not change. The relay carries the same entries to the same rules in [`hub.ts`](../shared/core/ledger/hub.ts) that the direct phone link uses. There is no second ledger.

```mermaid
flowchart LR
  subgraph O["Owner's phone"]
    OB[(Book)] --- HUB[hub.ts<br/>accepts or refuses]
    HUB --- OM[Letters in and out]
  end
  subgraph H["Helper's phone"]
    HB[(Own copy)] --- HM[Letters in and out]
  end
  HM -- sealed entries --> R[(Relay<br/>sealed letters)]
  R --> OM
  OM -- sealed answers and book pages --> R
  R --> HM
  O <-. "same Wi-Fi: direct link" .-> H
```

## Which way is used

Nobody chooses a network.

| Situation | What happens |
|---|---|
| Phones have a direct link | Entries go over it at once. The relay may carry them too; a repeat is recognised and counted once |
| Internet, but no direct link | Through the relay |
| Neither | Saved on the phone, sent later |
| Relay down, full or switched off | The shop goes on. The phone tries again, waiting longer each time |

This covers shops where the **owner's phone** is the main phone. A shop that uses a shop computer keeps its own sync and does not use the relay.

## The worst case

Start: 100 Maggi at ₹20, Raju owes ₹1,000. Both phones are offline.

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner's phone
  participant R as Relay
  participant H as Helper's phone
  Note over O,H: No internet
  O->>O: Sells 10 cash, adds 50, Raju pays ₹300
  H->>H: Sells 20 cash, 5 on credit to Raju
  Note over O,H: Both apps closed and opened again
  H->>R: One sealed letter, 2 entries
  Note over H: "Sent, waiting for the owner's phone"
  Note over H: Offline again
  O->>R: Any letters?
  R-->>O: The helper's letter
  O->>O: Checks each entry, saves the book and its answer together
  O->>R: Sealed answer and the owner's 3 entries
  O->>R: Your letter is saved
  Note over O: Offline again
  H->>R: Any letters?
  R-->>H: The owner's letter
  H->>H: Saves it, marks its 2 entries synced
```

Both phones: stock 115, cash sales ₹600, credit ₹100, repayment ₹300, net cash ₹900, Raju owes ₹800. Ten more syncs change nothing. This was run through the real screens on the deployed relay: [test results](HYBRID_SYNC_TEST_RESULTS.md).

## Connecting a phone

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner's phone
  participant R as Relay
  participant N as New phone
  O->>R: Open an invitation, 15 minutes
  O-->>N: Code: scanned, or 20 characters typed
  N->>R: Sealed request to join
  R-->>O: The request
  Note over O,N: Both show the same 6-digit number
  O->>O: Owner compares and says yes
  O->>R: Let this key in
  O->>R: Sealed welcome and the book, without buying prices
  R-->>N: The phone opens the shop
```

- The invitation serves one phone. The secret part of the code never reaches the relay.
- A typed code carries a fingerprint of the owner's key, so a dishonest relay cannot point it at another shop.
- A helper that joined over the direct link gets the internet connection by itself.
- The owner can remove a phone, and allow it again later.

## Life of an entry

| On the helper's phone | Meaning |
|---|---|
| Only on this phone | Saved here, not sent |
| Sent, waiting for the owner's phone | The relay holds it. **It is not synced** |
| Synced | The owner's phone accepted it |
| Needs a look | The owner's phone refused it. It stays in the helper's history with the reason |

## Why nothing is lost or counted twice

- An entry and the letter that carries it are written to the phone in one step.
- The owner's phone saves the helper's entries and its answer in one step, and only then tells the relay the letter is saved. If it stops half-way, the letter is still there.
- Each entry has its own id and number. The same entry again is recognised; a missing number is asked for again.
- Book pages are numbered too. If one is lost, the helper notices the hole and asks from there.
- If the relay loses everything, the owner's phone opens the room again and continues from what each phone said it had.
- The relay never deletes a letter that nobody has confirmed. When 2,000 letters wait for one phone it stops taking new ones, and the senders keep theirs.

## Conflicts

Unchanged from [offline sync](architecture/OFFLINE_SYNC.md). Sales, payments and stock received are movements and all of them count, even if stock goes below zero. Two different counts, prices or customer details stay side by side until the owner decides. No money is settled by "last one wins".

## When a phone syncs

At start, when the internet returns, when the app comes into view, and after a change: a helper waits 3 seconds to collect more, the owner 10. When nothing happens the phone looks after 20 seconds, then less and less often, at most every 5 minutes. After a failure it waits longer each time, up to 10 minutes. With the app hidden it only sends what is waiting.

**With the app closed:** if something is waiting, the app asks Chrome to wake it when there is internet. Chrome then runs the same round without a screen ([`background.ts`](../shared/core/sync/background.ts)). Chrome decides if and when; a phone in battery saving may wait until the app is opened. So the promise is only this: it is saved, and it is sent at the latest when the app is next open with internet. iPhones and Firefox do not offer this at all.

## Limits

- The app must be opened once with internet on each phone before it works offline: [the public app](PUBLIC_DEPLOYMENT_GUIDE.md).
- Letters are **not a backup**. They are emptied once collected. The owner's phone holds the only full book, so switch on the [encrypted backup](CLOUD_BACKUP_AND_RECOVERY.md).
- If the owner's phone is lost, no helper takes over by itself. The owner restores the backup on a new phone with the recovery code.
- A helper's entries count for the shop only after the owner opens the app with internet.

## Code

| File | Holds |
|---|---|
| [`remote.ts`](../shared/core/sync/remote.ts) | What each phone does in one round |
| [`letters.ts`](../shared/core/sync/letters.ts) | Sealing, signing, invitations |
| [`relay-api.ts`](../shared/core/sync/relay-api.ts) | Contract and limits, shared by phone and relay |
| [`client.ts`](../shared/core/ledger/client.ts) | When to sync |
| [`background.ts`](../shared/core/sync/background.ts) | Sending while the app is closed |
| [`RemoteConnect.tsx`](../frontend/src/components/retail/RemoteConnect.tsx) | The panel in Phones & backup |
| [`cloud/relay`](../cloud/relay/README.md) | The Worker |

See also: [security](REMOTE_SYNC_SECURITY.md) · [setup](CLOUDFLARE_SETUP.md) · [cost](SCALABILITY_AND_COST_REPORT.md) · [tests](HYBRID_SYNC_TEST_RESULTS.md)
