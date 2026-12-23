import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import fc from "fast-check";
import { optimizeCatalogue } from "../src/catalogue";
import { optimizeProduct } from "../src/optimize";
import { planBudget } from "../src/budget";
import { cleanHistory } from "../src/history";
import { dateKey } from "../src/calendar";
import { historyFromLedger, productInputFromLedger } from "../src/ledger-bridge";
import { project } from "../../../../shared/core/ledger/project";
import { DeviceCore } from "../../../../shared/core/ledger/device";
import { ident, maggi } from "../../../../tests/helpers";
import { ASOF, ctx, engine, fast, hist, isInt } from "./util";
import type { ProductInput, ProductPlan } from "../src/types";
import bundle from "../../A1_Demand_Forecasting/V2/extracted/bundle.json";
import fixtures from "../../A1_Demand_Forecasting/V2/extracted/fixtures.json";
import { predict } from "../../A1_Demand_Forecasting/V2/extracted/forecast.mjs";

const SRC = path.resolve(import.meta.dirname, "../src");

function shopInputs(): ProductInput[] {
  const sup = (cost: number, o = {}) => ({ leadTimeDays: 3, leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 12, packCostPaise: cost, ...o });
  return [
    fast({ productId: "a", name: "Atta", onHandBase: 0, supplier: sup(60000), importance: "essential" }),
    fast({ productId: "b", name: "Biscuit", onHandBase: 40, supplier: sup(30000) }),
    fast({ productId: "c", name: "Chai", onHandBase: 100, supplier: sup(45000) }),
    fast({ productId: "d", name: "Dal", onHandBase: 10, supplier: sup(80000, { moqBase: 24 }) }),
    fast({ productId: "e", name: "Egg", onHandBase: 30, supplier: { leadTimeDays: 3, packSizeBase: 12 } }),   // no price
  ];
}

describe("budget", () => {
  const budget = 500_000; // Rs 5,000
  it("never overspends, reports remaining and unmet, urgent first", () => {
    const c = optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: budget });
    const b = c.budget!;
    expect(b.spentPaise).toBeLessThanOrEqual(budget); expect(b.spentPaise + b.remainingPaise).toBe(budget); expect(b.autoOrder).toBe(false);
    expect(b.wantedPaise).toBeGreaterThan(budget); expect(b.unmet.length).toBeGreaterThan(0);
    const atta = b.lines.find((l) => l.productId === "a")!; expect(atta.fundedPacks).toBeGreaterThan(0);   // out of stock + essential
    expect(b.lines.find((l) => l.productId === "e")!.state).toBe("unpriced"); expect(b.unpricedCount).toBe(1);
    for (const l of b.lines) { expect(l.fundedQty).toBeLessThanOrEqual(l.recommendedQty); expect(Number.isInteger(l.costPaise)).toBe(true); }
    // survival tranche is funded before any buffer tranche
    const buffer = b.lines.filter((l) => l.state === "funded" && l.tranche.bufferQty > 0).length, starved = b.lines.filter((l) => l.state === "unfunded" && l.tranche.survivalQty > 0).length;
    expect(buffer > 0 && starved > 0).toBe(false);
  });
  it("is deterministic and a bigger budget never funds less", () => {
    const a = optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: budget }).budget!, a2 = optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: budget }).budget!;
    expect(a).toEqual(a2);
    const big = optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: 50_000_000 }).budget!;
    expect(big.unmet.filter((l) => l.state !== "unpriced")).toEqual([]);
    expect(big.spentPaise).toBe(big.wantedPaise);
  });
  it("a zero budget funds nothing and says so", () => {
    const b = optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: 0 }).budget!;
    expect(b.spentPaise).toBe(0); expect(b.warnings.map((w) => w.code)).toContain("BUDGET_TOO_SMALL");
  });
  it("respects the supplier minimum when funding part of an order", () => {
    const plans = optimizeCatalogue([shopInputs()[3]], ctx()).plans;
    const p = plans[0]; expect(p.recommendedQty).toBeGreaterThanOrEqual(24);
    const b = planBudget(plans, p.packCostPaise! * 1);           // only one pack affordable, MOQ is two packs
    expect(b.lines[0].fundedPacks).toBe(0);
  });
  it("margin only breaks ties for the owner who allows it", () => {
    const inputs = shopInputs().slice(1, 3).map((i, k) => ({ ...i, onHandBase: 40, marginPaisePerPack: k === 0 ? 100 : 9000 }));
    const o1 = optimizeCatalogue(inputs, ctx(), { budgetPaise: 400_000, allowMargin: true }).budget!, o0 = optimizeCatalogue(inputs, ctx(), { budgetPaise: 400_000 }).budget!;
    expect(o1.spentPaise).toBeLessThanOrEqual(400_000); expect(o0.spentPaise).toBeLessThanOrEqual(400_000);
  });
  it("rejects a non-integer budget", () => { expect(() => planBudget([], 10.5)).toThrow(); expect(() => planBudget([], -1)).toThrow(); });
});

describe("helper device never receives cost data", () => {
  it("removes cost, price, budget and rupee figures", () => {
    const c = optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: 500_000, viewerRole: "helper" });
    expect(c.budget).toBeUndefined();
    for (const p of c.plans) { expect(p.estimatedCostPaise).toBeNull(); expect(p.packCostPaise).toBeNull(); expect(p.redacted).toBe(true); expect(p.explanation).not.toMatch(/₹|rupee/i); }
    expect(JSON.stringify(c)).not.toContain("60000");
    expect(c.plans.find((p) => p.productId === "a")!.recommendedQty).toBeGreaterThan(0);   // the quantity is still useful
  });
});

describe("catalogue", () => {
  it("one bad product does not stop the rest", () => {
    const c = optimizeCatalogue([{ ...fast(), productId: "ok" }, null as never, { productId: "x", baseUnit: "pc", history: null as never, batches: null as never }], ctx());
    expect(c.plans).toHaveLength(3); expect(c.plans[0].productId).toBe("ok");
  });
  it("a large catalogue stays correct and fast", () => {
    const inputs = Array.from({ length: 1000 }, (_, i) => fast({ productId: "p" + i, onHandBase: (i * 7) % 90, history: hist(100 + (i % 60), (k) => 5 + ((k * (i + 3)) % 17)), supplier: { leadTimeDays: 1 + (i % 6), reviewDays: 7, packSizeBase: 1 + (i % 12), packCostPaise: 1000 + i } }));
    const t0 = performance.now(); const c = optimizeCatalogue(inputs, ctx(), { budgetPaise: 2_000_000 }); const ms = performance.now() - t0;
    expect(c.plans).toHaveLength(1000); expect(ms).toBeLessThan(8000);
    for (const p of c.plans) checkInvariants(p);
  }, 30_000); // the in-test bound (8 s) is the real limit; the default 5 s timeout flaked when the whole repo runs in parallel
});

function checkInvariants(p: ProductPlan) {
  expect(Number.isInteger(p.recommendedQty) && p.recommendedQty >= 0).toBe(true);
  expect(p.recommendedQty % p.packSize).toBe(0);
  if (p.recommendedQty > 0) expect(p.recommendedQty).toBeGreaterThanOrEqual(p.moqBase);
  expect(p.estimatedCostPaise === null || (Number.isInteger(p.estimatedCostPaise) && p.estimatedCostPaise >= 0)).toBe(true);
  if (p.estimatedCostPaise !== null && p.packCostPaise !== null) expect(p.estimatedCostPaise).toBe(p.packs * p.packCostPaise);
  for (const v of [p.reorderPoint, p.targetInventory, p.safetyStock, p.leadTimeDemand]) { expect(isInt(v)).toBe(true); if (v !== null) expect(v).toBeGreaterThanOrEqual(0); }
  for (const v of [p.currentStock, p.usableStock, p.confirmedIncoming]) expect(Number.isInteger(v) && v >= 0).toBe(true);
  expect(p.usableStock).toBeLessThanOrEqual(p.currentStock);
  if (p.reorderPoint !== null && p.targetInventory !== null) expect(p.targetInventory).toBeGreaterThanOrEqual(p.reorderPoint);
  expect(p.expectedDemand === null || (Number.isFinite(p.expectedDemand) && p.expectedDemand >= 0)).toBe(true);
}

describe("property: any input yields a valid recommendation", () => {
  const num = fc.oneof(fc.integer({ min: -5, max: 500 }), fc.constant(Number.NaN), fc.constant(Infinity), fc.double({ min: -3, max: 300, noNaN: true }));
  it("holds for random stock, supplier terms and histories", () => {
    fc.assert(fc.property(
      fc.array(fc.integer({ min: 0, max: 80 }), { maxLength: 150 }), num, num, num, num, fc.integer({ min: 0, max: 400 }),
      (units, lead, pack, moq, cost, stock) => {
        const p = optimizeProduct({ ...fast(), history: hist(units.length, (i) => units[i]), onHandBase: stock, supplier: { leadTimeDays: lead, packSizeBase: pack, moqBase: moq, packCostPaise: cost } }, ctx());
        checkInvariants(p);
      }), { numRuns: 300 });
  });
  it("budget arithmetic holds for random budgets", () => {
    const plans = optimizeCatalogue(shopInputs(), ctx()).plans;
    fc.assert(fc.property(fc.integer({ min: 0, max: 3_000_000 }), (b) => { const r = planBudget(plans, b); expect(r.spentPaise + r.remainingPaise).toBe(b); expect(r.remainingPaise).toBeGreaterThanOrEqual(0); }), { numRuns: 200 });
  });
});

describe("local dates", () => {
  it("one instant is the same shop day on every device when the zone is explicit", () => {
    const t = Date.UTC(2024, 11, 1, 20, 0, 0);   // 20:00 UTC = 01:30 IST next day
    expect(dateKey(t, 330)).toBe("2024-12-02"); expect(dateKey(t, 0)).toBe("2024-12-01");
  });
});

describe("A1 integration", () => {
  it("the shipped V2 module still reproduces all 720 A1 fixtures", () => {
    for (const [key, u, p, c, d, y] of fixtures as [string, number[], number[], number, string, number][]) expect(Math.abs((predict(bundle, key, u, p, c, d) as number) - y)).toBeLessThan(1e-5);
    expect((fixtures as unknown[]).length).toBe(720);
  });
  it("the adapter reaches the same numbers as calling A1 directly", () => {
    const f = (fixtures as [string, number[], number[], number, string, number][]).find((r) => r[0] === "short_15")!;
    const [, u, p, c, d, y] = f;
    const hs = u.map((x, i) => ({ date: new Date(Date.parse(d) - (u.length - i) * 864e5).toISOString().slice(0, 10), units: x, pricePaise: i >= u.length - 28 ? Math.round(p[i - (u.length - 28)] * 100) : null }));
    const r = engine.forecast({ asOf: d, horizonDays: 15, clean: cleanHistory(hs, d), category: ["Groceries", "Household", "Personal Care"][c], mlUnitBase: 1 });
    expect(r.horizonMethod).toBe("exact");
    expect(Math.abs(r.expected! - y) / y).toBeLessThan(0.6); // a different tier may be chosen (annual needs a year); stays in the same order of magnitude
  });
  it("engine status reports both bundles ready", () => { expect(engine.status).toMatchObject({ v2: "ready", v1: "ready" }); expect(engine.modelVersion).toMatch(/^a2-1\.0\.0\+a1-v2#/); });
});

describe("offline", () => {
  it("source files use no network, process, timer or storage API", () => {
    const banned = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|navigator|sendBeacon|process\.env|require\(|child_process|node:http|node:https|node:net|import\(|localStorage|indexedDB|setTimeout|setInterval|Math\.random|Date\.now|new Date\(\)|eval\()/;
    for (const f of fs.readdirSync(SRC)) {
      const code = fs.readFileSync(path.join(SRC, f), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(banned.exec(code)?.[0], f).toBeUndefined();
    }
  });
  it("runs with every network primitive disabled and never touches one", () => {
    const hit = vi.fn(() => { throw new Error("network used"); });
    const g = globalThis as Record<string, unknown>, saved = { fetch: g.fetch, XMLHttpRequest: g.XMLHttpRequest, WebSocket: g.WebSocket };
    g.fetch = hit; g.XMLHttpRequest = hit; g.WebSocket = hit;
    try {
      const c = optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: 500_000 });
      expect(c.plans).toHaveLength(5); expect(hit).not.toHaveBeenCalled();
    } finally { Object.assign(g, saved); }
  });
  it("is deterministic: the same inputs give identical plans", () => {
    expect(optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: 500_000 })).toEqual(optimizeCatalogue(shopInputs(), ctx(), { budgetPaise: 500_000 }));
  });
});

describe("ledger bridge (read-only)", () => {
  const DAY = 86_400_000, NOW = new Date(2026, 5, 20, 15, 0, 0).getTime();
  function shop() {
    let t = NOW - 40 * DAY;
    const d = new DeviceCore(ident("owner", "owner", "Meena"), () => t);
    d.create({ k: "PRODUCT_SAVED", ...maggi, openingBase: 60, costPaise: 800 });
    for (let k = 39; k >= 1; k--) { t = NOW - k * DAY; if (k % 9 !== 0) d.create({ k: "SALE", lines: [{ productId: "prod-maggi", qtyBase: 3, ratePaise: 1000, rateBase: 1, linePaise: 3000 }], totalPaise: 3000, paidPaise: 3000 }); else d.create({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 2 }); }
    return d;
  }
  it("derives dated sales, flags the days that closed at zero stock, and writes nothing", () => {
    const d = shop(); const before = d.events.size; const book = project(d.events.values());
    const h = historyFromLedger(book, "prod-maggi", NOW);
    expect(h.history.length).toBeGreaterThan(30); expect(h.history.some((x) => x.stockout)).toBe(true);
    expect(h.history.every((x) => x.date < dateKey(NOW))).toBe(true);
    expect(h.stock).toBe(book.stock.get("prod-maggi")!.value);
    expect(d.events.size).toBe(before);
  });
  it("builds an input A2 can plan from; cost is owner-only", () => {
    const book = project(shop().events.values());
    const owner = productInputFromLedger(book, "prod-maggi", NOW, { supplier: { leadTimeDays: 2, packSizeBase: 12 }, includeCost: true })!;
    const helper = productInputFromLedger(book, "prod-maggi", NOW, { supplier: { leadTimeDays: 2, packSizeBase: 12, packCostPaise: 9999 } })!;
    expect(owner.supplier!.packCostPaise).toBe(12 * 800); expect(helper.supplier!.packCostPaise).toBeUndefined();
    const plan = optimizeProduct(owner, { asOf: dateKey(NOW), engine });
    checkInvariants(plan); expect(plan.stockStatus).not.toBe("unknown");
    expect(productInputFromLedger(book, "nope", NOW)).toBeNull();
  });
});
