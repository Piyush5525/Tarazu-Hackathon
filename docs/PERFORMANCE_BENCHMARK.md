# Performance benchmark (24 December 2026)

Desktop figures: AMD Ryzen 7 7435HS, Node 24, invented shops. **A phone will be several times slower and was not measured.** Run with `npx tsx tests/bench/bench-large-shop.mts`. Times are median / P95 in milliseconds.

| | 100 items, 1,000 bills | 1,000 items, 5,000 bills | 5,000 items, 10,000 bills | 20,000 items, 10,000 bills |
| --- | --- | --- | --- | --- |
| Save a sale | 0.7 / 1.5 | 3 / 5 | 13 / 25 | 32 / 41 |
| Save a payment | 6 / 10 | 32 / 46 | 105 / 123 | 319 / 504 |
| Find a scanned item | under 0.1 | under 0.1 | under 0.1 | under 0.1 |
| Tara prepares a sale | 5 / 32 | 11 / 39 | 36 / 128 | 201 / 897 |
| Tara: today's sales | 3 / 7 | 7 / 10 | 36 / 40 | 205 / 255 |
| Build the whole book | 13 | 43 | 140 | 486 |

**Fixed:** with many oversold items, the ledger looked through every conflict once per item. For 5,000 oversold items, saving a sale went from 273 to 139 ms and building the book from 449 to 228 ms. The balance list read every entry once per customer; it now reads them once.

**Still slow:** a payment rebuilds the whole book, and the first Tara command in a 20,000-item shop takes about 0.9 seconds.
