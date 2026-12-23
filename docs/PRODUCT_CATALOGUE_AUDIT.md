# Product list audit (24 December 2026)

Source: PackSense India, 3 December 2026, taken from Open Food Facts (ODbL 1.0). It is stored on the phone and works offline.

| Check | Result |
| --- | --- |
| Entries | 22,008, no repeated code, no wrong check digit |
| Starting with 890 | 18,317 |
| No brand | 4,939 |
| Category "unknown" | 14,157 |
| No pack size | 13,722 |
| Shop-internal ("restricted") codes with meaningless names | 80, now never used as a suggestion |
| Names that look suspicious | about 175, not changed |

## What a scan fills in

1. An item already in the shop always wins.
2. Otherwise the offline list suggests a name with brand and pack size. If the shop already has a similar item, that is offered first, so the same item is not made twice.
3. The kind of goods is offered as a button and is not chosen for the person.
4. If the list has nothing, the person types the details.

Every suggestion is marked as unchecked and nothing is saved until **Save item**. The app does not look anything up on the internet.

**Never filled in:** price, MRP, buying cost, stock, batch and expiry date. The list does not hold them. A new pack never takes the date of an older batch.

**Not built:** reading the printed label with the camera. No local reader was evaluated tonight, so typing remains the way.

Tests: `tests/shop/catalogue-draft.test.ts` runs every one of the 22,008 entries.
