import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze";
import { abcRank, xyz } from "../src/classify";
import { makePeriod } from "../src/period";
import { salesReport } from "../src/sales";
import { DEFAULT_A4 } from "../src/config";
import { Shop, addDays, atLocal, cat, catalogue } from "./util";

const S = "2025-01-01";
const peers = (n = 8) => Array.from({ length: n }, (_, k) => ({ id: "p" + k, per: () => 2 + k }));      // velocities 2..9 a day

describe("periods and sales performance", () => {
  const shop = () => { const s = new Shop(); catalogue(s, S, 100, [{ id: "a", per: (i) => 10 + (i % 2) }, { id: "b", per: (i) => (i % 5 === 0 ? 6 : 0) }]); return s; };
  const t = () => shop().facts(S, addDays(S, 99));
  it("today, 7, 15, 30, 90 days and a custom range, each with the equivalent previous period", () => {
    const tb = t(), n = tb.dates.length;
    const p7 = makePeriod(tb, 7), p30 = makePeriod(tb, 30), pt = makePeriod(tb, "today"), pc = makePeriod(tb, { from: "2025-02-01", to: "2025-02-10" });
    expect([p7.a, p7.b, p7.prevA, p7.prevB]).toEqual([n - 7, n - 1, n - 14, n - 8]); expect(p30.days).toBe(30);
    expect([pt.a, pt.prevA]).toEqual([n - 1, n - 8]);                                   // today vs the same weekday last week
    expect([pc.days, pc.prevA, pc.prevB]).toEqual([10, 21, 30]);
    const r = salesReport(tb, 7); expect(r.period.days).toBe(7); expect(r.products).toHaveLength(2);
    expect(() => makePeriod(tb, { from: "2025-02-10", to: "2025-02-01" })).toThrow();
  });
  it("gross, net, revenue, averages, return rate", () => {
    const s = new Shop(); s.product("a", S, { opening: 1000 });
    for (let i = 0; i < 40; i++) { s.sale(addDays(S, i), [{ id: "a", qty: 10 }]); if (i % 10 === 0) s.adjust("a", addDays(S, i), 2, "return", 16); }
    const r = salesReport(s.facts(S, addDays(S, 39)), 30), a = r.products[0].observed;
    expect([a.grossUnits, a.returnedUnits, a.netUnits, a.grossRevenuePaise, a.netRevenuePaise]).toEqual([300, 6, 294, 300 * 1000, 300000]);
    expect(a.returnRateBps).toBe(200); expect(a.avgNetUnitsPerOpenDay).toBe(9.8); expect(r.products[0].estimated.refundPaise).toBe(6000);       // returned units valued at the period's average price, labelled estimated
    expect(r.products[0].estimated.basis.join(" ")).toMatch(/Refund amount is not recorded/);
    expect(r.totals.netRevenuePaise).toBe(a.netRevenuePaise);                       // observed revenue is not reduced by an estimate
  });
  it("rising and declining trends give signed growth in basis points", () => {
    const s = new Shop(); catalogue(s, S, 80, [{ id: "up", per: (i) => 5 + Math.floor(i / 4) }, { id: "down", per: (i) => Math.max(1, 30 - Math.floor(i / 3)) }]);
    const r = salesReport(s.facts(S, addDays(S, 79)), 30), up = r.products.find((x) => x.productId === "up")!, dn = r.products.find((x) => x.productId === "down")!;
    expect(up.growth.comparable).toBe(true); expect(up.growth.revenueBps!).toBeGreaterThan(2000); expect(dn.growth.revenueBps!).toBeLessThan(-2000);
    expect(r.totals.growth.revenueBps).not.toBeNull();
  });
  it("seasonal demand: the same weekday pattern every week gives about zero growth, not a trend", () => {
    const s = new Shop(); catalogue(s, S, 100, [{ id: "w", per: (i) => ([3, 3, 3, 3, 6, 12, 14])[i % 7] }]);
    const g = salesReport(s.facts(S, addDays(S, 99)), 28).products[0].growth; expect(g.comparable).toBe(true); expect(Math.abs(g.revenueBps!)).toBeLessThan(100);
  });
  it("growth is withheld, with reasons, when the previous period cannot be compared", () => {
    const s = new Shop(); catalogue(s, S, 20, [{ id: "a", per: () => 5 }]);
    const g = salesReport(s.facts(S, addDays(S, 19)), 15).totals.growth; expect(g.comparable).toBe(false); expect(g.reasons).toContain("PREVIOUS_PERIOD_INCOMPLETE"); expect(g.revenueBps).toBeNull();
    const none = new Shop(); catalogue(none, S, 90, [{ id: "bg", per: () => 3 }, { id: "z", per: (i) => (i < 70 ? 0 : 4) }]);
    const gz = salesReport(none.facts(S, addDays(S, 89)), 30).products.find((x) => x.productId === "z")!.growth; expect(gz.reasons).toContain("PREVIOUS_PERIOD_ZERO"); expect(gz.revenueBps).toBeNull();
  });
  it("growth in the sales rate per in-stock day sees through a stockout in the earlier period", () => {
    const s = new Shop(); s.product("x", S, { opening: 100 }); s.product("bg", S, { opening: 99999 });
    for (let i = 0; i < 70; i++) {
      const d = addDays(S, i); s.sale(d, [{ id: "bg", qty: 1 }], { hour: 10 });
      if (i === 35) s.stockIn("x", d, 1000, undefined, 7);
      if (i < 10 || i >= 35) s.sale(d, [{ id: "x", qty: 10 }], { hour: 12 });         // out of stock from day 10 to day 34
    }
    const x = salesReport(s.facts(S, addDays(S, 69)), 30).products.find((p) => p.productId === "x")!;     // days 40-69 against days 10-39
    expect(x.growth.comparable).toBe(true);
    expect(x.growth.unitsBps!).toBeGreaterThan(4000);                                 // raw: 300 units against 40 -> a huge jump that is mostly the shelf being full again
    expect(Math.abs(x.growth.ratePerInStockDayBps!)).toBeLessThan(1500);              // per in-stock day, the product sells at about the same pace
    expect(x.observed.days.stockout).toBe(0);
  });
  it("incomplete data is named, empty ledger and zero denominators do not throw", () => {
    const empty = new Shop().facts(S, addDays(S, 29)); const r = salesReport(empty, 7); expect(r.products).toEqual([]); expect(r.totals.returnRateBps).toBeNull(); expect(r.totals.avgNetRevenuePerOpenDayPaise).toBeNull(); expect(r.completeness.complete).toBe(false);
    expect(() => analyze(empty)).not.toThrow();
    const s = new Shop(); s.product("a", S, { opening: 5 }); s.sale(addDays(S, 5), [{ id: "a", qty: 1 }]);
    const a = analyze(s.facts(S, addDays(S, 9))); expect(a.products[0].fsn.cls).toBe("new");
    const rr = salesReport(s.facts(S, addDays(S, 9)), 7); expect(rr.completeness.reasons.join(" ")).toMatch(/before the shop's first record|no shop activity/);
  });
  it("today is its own report, flagged partial while the day runs; windows end on the last complete day", () => {
    const s = new Shop(); catalogue(s, S, 10, [{ id: "a", per: () => 4 }]);
    const t = s.facts(S, addDays(S, 9), { nowTs: atLocal(addDays(S, 9), 15) }), today = salesReport(t, "today"), w = salesReport(t, 7);
    expect(today.completeness.partial).toBe(true); expect(today.totals.growth.reasons).toContain("CURRENT_PERIOD_PARTIAL"); expect(w.period.toDate).toBe(addDays(S, 8));
  });
  it("top and lowest sellers; a product that was mostly unavailable is not blamed", () => {
    const s = new Shop(); s.product("gone", S, { opening: 3 }); s.sale(S, [{ id: "gone", qty: 3 }], { hour: 9 });         // sells out on day one, never restocked
    catalogue(s, S, 60, [{ id: "hit", per: () => 20 }, { id: "mid", per: () => 5 }, { id: "low", per: () => 1 }]);
    const r = salesReport(s.facts(S, addDays(S, 59)), 30);
    expect(r.top.slice(0, 3)).toEqual(["hit", "mid", "low"]); expect(r.lowest[0]).toBe("low"); expect(r.lowest).not.toContain("gone"); expect(r.lowestExcludedLowExposure).toContain("gone");
  });
  it("category performance with share and comparable growth", () => {
    const s = new Shop(); catalogue(s, S, 80, [{ id: "m1", per: (i) => 5 + Math.floor(i / 5) }, { id: "m2", per: () => 6 }, { id: "h1", per: () => 3 }]);
    const t = s.facts(S, addDays(S, 79), { categoryOf: (p) => cat({ m1: "Dairy", m2: "Dairy", h1: "Household" })(p) }), r = salesReport(t, 30);
    expect(r.categories.map((c) => c.category)).toEqual(["Dairy", "Household"]); expect(r.categories.reduce((a, c) => a + c.shareBps!, 0)).toBeGreaterThanOrEqual(9999);
    expect(r.categories[0].growth.revenueBps!).toBeGreaterThan(0); expect(r.categories[1].growth.revenueBps).toBe(0);
  });
});

describe("ABC", () => {
  const rows = (v: number[]) => v.map((value, i) => ({ productId: "p" + i, value }));
  it("boundary: the product whose cumulative share crosses 80% is still A; exactly 80% before it makes the next one B", () => {
    expect(abcRank(rows([80, 15, 5]), DEFAULT_A4).map((x) => x.cls)).toEqual(["A", "B", "C"]);           // before = 0, 80, 95
    expect(abcRank(rows([50, 30, 10, 5, 5]), DEFAULT_A4).map((x) => x.cls)).toEqual(["A", "A", "B", "B", "C"]);
    expect(abcRank(rows([90, 6, 4]), DEFAULT_A4).map((x) => x.cls)).toEqual(["A", "B", "C"]);          // one dominant product is A alone
    expect(abcRank(rows([79, 16, 5]), DEFAULT_A4).map((x) => x.cls)).toEqual(["A", "A", "C"]);          // 79% before the 2nd -> A; 95% before the 3rd -> C
    expect(abcRank(rows([10, 10, 10, 10, 10, 10, 10, 10, 10, 10]), DEFAULT_A4).map((x) => x.cls)).toEqual(["A", "A", "A", "A", "A", "A", "A", "A", "B", "B"]);
  });
  it("custom thresholds; ties break by units then id so the ranking never depends on input order; no revenue gives no class", () => {
    expect(abcRank(rows([60, 30, 10]), { abcA: 5000, abcB: 9000 }).map((x) => x.cls)).toEqual(["A", "B", "C"]);
    const a = abcRank([{ productId: "z", value: 5 }, { productId: "a", value: 5 }, { productId: "m", value: 9 }], DEFAULT_A4), b = abcRank([{ productId: "m", value: 9 }, { productId: "a", value: 5 }, { productId: "z", value: 5 }], DEFAULT_A4);
    expect(a).toEqual(b); expect(a.map((x) => x.productId)).toEqual(["m", "a", "z"]);
    expect(abcRank(rows([0, 0]), DEFAULT_A4).every((x) => x.cls === null)).toBe(true);
    expect(abcRank(rows([100, 0]), DEFAULT_A4)[1].flags).toContain("NO_SALES_IN_PERIOD");
  });
  it("shares add up exactly and a short-history product is marked provisional", () => {
    const r = abcRank([{ productId: "a", value: 333 }, { productId: "b", value: 333 }, { productId: "c", value: 334, provisional: true }], DEFAULT_A4);
    expect(r.reduce((a, x) => a + x.value, 0)).toBe(1000); expect(r.find((x) => x.productId === "c")!.provisional).toBe(true);
  });
  it("the shop-level ABC from real revenue; profit-based ABC only for the owner and only where cost is recorded", () => {
    const s = new Shop(); catalogue(s, S, 100, [{ id: "a", per: () => 20 }, { id: "b", per: () => 4 }, { id: "c", per: () => 1 }]);
    const o = analyze(s.facts(S, addDays(S, 99))); expect(o.products.map((p) => [p.productId, p.abc!.cls])).toEqual([["a", "A"], ["b", "B"], ["c", "C"]]);
    expect(o.products.every((p) => p.abcByProfit === null)).toBe(true);                                      // no cost recorded: no profit class, not a guess
    const h = analyze(s.facts(S, addDays(S, 99), { viewer: "helper" })); expect(h.products.every((p) => p.abcByProfit === null)).toBe(true);
  });
});

describe("XYZ", () => {
  const run = (spec: (i: number) => number, days = 60, extra?: (s: Shop) => void) => {
    const s = new Shop(); catalogue(s, S, days, [{ id: "bg", per: () => 1 }]); extra?.(s);
    const s2 = new Shop(); catalogue(s2, S, days, [{ id: "bg", per: () => 1 }, { id: "a", per: spec }]); const t = s2.facts(S, addDays(S, days - 1));
    return xyz(t.products.get("a")!, t, makePeriod(t, 90), DEFAULT_A4);
  };
  it("stable demand is X, moderately variable Y, highly variable Z", () => {
    expect(run(() => 6)).toMatchObject({ cls: "X", cvBps: 0, basis: "daily" });
    expect(run((i) => (i % 2 ? 2 : 10))).toMatchObject({ cls: "Y", cvBps: 6667 });                       // mean 6, sd 4
    expect(run((i) => (i % 7 === 6 ? 30 : 1)).cls).toBe("Z");                                              // one big day a week
  });
  it("the boundaries are inclusive: cv exactly 50% is X, exactly 100% is Y", () => {
    expect(run((i) => (i % 2 ? 3 : 9)).cls).toBe("X");                                                    // mean 6 sd 3 -> exactly 5000
    expect(run((i) => (i % 2 ? 0 : 8)).cls).toBe("Y");                                                    // mean 4 sd 4 -> exactly 10000 (50% zero days: still daily)
  });
  it("too few observations is unknown, not a confident label", () => {
    expect(run(() => 6, 20)).toMatchObject({ cls: "unknown", reasons: ["INSUFFICIENT_OBSERVATIONS"], cvBps: null });
  });
  it("intermittent demand (mostly zero days) is judged on whole weeks, not on the zeros", () => {
    const r = run((i) => (i % 5 === 0 ? 4 : 0), 84);                                                     // 80% zero days: the daily cv would be about 200%
    expect(r.basis).toBe("weekly"); expect(r.cls).toBe("X"); expect(r.reasons).toContain("INTERMITTENT_WEEKLY_BASIS"); expect(r.zeroShare).toBeGreaterThan(0.7);
    expect(run((i) => (i % 5 === 0 ? 4 : 0), 40)).toMatchObject({ cls: "unknown", reasons: ["INTERMITTENT_TOO_FEW_WEEKS"] });
  });
  it("no demand at all cannot be classified", () => { expect(run(() => 0)).toMatchObject({ cls: "unknown", reasons: expect.arrayContaining(["NO_DEMAND_TO_MEASURE"]) }); });
  it("stockout days are not zero demand: a product that sells 6 a day whenever it is on the shelf is X", () => {
    const s = new Shop(); s.product("bg", S, { opening: 99999 }); s.product("a", S, { opening: 180 });
    for (let i = 0; i < 100; i++) { const d = addDays(S, i); s.sale(d, [{ id: "bg", qty: 1 }], { hour: 10 }); if (i === 50) s.stockIn("a", d, 180, undefined, 7); if (i < 30 || (i >= 50 && i < 80)) s.sale(d, [{ id: "a", qty: 6 }], { hour: 12 }); }
    const t = s.facts(S, addDays(S, 99)), r = xyz(t.products.get("a")!, t, makePeriod(t, 100), DEFAULT_A4);
    expect(t.products.get("a")!.kind.filter((k) => k === 2).length).toBeGreaterThanOrEqual(40);                // many stockout days...
    expect(r).toMatchObject({ cls: "X", cvBps: 0 });                                                      // ...none of which count against stability
  });
  it("segments combine ABC and XYZ into a stocking policy; unknown XYZ means collect more data", async () => {
    const { segmentOf, SEGMENT_POLICY } = await import("../src/classify");
    expect(SEGMENT_POLICY[segmentOf("A", "X")!]).toBe("AUTO_REPLENISH_TIGHT"); expect(SEGMENT_POLICY[segmentOf("C", "Z")!]).toBe("REVIEW_RANGE");
    expect(segmentOf("B", "unknown")).toBe("B?"); expect(SEGMENT_POLICY["B?"]).toBe("COLLECT_MORE_DATA"); expect(segmentOf(null, "X")).toBeNull();
  });
});
