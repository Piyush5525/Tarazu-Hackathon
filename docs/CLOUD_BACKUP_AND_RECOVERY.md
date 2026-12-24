# Locked backup, and moving to a new phone

The owner can keep a locked copy of the shop online and bring it back on a new phone with a **recovery code** written on paper. It is off until the owner switches it on.

> **If the phone and the code are both lost, nobody can open the backup.** Not Cloudflare, not Tarazu. Keep the code at home, not with the phone.

## For the owner

**Switch it on:** **More**, **Phones & backup**, **If this phone is lost**. Write the code down, then type its last 8 letters back.

**Each day:** nothing. While the app is open with internet it backs up new entries, at most every 10 minutes, and once more when the app is left. The screen shows when the last backup was made and how many entries are newer than it.

**A backup file:** the same panel saves the locked copy as a file. It needs the same code.

**New phone:**

1. Open the app address and choose **Lost your phone? Get your shop back**.
2. Type the code. Capital letters and dashes do not matter.
3. Check the shop's name, date and number of entries, then say yes.

Helpers go on without connecting again. The old phone stops writing by itself the next time it has internet.

**Entries the old phone made after the last backup** are sent to the new phone when the old one is found. They wait there until the owner says yes.

## "Synced" and "backed up" are different

| Word | Means |
|---|---|
| Synced | The owner's phone has the helper's entry |
| Backed up | The locked copy online has it too |

## What comes back

Everything in the shop's book: items, stock, batches, sales, returns, customers, dues, payments, suppliers, buying prices, permissions, decisions and connected phones. Language, digits and reading aloud come back as well.

| After the last backup | Comes back? |
|---|---|
| A helper's entry | Yes, from the helper's phone |
| The owner's entry that a helper had received | Yes, from that helper's phone |
| The owner's entry that no helper received | Only if the old phone is found |
| Buying prices and supplier payments | Only if the old phone is found, because helpers never receive them |

So the **latest point that can surely be recovered** is the time shown as the last backup.

## How it works

```mermaid
flowchart LR
  P["Code on paper<br/>about 128 random bits"] -->|HKDF-SHA-256| K1[Locking key]
  P -->|HKDF-SHA-256| K2[Moving key]
  B[(Owner's book)] --> C[Compressed parts]
  C -->|XChaCha20-Poly1305| L[Locked parts]
  K1 --> L
  L --> V[(Cloudflare D1<br/>tarazu-backup)]
  K2 -. "public half only" .-> V
```

- The code is made on the phone, shown once, and not stored there or sent anywhere.
- The locking key stays on the owner's phone, so that it can back up without asking.
- The moving key is needed to take the shop to another phone. The phone does not keep it, so a stolen, unlocked phone cannot move the shop.
- The cryptography comes from the `@noble` libraries. No cipher was invented here.
- A backup becomes the current version only when the relay has every part. One that is cut off goes on where it stopped.
- The newest 10 versions are kept, and the last of each day for 14 days.

## Moving the shop

```mermaid
sequenceDiagram
  autonumber
  participant N as New phone
  participant R as Relay
  participant H as Helper
  participant O as Old phone
  N->>R: Which backups does this code open?
  R-->>N: Locked parts
  N->>N: Opens and checks every part
  N->>R: Make me the main phone
  R->>R: Remembers the new phone. The old one may no longer act as owner
  N->>N: Stores everything in one step
  H->>N: What I have that is newer than the backup
  O->>R: Hello
  R-->>O: This shop has moved
  O->>N: My entries after the backup
  N->>N: Waits for the owner's yes
```

| Danger | What stops it |
|---|---|
| Two phones acting as the owner | The relay accepts one. The other gets "moved" and can only hand over entries |
| An old backup over a newer one | The relay refuses when a newer version exists |
| Counting an entry twice | Each has its own id. A repeat is recognised |
| A changed or damaged part | It cannot be unlocked, and nothing is restored |
| The app closing in the middle | Nothing is stored until everything is checked. Start again |
| A helper taking over the shop | It has no code |
| A removed phone coming back | Its removal is in the backup, and the relay's own list of removed phones is applied too |

## Limits

- 10 MB for each shop and 40 shops on the free plan ([cost](SCALABILITY_AND_COST_REPORT.md)). When it is full the app says so and offers the file.
- A phone that was removed while the owner had no internet, and whose removal reached neither the relay nor a backup, must be removed again after moving.
- Turning the backup off deletes the online copies. Cloudflare itself can still go back 7 days; those copies are locked too.
- It works for shops where the owner's phone is the main phone. A shop computer has its own backups.
- It was tested with Chrome windows and invented shops, not on real phones.

## Tests

| What | Where |
|---|---|
| Lost phone, wrong code, damaged, cut-off backup and restore, older backup, twice, helper after moving, removed helper, app versions, every kind of record, unsent helper entries, old phone returning | [`recovery.test.ts`](../tests/remote/recovery.test.ts) |
| Random shops checked against a separate book | [`recovery-random.test.ts`](../tests/remote/recovery-random.test.ts) |
| Real screens in Chrome | [`e2e/recovery.mjs`](../e2e/recovery.mjs), `npm run test:e2e:recovery` |

Code: [`shared/core/backup`](../shared/core/backup/engine.ts), [`cloud/relay/src/backup.ts`](../cloud/relay/src/backup.ts), [`BackupPanel.tsx`](../frontend/src/components/retail/BackupPanel.tsx).
