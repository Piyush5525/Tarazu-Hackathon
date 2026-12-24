# Overnight engineering report (24 December 2026)

| Area | Status | Summary |
| --- | --- | --- |
| Wrong product from a barcode | PARTIALLY VERIFIED | 0 wrong in 398 generated scans (24 before). The real packet is still to be tried. [Details](BARCODE_ACCURACY_AUDIT.md) |
| Tara "reload error" | VERIFIED | Reproduced in Chrome and fixed. [Details](TARA_IMPROVEMENT_REPORT.md) |
| Tara understanding | IMPROVED | 53.4% to 95.1% on the separate validation sentences, all written by the developer |
| "Hey Tara" wake word | BLOCKED | No suitable licensed model |
| Automatic product details | IMPROVED | Name, brand and pack size from the offline list. [Details](PRODUCT_CATALOGUE_AUDIT.md) |
| Refund by cash or UPI | VERIFIED | The choice is required, stored and shown in History |
| Speed in large shops | IMPROVED | [Details](PERFORMANCE_BENCHMARK.md) |
| Screens | IMPROVED | Ten widths, three languages. [Details](UX_AUDIT.md) |
| Offline and sync | VERIFIED | Existing browser tests pass; no fault found |
| Voice | PARTIALLY VERIFIED | Offline tests pass in desktop Chrome; nothing was made faster and no phone was used |
| Reading printed labels | DEFERRED | Typing remains the way |

## Refunds

The return screen asked for cash or UPI but began on cash, History did not show the answer, and Tara's return command always recorded cash. Now the choice must be made and History shows it. Older entries that nobody was asked about say "cash or UPI not written"; they are not changed.

The refund record still holds the word `cash` in one internal field, with the real choice beside it. A phone on an older version would reject a new word there, and the two books would stop matching. This version already reads `upi` in that field, so a later version can start writing it. Use `refundVia()` and never the field itself.

**Fixed later the same day:** cash and UPI totals now take a refund out of the way it was given back, on every screen. [Details](REFUND_MONEY_FLOW.md).

## Checks (at the end of the night)

- Unit tests: 1,350 passed, 21 skipped because they need files that are not in Git.
- Browser tests in real Chrome: all 22 suites passed, including the three voice suites.
- Type check and production build passed.
- Two existing expectations changed, both on purpose: Tara now answers "how many Parle-G did I sell" (read-only), and returns in tests must say how the money goes back.
- When unit tests ran beside four browsers, three failed from overload. They passed alone, and the full run on a quiet computer passed.
