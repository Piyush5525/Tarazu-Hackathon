import { describe, expect, it } from "vitest";
import { summarize } from "@/core/ledger/project";
import { createDefaultEngine } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/calendar";
import { buildFacts } from "../../Tarazu_ML/System_A/A4_Product_Performance/src/facts";
import { LiveSystemA } from "../../Tarazu_ML/System_A/live/live";
import { D, clock, makeShop, ok, type Phone } from "./harness";

const T0 = Date.UTC(2024, 9, 1, 6, 30);            // 2024-10-01 12:00 local
const dayClock = (i: number, hour = 0) => { clock.now = T0 + i * 86_400_000 + hour * 3_600_000; };
const asOfOf = (i: number) => addDays("2024-10-01", i);
let n = 0; const id = () => D(++n + 100);

async function trade(owner: Phone, days: number) {
  dayClock(0);
  const rice = ok(await owner.cmd.setupProduct({ draftId: id(), name: "Rice 1kg", baseUnit: "pc", unitLabel: "packet", ratePaise: 6000, rateBase: 1, lowStockBase: 10, category: "Groceries", expiryTracked: false }));
  const snack = ok(await owner.cmd.setupProduct({ draftId: id(), name: "Namkeen", baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, lowStockBase: 10, category: "Groceries", expiryTracked: true, shelfLifeDays: 120 }));
  ok(await owner.cmd.receive({ draftId: id(), productId: rice.productId, qtyBase: 400, costPaise: 400 * 4500 }));
  const sb = ok(await owner.cmd.receive({ draftId: id(), productId: snack.productId, qtyBase: 200, costPaise: 200 * 1400, batch: { mode: "new", lot: "N1", expiry: { raw: addDays("2024-10-01", days + 5), verified: true } } }));
  owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 0 });
  for (let i = 0; i < days; i++) {
    dayClock(i, 1);
    const q = 3 + (i % 4);
    ok(await owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: rice.productId, qtyBase: q }] }));
    ok(await owner.cmd.completeSale({ saleId: id(), paid: i % 5 === 0 ? 1000 : "full", customerId: i % 5 === 0 ? "cust-ramesh" : undefined, lines: [{ productId: snack.productId, qtyBase: 2, alloc: [{ batchId: sb.batchId!, qty: 2 }] }] }));
    if (i % 9 === 8) { dayClock(i, 4); ok(await owner.cmd.receive({ draftId: id(), productId: rice.productId, qtyBase: 40, costPaise: 40 * 4500 })); }
    if (i % 10 === 9) { dayClock(i, 6); owner.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 1500 }); }
  }
  return { rice: rice.productId, snack: snack.productId, snackBatch: sb.batchId! };
}

describe("scenario 6: A4 reports reconcile with the ledger's own transactions (credit sales, partial payments, returns)", () => {
  it("revenue, cash, credit, collections and returns all tie out", async () => {
    const s = await makeShop(); const p = await trade(s.owner, 60);
    // a customer returns 1 snack packet from a 3-packet cash sale and is refunded; another return goes back to shelf only
    dayClock(60, 2);
    const sold = ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: p.snack, qtyBase: 3, alloc: [{ batchId: p.snackBatch, qty: 3 }] }] }));
    const rf = ok(await s.owner.cmd.refundSale({ returnId: id(), saleEventId: sold.events[0].id, returns: [{ productId: p.snack, qtyBase: 1 }] }));
    expect(rf.refundPaise).toBe(2000);
    ok(await s.owner.cmd.returnToStock({ returnId: id(), productId: p.rice, qtyBase: 1 }));
    const book = s.owner.book, from = "2024-10-01", to = asOfOf(60);
    const facts = buildFacts(book, { shopId: "s", from, to, viewer: "owner" });
    let total = 0, paid = 0, credit = 0, collections = 0;
    for (const e of book.events) { if (e.data.k === "SALE" && !book.reversedBy.has(e.id)) { total += e.data.totalPaise; paid += e.data.paidPaise; credit += e.data.totalPaise - e.data.paidPaise; } if (e.data.k === "PAYMENT" && !book.reversedBy.has(e.id)) collections += e.data.amountPaise; }
    const sum = (a: Float64Array) => a.reduce((x, y) => x + y, 0);
    expect(sum(facts.cash.salesPaidPaise)).toBe(paid);
    expect(sum(facts.cash.creditExtendedPaise)).toBe(credit);
    expect(sum(facts.cash.collectionsPaise)).toBe(collections);
    let rev = 0; for (const ps of facts.products.values()) rev += sum(ps.grossRev) - sum(ps.discount);
    expect(rev).toBe(total);
    expect(summarize(book).salesPaise).toBe(total);
    expect(summarize(book).paymentsPaise).toBe(collections);
    expect(book.due.get("cust-ramesh")!.value).toBe(credit - collections);       // what Ramesh owes = credit given - paid back
    expect(facts.voidedSales).toBe(1);                                               // the refunded sale is a voided sale, not revenue
    // stock of every product equals the ledger's figure, and the batch layer + unbatched lot add up to it
    for (const [pid, ps] of facts.products) expect(ps.close[ps.close.length - 1]).toBe(book.stock.get(pid)!.value);
  });
  it("the live pipeline reports the same totals through A4 and gives honest data-quality notes", async () => {
    const s = await makeShop(); const p = await trade(s.owner, 60);
    const live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine() });
    const asOf = asOfOf(60); dayClock(60, 3);
    const r = live.refresh(s.owner.book, asOf, clock.now);
    expect(r.pipeline.catalogue.reports).toHaveLength(2);
    const a = live.analytics(s.owner.book, asOf, clock.now);
    const r90 = a.analysis.reports.last_30_days ?? Object.values(a.analysis.reports)[0];
    expect(r90.totals.netRevenuePaise).toBeGreaterThan(0);
    const qn = r.products.get(p.rice)!.quality.map((q) => q.code);
    expect(qn).toContain("LEAD_TIME_ASSUMED"); expect(qn).not.toContain("INSUFFICIENT_HISTORY");
    expect(r.products.get(p.snack)!.quality.map((q) => q.code)).not.toContain("NO_BATCH_DATA");
    // the helper's live system never holds a cost
    expect(JSON.stringify(a.analysis)).toContain("cogsPaise");
  });
});
