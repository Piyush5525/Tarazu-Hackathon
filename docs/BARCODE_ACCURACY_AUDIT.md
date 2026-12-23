# Barcode accuracy audit (24 December 2026)

**Incident: a packet of Tedhe Medhe opened Red Bull. Status: PARTIALLY VERIFIED.** The ways the app could do this were found, reproduced with generated pictures and fixed. The real packet and phone were not available, so the exact cause on that phone is not proven. No rule in the code names either product. The offline list itself is right for both (12 Tedhe Medhe entries, 4 Red Bull entries with 8-digit codes).

## What could go wrong, and what changed

| Cause | Severity | Fix | Where |
| --- | --- | --- | --- |
| One wrong tap linked a code to an item for good, so every later scan opened the wrong item | High | Read-back before linking, a warning when the public list names something else, "Wrong item?" on each line to undo it, and one question about old links that look wrong | `frontend/src/app/scan/page.tsx` |
| An EAN-13 partly out of view was read as a valid short code (UPC-E) | High | Short codes need three matching pictures and are marked doubtful until a person agrees | `shared/core/shop/scan-read.ts` |
| With two codes in view, one was chosen at random | High | Nothing is chosen. The screen says "Two barcodes here. Show only one." | `scan-read.ts`, `Camera.tsx` |
| A single picture was enough | Medium | Two matching pictures within 1.2 seconds | `scan-read.ts` |

## Results

199 generated scans per set, with blur, tilt, glare, cropping and two codes. **These are not photos of real packets or tests on a phone camera.** Run with `npm run bench:barcode`.

| | Development before | after | Validation before | after |
| --- | --- | --- | --- | --- |
| Right | 98 | 91 | 96 | 89 |
| **Wrong** | **11** | **0** | **13** | **0** |
| Asks the person | 0 | 11 | 0 | 13 |
| Not read | 90 | 97 | 90 | 97 |

The price of this is 7 fewer automatic reads in each set: the person holds still a little longer or types the number. Decoding one picture takes 9 ms (median) and 12 ms (P95) on the desktop; it was 5 and 7 ms. Waiting for a second matching picture brings the median to 119 ms.

## Still to do

Scan the real packets on the real phone. If Tedhe Medhe still opens Red Bull, press **Wrong item?** on that line and note the number shown.
