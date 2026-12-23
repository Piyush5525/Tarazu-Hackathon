# B1.2 test report

Run on the committed tree: `npx tsc --noEmit` clean; `npx vitest run` **916 passed, 2 skipped** (the two opt-in files: benchmark and holdout harness) in 43 files; A1 parity `1176` and `720` pass; `npm run build` passes; `npm run test:e2e` (judge, journey, install, scan, insights, import) all PASSED. Before B1.2 the suite was 866 passed. No existing test was weakened or removed; the V4.1 / B1.1 / B2 expectations are unchanged. All sentences are synthetic and independently authored.

## New: `tests/b2/b12-arbitration.test.ts` (50 tests)
| Area | What is proven |
|---|---|
| Arbiter | all supported readings collected; dominance only in the text set; `agree`, `conflict`, `text_only`, `ambiguous`, `abstain`, `classifier_only`; 1,000-run property: deterministic and never a write intent |
| Incorrect overrides | a wrong read proposal (sales for profit, stock for profit, stock for expiry) is asked about, never replaced |
| Distinctions | stock vs add-stock, stock vs sales, sales vs profit, balance, reorder, expiry, performance, sync, lookup, help; credit vs cash sale; repayment vs sale; 14 contrast pairs with and without a proposal |
| Multi-intent | read+read, write+write ("...and add 5 kilo sugar stock"), balance+reminder, three reads |
| Negation / UNKNOWN | negated sales and udhaar refused for any proposal; `UNKNOWN` never prepares a write and never becomes a read; an enquiry never becomes a proposal for 5 write proposals × 3 enquiries |
| Aliases | Hindi alias exact; shared alias asks with both candidates; Ram ≠ Rama; Rahul ≠ Rahul; helper refused locally and by the server; sync, restart, removal; old customers unaffected; invalid and colliding aliases; repeated command is a no-op |
| Cancellation | pure phrase with a draft drops only the draft (6 phrasings, ledger untouched); no draft → not a cancellation; "cancel the last sale", "undo the sale", "delete bill" never cancel; another person's draft is not cancelled |
| Receipts | known reference prepares a return of the exact sale; unknown or missing asks; no ledger write |
| Reminders | draft only, flagged `REMINDER_DRAFT_ONLY` / `DISPATCH_NOT_PERFORMED`, no network, zero events |
| Payment | promise, link and unconfirmed payments are not recorded; cash and attested UPI are; old-debt repayment is not a sale |
| Safety | previews of five proposal kinds leave the event log unchanged; a repeated key is done once; a helper cannot use owner-only reads |
| Index | incremental update equals full rebuild; add + remove by diff; a sale keeps the same index object |

## Regression-only holdout run (not an independent result)
196 cases through the same gateway on the new fixture: read 73, prepare 12, clarify 101, refuse 10; ledger mutations 0; external calls 0; p50 1.25 ms. These are outcome counts. **Accuracy and precision against the consumed labels are not reported.**

## Bugs found by the new development cases (all fixed, all tested)
second unclassified operation was ignored; receipt id "DEV-1" read as customer "Dev" and quantity "1"; "purana udhaar" read as a payment mode; "bheje" not a payment verb; `UNKNOWN` could still prepare a write.

## Not covered
No phone measurement; no real speech or real typed sentences; the alias command has no UI; Bengali number words.
