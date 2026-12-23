// The backend pieces the new screens rely on: resumable returns, what already came back, the owner's profit report (held equal to Tara's), and the demand outlook.
import { describe, expect, it } from "vitest";
import { insights } from "@/core/ledger/insights";
import { auditAccounts } from "@/core/shop/accounting";
import { paymentSummary, upiReconciliation } from "@/core/shop/payments";
import { profitReport } from "@/core/shop/profit";
import { earlierReturns, keptBill, refundWentByUpi, returnedBefore, unfinishedReturns } from "@/core/shop/returns";
import { TaraCommands } from "@/core/shop/tara-commands";
import { createDefaultEngine } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";
import { createLiveHandler, type FromWorker } from "../../Tarazu_ML/System_A/live/worker";
import { clock, D, makeShop, ok } from "./harness";

const DAY = 86_400_000, T0 = Date.UTC(2025, 0, 10, 6, 30);
async function shop() {
  clock.now = T0; const s = await makeShop(), o = s.owner; let n = 0;
  const rice = ok(await o.cmd.setupProduct({ draftId: D(++n), name: "Rice bag", baseUnit: "pc", unitLabel: "bag", ratePaise: 10_000, rateBase: 1 })).productId;
  const soap = ok(await o.cmd.setupProduct({ draftId: D(++n), name: "Soap", baseUnit: "pc", unitLabel: "piece", ratePaise: 3_000, rateBase: 1 })).productId;
  const a = ok(await o.cmd.receive({ draftId: D(++n), productId: rice, qtyBase: 5, costPaise: 35_000, batch: { mode: "new", lot: "A", expiry: { raw: "2025-02" } } })).batchId!;
  const b = ok(await o.cmd.receive({ draftId: D(++n), productId: rice, qtyBase: 5, costPaise: 40_000, batch: { mode: "new", lot: "B", expiry: { raw: "2025-06-30" } } })).batchId!;
  ok(await o.cmd.receive({ draftId: D(++n), productId: soap, qtyBase: 50 }));
  o.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true });
  return { ...s, o, rice, soap, a, b };
}
const upi = { method: "upi" as const, source: "shopkeeper_attested" as const };

describe("part returns", () => {
  it("keep the day, the payment label and the original price, and chain what came back", async () => {
    const s = await shop();
    const sale = ok(await s.o.cmd.completeSale({ saleId: D(100), paid: "full", pay: upi, lines: [{ productId: s.rice, qtyBase: 6, alloc: [{ batchId: s.a, qty: 5 }, { batchId: s.b, qty: 1 }] }] })).events[0];
    clock.now = T0 + 3 * DAY;
    s.o.make({ k: "PRODUCT_SAVED", ...s.o.book.products.get(s.rice)!, ratePaise: 12_000 }); // the price goes up later
    const p = s.o.cmd.previewRefund({ returnId: D(101), saleEventId: sale.id, returns: [{ productId: s.rice, qtyBase: 2 }] });
    expect(p).toMatchObject({ ok: true, blocked: null, rec: { amountPaise: 20_000, keptTotalPaise: 40_000 }, restock: [{ qtyBase: 2, batches: [{ batchId: s.b, qty: 1 }, { batchId: s.a, qty: 1 }] }] });
    const r = ok(await s.o.cmd.refundSale({ returnId: D(101), saleEventId: sale.id, returns: [{ productId: s.rice, qtyBase: 2 }], refundVia: "upi", note: "torn bag" }));
    expect(r.refundPaise).toBe(20_000);
    const kept = keptBill(s.o.book, sale.id)!;
    expect(kept.id).toBe(r.keptSaleId); expect(kept.at).toBe(sale.at); expect(kept.data).toMatchObject({ pay: upi, totalPaise: 40_000 });
    expect(refundWentByUpi(r.events[0])).toBe(true);
    // nothing was sold today, and the UPI bill is still there to be checked
    expect(insights(s.o.book, clock.now).today).toEqual({ paise: 0, bills: 0 });
    expect(upiReconciliation(s.o.book)).toMatchObject([{ eventId: kept.id, amountPaise: 40_000, status: "unreconciled" }]);
    // a second part return on the smaller bill, and no more than is left
    expect(s.o.cmd.previewRefund({ returnId: D(102), saleEventId: kept.id, returns: [{ productId: s.rice, qtyBase: 5 }] })).toMatchObject({ problem: "return_too_big" });
    const r2 = ok(await s.o.cmd.refundSale({ returnId: D(102), saleEventId: kept.id, returns: [{ productId: s.rice, qtyBase: 1 }] }));
    expect(returnedBefore(s.o.book, r2.keptSaleId!).get(s.rice)).toBe(3); expect(earlierReturns(s.o.book, r2.keptSaleId!)).toHaveLength(2);
    expect(await s.o.cmd.refundSale({ returnId: D(103), saleEventId: sale.id, returns: [{ productId: s.rice, qtyBase: 1 }] })).toMatchObject({ problem: "sale_already_reversed" });
    expect(s.o.book.stock.get(s.rice)!.value).toBe(7); expect(auditAccounts(s.o.book).issues).toEqual([]);
  });
  it("a return cut short between its two entries is found and finished once", async () => {
    const s = await shop(), sale = ok(await s.o.cmd.completeSale({ saleId: D(110), customerId: "cust-ramesh", paid: 10_000, pay: { method: "cash" }, lines: [{ productId: s.soap, qtyBase: 10 }] })).events[0];
    const i = { returnId: D(111), saleEventId: sale.id, returns: [{ productId: s.soap, qtyBase: 4 }] };
    const sink = s.o.sink; let calls = 0;
    const { ShopCommands } = await import("@/core/shop/commands");
    const dying = new ShopCommands({ get role() { return sink.role; }, get book() { return sink.book; }, create: (d, o) => { if (++calls === 2) throw new Error("app closed"); return sink.create(d, o); } }, null, { now: () => clock.now });
    await expect(dying.refundSale(i)).rejects.toThrow("app closed");
    const half = unfinishedReturns(s.o.book, s.o.creds.deviceId); expect(half).toMatchObject([i]);
    expect(unfinishedReturns(s.o.book, "another-device")).toEqual([]);
    ok(await s.o.cmd.refundSale(half[0])); ok(await s.o.cmd.refundSale(half[0]));
    expect(unfinishedReturns(s.o.book, s.o.creds.deviceId)).toEqual([]);
    expect(s.o.book.stock.get(s.soap)!.value).toBe(44); expect(s.o.book.due.get("cust-ramesh")!.value).toBe(8_000);
    expect(auditAccounts(s.o.book).issues).toEqual([]);
  });
  it("a helper's preview says the refund is blocked; a return with no money back is allowed", async () => {
    const s = await shop(), paid = ok(await s.o.cmd.completeSale({ saleId: D(120), paid: "full", lines: [{ productId: s.soap, qtyBase: 2 }] })).events[0];
    const due = ok(await s.o.cmd.completeSale({ saleId: D(121), customerId: "cust-ramesh", paid: "none", lines: [{ productId: s.soap, qtyBase: 2 }] })).events[0];
    await s.o.sync(); await s.helper.sync();
    const one = [{ productId: s.soap, qtyBase: 1 }];
    expect(s.helper.cmd.previewRefund({ returnId: D(122), saleEventId: paid.id, returns: one })).toMatchObject({ ok: true, blocked: expect.stringContaining("ask the owner") });
    expect(await s.helper.cmd.refundSale({ returnId: D(122), saleEventId: paid.id, returns: one })).toMatchObject({ problem: "refund_not_allowed" });
    expect(ok(await s.helper.cmd.refundSale({ returnId: D(123), saleEventId: due.id, returns: one }))).toMatchObject({ refundPaise: 0, dueChangePaise: -3_000 });
  });
});

describe("the owner's profit report", () => {
  it("is null for a helper, equals Tara's profit, names what has no cost, and keeps collections and losses apart", async () => {
    const s = await shop();
    ok(await s.o.cmd.completeSale({ saleId: D(200), paid: "full", pay: { method: "cash" }, lines: [{ productId: s.rice, qtyBase: 3, alloc: [{ batchId: s.a, qty: 3 }] }] }));
    ok(await s.o.cmd.completeSale({ saleId: D(201), customerId: "cust-ramesh", paid: "none", lines: [{ productId: s.soap, qtyBase: 5 }] }));
    s.o.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 4_000, pay: { method: "cash" } });
    ok(await s.o.cmd.writeOff({ opId: D(202), productId: s.rice, batchId: s.b, qtyBase: 1, why: "damaged" }));
    const from = T0 - DAY, to = T0 + DAY, r = profitReport(s.o.book, "owner", from, to)!;
    expect(profitReport(s.o.book, "helper", from, to)).toBeNull();
    expect(r).toMatchObject({ revenuePaise: 45_000, costPaise: 22_500, grossProfitPaise: 7_500, marginBps: 2_500, uncostedRevenuePaise: 15_000, complete: false, uncostedProducts: [s.soap], collectedPaise: 4_000, outstandingPaise: 11_000, lossPaise: 8_000 });
    expect(r.products[0]).toMatchObject({ productId: s.rice, profitPaise: 7_500 }); expect(r.products[1].profitPaise).toBeNull();
    expect(r.modes).toEqual(paymentSummary(s.o.book, from, to)); expect(r.days).toHaveLength(1);
    const tara = new TaraCommands({ sink: s.o.sink, tzOffsetMin: 330, now: () => clock.now }), x = await tara.execute({ command: "report.profit", input: { from: "2025-01-09", to: "2025-01-11" }, idempotencyKey: D(203) });
    expect(JSON.stringify(x)).toContain(`"profitOnCostedPaise":${r.grossProfitPaise}`); expect(JSON.stringify(x)).toContain(`"costOfGoodsPaise":${r.costPaise}`);
  });
  it("counts a returned item out of the day it was sold and shows the money given back", async () => {
    const s = await shop(), sale = ok(await s.o.cmd.completeSale({ saleId: D(210), paid: "full", pay: { method: "cash" }, lines: [{ productId: s.rice, qtyBase: 4, alloc: [{ batchId: s.a, qty: 4 }] }] })).events[0];
    clock.now = T0 + 2 * DAY; ok(await s.o.cmd.refundSale({ returnId: D(211), saleEventId: sale.id, returns: [{ productId: s.rice, qtyBase: 1 }] }));
    expect(profitReport(s.o.book, "owner", T0 - DAY, T0 + DAY)!).toMatchObject({ revenuePaise: 30_000, bills: 1, refunds: { count: 0 } });
    expect(profitReport(s.o.book, "owner", T0 + DAY, T0 + 3 * DAY)!).toMatchObject({ revenuePaise: 0, bills: 0, refunds: { count: 1, moneyBackPaise: 10_000, salesCutPaise: 10_000 } });
  });
});

describe("System A outlook", () => {
  it("gives rising 7/15/30-day estimates only where there is history, and no money to anyone", async () => {
    const s = await shop();
    for (let d = 0; d < 12; d++) { clock.now = T0 + d * DAY; ok(await s.o.cmd.completeSale({ saleId: D(300 + d), paid: "full", lines: [{ productId: s.soap, qtyBase: 3 }] })); }
    clock.now = T0 + 12 * DAY; const out: FromWorker[] = [], h = createLiveHandler((m) => out.push(m), () => createDefaultEngine());
    h({ type: "init", shopId: s.shopId, viewer: "helper", tzOffsetMin: 330, events: s.o.book.events }); h({ type: "outlook", id: 7, viewer: "helper", asOf: "2025-01-22", nowTs: clock.now });
    const m = out.find((x) => x.type === "outlook"); expect(out.filter((x) => x.type === "error")).toEqual([]);
    if (m?.type !== "outlook") throw new Error("no outlook"); const soap = m.rows.find((r) => r.productId === s.soap)!, rice = m.rows.find((r) => r.productId === s.rice)!;
    expect(m.id).toBe(7); expect(soap.demand!.d7).toBeGreaterThan(10); expect(soap.demand!.d15).toBeGreaterThan(soap.demand!.d7); expect(soap.demand!.d30).toBeGreaterThan(soap.demand!.d15);
    expect(soap.lowConfidence).toBe(true); expect(soap.sold30).toBe(36); expect(rice.stock).toBe(10);
    expect(JSON.stringify(m.rows)).not.toMatch(/paise|cost|profit/i);
  });
});
