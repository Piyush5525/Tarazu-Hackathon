import { describe, expect, it } from "vitest";
import type { ProductPlan } from "../../A2_Inventory_Optimization/src/types";
import { analyzeProduct } from "../../A3_Expiry_Risk/src/risk";
import { analyze } from "../src/analyze";
import { DEFAULT_A4 } from "../src/config";
import { fsnAll } from "../src/classify";
import { inventoryMetrics, profitMetrics } from "../src/metrics";
import { makePeriod } from "../src/period";
import { recommendOne, type RecInput } from "../src/recommend";
import { redactAnalysis } from "../src/redact";
import { growingCategories, mightExpireUnsold, purchaseLess, runningOut, salesGrowth, topSellers } from "../src/tara";
import { batch, constEngine, product as a3product } from "../../A3_Expiry_Risk/tests/util";
import { Shop, addDays, cat, catalogue } from "./util";

const S = "2025-01-01", END = addDays(S, 99);
const peers = (n = 8) => Array.from({ length: n }, (_, k) => ({ id: "p" + k, per: () => 2 + k }));
function fsnShop() {
  const s = new Shop();
  s.product("oos", S, { opening: 100 }); s.product("scarce", S, { opening: 40 }); s.product("dead", S, { opening: 80 });
  catalogue(s, S, 100, [...peers(), { id: "newbie", per: () => 3, from: 90, open: 100 }]);
  for (let i = 0; i < 100; i++) { const d = addDays(S, i); if (i === 40 || i === 80) s.stockIn("oos", d, 100, undefined, 7); if (i < 10 || (i >= 40 && i < 50) || (i >= 80 && i < 90)) s.sale(d, [{ id: "oos", qty: 10 }], { hour: 12 }); if (i < 5) s.sale(d, [{ id: "scarce", qty: 8 }], { hour: 12 }); }
  return s;
}

describe("FSN", () => {
  const t = fsnShop().facts(S, END), f = fsnAll(t, makePeriod(t, 90), DEFAULT_A4);
  it("fast, slow and non-moving", () => {
    expect(f.get("p7")!.cls).toBe("F"); expect(f.get("p6")!.cls).toBe("F");                    // the 75th-percentile boundary is inclusive
    expect(f.get("p5")!.cls).toBe("S"); expect(f.get("p0")!.cls).toBe("S");
    expect(f.get("dead")).toMatchObject({ cls: "N", reasons: ["NO_SALE_WHILE_IN_STOCK"] }); expect(f.get("dead")!.inStockDaysSinceLastSale).toBeGreaterThanOrEqual(45);
  });
  it("a product that was off the shelf most of the time is judged by its sales per in-stock day, not by the calendar", () => {
    const o = f.get("oos")!; expect(o.inStockDays).toBeLessThan(35); expect(o.velocityPerInStockDay!).toBeGreaterThanOrEqual(10); expect(o.velocityPerInStockDay!).toBeLessThan(12);   // 10 a day, a little more because it sold out part-way through three of the days
    expect(o.cls).toBe("F");
    expect(f.get("scarce")).toMatchObject({ cls: "unknown", reasons: ["INSUFFICIENT_AVAILABILITY"] });        // in stock only ~5 days: no verdict, certainly not slow
  });
  it("a newly introduced product is new, never dead stock", () => { expect(f.get("newbie")).toMatchObject({ cls: "new", reasons: ["NEW_PRODUCT_TOO_SHORT_HISTORY"] }); });
  it("too few comparable products gives unknown, with the velocity still reported", () => {
    const s = new Shop(); catalogue(s, S, 60, [{ id: "a", per: () => 3 }, { id: "b", per: () => 5 }]); const tt = s.facts(S, addDays(S, 59)), r = fsnAll(tt, makePeriod(tt, 60), DEFAULT_A4);
    expect(r.get("a")).toMatchObject({ cls: "unknown", reasons: ["FEW_COMPARABLE_PRODUCTS"], velocityPerInStockDay: 3 });
  });
  it("peer groups do not mix units: grams and pieces are ranked apart", () => {
    const s = new Shop(); catalogue(s, S, 60, peers(6)); s.product("g", S, { opening: 99999, baseUnit: "g", unitLabel: "g" });
    for (let i = 0; i < 60; i++) s.sale(addDays(S, i), [{ id: "g", qty: 500 }]);
    const tt = s.facts(S, addDays(S, 59)), r = fsnAll(tt, makePeriod(tt, 60), DEFAULT_A4); expect(r.get("g")!.cls).toBe("unknown"); expect(r.get("p5")!.cls).not.toBe("unknown");
  });
  it("deterministic: the same facts give the same classes in any product order", () => { const again = fsnAll(t, makePeriod(t, 90), DEFAULT_A4); expect([...again]).toEqual([...f]); });
});

describe("inventory and profit metrics", () => {
  const sh = () => { const s = new Shop(); s.product("a", S, { opening: 1000 }); s.product("z", S, { opening: 0 }); s.stockIn("a", addDays(S, 10), 300, 60000, 7); s.product("c", S, { opening: 0 }); s.stockIn("c", S, 600, 120000, 9); s.product("zero", S, { opening: 0 });
    for (let i = 0; i < 30; i++) { const d = addDays(S, i); s.sale(d, [{ id: "a", qty: 10 }], { hour: 11 }); s.sale(d, [{ id: "c", qty: 20 }], { hour: 12 }); } return s; };
  const t = sh().facts(S, addDays(S, 29)), p = makePeriod(t, 30);
  const inv = (id: string) => inventoryMetrics(t.products.get(id)!, t, p, DEFAULT_A4);
  it("days remaining, sell-through, turnover, excess, understock, risk", () => {
    const a = inv("a"); expect(a.closingStock).toBe(1000); expect(a.avgStockBasis).toBe("daily_endpoint_average"); expect(a.recentVelocityPerInStockDay).toBe(10); expect(a.daysOfInventoryRemaining).toBe(100);
    expect(a.sellThroughBps).toBe(Math.round((300 * 10000) / 1300)); expect(a.turnoverUnits).toBeCloseTo(0.3, 1);
    expect(a.excess).toEqual({ units: 1000 - 450, basis: "cover_days" }); expect(a.understock.flag).toBe(false); expect(a.stockoutRisk).toBe("low");
    const c = inv("c"); expect(c.closingStock).toBe(0); expect(c.daysOfInventoryRemaining).toBe(0); expect(c.stockoutRisk).toBe("high"); expect(c.understock.flag).toBe(true);
  });
  it("zero denominators are null, not NaN or Infinity", () => {
    const z = inv("zero"); expect(z.turnoverUnits).toBeNull(); expect(z.sellThroughBps).toBeNull(); expect(z.recentVelocityPerInStockDay).toBeNull();
    for (const v of Object.values(z)) if (typeof v === "number") expect(Number.isFinite(v)).toBe(true);
    expect(JSON.stringify(z)).not.toMatch(/NaN|Infinity/);
  });
  it("profit only from recorded costs: fully costed product reconciles exactly", () => {
    const c = profitMetrics(t.products.get("c")!, t, p, DEFAULT_A4, inv("c"));
    expect([c.grossProfitPaise, c.cogsPaise, c.grossMarginBps, c.costCoverageBps, c.reliable]).toEqual([480000, 120000, 8000, 10000, true]);
    expect(c.gmroiX100!).toBeGreaterThan(700); expect(c.gmroiX100!).toBeLessThan(950); expect(c.avgInventoryCostPaise!).toBeGreaterThan(0); expect(c.turnoverCost!).toBeGreaterThan(1.5);
  });
  it("partly costed stock is reported with its low coverage and is not reliable; no cost at all gives no profit", () => {
    const a = profitMetrics(t.products.get("a")!, t, p, DEFAULT_A4, inv("a")); expect(a.reliable).toBe(false); expect(a.costCoverageBps!).toBeLessThan(5000); expect(a.reasons).toContain("COST_COVERAGE_BELOW_THRESHOLD"); expect(a.gmroiX100).toBeNull();
    const s = new Shop(); catalogue(s, S, 40, [{ id: "n", per: () => 4 }]); const tt = s.facts(S, addDays(S, 39)), pp = makePeriod(tt, 30), n = profitMetrics(tt.products.get("n")!, tt, pp, DEFAULT_A4, inventoryMetrics(tt.products.get("n")!, tt, pp, DEFAULT_A4));
    expect([n.grossProfitPaise, n.grossMarginBps, n.gmroiX100, n.reliable]).toEqual([null, null, null, false]); expect(n.reasons).toContain("NO_HISTORICAL_COST_RECORDED");
  });
  it("today's price is never used to rewrite history: raising the master cost afterwards changes no past profit", () => {
    const s = sh(); const before = profitMetrics(s.facts(S, addDays(S, 29)).products.get("c")!, s.facts(S, addDays(S, 29)), p, DEFAULT_A4, inv("c"));
    s.core.create({ k: "PRODUCT_SAVED", productId: "c", name: "c", aliases: [], baseUnit: "pc", unitLabel: "p", ratePaise: 1000, rateBase: 1, lowStockBase: 0, costPaise: 999_999 }, { at: Date.UTC(2025, 1, 5) });
    const t2 = s.facts(S, addDays(S, 29)), after = profitMetrics(t2.products.get("c")!, t2, p, DEFAULT_A4, inv("c")); expect(after.grossProfitPaise).toBe(before.grossProfitPaise);
  });
  it("a helper table has no profit at all", () => {
    const h = sh(); const th = h.facts(S, addDays(S, 29), { viewer: "helper" }), r = profitMetrics(th.products.get("c")!, th, p, DEFAULT_A4, inv("c")); expect(r).toMatchObject({ grossProfitPaise: null, grossMarginBps: null, gmroiX100: null, reasons: ["OWNER_ONLY"] });
  });
  it("expiry-adjusted usable inventory comes from A3, and is unavailable (not zero) without it", () => {
    const rep = analyzeProduct(a3product([batch("2025-01-30", "e", 40, 0), batch("2025-01-30", "ok", 100, 20)], { productId: "a" }), { asOf: "2025-01-30", engine: constEngine(4) });
    const withA3 = inventoryMetrics(t.products.get("a")!, t, p, DEFAULT_A4, null, rep); expect(withA3.expiryAdjusted).toMatchObject({ source: "a3_report", physicalUnits: 140, usableUnits: rep.usable.expectedUsable });
    expect(inv("a").expiryAdjusted).toMatchObject({ source: "unavailable", usableUnits: null });
  });
});

const base = (o: Partial<RecInput> = {}): RecInput => ({
  productId: "x", abc: null, xyz: { cls: "X", cvBps: 1000, basis: "daily", observations: 60, zeroShare: 0, reasons: [] },
  fsn: { cls: "F", reasons: [], velocityPerInStockDay: 20, inStockDays: 90, listedDays: 90, inStockDaysSinceLastSale: 0, peerRank: 0.9, peers: 8, peerGroup: "g", turnoverUnits: 3, avgStockUnits: 100 },
  inv: { closingStock: 50, avgStockUnits: 100, avgStockBasis: "daily_endpoint_average", recentVelocityPerInStockDay: 20, turnoverUnits: 3, turnoverAnnualizedUnits: 12, daysOfInventoryRemaining: 2.5, daysBasis: "recent_velocity", sellThroughBps: 5000,
    excess: { units: 0, basis: "cover_days" }, understock: { flag: true, shortfallUnits: 60, basis: "cover_days" }, stockoutRisk: "high", stockoutBasis: "cover_days", expiryAdjusted: { usableUnits: null, likelyToExpireUnsold: null, physicalUnits: null, source: "unavailable", confidence: null } },
  profit: { grossProfitPaise: null, grossMarginBps: null, cogsPaise: null, costedRevenuePaise: 0, costCoverageBps: null, reliable: false, reasons: [], avgInventoryCostPaise: null, gmroiX100: null, turnoverCost: null }, flags: [], ...o });
const plan = (o: Partial<ProductPlan> = {}) => ({ productId: "x", leadTimeDays: 3, leadTimeDemand: 60, reorderPoint: 150, recommendedQty: 120, stockoutRisk: "high", priority: "high", warnings: [], forecastMethod: "a1-v2-short", usableStock: 50, confirmedIncoming: 0, excessQty: 0, daysOfStockRemaining: 2.5, ...o }) as unknown as ProductPlan;
const withA3 = (batches: ReturnType<typeof batch>[], rate = 20) => analyzeProduct(a3product(batches, { productId: "x" }), { asOf: "2025-01-30", engine: constEngine(rate) });

describe("recommendations", () => {
  const cfg = DEFAULT_A4, rec = (x: RecInput, v: "owner" | "helper" = "owner") => recommendOne(x, cfg, v), codes = (r: ReturnType<typeof rec>) => r.actions.map((a) => a.code);
  it("fast mover running out of fresh stock: reorder urgently, with the numbers behind it", () => {
    const r = rec(base({ plan: plan() })); expect(r.primary).toBe("REORDER_URGENTLY"); expect(r.actions[0].support).toMatchObject({ closingStock: 50, a2RecommendedQty: 120, leadTimeDays: 3 }); expect(r.autoApply).toBe(false);
  });
  it("CONFLICT: fast seller with plenty of usable stock that is nearing expiry -> sell the earlier batches first, do NOT buy more", () => {
    const a3 = withA3([batch("2025-01-30", "old", 120, 3), batch("2025-01-30", "new", 80, 25)]);     // 3 days at 20/day = 60 of the old batch will expire unsold
    expect(a3.estimated.atRiskQty).toBeGreaterThan(0); expect(a3.usable.expectedUsable).toBeGreaterThanOrEqual(60);
    const x = base({ plan: plan(), a3, inv: { ...base().inv, expiryAdjusted: { usableUnits: a3.usable.expectedUsable, likelyToExpireUnsold: a3.usable.likelyToExpireUnsold, physicalUnits: 200, source: "a3_report", confidence: "normal" } } });
    const r = rec(x); expect(codes(r)).toContain("PRIORITISE_EARLIER_EXPIRING_BATCHES"); expect(codes(r)).toContain("REVIEW_EXPIRY_LOSS"); expect(codes(r)).not.toContain("REORDER_URGENTLY");
    expect(r.suppressed).toEqual(expect.arrayContaining([expect.objectContaining({ code: "REORDER_URGENTLY", by: "EXPIRY_ADJUSTED_STOCK" })])); expect(r.primary).toBe("PRIORITISE_EARLIER_EXPIRING_BATCHES");
  });
  it("...but if the sellable stock does NOT cover demand until delivery, the reorder stands next to the expiry action", () => {
    const a3 = withA3([batch("2025-01-30", "old", 40, 1), batch("2025-01-30", "new", 10, 25)]);       // little of it will actually be sellable
    const x = base({ plan: plan({ leadTimeDemand: 200 }), a3, inv: { ...base().inv, expiryAdjusted: { usableUnits: a3.usable.expectedUsable, likelyToExpireUnsold: a3.usable.likelyToExpireUnsold, physicalUnits: 50, source: "a3_report", confidence: "normal" } } });
    const r = rec(x); expect(codes(r)).toEqual(expect.arrayContaining(["REORDER_URGENTLY", "REVIEW_EXPIRY_LOSS"])); expect(r.suppressed.find((s) => s.code === "REORDER_URGENTLY")).toBeUndefined(); expect(r.primary).toBe("REORDER_URGENTLY");
  });
  it("INCREASE_STOCK for a fast mover is held back while stock on hand is expected to expire unsold", () => {
    const a3 = withA3([batch("2025-01-30", "old", 120, 3)]);
    const r = rec(base({ plan: plan({ stockoutRisk: "low" }), a3, inv: { ...base().inv, stockoutRisk: "low", daysOfInventoryRemaining: 9, closingStock: 120 } }));
    expect(codes(r)).not.toContain("INCREASE_STOCK"); expect(r.suppressed).toEqual(expect.arrayContaining([expect.objectContaining({ code: "INCREASE_STOCK", by: "EXPIRY_AT_RISK" })]));
  });
  it("fast mover, short stock, no expiry issue -> increase stock; healthy -> maintain", () => {
    const r = rec(base({ inv: { ...base().inv, stockoutRisk: "low", daysOfInventoryRemaining: 6, closingStock: 120 } })); expect(r.primary).toBe("INCREASE_STOCK");
    const ok = rec(base({ inv: { ...base().inv, stockoutRisk: "low", understock: { flag: false, shortfallUnits: 0, basis: "cover_days" }, daysOfInventoryRemaining: 30 } })); expect(ok.primary).toBe("MAINTAIN_STOCK");
  });
  it("slow mover with excess -> reduce; non-moving with stock -> review dead stock; fast mover with excess is not told to cut", () => {
    const slow = rec(base({ fsn: { ...base().fsn, cls: "S" }, inv: { ...base().inv, stockoutRisk: "low", understock: { flag: false, shortfallUnits: 0, basis: "cover_days" }, daysOfInventoryRemaining: 90, excess: { units: 300, basis: "cover_days" }, closingStock: 400 } })); expect(slow.primary).toBe("REDUCE_STOCK");
    const dead = rec(base({ fsn: { ...base().fsn, cls: "N", reasons: ["NO_SALE_WHILE_IN_STOCK"], inStockDaysSinceLastSale: 80 }, inv: { ...base().inv, stockoutRisk: "none", understock: { flag: false, shortfallUnits: 0, basis: "cover_days" }, recentVelocityPerInStockDay: 0, daysOfInventoryRemaining: null, closingStock: 80, excess: { units: 80, basis: "cover_days" } } })); expect(dead.primary).toBe("REVIEW_DEAD_STOCK");
    const fast = rec(base({ inv: { ...base().inv, stockoutRisk: "low", understock: { flag: false, shortfallUnits: 0, basis: "cover_days" }, daysOfInventoryRemaining: 40, excess: { units: 200, basis: "cover_days" } } })); expect(codes(fast)).not.toContain("REDUCE_STOCK"); expect(fast.suppressed[0]).toMatchObject({ code: "REDUCE_STOCK", by: "FAST_MOVER" });
  });
  it("a new or unavailable product gets 'insufficient history', not stock advice; an urgent A2 order still passes", () => {
    const n = rec(base({ fsn: { ...base().fsn, cls: "new", reasons: ["NEW_PRODUCT_TOO_SHORT_HISTORY"] } })); expect(n.primary).toBe("INSUFFICIENT_HISTORY"); expect(n.suppressed.map((s) => s.code)).toEqual(expect.arrayContaining(["INCREASE_STOCK", "REDUCE_STOCK", "REVIEW_DEAD_STOCK"]));
    const u = rec(base({ fsn: { ...base().fsn, cls: "new", reasons: ["NEW_PRODUCT_TOO_SHORT_HISTORY"] }, plan: plan({ priority: "urgent" }) })); expect(codes(u)).toContain("REORDER_URGENTLY");
    expect(rec(base({ fsn: { ...base().fsn, cls: "unknown", reasons: ["FEW_COMPARABLE_PRODUCTS"] }, inv: { ...base().inv, stockoutRisk: "low", understock: { flag: false, shortfallUnits: 0, basis: "cover_days" } } })).primary).toBe("INSUFFICIENT_HISTORY");
  });
  it("supplier lead time is only reviewed when an observed lead time is supplied", () => {
    const x = base({ plan: plan({ stockoutRisk: "low" }), inv: { ...base().inv, stockoutRisk: "low", daysOfInventoryRemaining: 9, understock: { flag: false, shortfallUnits: 0, basis: "cover_days" } } });
    expect(codes(rec(x))).not.toContain("REVIEW_SUPPLIER_LEAD_TIME"); expect(codes(rec({ ...x, observedLeadTimeDays: 6 }))).toContain("REVIEW_SUPPLIER_LEAD_TIME"); expect(codes(rec({ ...x, observedLeadTimeDays: 4 }))).not.toContain("REVIEW_SUPPLIER_LEAD_TIME");
  });
  it("low margin is an owner-only action and needs reliable cost", () => {
    const x = base({ inv: { ...base().inv, stockoutRisk: "low", understock: { flag: false, shortfallUnits: 0, basis: "cover_days" }, daysOfInventoryRemaining: 30 }, profit: { ...base().profit, grossMarginBps: 500, reliable: true, costCoverageBps: 10000 } });
    expect(codes(rec(x, "owner"))).toContain("REVIEW_LOW_MARGIN"); expect(codes(rec(x, "helper"))).not.toContain("REVIEW_LOW_MARGIN");
    expect(codes(rec({ ...x, profit: { ...x.profit, reliable: false } }))).not.toContain("REVIEW_LOW_MARGIN");
  });
  it("every action carries reason codes, support data, confidence and is advice only", () => {
    const r = rec(base({ plan: plan() })); for (const a of r.actions) { expect(a.reasons.length).toBeGreaterThan(0); expect(a.reasons.every((c) => /^[A-Z0-9_]+$/.test(c))).toBe(true); expect(Object.keys(a.support).length).toBeGreaterThan(0); }
    expect(r.autoApply).toBe(false); expect(["normal", "low"]).toContain(r.confidence);
    expect(rec(base({ plan: plan({ forecastMethod: "none" }) })).warnings).toContain("NO_FORECAST");
  });
});

describe("permissions, Tara, whole-shop run", () => {
  const shop = () => { const s = new Shop(); s.product("bg", S, { opening: 0 }); s.stockIn("bg", S, 5000, 400000, 9);
    catalogue(s, S, 100, [...peers(), { id: "slow", per: (i) => (i % 9 === 0 ? 1 : 0), open: 900 }, { id: "up", per: (i) => 3 + Math.floor(i / 6), open: 99999 }]);
    for (let i = 0; i < 100; i++) s.sale(addDays(S, i), [{ id: "bg", qty: 2 }], { hour: 10 });
    return s; };
  const owner = () => analyze(shop().facts(S, END, { categoryOf: cat({ up: "Dairy", p0: "Dairy" }) })), helper = () => analyze(shop().facts(S, END, { viewer: "helper", categoryOf: cat({ up: "Dairy", p0: "Dairy" }) }));
  it("the owner sees profit; the helper result holds no cost, profit or margin anywhere", () => {
    const o = owner(), h = helper(); expect(o.products.find((p) => p.productId === "bg")!.profit.grossProfitPaise).not.toBeNull();
    const j = JSON.stringify(h); expect(j).not.toMatch(/"(grossProfitPaise|grossMarginBps|cogsPaise|avgInventoryCostPaise)":-?\d/); expect(h.totals.grossProfitPaise).toBeNull(); expect(h.products.every((p) => p.profit.reasons[0] === "OWNER_ONLY")).toBe(true);
    const red = redactAnalysis(o); expect(JSON.stringify(red)).not.toMatch(/"(grossProfitPaise|grossMarginBps|cogsPaise)":-?\d/); expect(red.products.every((p) => p.recommendation.actions.every((a) => !a.ownerOnly))).toBe(true);
  });
  it("helper recommendations never include an owner-only action even if the product has a low margin", () => { expect(helper().products.every((p) => !p.recommendation.actions.some((a) => a.code === "REVIEW_LOW_MARGIN"))).toBe(true); });
  it("Tara answers: read-only codes and numbers; helper answers say what is withheld", () => {
    const o = owner(), h = helper(), v = { role: "owner" as const }, hv = { role: "helper" as const };
    const top = topSellers(o, v, "last_30_days", 3); expect(top).toMatchObject({ answerCode: "TOP_SELLERS", readOnly: true }); expect(top.items).toHaveLength(3); expect(top.items[0]).toHaveProperty("netRevenuePaise");
    expect(salesGrowth(o, v).answerCode).toMatch(/SALES_GROWTH/); expect(growingCategories(o, v).answerCode).toBe("GROWING_CATEGORIES"); expect(growingCategories(o, v).items.map((x) => x.category)).toContain("Dairy");
    for (const f of [() => purchaseLess(o, v), () => runningOut(o, v), () => mightExpireUnsold(o, v)]) expect(f().readOnly).toBe(true);
    expect(purchaseLess(o, v).items.map((x) => x.productId)).toContain("slow");
    expect(topSellers(h, hv).withheld).toEqual(["costs", "profit", "margins"]); expect(JSON.stringify([topSellers(h, hv), runningOut(h, hv), purchaseLess(h, hv)])).not.toMatch(/profit"?:\s*-?\d|margin"?:\s*-?\d|cogs/i);
    expect(topSellers(o, v, "last_5_days").answerCode).toBe("PERIOD_NOT_COMPUTED");
  });
  it("every classification and recommendation is a machine code for translation", () => {
    for (const p of owner().products) { expect(p.recommendation.primary).toMatch(/^[A-Z_]+$/); expect(p.fsn.cls).toMatch(/^(F|S|N|new|unknown)$/); expect(p.xyz.cls).toMatch(/^(X|Y|Z|unknown)$/); }
  });
  it("derived totals reconcile with the source records", () => {
    const s = shop(), t = s.facts(S, END), a = analyze(t), r = a.reports.last_90_days;
    expect(r.totals.netRevenuePaise).toBe(r.products.reduce((x, p) => x + p.observed.netRevenuePaise, 0)); expect(r.categories.reduce((x, c) => x + c.netRevenuePaise, 0)).toBe(r.totals.netRevenuePaise);
    let truth = 0; const lo = t.dates.length - 90; for (const e of s.book.events) if (e.data.k === "SALE" && !s.book.reversedBy.has(e.id)) { const day = Math.floor((e.at + 330 * 60000) / 86400000) - Math.floor(Date.parse(S) / 86400000); if (day >= lo && day <= t.dates.length - 1) truth += e.data.totalPaise; }
    expect(r.totals.netRevenuePaise).toBe(truth);
    expect(a.totals.abc.A! + (a.totals.abc.B ?? 0) + (a.totals.abc.C ?? 0)).toBe(a.products.length);
  });
  it("deterministic: identical input, identical output", () => { expect(owner()).toEqual(owner()); });
});
