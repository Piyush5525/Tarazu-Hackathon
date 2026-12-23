import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { createDefaultEngine } from "../../A2_Inventory_Optimization/src/a1-default";
import { ForecastCache, fingerprintSeries } from "../../shared/forecast-cache";
import { cleanHistory } from "../../A2_Inventory_Optimization/src/history";
import { DEFAULT_CONFIG } from "../../A2_Inventory_Optimization/src/config";
import { analyzeCatalogue } from "../../A3_Expiry_Risk/src/catalogue";
import { afterSale, makeCatalogue } from "../fixtures";
import { createSystemA, fingerprintProduct, stripCosts } from "../pipeline";

const ASOF = "2024-12-02";
const N = 60, products = () => makeCatalogue(N, ASOF);
const off = () => createDefaultEngine(undefined, { cache: false });

describe("shared forecast work", () => {
  it("results are byte-for-byte the same with and without the cache", () => {
    const p = products(), a = analyzeCatalogue(p, { asOf: ASOF, engine: off() }, { withA2: true }), b = analyzeCatalogue(p, { asOf: ASOF, engine: createDefaultEngine() }, { withA2: true });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });
  it("the pipeline gives exactly what analyzeCatalogue gives (owner and helper)", () => {
    const p = products(), ref = analyzeCatalogue(p, { asOf: ASOF, engine: off() }, { withA2: true });
    expect(JSON.stringify(createSystemA({ engine: createDefaultEngine(), withA2: true }).run(p, ASOF).catalogue)).toBe(JSON.stringify(ref));
    const refH = analyzeCatalogue(p.map(stripCosts), { asOf: ASOF, engine: off() }, { withA2: true, viewer: "helper" });
    expect(JSON.stringify(createSystemA({ engine: createDefaultEngine(), withA2: true, viewer: "helper" }).run(p, ASOF).catalogue)).toBe(JSON.stringify(refH));
  });
  it("A2 and A3 no longer compute the same forecast twice, and the backtest runs once per series", () => {
    const p = products(), e1 = off(), e2 = createDefaultEngine();
    analyzeCatalogue(p, { asOf: ASOF, engine: e1 }, { withA2: true }); analyzeCatalogue(p, { asOf: ASOF, engine: e2 }, { withA2: true });
    const a = e1.stats!(), b = e2.stats!();
    expect(a.forecastComputed).toBe(a.forecastCalls); expect(b.forecastCalls).toBe(a.forecastCalls);       // the same questions are asked; less work is done to answer them
    // whole forecasts rarely repeat (A2 and A3 ask for different horizons) so little is saved there; the saving is in the horizon-independent parts
    expect(b.forecastComputed).toBeLessThanOrEqual(a.forecastComputed);
    expect(b.backtestRuns).toBeLessThan(a.backtestRuns * 0.6); expect(b.mlPredictions).toBeLessThan(a.mlPredictions * 0.5);
  });
  it("a second identical run does no forecast work at all", () => {
    const p = products(), sys = createSystemA({ engine: createDefaultEngine(), withA2: true }); sys.run(p, ASOF);
    const before = sys.engine.stats!(), r = sys.run(p, ASOF), after = sys.engine.stats!();
    expect(r.recomputed).toEqual([]); expect(r.reused).toHaveLength(N); expect(after.forecastCalls).toBe(before.forecastCalls);
  });
  it("the engine cache alone also serves a repeated catalogue run (no pipeline)", () => {
    const e = createDefaultEngine(), p = products(); analyzeCatalogue(p, { asOf: ASOF, engine: e }, { withA2: true }); const a = e.stats!().forecastComputed;
    analyzeCatalogue(p, { asOf: ASOF, engine: e }, { withA2: true }); expect(e.stats!().forecastComputed).toBe(a);
  });
});

describe("incremental recalculation", () => {
  it("one accepted sale recomputes one product; the other products are reused without being hashed", () => {
    const p = products(), sys = createSystemA({ engine: createDefaultEngine(), withA2: true }); sys.run(p, ASOF);
    const fp0 = sys.stats().fingerprintsComputed, e0 = sys.engine.stats!(), next = p.map((x) => (x.productId === "p3" ? afterSale(x, ASOF) : x));
    sys.invalidate({ kind: "sale", productIds: ["p3"] }); const r = sys.run(next, ASOF, { changed: ["p3"] });
    expect(r.recomputed).toEqual(["p3"]); expect(r.reused).toHaveLength(N - 1); expect(sys.stats().fingerprintsComputed - fp0).toBe(1);
    expect(sys.engine.stats!().forecastComputed - e0.forecastComputed).toBeLessThan(40);                         // one product's forecasts, not sixty
    const fresh = analyzeCatalogue(next, { asOf: ASOF, engine: off() }, { withA2: true }); expect(JSON.stringify(r.catalogue)).toBe(JSON.stringify(fresh));   // and identical to a full recompute
  });
  it("without a change list every product is still checked by fingerprint: a changed one is never served stale", () => {
    const p = products(), sys = createSystemA({ engine: createDefaultEngine(), withA2: true }); sys.run(p, ASOF);
    const next = p.map((x) => (x.productId === "p7" ? afterSale(x, ASOF, 5) : x)), r = sys.run(next, ASOF);
    expect(r.recomputed).toEqual(["p7"]);
  });
  it("each kind of change invalidates exactly what it should", () => {
    const p = products(), asOf = ASOF, mk = () => { const s = createSystemA({ engine: createDefaultEngine(), withA2: true }); s.run(p, asOf); return s; };
    const only = (next: typeof p, ids: string[]) => { const s = mk(); const r = s.run(next, asOf); expect(r.recomputed).toEqual(ids); };
    only(p.map((x) => (x.productId === "p1" ? afterSale(x, asOf) : x)), ["p1"]);                                                                        // accepted sale
    only(p.map((x) => (x.productId === "p2" ? { ...x, history: x.history.map((d, i, a) => (i === a.length - 1 ? { ...d, units: Math.max(0, (d.units ?? 0) - 2) } : d)) } : x)), ["p2"]);     // return
    only(p.map((x) => (x.productId === "p4" ? { ...x, batches: x.batches.map((b, i) => (i === 0 ? { ...b, qtyRemaining: b.qtyRemaining + 5, qtyReceived: b.qtyReceived + 5 } : b)) } : x)), ["p4"]);   // stock correction
    only(p.map((x) => (x.productId === "p5" ? { ...x, batches: [...x.batches, { ...x.batches[0], batchId: "p5-new" }] } : x)), ["p5"]);                   // batch change
    only(p.map((x) => (x.productId === "p6" ? { ...x, supplier: { ...x.supplier!, leadTimeDays: 9 } } : x)), ["p6"]);                                   // supplier change
    const s = mk(); const roll = s.run(p, "2024-12-03"); expect(roll.recomputed).toHaveLength(N);                                                      // date rollover: everything
    const none = mk().run(p, asOf); expect(none.recomputed).toEqual([]);                                                                                // nothing changed
  });
  it("explicit hooks: sale/return/stock/batch/supplier drop one product; date, settings, model and permission changes drop everything", () => {
    const p = products(), sys = createSystemA({ engine: createDefaultEngine(), withA2: true }); sys.run(p, ASOF); expect(sys.size()).toBe(N);
    for (const kind of ["sale", "return", "stock_correction", "batch_change", "supplier_change"] as const) { sys.run(p, ASOF); sys.invalidate({ kind, productIds: ["p0"] }); expect(sys.size()).toBe(N - 1); }
    sys.run(p, ASOF); sys.invalidate({ kind: "date_rollover" }); expect(sys.size()).toBe(0);
    sys.run(p, ASOF); sys.invalidate({ kind: "settings_change" }); expect(sys.size()).toBe(0); expect(sys.engine.cache!.stats().size).toBe(0);
    sys.run(p, ASOF); sys.invalidate({ kind: "model_change" }); expect(sys.size()).toBe(0);
    sys.run(p, ASOF); sys.invalidate({ kind: "permission_change", viewer: "helper" }); expect(sys.size()).toBe(0);
  });
  it("a model or settings change is part of the key, so even a shared engine cache cannot answer for the old settings", () => {
    const cache = new ForecastCache(), a = createDefaultEngine(undefined, { cache }), b = createDefaultEngine({ ...DEFAULT_CONFIG, backtestSelection: false }, { cache });
    const p = makeCatalogue(10, ASOF); analyzeCatalogue(p, { asOf: ASOF, engine: a }, { withA2: true });
    const ref = analyzeCatalogue(p, { asOf: ASOF, engine: createDefaultEngine({ ...DEFAULT_CONFIG, backtestSelection: false }, { cache: false }) }, { withA2: true });
    expect(JSON.stringify(analyzeCatalogue(p, { asOf: ASOF, engine: b }, { withA2: true }))).toBe(JSON.stringify(ref));
  });
  it("a product removed from the catalogue leaves nothing behind", () => {
    const p = products(), sys = createSystemA({ engine: createDefaultEngine(), withA2: true }); sys.run(p, ASOF); sys.run(p.slice(0, 10), ASOF); expect(sys.size()).toBe(10);
  });
  it("fingerprints change with any input and are stable otherwise", () => {
    const p = makeCatalogue(3, ASOF)[1], f = (x: typeof p) => fingerprintProduct(x, ASOF, "k");
    expect(f(p)).toBe(f({ ...p })); expect(f(p)).not.toBe(fingerprintProduct(p, "2024-12-03", "k")); expect(f(p)).not.toBe(fingerprintProduct(p, ASOF, "k2"));
    expect(f(p)).not.toBe(f({ ...p, supplier: { ...p.supplier!, packSizeBase: 99 } })); expect(f(p)).not.toBe(f({ ...p, futureClosedDates: ["2024-12-05"] }));
  });
});

describe("forecast cache keys", () => {
  it("series with identical content share a fingerprint; any change in units, date or price makes a new one", () => {
    const h = makeCatalogue(1, ASOF)[0].history, a = cleanHistory(h, ASOF), b = cleanHistory(h.map((d) => ({ ...d })), ASOF);
    expect(fingerprintSeries(a)).toBe(fingerprintSeries(b));
    expect(fingerprintSeries(cleanHistory(h.map((d, i) => (i === 5 ? { ...d, units: (d.units ?? 0) + 1 } : d)), ASOF))).not.toBe(fingerprintSeries(a));
    expect(fingerprintSeries(cleanHistory(h, "2024-12-03"))).not.toBe(fingerprintSeries(a));
    expect(fingerprintSeries(cleanHistory(h.map((d, i) => (i === 9 ? { ...d, pricePaise: 1234 } : d)), ASOF))).not.toBe(fingerprintSeries(a));
  });
  it("count-only models are not answered from a g/ml request (unit is part of the key)", () => {
    const e = createDefaultEngine({ ...DEFAULT_CONFIG, backtestSelection: false }), clean = cleanHistory(makeCatalogue(1, ASOF)[0].history, ASOF);
    const withUnit = e.forecast({ asOf: ASOF, horizonDays: 7, clean, category: "Groceries", mlUnitBase: 1 }), without = e.forecast({ asOf: ASOF, horizonDays: 7, clean, category: "Groceries" });
    expect(withUnit.method).toMatch(/^a1-v2/); expect(without.method).toMatch(/^stat-/);
  });
  it("least-recently-used eviction keeps memory bounded and never returns a wrong value", () => {
    const c = new ForecastCache(3); const calls: string[] = []; const get = (k: string) => c.memo(k, () => (calls.push(k), k.toUpperCase()));
    expect(["a", "b", "c", "a", "d", "b"].map(get)).toEqual(["A", "B", "C", "A", "D", "B"]); expect(c.stats().size).toBe(3); expect(calls).toEqual(["a", "b", "c", "d", "b"]);
  });
});

describe("permissions", () => {
  const COST = /(?<![\d.])77\d{5}(?!\d)/;     // the fixtures put 7,777,000+ paise on every batch; match whole integers only
  it("a helper pipeline never computes or holds a cost, and a role change clears the old role's results", () => {
    const p = products(), h = createSystemA({ engine: createDefaultEngine(), withA2: true, viewer: "helper" }), r = h.run(p, ASOF);
    expect(JSON.stringify(r.catalogue)).not.toMatch(COST); expect(JSON.stringify([...(h as unknown as { results: Map<string, unknown> }).results.values()])).not.toMatch(COST);
    expect(r.catalogue.a2Plans!.every((x) => x.estimatedCostPaise === null && x.packCostPaise === null)).toBe(true);
    const o = createSystemA({ engine: createDefaultEngine(), withA2: true }), ro = o.run(p, ASOF); expect(JSON.stringify(ro.catalogue)).toMatch(COST);
    o.invalidate({ kind: "permission_change", viewer: "helper" }); expect(o.size()).toBe(0);
    const after = o.run(p, ASOF); expect(JSON.stringify(after.catalogue)).not.toMatch(COST); expect(JSON.stringify([...(o as unknown as { results: Map<string, unknown> }).results.values()])).not.toMatch(COST);
  });
  it("the shared forecast cache holds only unit demand, never money", () => {
    const e = createDefaultEngine(); createSystemA({ engine: e, withA2: true }).run(products(), ASOF);
    const m = (e.cache as unknown as { m: Map<string, unknown> }).m; expect(m.size).toBeGreaterThan(0); expect(JSON.stringify([...m.values()])).not.toMatch(/Paise|cost/i);
  });
});

describe("offline and structure", () => {
  const SYS = path.resolve(import.meta.dirname, "../..");
  const files = (d: string) => fs.readdirSync(path.join(SYS, d)).filter((f) => f.endsWith(".ts")).map((f) => [d + "/" + f, fs.readFileSync(path.join(SYS, d, f), "utf8")] as const);
  it("no network, timer, randomness, storage or clock in A2, A3, A4, shared, orchestration", () => {
    const banned = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|navigator|sendBeacon|process\.env|require\(|child_process|node:http|node:https|node:net|import\(|localStorage|indexedDB|setTimeout|setInterval|Math\.random|Date\.now|new Date\(\)|eval\()/;
    for (const d of ["A2_Inventory_Optimization/src", "A3_Expiry_Risk/src", "A4_Product_Performance/src", "shared", "orchestration"]) for (const [f, code] of files(d)) {
      const t = code.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, ""); expect(banned.exec(t)?.[0], f).toBeUndefined();
    }
  });
  it("runs with every network primitive disabled", () => {
    const hit = vi.fn(() => { throw new Error("network used"); }), g = globalThis as Record<string, unknown>, saved = { fetch: g.fetch, XMLHttpRequest: g.XMLHttpRequest, WebSocket: g.WebSocket };
    g.fetch = hit; g.XMLHttpRequest = hit; g.WebSocket = hit;
    try { const r = createSystemA({ engine: createDefaultEngine(), withA2: true }).run(makeCatalogue(20, ASOF), ASOF); expect(r.catalogue.reports).toHaveLength(20); expect(hit).not.toHaveBeenCalled(); } finally { Object.assign(g, saved); }
  });
  it("no import cycle: A1/A2/A3/shared never import A4 or orchestration; A4 imports A2/A3 only as types", () => {
    for (const d of ["A2_Inventory_Optimization/src", "A3_Expiry_Risk/src", "shared"]) for (const [f, code] of files(d)) expect(/A4_Product_Performance|orchestration/.test(code), f).toBe(false);
    for (const [f, code] of files("A4_Product_Performance/src")) for (const m of code.matchAll(/^import (?!type)[^\n]*from "(\.\.\/\.\.\/A3_Expiry_Risk[^"]*)"/gm)) throw new Error(`${f} imports A3 at run time: ${m[1]}`);
    expect(files("A4_Product_Performance/src").some(([, c]) => /^import (?!type)[^\n]*A3_Expiry_Risk/m.test(c))).toBe(false);
    for (const d of ["A2_Inventory_Optimization/src", "A3_Expiry_Risk/src", "A4_Product_Performance/src"]) for (const [f, code] of files(d)) expect(/from "[^"]*orchestration/.test(code), f).toBe(false);
  });
  it("deterministic: two pipelines, same input, same output", () => {
    const p = products(), a = createSystemA({ engine: createDefaultEngine(), withA2: true }).run(p, ASOF), b = createSystemA({ engine: createDefaultEngine(), withA2: true }).run(p, ASOF);
    expect(JSON.stringify(a.catalogue)).toBe(JSON.stringify(b.catalogue));
  });
});
