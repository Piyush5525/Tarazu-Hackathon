import { describe, expect, it } from "vitest";
import { DeviceCore } from "../../../../shared/core/ledger/device";
import { DAY_KINDS, KIND_CODE } from "../src/contract";
import { rowsOf } from "../src/facts";
import { Shop, atLocal } from "./util";

const kind = (t: ReturnType<Shop["facts"]>, id: string, i: number) => DAY_KINDS[t.products.get(id)!.kind[i]];
const sum = (a: Float64Array) => a.reduce((x, y) => x + y, 0);

describe("sales, returns, credit", () => {
  it("gross, returned and net units; revenue; closing stock", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 50 }); s.sale("2025-03-02", [{ id: "a", qty: 5 }]); s.adjust("a", "2025-03-02", 2, "return");
    const t = s.facts("2025-03-01", "2025-03-03"), a = t.products.get("a")!;
    expect([a.gross[1], a.returned[1], a.grossRev[1], a.close[1], a.close[2]]).toEqual([5, 2, 5000, 47, 47]);
    const r = rowsOf(t)[1]; expect([r.grossUnits, r.returnedUnits, r.netUnits, r.refundPaise]).toEqual([5, 2, 3, null]);   // the ledger holds no refund amount
  });
  it("a credit sale counts as sales when recorded; the later collection is not sales; cash stays separate", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 100 }); s.customer("c1", "2025-03-01");
    s.sale("2025-03-02", [{ id: "a", qty: 10 }], { paid: 0, cust: "c1" }); s.pay("c1", "2025-03-05", 10000); s.sale("2025-03-03", [{ id: "a", qty: 4 }]);
    const t = s.facts("2025-03-01", "2025-03-06"), a = t.products.get("a")!;
    expect([a.grossRev[1], a.grossRev[2], a.grossRev[4]]).toEqual([10000, 4000, 0]);
    expect(sum(a.grossRev)).toBe(14000);                                       // the 10,000 collected on the 5th is not a second sale
    expect([t.cash.creditExtendedPaise[1], t.cash.collectionsPaise[4], t.cash.salesPaidPaise[1], t.cash.salesPaidPaise[2]]).toEqual([10000, 10000, 0, 4000]);
  });
  it("a partly paid sale splits into cash and credit but is all revenue", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 100 }); s.customer("c1", "2025-03-01"); s.sale("2025-03-02", [{ id: "a", qty: 10 }], { paid: 3000, cust: "c1" });
    const t = s.facts("2025-03-01", "2025-03-02"); expect([t.products.get("a")!.grossRev[1], t.cash.salesPaidPaise[1], t.cash.creditExtendedPaise[1]]).toEqual([10000, 3000, 7000]);
  });
  it("a reversed sale is void: not sales, not units, stock restored, counted as voided", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 20 }); const e = s.sale("2025-03-02", [{ id: "a", qty: 6 }]); s.sale("2025-03-02", [{ id: "a", qty: 1 }], { hour: 14 }); s.reverse(e, "2025-03-02");
    const t = s.facts("2025-03-01", "2025-03-03"), a = t.products.get("a")!;
    expect([a.gross[1], a.grossRev[1], a.close[1], t.voidedSales]).toEqual([1, 1000, 19, 1]);
  });
  it("duplicate replay of the same transaction is counted once", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 20 }); const x = s.sale("2025-03-02", [{ id: "a", qty: 3 }], { opId: "op-1" }), y = s.sale("2025-03-02", [{ id: "a", qty: 3 }], { opId: "op-1" });
    expect(y.id).toBe(x.id);
    const other = new DeviceCore(s.core.ident); other.ingest(s.core.events.values()); other.ingest(s.core.events.values());       // the same events arriving twice
    const a1 = s.facts("2025-03-01", "2025-03-03").products.get("a")!, f2 = other.book;
    expect(a1.gross[1]).toBe(3); expect(f2.events.length).toBe(s.book.events.length);
  });
  it("multiple units and pack conversion: grams stay in base units, money in whole paise", () => {
    const s = new Shop(); s.product("sugar", "2025-03-01", { opening: 20000, baseUnit: "g", unitLabel: "g", ratePaise: 4400, rateBase: 1000 });
    s.sale("2025-03-02", [{ id: "sugar", qty: 2500, rate: 4400, rateBase: 1000 }, { id: "sugar", qty: 333, rate: 4400, rateBase: 1000 }]);
    const a = s.facts("2025-03-01", "2025-03-02").products.get("sugar")!;
    expect(a.gross[1]).toBe(2833); expect(Number.isInteger(a.grossRev[1])).toBe(true); expect(a.grossRev[1]).toBe(11000 + 1465);   // 2500 g -> 11000, 333 g -> 1465.2 -> 1465
    expect(a.close[1]).toBe(20000 - 2833);
  });
  it("a sale total below the sum of its lines is a discount, allocated exactly to the lines", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 50 }); s.product("b", "2025-03-01", { opening: 50 });
    s.core.create({ k: "SALE", lines: [{ productId: "a", qtyBase: 3, ratePaise: 1000, rateBase: 1, linePaise: 3000 }, { productId: "b", qtyBase: 7, ratePaise: 1000, rateBase: 1, linePaise: 7000 }], totalPaise: 9000, paidPaise: 9000 }, { at: atLocal("2025-03-02", 12) });
    const t = s.facts("2025-03-01", "2025-03-02"), a = t.products.get("a")!, b = t.products.get("b")!;
    expect([a.discount[1], b.discount[1]]).toEqual([300, 700]);                      // 1000 split by line value, remainder on the last line
    expect(a.grossRev[1] - a.discount[1] + b.grossRev[1] - b.discount[1]).toBe(9000);   // equals the sale total exactly
  });
});

describe("what each day was", () => {
  const shop = () => {
    const s = new Shop(); s.product("a", "2025-03-03", { opening: 6 }); s.sale("2025-03-03", [{ id: "a", qty: 6 }]);       // a sells out on the 3rd
    s.product("b", "2025-03-05", { opening: 40 }); s.sale("2025-03-05", [{ id: "b", qty: 2 }]);
    s.sale("2025-03-07", [{ id: "b", qty: 1 }]); s.sale("2025-03-09", [{ id: "b", qty: 1 }]);
    return s;
  };
  it("missing, not listed, sold, stockout, zero sale, no shop activity, closed", () => {
    const t = shop().facts("2025-03-01", "2025-03-09", { closedDates: ["2025-03-08"] });
    expect([0, 1].map((i) => kind(t, "a", i))).toEqual(["missing", "missing"]);                 // before the shop's first record: not zero
    expect(kind(t, "a", 2)).toBe("sold");                                                       // the 3rd
    expect(kind(t, "a", 3)).toBe("no_shop_activity");                                           // the 4th: nothing at all happened in the shop
    expect(kind(t, "a", 4)).toBe("stockout");                                                   // the 5th: shop active (b sold), a was out of stock all day
    expect(kind(t, "b", 2)).toBe("not_listed");                                                 // b did not exist yet
    expect(kind(t, "b", 4)).toBe("sold");
    expect(kind(t, "b", 5)).toBe("no_shop_activity");                                           // the 6th
    expect(kind(t, "b", 6)).toBe("sold");
    expect(kind(t, "b", 7)).toBe("closed");                                                     // said closed
    expect(kind(t, "a", 4)).not.toBe("zero_sale");
  });
  it("a genuine zero sale: shop open, product in stock all day, nothing sold", () => {
    const s = shop(); s.product("c", "2025-03-03", { opening: 100 });
    const t = s.facts("2025-03-01", "2025-03-09");
    expect(kind(t, "c", 4)).toBe("zero_sale");                                       // the 5th: b sold so the shop was open; c had stock and no sale
    expect(kind(t, "c", 2)).toBe("zero_sale");
    expect(t.products.get("c")!.inFrac[4]).toBe(1);
  });
  it("part-day stockout with no sales is a stockout, not a zero: demand could not be seen", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 5 }); s.sale("2025-03-01", [{ id: "a", qty: 5 }], { hour: 9 });    // out from 09:00
    s.product("b", "2025-03-01", { opening: 9 }); s.sale("2025-03-02", [{ id: "b", qty: 1 }]); s.stockIn("a", "2025-03-02", 10, undefined, 20);   // a restocked at 20:00
    const t = s.facts("2025-03-01", "2025-03-02"), a = t.products.get("a")!;
    expect(a.inFrac[1]).toBeCloseTo(4 / 24, 2); expect(kind(t, "a", 1)).toBe("stockout"); expect(rowsOf(t, "a")[1].stockoutMinutes).toBe(Math.round((1 - a.inFrac[1]) * 1440));
  });
  it("days before the first record are missing, and rows say null, not zero", () => {
    const t = shop().facts("2025-03-01", "2025-03-09"), r = rowsOf(t, "a");
    expect(r[0].kind).toBe("missing"); expect(r[0].discountPaise).toBeNull(); expect(r[0].openingStock).toBeNull(); expect(r[0].inStockFraction).toBeNull();
    expect(r[2].discountPaise).toBe(0);
  });
});

describe("what the ledger does not hold stays missing", () => {
  it("write-offs, expiry losses and incoming are null unless supplied; supplied values land on their day", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 50 }); s.sale("2025-03-02", [{ id: "a", qty: 1 }]);
    const none = rowsOf(s.facts("2025-03-01", "2025-03-03"), "a")[1];
    expect([none.writeOffUnits, none.expiryLossUnits, none.incomingConfirmedUnits, none.cogsPaise, none.refundPaise]).toEqual([null, null, null, null, null]);
    const r = rowsOf(s.facts("2025-03-01", "2025-03-03", { batchLosses: [{ productId: "a", date: "2025-03-02", kind: "expired", qty: 4 }, { productId: "a", date: "2025-03-02", kind: "written_off", qty: 2 }], incoming: [{ productId: "a", date: "2025-03-03", qty: 30, confirmed: true }, { productId: "a", date: "2025-03-03", qty: 99, confirmed: false }] }), "a");
    expect([r[1].expiryLossUnits, r[1].writeOffUnits, r[2].incomingConfirmedUnits]).toEqual([4, 2, 30]);       // an unconfirmed delivery is not incoming
  });
  it("damaged stock and unclassified adjustments are separate columns; a stock count is not a sale", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 50 }); s.adjust("a", "2025-03-02", -3, "damaged"); s.adjust("a", "2025-03-02", -2, "other"); s.count("a", "2025-03-03", 40);
    const a = s.facts("2025-03-01", "2025-03-03").products.get("a")!;
    expect([a.damaged[1], a.otherAdj[1], a.gross[2], a.otherAdj[2], a.close[2]]).toEqual([3, -2, 0, -5, 40]);
    expect(a.flags).toContain("unclassified_adjustment");
  });
  it("cost: unrecorded cost gives no profit; costs apply only from receipts recorded before the sale, in proportion to costed stock", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 100 });
    s.sale("2025-03-02", [{ id: "a", qty: 10 }]);                                     // no cost known yet
    s.stockIn("a", "2025-03-03", 100, 20000);                                          // 100 units for Rs 200 total = 200 paise each
    s.sale("2025-03-04", [{ id: "a", qty: 20 }]);                                      // stock 190, 100 costed -> 20 * 100/190 ~ 10.5 costed units
    const t = s.facts("2025-03-01", "2025-03-04"), a = t.products.get("a")!;
    expect(Number.isNaN(a.cogs[1])).toBe(true); expect(a.costedRev[1]).toBe(0);
    expect(a.costedUnits[3]).toBe(11); expect(a.cogs[3]).toBe(2200); expect(a.costedRev[3]).toBe(11000);
  });
  it("a helper table never holds cost", () => {
    const o = new Shop("owner"); o.product("a", "2025-03-01", { opening: 10 }); o.stockIn("a", "2025-03-01", 10, 5000); o.sale("2025-03-02", [{ id: "a", qty: 2 }]);
    const t = buildFactsAs(o, "helper"); const a = t.products.get("a")!;
    expect(a.cogs.every(Number.isNaN)).toBe(true); expect(sum(a.costedRev)).toBe(0); expect(rowsOf(t, "a").every((r) => r.cogsPaise === null)).toBe(true);
  });
});

describe("reconciliation with the ledger", () => {
  const busy = () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 200 }); s.product("b", "2025-03-01", { opening: 90 }); s.customer("c", "2025-03-01");
    for (let i = 2; i <= 20; i++) { const d = "2025-03-" + String(i).padStart(2, "0"); s.sale(d, [{ id: "a", qty: 2 + (i % 4) }, { id: "b", qty: 1 }], { paid: i % 3 ? "all" : 0, cust: i % 3 ? undefined : "c" }); if (i % 7 === 0) s.stockIn("a", d, 50, 10000); if (i % 5 === 0) s.adjust("b", d, 1, "return"); }
    const r = s.sale("2025-03-21", [{ id: "a", qty: 9 }]); s.reverse(r, "2025-03-21"); s.pay("c", "2025-03-22", 1000);
    return s;
  };
  it("every revenue total equals the sum of the sale records, units equal stock movement, closing stock equals the ledger", () => {
    const s = busy(), t = s.facts("2025-03-01", "2025-03-22"), book = s.book;
    let revenue = 0, units = 0; for (const e of book.events) if (e.data.k === "SALE" && !book.reversedBy.has(e.id)) { revenue += e.data.totalPaise; for (const l of e.data.lines) units += l.qtyBase; }
    let gr = 0, gu = 0; for (const ps of t.products.values()) { gr += sum(ps.grossRev) - sum(ps.discount); gu += sum(ps.gross); }
    expect(gr).toBe(revenue); expect(gu).toBe(units);
    for (const [id, ps] of t.products) { expect(ps.close[ps.close.length - 1], id).toBe(book.stock.get(id)!.value); expect(ps.flags).not.toContain("stock_differs_from_ledger"); }
    expect(sum(t.cash.salesPaidPaise) + sum(t.cash.creditExtendedPaise)).toBe(revenue);                    // paid + credit = all sales
  });
  it("day stock flows: closing(day) = opening(day) + purchased - sold + returned + other adjustments", () => {
    const s = busy(), t = s.facts("2025-03-01", "2025-03-22"), a = t.products.get("a")!;
    for (let i = 1; i < 21; i++) { if (Number.isNaN(a.open[i])) continue; expect(a.close[i], `day ${i}`).toBe(a.open[i] + a.purchased[i] - a.gross[i] + a.returned[i] + a.otherAdj[i] - a.damaged[i] + (i === 20 ? 0 : 0)); }
  });
  it("opening of a day equals closing of the day before", () => {
    const t = busy().facts("2025-03-01", "2025-03-22"), a = t.products.get("a")!;
    for (let i = 1; i < 22; i++) if (!Number.isNaN(a.open[i]) && !Number.isNaN(a.close[i - 1])) expect(a.open[i]).toBe(a.close[i - 1]);
  });
  it("partial last day: flagged, in-stock share measured to the present moment", () => {
    const s = new Shop(); s.product("a", "2025-03-01", { opening: 5 }); s.sale("2025-03-02", [{ id: "a", qty: 5 }], { hour: 10 });
    const t = s.facts("2025-03-01", "2025-03-02", { nowTs: atLocal("2025-03-02", 14) });
    expect(t.partialLastDay).toBe(true); expect(t.warnings.join(" ")).toMatch(/not finished/);
    expect(t.products.get("a")!.inFrac[1]).toBeCloseTo(10 / 14, 2);                  // in stock 00:00-10:00 of the 14 hours that have passed
  });
});
const buildFactsAs = (s: Shop, viewer: "owner" | "helper") => s.facts("2025-03-01", "2025-03-03", { viewer });
void KIND_CODE;
