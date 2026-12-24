# Internet sync: security and privacy

## What the relay can and cannot see

| Can see | Cannot see |
|---|---|
| Random-looking shop room and public keys | Shop, owner, helper or customer names |
| Which key writes to which, when, and the size | Items, stock, prices, amounts, phone numbers |
| The public 4 characters of an invitation | The secret part of an invitation |
| The internet address of a caller, as any website does | Private keys |

An observer of the relay could guess how busy a shop is. The code does not store internet addresses; they are used only to limit repeated calls. Cloudflare keeps its own service records.

## How it is protected

| Risk | Protection |
|---|---|
| Someone reads the relay's database | Letters are sealed for one phone (X25519, XChaCha20-Poly1305) and emptied once collected |
| Someone pretends to be a phone | Every request is signed with that phone's Ed25519 key. There is no password or token |
| Someone knows a shop's room name | Useless without a key the owner let in |
| Someone claims another shop's room | The name is made from the owner's public key |
| A changed or forged entry | Each entry and each letter is signed. The owner's phone checks both |
| An old request or letter sent again | Requests end after 5 minutes. A repeated letter or entry changes nothing |
| A letter moved to another shop or person | Room, sender and addressee are repeated inside the seal |
| A dishonest relay swaps keys while pairing | Key fingerprint in the code, and a 6-digit number the two people compare |
| A helper claims more rights | The owner's phone uses its own list of rights and ignores what the entry claims |
| Buying prices reach a helper | Removed before the letter is sealed |
| Floods | Limits on request size, letters per request, calls per minute, letters waiting and number of shops |

## The encrypted backup

| Risk | Protection |
|---|---|
| Someone reads the backup database | Every part is locked on the phone with a key made from the recovery code (HKDF, XChaCha20-Poly1305). The code is shown once and never sent |
| Someone guesses a code | About 128 random bits, not a password a person chose |
| A helper takes over the shop | Only the recovery code can claim the shop for a new phone. No helper phone has it |
| The old phone comes back | The relay accepts one main phone at a time. The old one is told that the shop moved and stops |
| An older backup replaces newer work | The relay refuses when a newer version exists |
| A removed helper returns through a restore | Its removal is in the backup, and the relay's own list is applied too |

Details: [Cloud backup and recovery](CLOUD_BACKUP_AND_RECOVERY.md).

## Removing a phone

The relay refuses the phone at once and deletes what was waiting for it. The owner's phone refuses its later entries, including any already at the relay. The person keeps their own history and is told that access was removed.

**It cannot erase what that phone already downloaded.** Treat this like a person who has already read the book.

## What remains open

- **Keys are not locked.** They sit in the browser's storage. Someone who can unlock the phone can use the shop. Use a screen lock.
- **The relay is public.** A stranger can use up its daily free allowance. Sync then waits until the next day (05:30 in India); no entry is lost. The call limits are approximate and counted per Cloudflare location.
- **200 shops at most** on this relay. A stranger could fill these places.
- **The 6-digit number helps only if it is really compared.** If the owner says yes without looking, a stolen invitation could let a stranger in.
- **A stolen owner's phone** is the whole shop. With the recovery code the owner can move the shop to a new phone, and the relay then refuses the old one. What is already on the stolen phone can still be read there.
- **The recovery code opens everything.** Whoever finds the paper can take the shop. If it is lost, nobody can open the backup.
- **A phone removed while the owner had no internet**, whose removal reached neither the relay nor a backup, must be removed again after a restore.
- **No outside review.** The design and code have been tested by automated tests only, not by an independent security expert.

## Rules for people who run it

- Sign in with `wrangler login` in your own browser. Never paste an API token into a chat, a file or the app.
- The app holds only the relay's address, never a Cloudflare credential.
- The relay's log keeps the kind of failure, never a key, letter or address.
- Use made-up shops for testing.
