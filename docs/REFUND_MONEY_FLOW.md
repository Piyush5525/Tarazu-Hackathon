# How cash, UPI and refunds are counted

## The fault

Totals added up what was still paid on each bill, under the way the bill was first paid. How the money went back was stored but not used. When a refund went back another way than the sale was paid, both totals were wrong.

Example: 3 packets sold for ₹90, then 1 packet returned for ₹30.

| Sale paid by | Refund given by | Shown before: cash, UPI | Correct, shown now: cash, UPI |
| --- | --- | --- | --- |
| Cash | Cash | ₹60, ₹0 | ₹60, ₹0 |
| Cash | UPI | ₹60, ₹0 | **₹90, −₹30** |
| UPI | Cash | ₹0, ₹60 | **−₹30, ₹90** |
| UPI | UPI | ₹0, ₹60 | ₹0, ₹60 |

A minus means more went back that way than came in. Tara, the first screen, the Report page and the Owner page all had the fault. Sales, profit, stock and customer balances were right before and have not changed.

## The rule now

`moneyFlow()` in [`payments.ts`](../shared/core/shop/payments.ts) is the only place that counts cash and UPI. Tara, all three first screens, Report, Owner and the shop computer's report use it.

| Figure | Meaning |
| --- | --- |
| Gross sales | The bills of those days as first written |
| Net sales | The same bills after goods came back. A return lowers the day of the sale |
| Cash or UPI received | All that was paid that way on sales and old dues, on the day it came |
| Cash or UPI refunded | What was given back that way, on the day it was given |
| Net cash or UPI | Received minus refunded |
| Profit | Net sales minus buying cost. The way of a refund does not matter |
| Customer balance | Changes only by the udhaar part. The way of a refund does not matter |

No saved entry is rewritten. Old entries are read again with the new rule.

- A return saved before anyone was asked is shown apart as "cash or UPI not written". It is not put into cash or UPI.
- A cancelled bill counts as if it never happened. If goods came back and money was given, use **Return items**, not **Cancel this entry**.
- UPI that the owner marked as not found in the bank is left out everywhere and shown apart.

## Found on the way and fixed

- A UPI bill marked "not received" became "received" after a part return. Now it keeps the owner's answer.
- Tara counted UPI marked "not received"; the Report page did not.
- Tara's return preview said "in cash" when UPI was chosen.
- The shop computer's report failed when an item with a buying cost had stock below zero.
- Tara did not recognise a Bengali name with an ending, such as "রমেশের".

## Tests

- [`money-flow.test.ts`](../tests/shop/money-flow.test.ts): all four ways, full, part and repeated returns, udhaar, refunds on a later day, two phones, offline, and six random runs of 60 entries checked against a separate cash drawer kept by the test.
- [`refund-ways.mjs`](../e2e/refund-ways.mjs): the same in Chrome on every screen, in Tara, and offline after a restart.

## Limits

- The totals cover customers' money only. Payments to suppliers, expenses and opening cash are not included, so this is not a full count of the drawer.
- If two phones return the same bill while offline, only the first refund is counted. The clash stays open in **Review** for the owner. Until then the sales figure includes both remaining bills.
- UPI is what the shopkeeper said. The app does not talk to a bank or send money.
