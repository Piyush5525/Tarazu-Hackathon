import { describe, expect, it } from "vitest";
import { optimizeProduct } from "../src/optimize";
import { createForecastEngine } from "../src/a1-adapter";
import { cleanHistory } from "../src/history";
import { computePosition } from "../src/position";
import { addDays } from "../src/calendar";
import { ASOF, cfg, ctx, engine, engineMech, fast, hist, rng } from "./util";
import type { ProductInput } from "../src/types";

const plan = (p: ProductInput, c = ctx()) => optimizeProduct(p, c);

describe("history classification", () => {
  it("tells missing, closed, stockout, zero and sold days apart", () => {
    const h = cleanHistory([
      { date: "2024-11-25", units: 5 }, { date: "2024-11-26", units: 0 }, { date: "2024-11-27", closed: true },
      { date: "2024-11-28", units: 2, stockout: true }, /* 29th absent */ { date: "2024-11-30", units: null }, { date: "2024-12-01", units: -3 },
    ], ASOF);
    expect(h.status).toEqual(["sold", "zero_demand", "closed", "stockout", "missing", "missing", "missing"]);
    expect(h.counts).toMatchObject({ sold: 1, zero_demand: 1, closed: 1, stockout: 1, missing: 3, invalid: 1, observed: 2 });
    expect(h.demand[3]).toBeGreaterThanOrEqual(2); // stockout day lifted, never lowered
    expect(h.demand[1]).toBe(0);                    // a real zero stays zero
    expect(h.imputed[1]).toBe(false);
  });
  it("ignores records dated today or later and keeps dates consistent", () => {
    const h = cleanHistory([{ date: ASOF, units: 99 }, { date: "2024-12-01", units: 4 }], ASOF);
    expect(h.dates).toEqual(["2024-12-01"]); expect(h.lastDate).toBe("2024-12-01");
  });
});

describe("scenarios", () => {
  it("new shop with no history: no invented forecast", () => {
    const p = plan({ productId: "n", baseUnit: "pc", history: [], batches: [], onHandBase: 0 });
    expect(p.expectedDemand).toBeNull(); expect(p.recommendedQty).toBe(0); expect(p.stockStatus).toBe("unknown");
    expect(p.reasons.map((r) => r.code)).toContain("NO_HISTORY");
  });
  it("new shop with only the shop's own low-stock mark: labelled estimate", () => {
    const p = plan({ productId: "n", baseUnit: "pc", history: [], batches: [], onHandBase: 2, lowStockBase: 10, supplier: { packSizeBase: 6, packCostPaise: 3000 } });
    expect(p.safetyStockBasis).toBe("low_stock_mark_estimate"); expect(p.stockStatus).toBe("low");
    expect(p.recommendedQty).toBe(18); expect(p.estimatedCostPaise).toBe(3 * 3000);
    expect(p.warnings.map((w) => w.code)).toContain("NO_DEMAND_ESTIMATE");
  });
  it("fast mover: formula identities hold", () => {
    const p = plan(fast());
    expect(p.horizonDays).toBe(10); expect(p.horizonMethod).toBe("interpolated"); expect(p.modelHorizons).toEqual([7, 15]);
    expect(p.safetyStockBasis).toBe("forecast_error");
    expect(p.reorderPoint).toBe(p.leadTimeDemand! + p.safetyStock!);
    expect(p.targetInventory).toBe(Math.ceil(p.expectedDemand! - 1e-9) + p.safetyStock!);
    expect(p.recommendedQty % 12).toBe(0);
    expect(p.recommendedQty).toBeGreaterThanOrEqual(p.rawShortfall);
    expect(p.estimatedCostPaise).toBe(p.packs * 14400);
    expect(p.modelVersion).toContain("a2-1.0.0"); expect(p.explanation).toContain("Maggi");
  });
  it("slow mover falls back to statistics (model was not trained on intermittent items) and still buys sensibly", () => {
    const p = plan({ ...fast(), history: hist(100, (i) => (i % 3 === 0 ? 1 : 0)), onHandBase: 1 });
    expect(p.forecastMethod).toMatch(/^stat-/);
    expect(p.warnings.map((w) => w.code)).toContain("STATISTICAL_FALLBACK");
    expect(p.recommendedQty % 12).toBe(0); expect(p.recommendedQty).toBeLessThanOrEqual(24);
  });
  it("zero stock of a seller is urgent", () => {
    const p = plan(fast({ onHandBase: 0 }));
    expect(p.stockStatus).toBe("out_of_stock"); expect(p.priority).toBe("urgent"); expect(p.priorityScore).toBe(100);
    expect(p.recommendedQty).toBeGreaterThan(0); expect(p.daysOfStockRemaining).toBe(0);
  });
  it("zero demand: nothing to buy, stock is reported as not moving", () => {
    const p = plan({ productId: "z", baseUnit: "pc", category: "Groceries", history: hist(60, () => 0), batches: [], onHandBase: 10 });
    expect(p.expectedDemand).toBe(0); expect(p.stockStatus).toBe("no_demand"); expect(p.recommendedQty).toBe(0); expect(p.daysOfStockRemaining).toBeNull();
  });
  it("missing sales days are unknown, not zero", () => {
    const r = rng(3); const full = hist(60, () => 10 + Math.round(r() * 4));
    const holes = full.filter((_, i) => i % 5 !== 0 && i % 5 !== 2);   // 40% of days absent
    const a = plan({ ...fast(), category: undefined, history: full }), b = plan({ ...fast(), category: undefined, history: holes });
    expect(b.warnings.map((w) => w.code)).toContain("MISSING_DAYS");
    expect(Math.abs(b.dailyRate! - a.dailyRate!) / a.dailyRate!).toBeLessThan(0.15);
  });
  it("historic stockouts lift under-stated demand instead of learning it", () => {
    const base = hist(60, (i) => (i % 4 === 3 ? 2 : 12)), flagged = hist(60, (i) => (i % 4 === 3 ? { units: 2, stockout: true } : 12));
    const a = plan({ ...fast(), category: undefined, history: base }), b = plan({ ...fast(), category: undefined, history: flagged });
    expect(b.dailyRate!).toBeGreaterThan(a.dailyRate!);
    expect(b.warnings.map((w) => w.code)).toContain("STOCKOUT_CENSORED");
  });
  it("sudden demand increase raises the recommendation", () => {
    const calm = hist(60, () => 10), spike = hist(60, (i) => (i >= 53 ? 30 : 10));
    const a = plan({ ...fast(), category: undefined, history: calm, onHandBase: 30 }), b = plan({ ...fast(), category: undefined, history: spike, onHandBase: 30 });
    expect(b.dailyRate!).toBeGreaterThan(a.dailyRate! * 1.3); expect(b.recommendedQty).toBeGreaterThan(a.recommendedQty);
  });
  it("seasonal dip: the annual model follows last year's same period", () => {
    // one year of ~40/day, but 22/day in the 30 days after 2023-12-02 (last year's same period)
    const r = rng(11);
    const h = hist(400, (_i, d) => (d >= "2023-12-02" && d < "2024-01-01" ? 22 : 40) + Math.round(r() * 2));
    const p = plan({ ...fast(), history: h, supplier: { leadTimeDays: 23, leadTimeSdDays: 2, reviewDays: 7, packSizeBase: 1, packCostPaise: 100 } }, ctx({ engine: engineMech }));
    expect(p.forecastMethod).toBe("a1-v2-annual"); expect(p.horizonDays).toBe(30);
    expect(p.expectedDemand!).toBeLessThan(30 * 28); expect(p.expectedDemand!).toBeGreaterThan(30 * 20);
  });
  it("long supplier delay needs more cover and says how the horizon was derived", () => {
    const a = plan(fast()), b = plan(fast({ supplier: { leadTimeDays: 21, leadTimeSdDays: 4, reviewDays: 7, packSizeBase: 12, packCostPaise: 14400 } }));
    expect(b.horizonDays).toBe(28); expect(b.horizonMethod).toBe("interpolated"); expect(b.modelHorizons).toEqual([15, 30]);
    expect(b.reorderPoint!).toBeGreaterThan(a.reorderPoint! * 2); expect(b.recommendedQty).toBeGreaterThan(a.recommendedQty);
  });
  it("lead-time variability raises safety stock", () => {
    const calm = plan(fast({ supplier: { leadTimeDays: 5, leadTimeSdDays: 0, reviewDays: 7 } })), wild = plan(fast({ supplier: { leadTimeDays: 5, leadTimeSdDays: 4, reviewDays: 7 } }));
    expect(wild.safetyStock!).toBeGreaterThan(calm.safetyStock!);
    const hs = plan(fast({ supplier: { pastLeadTimesDays: [2, 9, 3, 12], reviewDays: 7 } }));
    expect(hs.leadTimeBasis).toBe("supplier_history"); expect(hs.leadTimeDays).toBeCloseTo(6.5);
  });
  it("assumed lead time is labelled", () => {
    const p = plan(fast({ supplier: { packSizeBase: 6 } }));
    expect(p.leadTimeBasis).toBe("assumed_default"); expect(p.warnings.map((w) => w.code)).toContain("LEAD_TIME_ASSUMED");
  });
});

describe("inventory position", () => {
  const base = () => fast({ onHandBase: 20 });
  it("confirmed incoming reduces the order; unconfirmed does not", () => {
    const none = plan(base());
    const conf = plan({ ...base(), incoming: [{ id: "po1", qty: 60, expectedDate: addDays(ASOF, 2), confirmed: true }] });
    const unconf = plan({ ...base(), incoming: [{ id: "po1", qty: 60, expectedDate: addDays(ASOF, 2), confirmed: false }] });
    expect(conf.confirmedIncoming).toBe(60); expect(conf.recommendedQty).toBeLessThan(none.recommendedQty);
    expect(none.recommendedQty - conf.recommendedQty).toBeGreaterThanOrEqual(48); expect(unconf.recommendedQty).toBe(none.recommendedQty);
    expect(unconf.warnings.map((w) => w.code)).toContain("INCOMING_UNCONFIRMED");
  });
  it("incoming that arrives after the next order chance does not count", () => {
    const none = plan(base());
    const late = plan({ ...base(), incoming: [{ id: "po1", qty: 500, expectedDate: addDays(ASOF, 25), confirmed: true }] });
    expect(late.confirmedIncoming).toBe(0); expect(late.position.incomingLate).toBe(500); expect(late.recommendedQty).toBe(none.recommendedQty);
    expect(late.reasons.map((r) => r.code)).toContain("INCOMING_TOO_LATE");
  });
  it("overdue incoming is not trusted; a day late is assumed to arrive today", () => {
    const o = plan({ ...base(), incoming: [{ id: "a", qty: 50, expectedDate: addDays(ASOF, -10), confirmed: true }, { id: "b", qty: 40, expectedDate: addDays(ASOF, -1), confirmed: true }] });
    expect(o.confirmedIncoming).toBe(40); expect(o.warnings.map((w) => w.code)).toEqual(expect.arrayContaining(["INCOMING_OVERDUE", "INCOMING_DELAYED"]));
  });
  it("expired, damaged and quarantined stock is never usable", () => {
    const p = plan({ ...fast(), onHandBase: undefined, batches: [
      { batchId: "a", qty: 30, expiryDate: addDays(ASOF, -1) }, { batchId: "b", qty: 20, status: "damaged" }, { batchId: "c", qty: 10, status: "quarantine" },
      { batchId: "d", qty: 5, status: "expired" }, { batchId: "e", qty: 40 } ] });
    expect(p.usableStock).toBe(40); expect(p.currentStock).toBe(105);
    expect(p.position).toMatchObject({ expiredQty: 35, heldQty: 30 }); expect(p.warnings.map((w) => w.code)).toContain("EXPIRED_STOCK");
    const gone = plan({ ...fast(), onHandBase: undefined, batches: [{ batchId: "a", qty: 30, expiryDate: addDays(ASOF, -1) }] });
    expect(gone.stockStatus).toBe("out_of_stock");
  });
  it("expiry date is the last day it can be sold", () => {
    expect(plan({ ...fast(), onHandBase: undefined, batches: [{ batchId: "a", qty: 30, expiryDate: ASOF }] }).usableStock).toBe(30);
  });
  it("multiple batches follow FEFO: only what can sell before each expiry counts", () => {
    const r = computePosition({ ...fast(), onHandBase: undefined, batches: [
      { batchId: "late", qty: 10 }, { batchId: "soon", qty: 100, expiryDate: addDays(ASOF, 3) } ] }, ASOF, 3, 10, 10, cfg());
    expect(r.pos.usable).toBe(110); expect(r.pos.sellable).toBe(10 + 40); expect(r.pos.expiryAtRisk).toBe(60);
  });
  it("expiry at risk is reported and not counted as cover", () => {
    const p = plan({ ...fast(), onHandBase: undefined, batches: [{ batchId: "soon", qty: 500, expiryDate: addDays(ASOF, 4) }] });
    expect(p.expiryAtRiskQty).toBeGreaterThan(300); expect(p.reasons.map((r) => r.code)).toContain("EXPIRY_RISK"); expect(p.recommendedQty).toBeGreaterThan(0);
  });
  it("reservations are subtracted exactly once, duplicates ignored", () => {
    const r = [{ id: "r1", qty: 20 }, { id: "r1", qty: 20 }, { id: "r2", qty: 5 }];
    const p = plan({ ...base(), reservations: r });
    expect(p.position.reserved).toBe(25); expect(p.inventoryPosition).toBe(20 - 25);
    expect(p.warnings.map((w) => w.code)).toContain("DUPLICATE_RESERVATION");
  });
  it("reservations already inside the forecast are not subtracted again", () => {
    const c = ctx({ config: cfg({ reservationsIncludedInForecast: true }) });
    const p = plan({ ...base(), reservations: [{ id: "r1", qty: 20 }] }, c);
    expect(p.position.reserved).toBe(20); expect(p.position.reservedInPosition).toBe(0); expect(p.inventoryPosition).toBe(20);
  });
  it("negative stock or a disputed count is shown as a conflict, never hidden or clamped silently", () => {
    const neg = plan({ ...base(), onHandBase: -5 });
    expect(neg.stockStatus).toBe("conflict"); expect(neg.recommendedQty).toBe(0); expect(neg.warnings.some((w) => w.code === "NEGATIVE_STOCK" && w.severity === "error")).toBe(true);
    expect(neg.priority).toBe("high"); expect(neg.explanation).toMatch(/in doubt/);
    const dis = plan({ ...base(), stockDisputed: true });
    expect(dis.stockStatus).toBe("conflict"); expect(dis.warnings.map((w) => w.code)).toContain("STOCK_DISPUTED");
  });
});

describe("purchase constraints", () => {
  it("rounds up to whole supplier packs", () => {
    const p = plan(fast({ onHandBase: 0, supplier: { leadTimeDays: 3, leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 50, packCostPaise: 1 } }));
    expect(p.recommendedQty % 50).toBe(0); expect(p.recommendedQty - p.rawShortfall).toBeLessThan(50);
  });
  it("honours the supplier minimum order", () => {
    const small = hist(60, () => 2);
    const p = plan({ productId: "m", baseUnit: "pc", history: small, batches: [], onHandBase: 6, supplier: { leadTimeDays: 2, leadTimeSdDays: 0, reviewDays: 3, packSizeBase: 10, moqBase: 95, packCostPaise: 700 } });
    expect(p.recommendedQty).toBeGreaterThan(0); expect(p.recommendedQty).toBe(100); expect(p.moqBase).toBe(100);
  });
  it("shelf life limits the amount so it sells before expiry", () => {
    const free = plan(fast({ onHandBase: 0 })), perish = plan(fast({ onHandBase: 0, shelfLifeDays: 5 }));
    expect(perish.recommendedQty).toBeLessThan(free.recommendedQty);
    expect(perish.recommendedQty).toBeLessThanOrEqual(Math.floor(perish.dailyRate! * 5 * 0.8));
    expect(perish.reasons.map((r) => r.code)).toContain("CAPPED_BY_SHELF_LIFE");
  });
  it("storage space limits the amount", () => {
    const p = plan(fast({ onHandBase: 10, maxStorageBase: 60 }));
    expect(p.recommendedQty).toBeLessThanOrEqual(50); expect(p.recommendedQty % 12).toBe(0); expect(p.reasons.map((r) => r.code)).toContain("CAPPED_BY_STORAGE");
  });
  it("an order smaller than the minimum is blocked, not bumped past the ceiling", () => {
    const p = plan(fast({ onHandBase: 0, maxStorageBase: 20, supplier: { leadTimeDays: 3, reviewDays: 7, packSizeBase: 12, moqBase: 48, packCostPaise: 100 } }));
    expect(p.recommendedQty).toBe(0); expect(p.reasons.map((r) => r.code)).toContain("MOQ_BLOCKED");
  });
  it("missing price: cost unknown, quantity still given", () => {
    const p = plan(fast({ onHandBase: 0, supplier: { leadTimeDays: 3, reviewDays: 7, packSizeBase: 12 } }));
    expect(p.recommendedQty).toBeGreaterThan(0); expect(p.estimatedCostPaise).toBeNull(); expect(p.warnings.map((w) => w.code)).toContain("COST_UNKNOWN");
  });
  it("missing price history still forecasts with a labelled flat price", () => {
    const p = plan(fast());
    expect(p.forecastMethod).toMatch(/^a1-v2/); expect(p.warnings.map((w) => w.code)).toContain("PRICE_HISTORY_MISSING");
  });
  it("reorder trigger: plenty of stock means no order", () => {
    const p = plan(fast({ onHandBase: 2000 }));
    expect(p.recommendedQty).toBe(0); expect(["ok", "overstock"]).toContain(p.stockStatus); expect(p.priority === "none" || p.priority === "low").toBe(true);
  });
  it("overstock is detected with an excess figure", () => {
    const p = plan(fast({ onHandBase: 5000 }));
    expect(p.stockStatus).toBe("overstock"); expect(p.excessQty).toBeGreaterThan(3000); expect(p.explanation).toMatch(/Do not buy/);
  });
});

describe("invalid input never produces a negative, fractional or NaN recommendation", () => {
  it("garbage numbers", () => {
    const p = plan({ ...fast(), onHandBase: Number.NaN, supplier: { leadTimeDays: -2, packSizeBase: 0, moqBase: -4, packCostPaise: 1.5, reviewDays: Infinity }, history: [...fast().history, { date: "nope", units: 3 }, { date: "2024-11-01", units: Number.POSITIVE_INFINITY }] as never });
    for (const v of [p.recommendedQty, p.packs, p.packSize]) { expect(Number.isInteger(v)).toBe(true); expect(v).toBeGreaterThanOrEqual(0); }
    expect(p.estimatedCostPaise).toBeNull(); expect(p.warnings.map((w) => w.code)).toContain("INVALID_INPUT");
  });
  it("a bad as-of date is refused", () => { expect(() => plan(fast(), ctx({ asOf: "2024-13-40" }))).toThrow(); });
});

describe("model bundle unavailable / invalid", () => {
  it("falls back to statistics with a clear status", () => {
    const off = createForecastEngine({});
    expect(off.status.v2).toBe("unavailable");
    const p = plan(fast(), ctx({ engine: off }));
    expect(p.forecastMethod).toMatch(/^stat-/); expect(p.recommendedQty).toBeGreaterThan(-1); expect(p.warnings.map((w) => w.code)).toContain("STATISTICAL_FALLBACK");
  });
  it("a corrupt bundle is rejected before use, including a cyclic tree that would never end", () => {
    const real = JSON.parse(JSON.stringify((engine as unknown as never) && require("../../A1_Demand_Forecasting/V2/extracted/bundle.json")));
    real.models.short_7.trees[0][1] = [0, 1, 0, 0];   // children point back
    const e = createForecastEngine({ v2: { bundle: real, predict: () => { throw new Error("must not be called"); } } });
    expect(e.status.v2).toBe("unavailable"); expect(e.status.reason).toMatch(/node/);
    expect(plan(fast(), ctx({ engine: e })).forecastMethod).toMatch(/^stat-/);
    for (const junk of [null, 5, {}, { models: {} }, "x"]) expect(createForecastEngine({ v2: { bundle: junk, predict: () => 1 } }).status.v2).toBe("unavailable");
  });
  it("an unsupported or missing category uses statistics", () => {
    expect(plan(fast({ category: "Electronics" })).forecastMethod).toMatch(/^stat-/);
    expect(plan(fast({ category: undefined })).forecastMethod).toMatch(/^stat-/);
    expect(plan(fast({ category: " personal care ", history: fast({}, 120, 11).history })).forecastMethod).toMatch(/^a1-v2/);
    // a Groceries-sized seller labelled Personal Care is outside what that category model learned: it must not be trusted
    expect(plan(fast({ category: "Personal Care" })).forecastMethod).toMatch(/^stat-/);
  });
  it("a g/ml product without a stated pack-unit does not feed grams to a model trained on counts", () => {
    const p = plan(fast({ baseUnit: "g" })); expect(p.forecastMethod).toMatch(/^stat-/);
    expect(plan(fast({ baseUnit: "g", mlUnitBase: 1 })).forecastMethod).toMatch(/^a1-v2/);
  });
});

describe("horizon handling is explicit", () => {
  const eng = engineMech;
  const f = (h: number, n = 120, c = "Groceries") => { const clean = cleanHistory(fast({}, n).history, ASOF); return eng.forecast({ asOf: ASOF, horizonDays: h, clean, category: c, mlUnitBase: 1 }); };
  it("trained horizons are exact", () => { for (const h of [7, 15, 30]) { const r = f(h); expect(r.horizonMethod).toBe("exact"); expect(r.modelHorizons).toEqual([h]); } });
  it("others are interpolated, scaled or extrapolated and say so", () => {
    expect(f(22).horizonMethod).toBe("interpolated"); expect(f(22).modelHorizons).toEqual([15, 30]);
    expect(f(3).horizonMethod).toBe("scaled_from_7d"); expect(f(3).expected!).toBeCloseTo(f(7).expected! * 3 / 7);
    const e = f(45); expect(e.horizonMethod).toBe("extrapolated_from_30d"); expect(e.warnings.map((w) => w.code)).toContain("HORIZON_BEYOND_TESTED");
    const mid = f(11); expect(mid.expected!).toBeGreaterThan(f(7).expected!); expect(mid.expected!).toBeLessThan(f(15).expected!);
  });
  it("demand is monotone in the horizon", () => { let prev = 0; for (const h of [1, 3, 7, 10, 15, 20, 30, 40]) { const v = f(h).expected!; expect(v).toBeGreaterThanOrEqual(prev); prev = v; } });
  it("short history uses the short model, 400 days the annual one", () => { expect(f(7, 100).method).toBe("a1-v2-short"); expect(f(7, 400).method).toBe("a1-v2-annual"); expect(f(7, 60).method).toMatch(/^stat/); expect(f(7, 3).method).toBe("none"); });
  it("closed days inside the window reduce expected demand", () => {
    const clean = cleanHistory(fast({}, 120).history, ASOF);
    const a = eng.forecast({ asOf: ASOF, horizonDays: 7, clean, category: "Groceries", mlUnitBase: 1 });
    const b = eng.forecast({ asOf: ASOF, horizonDays: 7, clean, category: "Groceries", mlUnitBase: 1, futureClosedDates: [addDays(ASOF, 2), addDays(ASOF, 3)] });
    expect(b.expected!).toBeCloseTo(a.expected! * 5 / 7);
  });
});
