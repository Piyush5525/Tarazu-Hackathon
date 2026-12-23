# System C test report

All numbers are from a desktop (AMD Ryzen 7 7435HS, 16 threads, 25 GB, Node 24). **Not a phone.** Camera, Bluetooth and low-end Android were not tested.

## Automated tests (`npm run test:shop`)
| File | Tests | Covers |
|---|---|---|
| gtin-gs1-scanner | 22 | GTIN/UPC-E, GS1 element strings, Digital Link (never fetched), generated barcodes, C1 PNG fixtures, two-stage scan, gating, scan session, camera state machine |
| batch-ledger | 12 | opening-lot migration, dates and precision, GS1 provenance, FEFO, expired override, held/reserved, write-offs, returns/refunds, product/barcode setup, catalogue not trusted |
| sync-offline | 11 | online/offline combinations, two devices (scenario 2), last-packet conflict, concurrent receipt and sale, concurrent counts, duplicates, helper rejected, helper has no cost |
| persistence | 7 | real client on fake-indexeddb, restart offline, interrupted save, backup/restore, catalogue install/corruption/interruption |
| shop-e2e | 6 | scenarios 1, 3, 4, shop alias authority, barcode identity conflict |
| live-incremental | 5 | one sale recomputes one product, new day, deferred/coalesced analytics, permissions, worker protocol |
| system-a-live | 2 | scenario 6 reconciliation, quality notes |
| date-correction | 2 | scenario 5, competing corrections |

Mandatory scenarios: 1 Kurkure 30 Jan + 50 Aug, sell 4 → 26/50, one bill; 2 two offline devices converge; 3 unknown barcode → manual product → restart offline → found; 4 repeated frames and replayed sale apply once; 5 date correction updates A3/A2/A4; 6 A reconciles with ledger. All pass.

Final full-repo result is in the final report. The only expected failure is `tests/tara-freehand.test.ts` (missing `ml/tara/data/freehand.jsonl`, legacy, left failing on purpose).

A flaky test was found: `a2-system.test.ts` "a large catalogue stays correct and fast" hit vitest's default 5 s timeout when the whole repo ran in parallel (passes alone in about 1 s). Its own 8 s bound is unchanged; only the vitest timeout was raised to 30 s.

## Performance (desktop; `npm run bench:shop`; raw: `tests/shop/bench/bench-shop-results.json`)
| Measure | Result |
|---|---|
| Catalogue gunzip + parse + validate (22,008 rows) | 64 ms |
| In-memory lookup | median 1.3 µs, p95 3 µs |
| IndexedDB install / lookup | 257 ms / median 78 µs. **fake-indexeddb in Node, not a phone's IndexedDB** |
| First decode incl. WebAssembly start | 555 ms |
| Stage-1 decode, 640×480 / 1920×1080 | 3.8 ms / 11.7 ms |
| Stage-2 retry, 1280×720 / 12 MP | 23.7 ms / 173.7 ms |
| Sale commit incl. book rebuild, 100 / 500 / 1000 products | 15 / 131 / 405 ms |
| Receipt commit, same | 21 / 208 / 457 ms |
| Ledger projection, 6.2k / 31k / 62k events | 21 / 107 / 441 ms |
| Heap after a cold analytics refresh | 11–28 MB |
Decode inputs are generated EAN-13 on plain backgrounds (15/15 decoded at every size). Real packs are harder. Commit time at 1,000 products is dominated by the ledger re-projecting every event, which is existing behaviour.

## Asset size (what C4/C5 adds)
| Part | Stored | Gzip transfer |
|---|---|---|
| shop logic | 153 KB | 53 KB |
| System A live + A1–A4 (A1 weights embedded) | 353 KB | 127 KB |
| zxing glue JS | 45 KB | 15 KB |
| zxing reader wasm | 959 KB | 416 KB |
| catalogue (JSON.gz as shipped, 22,008 products) | 411 KB | 411 KB (already gzip) |
| **Total new** | **1.92 MB** | **1.02 MB** |
The existing Next.js static shell measured 2.02 MB. The new total is 36.6 % of a 5 MB reference figure I used for this benchmark (my own yardstick, not a project requirement). Once installed into IndexedDB the catalogue is larger than its download (raw JSON is 2,019,438 B); the real on-phone footprint was not measured. Scanner code and wasm are lazy loaded; the catalogue installs on request.

## Not tested
Physical camera, motion blur, glare, curved packs, low-end Android timing, Bluetooth scanners, real packaging photos (the 13 originals are absent), true FNC1 GS1-DataMatrix symbols, service-worker precache of the new assets in a browser.
