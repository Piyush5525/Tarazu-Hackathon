# Frontend completion report

23 December 2026. Built on `main` at `4d5f700`, then merged with the offline voice commit `a53bf70` without conflicts. Speech code, models, ASR tools and Tara's command logic were not touched. No ledger schema and no dependency changed.

## 1. What is on the screens now

| Work | Where | Backend used |
| --- | --- | --- |
| Batch, date and buying cost when stock arrives | Counter > Stock in; Scan > Stock in | `ShopCommands.receive` (one entry per receipt) |
| Batches: past date, next 30 days, no date, all, to settle, running low | Stock > Batches and dates (`/stock/batches`) | `projectBatches` |
| One batch: quantities, history, correct date, count, take out, stop / resume selling, settle a disagreement | Open any batch; also inside an item in Stock | `correctDate`, `recountBatches`, `writeOff`, `setBatchStatus`, `RESOLUTION` |
| One opening batch for each item with older stock (owner) | Batches and dates > No date | `applyOpeningLots` |
| Nearest date first while selling, with a choice of other packs | Last step of Sale | `previewSale`, `completeSale` |
| Return of some or all items, money back in cash or UPI, udhaar reduced | History > Return items | `previewRefund` (new, read-only), `refundSale` |
| Rule for helper refunds (owner) | Owner | `setRefundPolicy` |
| UPI checking (owner) | Owner > Check UPI payments (`/owner/upi`) | `upiReconciliation`, `reconcilePayment`, `REVERSAL` |
| Sales, cost of goods, gross profit, margin, profit by item, daily trend, payment modes, losses, returns, udhaar, date range (owner) | Owner | `profitReport` (new, `shared/core/shop/profit.ts`) |
| 7 / 15 / 30-day demand, overstock, selling pace | Report | System A worker message `outlook` (new) |
| "Packs have an expiry date" switch | Item form | `expiryTracked` |

Behaviour worth knowing:

- A month-only date stays month-only. It can be sold until the month ends.
- Packs past their expiry date, on hold, or with an unsettled date cannot be sold from the screens. The backend has an override with a reason; the screens do not offer it.
- An item with batches cannot be counted below the sum of its batches as one number. The screen asks for a count of each batch, so stock and batches do not drift apart.
- Profit leaves out any sale with no written buying cost and says so. Repaid udhaar is never counted as a sale. Expenses (rent, wages) are not in the app.
- Demand, overstock and order quantities are labelled as estimates.

Computer layouts (1024 px and wider): Mac gets the frosted glass design (`components/desk`), Windows and other computers the dark green one (`components/deskwin`). `components/tarazu/isMac.ts` decides; `?look=mac` or `?look=windows` shows the other one until the tab is closed. Phones and tablets keep the bottom menu. The sales bars are flat, and every card has the scroll effect.

## 2. Backend additions and fixes

1. **Interrupted return.** A part return writes two entries. If the app closed between them, a retry was refused and the goods the customer kept were on no bill. The same return id can now finish it, and History offers "Finish the return" on the phone that started it.
2. **Kept bill after a part return** now keeps the original day and the original payment label. Before, it counted as a new sale today and a UPI bill left the UPI list. The return entry itself carries the real time.
3. **"Last 7 days"** counted 168 hours; it now counts seven calendar days, the same days as the bars.
4. **UPI was called cash** on the Counter, the desktop home, the Owner page and in Hindi history. Corrected.
5. **Editing an item** dropped its category, shelf life and dates setting. Corrected.
6. `outlook` was added to the System A worker. It reads only and carries no money.
7. `shared/core/shop/returns.ts`: what came back earlier on a bill, and unfinished returns.

## 3. Tests

| Check | Result |
| --- | --- |
| Typecheck, production build | Pass |
| `npm test` | 1,228 passed, 19 skipped, 10 failed in `gtin-gs1-scanner.test.ts` |
| Those 10 | Failed before this work too: the test downloads a barcode generator and this machine had no access. With the same file served from `node_modules`, all 22 tests in that file pass |
| New `tests/shop/frontend-workflows.test.ts` | 6 passed (also inside `npm test`) |
| New `e2e/workflows.mjs` | Pass, 50 checks |
| judge, journey, install, scan, insights, import, tara, peer, offline-assets, api-contract | All pass (peer and api-contract were run before the voice merge). `voice.mjs` skipped itself: it needs a voice pack and a recording |
| `npm run audit:ui` (390 px, 3 languages, new sheets included) | No overflow, clipped text, small targets or console errors. 118 "untranslated" flags: names of the test shop, people and items, a login, and Tara's sample sentences |
| 320 px check of nine screens, 3 languages | No sideways overflow |

`e2e/workflows.mjs` covers batch creation and invalid dates, nearest-date-first selling, cash, UPI and udhaar sales, repayment, part returns, the helper refund rule, UPI checking and reversal, owner-only pages, profit figures, System A with too little history, and an offline restart with sync afterwards. `e2e/insights.mjs` also checks the 7 / 15 / 30-day estimates against 10 days of sales. The shops in both are made up. All browser runs used desktop Chrome with a phone-sized window, not a real phone.

## 4. Limits

- **UPI refunds (updated 24 December 2026).** The shopkeeper must now choose cash or UPI, and History shows it. See [the overnight report](OVERNIGHT_ENGINEERING_REPORT.md#refunds). Before: The refund record in the ledger knows only `cash`. A UPI refund is stored with that method and the words "given back by UPI" in its reason. A real `upi` method needs a schema change on every phone at once: an older phone would skip the entry and its balances would differ.
- **UPI check answers.** Two different answers on one payment stay as "Two answers"; the backend has no way to replace one. The owner can still cancel the entry.
- **After a part return** the smaller bill is a new entry, so a check made on the first bill is shown in its history but the smaller bill waits to be checked again. The screen shows the first amount, which is what the bank will list.
- **A failed UPI sale** is cancelled whole. If the customer kept the goods, the owner writes the bill again as udhaar from a filled-in sheet, at today's prices.
- **Helpers with `view_profit`.** The phone does not receive that permission from the server, so profit is shown to the owner only.
- **Cost of goods** is the average buying cost of the item (the same rule as Tara), not the cost of the exact batch sold.
- **Forecasts** use practice-trained models or plain statistics; accuracy in a real shop is not known.
- **Bengali and Hindi** wording has not been checked by a native speaker.

## 5. For the next integration

- To add `upi` as a refund method: `RefundRec` in `ledger/types.ts` and `schema.ts`, then `refundPlan` in `shop/commands.ts`, with an app-version check first.
- To let a helper see profit: send `granted` in the login reply and pass it to `profitReport`.
- New pages must be added to `routes` in `frontend/scripts/gen-sw.mjs` or they will not open offline.
