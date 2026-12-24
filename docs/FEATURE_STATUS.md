# Feature status

The public app, internet sync and encrypted backup came later: [FINAL_MVP_STATUS.md](FINAL_MVP_STATUS.md).

Checked on 2026-12-23 on `main`. How each check was run, and the test results: [FINAL_APPLICATION_AUDIT.md](FINAL_APPLICATION_AUDIT.md).

**Status key:**
- **VERIFIED:** an automated test ran it and passed. "Browser" means real Chrome driving the real screens and a real server on one Windows laptop, with phone-sized windows and separate browser profiles standing in for phones. "Unit" means Vitest.
- **IMPLEMENTED, UNVERIFIED:** the code exists, but no test or device has run it.
- **BLOCKED:** cannot be checked or finished without something outside the code: a physical phone or a human licence decision.
- **DEFERRED:** left out on purpose.

**No feature has been checked on a physical phone.**

## Shop book

| Feature | Status | Evidence | Notes |
|---|---|---|---|
| Sign up, log in, onboarding | VERIFIED (browser) | every suite; `api-contract` | Password of 15+ characters |
| Owner / helper roles | VERIFIED (browser, unit) | `workflows`, `judge`, `finance-sync` | The helper sees no costs, no profit, no UPI check, no conflict decisions |
| Counter / dashboard figures | VERIFIED (browser) | `journey`, `workflows`, `audit` | |
| Create item; edit price and name | VERIFIED (browser) | `workflows`, `finance-sync` | An edited price applies to new sales only |
| Stock in, stock counts | VERIFIED (browser) | `journey`, `judge`, `workflows` | |
| Barcode: typed code, local product list, offline | VERIFIED (browser) | `scan` | Open Food Facts snapshot, ODbL |
| Barcode: camera | IMPLEMENTED, UNVERIFIED | — | Headless Chrome has no camera; device checklist B4 |
| Batches, expiry dates, month-only dates, write-off, date correction | VERIFIED (browser) | `workflows` | |
| FEFO (nearest date first), passed dates not sellable | VERIFIED (browser) | `workflows` | |
| Cash sale | VERIFIED (browser) | `journey`, `workflows`, `finance-sync` | |
| UPI sale needs "did the money arrive?" | VERIFIED (browser) | `workflows`, `journey` | Never presented as bank-verified |
| Udhaar sale raises dues; repayment lowers dues, not sales | VERIFIED (browser) | `workflows`, `finance-sync` | |
| Partial return; never more than was sold | VERIFIED (browser) | `workflows` | Return of every item: VERIFIED (unit, `batch-ledger.test.ts`) |
| Cancel an entry: stock comes back once, original kept, report leaves it out | VERIFIED (browser) | `finance-sync` | |
| Refund restrictions; owner's refund limit for helpers | VERIFIED (browser) | `workflows`, `finance-sync` | |
| UPI reconciliation (found / not received / cancel) | VERIFIED (browser) | `workflows` | A person checks their own bank app; Tarazu never contacts a bank |
| Customers: create, old balance, dues | VERIFIED (browser) | `judge`, `workflows` | Editing: see the next row |
| Customers: edit name, mobile, other mobile, address, "remember him by" | VERIFIED (browser simulation, two Chrome profiles; not physical phones) | `customer-edit` (57 checks), `tests/shop/customer-edit.test.ts` (19), `customer-edit-order.test.ts` (5), `opening-stock.test.ts` (6), `customer-permission.test.ts` (4) | A `CUSTOMER_EDIT` entry; money never changes; the same field changed on two phones is kept side by side until the owner chooses. An edit that arrives before its customer waits instead of being lost. The owner switches a helper's customer editing on or off on the Phones screen. Opening stock (and a customer's old balance) is counted once even if a second "new" entry arrives. See [CUSTOMER_EDITING_IMPLEMENTATION.md](CUSTOMER_EDITING_IMPLEMENTATION.md) |
| History, filters, sync status per entry | VERIFIED (browser) | `workflows`, `judge`, `finance-sync` | |
| Money report: sales, cost, gross profit, payment modes, losses, returns | VERIFIED (browser) | `workflows`, `finance-sync` | Sales ₹650 / cost ₹520 / profit ₹130 matched the test's own arithmetic |
| Profit with missing buying costs | VERIFIED (browser) | `workflows` | Says which items it left out |
| Double press on Yes saves once | VERIFIED (browser, unit) | `finance-sync` | |
| Excel / CSV import, no double import | VERIFIED (browser) | `import` | |
| Backup file; restore without doubling; wrong file refused | VERIFIED (browser) | `finance-sync` | **Limit:** see below |
| Language en / hi / bn; refund rule for helpers (Owner page) | VERIFIED (browser) | `audit`, `workflows` | |

## Sync and offline

| Feature | Status | Evidence | Notes |
|---|---|---|---|
| App opens and works offline after the first visit; offline restart | VERIFIED (browser) | `install`, `offline-assets`, `judge`, `workflows`, `finance-sync` | |
| Both phones offline, then reconnect and converge | VERIFIED (browser) | `judge`, `harness` | |
| Owner online / helper offline, and the reverse | VERIFIED (browser) | `finance-sync` | |
| Shop server down while both sell; it comes back | VERIFIED (browser) | `finance-sync`, `judge` (server restart) | |
| Repeated sync, duplicate delivery | VERIFIED (browser, unit) | `finance-sync`, `judge` | Each entry appears once |
| Competing counts shown side by side; only the owner resolves | VERIFIED (browser) | `judge`, `harness` | |
| Remove a helper's phone | VERIFIED (browser) | `finance-sync`, `api-contract` | The helper is told; its new entries never reach the owner |
| No shop computer (owner's phone is the server, WebRTC) | VERIFIED (browser) | `peer` | |
| HTTPS with the shop's own certificate | VERIFIED (laptop) | `https-check` | Not on a phone |
| Bluetooth / Wi-Fi Direct between phones | BLOCKED | — | The native module has never been compiled or run |
| Physical two-phone sync | BLOCKED (needs phones) | [PHYSICAL_DEVICE_CHECKLIST.md](PHYSICAL_DEVICE_CHECKLIST.md) | |

## System A: forecasting and inventory intelligence

| Feature | Status | Evidence | Notes |
|---|---|---|---|
| Report page from real entries: what to order, expected sales over 7 / 15 / 30 days, close to its date, overstock | VERIFIED (browser, unit) | `insights`, `workflows`, Vitest `Tarazu_ML/**` | Runs in a background worker on the phone |
| Too little history says so instead of guessing | VERIFIED (browser) | `workflows` | |
| A1 forecasts match the reference | VERIFIED | `check.mjs`: V1 PASS 1176, V2 PASS 720 | |
| Forecast accuracy in a real shop | UNVERIFIED | — | Models were trained on practice data; estimates are labelled |

## System B: Tara and voice

| Feature | Status | Evidence | Notes |
|---|---|---|---|
| Typed Tara: read answers, preview, Yes / No, single use, stale previews voided, refusals | VERIFIED (browser, unit) | `tara`, Vitest | No model, no network; zero calls to `/api/tara` |
| Multilingual typed commands (English, Hinglish, Hindi; Bengali can ask) | VERIFIED (unit) | Vitest (`tests/retail`, `tests/b13`, `tests/b2`); B1 evaluation: 196 cases, 0 changes to the ledger | |
| Bengali cannot write | VERIFIED (unit) | `tara-voice`, `financial-speech-safety` | |
| Offline Hindi / Bengali speech in the browser | VERIFIED (desktop Chrome) | `voice`, `voice-coldstart`, real-weights tests | Trial quality; packs need a licence review |
| Voice failure: typed Tara still works (7 cases) | VERIFIED (desktop Chrome) | `voice-coldstart` | Listed in the audit |
| No cloud speech; hotwords off | VERIFIED | `voice-coldstart` (browser recogniser never started), `financial-speech-safety` | |
| Voice on Android | BLOCKED (needs phones) | [ANDROID_VOICE_TESTING.md](ANDROID_VOICE_TESTING.md) | |
| Production use of the voice models | BLOCKED (licence review) | [VOICE_MODEL_LICENCE_AUDIT.md](VOICE_MODEL_LICENCE_AUDIT.md) | |
| Spoken English and Hinglish | DEFERRED | — | Typing works |
| Optional local model on the shop computer (Ollama, `/api/tara`) | VERIFIED (API only) | `api-contract` | Not used by the phones |

## System C: barcode, catalogue, batches

| Feature | Status | Evidence |
|---|---|---|
| Barcode decode (typed / image), check digit, local catalogue match, confirm before saving | VERIFIED (browser, unit) | `scan`, Vitest |
| Batches and FEFO | VERIFIED (browser) | `workflows` |

## Layouts and accessibility

| Feature | Status | Evidence | Notes |
|---|---|---|---|
| Phone widths 320, 360, 390, 412 px and tablet 768 px; en / hi / bn | VERIFIED (browser) | `audit` at seven widths | No sideways overflow, no clipped text, no console errors. Daily sales bars are 31 px wide (221 px tall) at 320–360 px |
| Computer widths 1366 and 1920 px | VERIFIED (browser) | `audit`, `desktop-keys` | The menu fold button (30 px) and tabs (36 px tall) are below the phone rule of 48 px. These are mouse targets, above the 24 px WCAG 2.2 minimum |
| Keyboard: Ctrl K search, Enter, Escape, Tab with a visible focus mark, Ctrl B | VERIFIED (browser) | `desktop-keys` | |
| Listen button, read-back before saves, green yes / red no | VERIFIED (browser) | `journey`, `workflows` | Hindi and Bengali wording not reviewed by a native speaker |

## Known limits

- **Backup after a wipe:** a sale that never reached the shop computer, on a phone whose data was then wiped, is **not** brought back by restoring that phone's backup after logging in again. A new login is a new phone identity, so the backup's entries count as "from other phones". Nothing is doubled. If the original phone still exists, the sale arrives when it syncs. Measured in `finance-sync`.
- **UPI refunds** are stored as cash with the words "given back by UPI" (the ledger has no `upi` refund method yet).
- **Two answers on one UPI payment** stay side by side; the owner can cancel the entry.
- **Cost of goods** uses the item's average buying cost, not the exact batch's.
- **Helpers** never see profit, even with permission (the phone does not receive that permission).
- **Desktop:** the fold button and tab sizes are as noted above.
- **Editing customers:** in the app (name, mobile, other mobile, address, note). No delete and no merge. Limits are in [CUSTOMER_EDITING_IMPLEMENTATION.md](CUSTOMER_EDITING_IMPLEMENTATION.md) section 10.
