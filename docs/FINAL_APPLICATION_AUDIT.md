# Final application audit

- **Date:** 2026-12-23
- **Branch:** `main`, starting from 24ad127 (with the teammate's returns / batches / UPI / money report / computer-screen commit merged)
- **Machine:** one Windows 11 laptop, Node 24, headless Chrome 159
- **Status per feature:** [FEATURE_STATUS.md](FEATURE_STATUS.md)
- **Demo script:** [FINAL_DEMO_GUIDE.md](FINAL_DEMO_GUIDE.md)
- **What still needs real phones:** [PHYSICAL_DEVICE_CHECKLIST.md](PHYSICAL_DEVICE_CHECKLIST.md)

> **Browser simulation, not phones.** Every "phone" below is a 390 px Chrome window with its own storage, driven by a script against a real server on the same laptop. "Offline" means the browser's network is switched off. Nothing in this audit was run on a physical Android phone, over Wi-Fi between devices, with a camera, or with a real microphone.

## 1. Screens and what they are connected to

Every screen reads from the phone's own copy of the book: the events in IndexedDB, through `project(events)` in `shared/core/ledger`. It writes only by adding an event after a read-back and a **Yes**. The shop computer (`backend/server.mjs`, SQLite) only stores and relays events. It never calculates.

| Screen | Route | Reads / writes | Owner-only parts | Checked by |
|---|---|---|---|---|
| Join / log in | `/` (logged out) | `POST /api/signup`, `/api/login` | — | every suite |
| Counter (dashboard) | `/counter` | stock, today's sales, dues; Sale / Stock in / Payment received / Return sheets | buying cost fields | journey, workflows, finance-sync |
| Stock | `/stock` | items, batches, expiry, write-off, date fix, Edit price / name | buying cost | workflows, finance-sync |
| Scan | `/scan` | barcode → local catalogue → confirm → item | — | scan |
| Customers | `/customers` | create (with old balance), credit, repayment, **Edit customer** (before → after review) | editing when the owner has switched it off | judge, workflows, finance-sync, customer-edit |
| History | `/history` | every entry: who, which phone, synced or not; Cancel this entry (adds a `REVERSAL`) | cancelling paid sales | workflows, finance-sync |
| Review | `/review` | competing counts side by side; the owner's decision (`RESOLUTION`) | the decision | judge, harness |
| Report | `/insights` | System A (`Tarazu_ML/System_A/live`, in a background worker): what to order, expected sales, close to its date, overstock | — | insights, workflows |
| Owner | `/owner` | money report: sales, cost, gross profit, modes, returns, losses; refund rule for helpers | entire page | workflows, finance-sync |
| Check UPI payments | `/owner/upi` | sales marked "money arrived?": found / not received / cancel | entire page | workflows |
| Tara | button on every page | reads answers; previews writes; Yes / No; offline voice if a pack is installed | — | tara, voice, voice-coldstart |
| Phones & backup | `/devices` | helpers, switching a helper's customer editing on or off, removing a phone, backup / restore, Voice pack, no-computer mode | adding and removing phones | finance-sync, peer, voice-coldstart |
| Import | `/import` | Excel / CSV → preview → save once | — | import |
| Language, read aloud | menu (every page) | en / hi / bn; read pages aloud | — | audit |
| Voice check | `/voice-check` | tests the installed voice pack on this phone | — | voice |
| Computer layout (≥1024 px) | all | same data; Ctrl K search, Ctrl B fold the menu | — | desktop-keys, audit |

**Static search of `frontend/src`.** No `TODO`, mock, placeholder, `href="#"`, empty click handlers or hard-coded money amounts. Demo data exists only in the e2e scripts and in the labelled demo shop.

## 2. Bugs fixed in this pass

| Problem | Fix |
|---|---|
| The spoken help for Stock, Customers, Review and History had no Bengali: Bengali users heard English | Added Bengali (`frontend/src/components/Shell.tsx`) |
| The "remove this phone?" question had no Bengali | Added (`frontend/src/app/devices/page.tsx`) |
| `docs/setup-windows.md` still described the removed photo-of-paper-list scanner | Rewritten for the barcode scanner; added the voice pack section |
| `docs/OFFLINE_VOICE_FINAL_REPORT.md` came back in a merge, a byte-identical copy of an old report already replaced by `OFFLINE_VOICE_RELEASE_REPORT.md` | Removed (it is in git history) |
| Four of the seven voice failure cases checked typing to Tara only briefly | All seven now run the same full check (below) |
| The barcode decoder test could time out in the full suite (above) | Warm-up moved to `beforeAll`; assertions unchanged |

No ledger, sync or money bug was found. Every money figure matched figures the tests work out on their own.

## 3. Financial correctness (`e2e/finance-sync.mjs`, new)

- **Setup:** fictional shop "Final Kirana"; item Atta (₹50, cost ₹40, 40 in stock); customer Sita; owner Meena, helper Raju.
- **The test keeps its own book:** a list of what was sold, with stock, dues, sales and cost worked out by plain arithmetic.
- **Checks:** after every step both phones are compared with that list.

| Case | Result |
|---|---|
| Yes pressed twice quickly | One sale, stock 40 → 38 |
| Sale sheet closed with Escape, or the page reloaded mid-sale | Nothing saved |
| Cash sale lowers stock; udhaar raises dues; payment received lowers dues and is **not** a sale | Matched (stock 32, Sita ₹30, 4 sales) |
| Item price changed to ₹55 | New sale ₹55; earlier bills keep ₹50 |
| Owner cancels a sale | Stock comes back once; the original stays in History with no second Cancel; the money report leaves it out (sales ₹700) |
| Helper tries to cancel a paid sale | "Only the owner can do this"; no save button |
| Money report | Sales ₹650, cost ₹520, gross profit ₹130 (the test's own figures) |
| Covered by `workflows` (teammate's suite) | UPI "money arrived?" gate; partial return never more than sold; refund limit for helpers; profit with missing costs listed; write-off; date correction |
| Return of every item | Unit test `tests/shop/batch-ledger.test.ts` |

## 4. Offline and sync (browser simulation)

| Case | Result |
|---|---|
| Owner online, helper offline, then the helper reconnects | Both: stock 34, Sita ₹50, 3 sales |
| Helper online, owner offline, owner's page restarted offline | Both: stock 32, Sita ₹30, 4 sales |
| Sync pressed 3 more times on each phone | Nothing changes, no doubles |
| Shop computer stopped; both phones sell; computer restarted | Both: stock 27, 6 sales |
| Competing stock counts | Shown side by side in Review; only the owner decides (`judge`, `harness`) |
| Owner removes the helper's phone | The phone shows "removed"; the helper is told "This phone was removed by the owner"; its new sale never reaches the owner |
| Backup restored over itself | "Restored 0. Skipped … already here": nothing doubled |
| Wrong file | "not a Tarazu backup file" |
| **Phone wiped before it synced; its backup restored after logging in again** | **Not recovered.** "Skipped 9 already here, 1 from other phones". The new login is a new phone identity, and the phone does not send other phones' entries. Recovered once the original phone synced. Documented as a limit; fixing it needs a sync-protocol change |
| No shop computer (owner's phone serves the helper over WebRTC) | `peer` passes |

## 5. Systems A, B, C in the app

- **System A.** The Report page (`/insights`) runs `Tarazu_ML/System_A/live` in a background worker over the real event set: `insights` and `workflows` check it. Too little history gives the "needs 3 days" message. A1 parity: V1 PASS 1176, V2 PASS 720.
- **System B.**
  - Typed Tara runs only on the phone. `tara` counts **0** calls to `/api/tara`, and the model never saves: every write is a preview plus **Yes**.
  - The B1 guard evaluation (V4.1 request set, 196 cases): read 75, prepare 14, clarify 97, refuse 10, ledger changes 0, outside calls 0.
  - Voice uses the installed offline pack. Browser cloud speech stays off unless a build flag is set, and the test confirms the browser recogniser never starts.
  - Bengali voice and typed Bengali can only ask; they cannot write. Hotwords are off.
  - Licence approvals were not changed: still open, and production approval is false.
- **System C.** Barcode check digits, local catalogue lookup, confirm before saving (`scan`); batches and FEFO (`workflows`).

**The seven voice failure cases.** Each one is followed by the full typed check:
1. Tara opens.
2. A typed stock question is answered with the right figure.
3. A typed sale is previewed with 4 packets, ₹40, cash.
4. Nothing is saved while waiting, nor after No.
5. Stock is unchanged.
6. No request leaves the laptop.
7. No speech or `/api/tara` request is made, and the browser recogniser is never started.

The cases:
1. **Server unreachable:** the shop computer is stopped.
2. **Interrupted install:** the download is cut halfway.
3. **Damaged model:** model bytes are changed.
4. **Missing engine file:** the speech engine file is removed.
5. **Delete and reinstall:** checked after delete, and again after reinstall.
6. **Evicted storage:** the browser's stored pack is removed.
7. **Version mismatch:** the stored pack is from an older version.

## 6. Layouts (`e2e/audit.mjs`)

- **Run:** 390 px (the default) in en / hi / bn, plus a run at 320, 360, 390, 412, 768, 1366 and 1920 px (`AUDIT_WIDTHS=...`), 2506 notes.
- **None at any width:** sideways overflow, console errors, failed requests or garbled text.
- **Small targets at 320 and 360 px:** the daily sales bars on the money report, 31 px wide × 221 px tall.
- **Small targets at 1366 and 1920 px** (mouse layout):
  - "Fold the menu" button: 30 × 30
  - tabs: 36 px tall
  - "Most / Least profit": 40 px tall
  - helper password box: 36 px tall

  These pass WCAG 2.2's 24 px minimum but not this project's 48 px phone rule. They were left as designed and reported here.
- **"Clipped" notes at 1366 and 1920 px:** decorative background elements of the computer design, with no page overflow.
- **Untranslated:** only names the user typed, "Ctrl K", and the Open Food Facts credit.
- **Customer editing (added later):** the audit now also opens a customer, the edit form, its check screen, and the owner's helper switch. The 7-width run then gives 2,890 notes of the same kinds as above. From 320 to 768 px the new screens add only names the test typed. Details: [CUSTOMER_EDITING_IMPLEMENTATION.md](CUSTOMER_EDITING_IMPLEMENTATION.md) section 11.
- **Keyboard** (`e2e/desktop-keys.mjs`, new, 1366 px): Ctrl K focuses search; "Atta" finds the item; Enter opens the sale; Escape closes it; the customer search works; Tab shows a visible focus mark; Ctrl B folds the menu.

## 7. Regression results (final merged code)

All run on 2026-12-23 on the final code, after a fresh `npm run build`.

| Check | Result |
|---|---|
| `npm run build` | passed |
| Typecheck (`tsc --noEmit`) | passed |
| Unit and backend tests (`npx vitest run`) | **1282 passed, 0 failed, 21 skipped**, in two consecutive full runs |
| Browser: judge, journey, install, scan, insights, import, workflows, tara, offline-assets, peer, harness, https-check, voice, voice-coldstart, voice-perf | all passed |
| Browser, new: finance-sync, desktop-keys | passed |
| API contract | passed, 33 checks |
| UI audit, 390 px, en / hi / bn | 118 notes, all "untranslated": shop, item and people names, a device name and a masked email (data the user typed, not app text). No overflow, clipping, small targets or console errors |
| UI audit, 7 widths × 3 languages | 2506 notes, as described in section 6 |
| Real voice weights: runtime, ORT Web, speech front end | 22 / 22 passed |
| A1 forecast parity | V1 PASS 1176, V2 PASS 720 |
| Python front-end test | passed |

**A flaky test, and how it was fixed.** In the first full run, `tests/shop/gtin-gs1-scanner.test.ts` failed 10 tests, and in the second run 1. Alone, it passed 22 / 22 in 3 s.
- **Cause:** the first barcode test also compiled two WebAssembly modules, the barcode writer and the reader. With 82 test files running in parallel, that sometimes took longer than the 5 s limit per test.
- **Fix:** the one-time warm-up now runs in a `beforeAll` with its own 60 s limit.
- **Unchanged:** every assertion, and the 5 s limit on each test.
- **Result:** the next two full runs had 0 failures.

**Rerun after customer editing and its hardening (2026-12-24, fresh build):**
- Build, typecheck: passed.
- vitest: **1316 passed, 0 failed, 21 skipped** (34 new tests).
- **20 browser scripts passed**: all of the above plus the new `customer-edit` (57 checks). API contract: 33 checks.
- UI audit: 142 notes at 390 px and 2,890 at 7 widths (see section 6).
- The real-weights voice tests, A1 parity and Python were not rerun; this change does not touch them.
- Details: [CUSTOMER_EDITING_IMPLEMENTATION.md](CUSTOMER_EDITING_IMPLEMENTATION.md).

### Skipped unit tests (21), and why

| File | Skipped | Why skipped by default | Run here separately |
|---|---|---|---|
| `tests/b2/b1-v41-eval.test.ts` | 1 | needs `B1_EVAL_IN/OUT` (research request set) | **Passed** (196 cases, figures above) |
| `tests/b2/bench.test.ts` | 1 | `B2_BENCH`; rewrites a tracked measurements file | not run, so that file stays unchanged |
| `tests/speech/bench.test.ts` | 1 | `B3_BENCH`; timing only | not run |
| `tests/speech/indic-frontend.test.ts` | 1 | `B3_PARITY_RAW`, local audio | **Passed** 11/11 |
| `tests/speech/real/runtime.real.test.ts` | 7 | `B3_REAL_ASR=1`, real model weights | **Passed** 7/7 |
| `tests/speech/real/ort-web.real.test.ts` | 4 | real weights and audio | **Passed** 4/4 |
| `tests/speech/real/indic-frontend.real.test.ts` | 4 | real weights | 2 pass; the strict parity check fails 6/8, as already reported (known front-end difference) |
| `tests/speech/real/smoke-suite.real.test.ts` | 1 | Whisper assets that are not on this laptop | not run |
| `tests/speech/real/whisper-indic.real.test.ts` | 1 | same | not run |

Python: `tools/asr/test_indic_frontend.py` passes.

## 8. Cleanup

- Removed: the duplicate voice report.
- Renamed:
  - `DEMO_GUIDE.md` → `FINAL_DEMO_GUIDE.md`
  - `two-phone-checklist.md` → `PHYSICAL_DEVICE_CHECKLIST.md`

  Links were updated.
- Not touched: research folders, notebooks, model assets, datasets, certificates, backups, evaluation archives. Untracked `Tarazu_ML/System_B` research stays untracked.
- Not committed: weights, recordings, secrets.

## 9. Still open

- **Physical phones:** nothing has been run on Android. The checklist lists every step.
- **Voice model licences:** a human review is needed before production use.
- **Hindi and Bengali wording:** not reviewed by a native speaker.
- **Backup after a wipe** (section 4).
- **Desktop target sizes** (section 6).
- **Limits in the teammate's report** ([FRONTEND_COMPLETION_REPORT.md](FRONTEND_COMPLETION_REPORT.md)):
  - UPI refunds are stored as cash with a reason. Since 24 December the reason is read back everywhere, and cash and UPI totals use it ([details](REFUND_MONEY_FLOW.md)).
  - "Two answers" on one UPI payment cannot be resolved.
  - Cost of goods is an average.
  - Helpers see no profit even with permission.
- **Editing a customer:** added after this audit (see [CUSTOMER_EDITING_IMPLEMENTATION.md](CUSTOMER_EDITING_IMPLEMENTATION.md)). No delete and no merge.
- **Forecast accuracy:** unknown in a real shop.
