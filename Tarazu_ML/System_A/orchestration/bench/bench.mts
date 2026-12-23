// Desktop benchmark. NOT a phone measurement.   node --expose-gc --import tsx Tarazu_ML/System_A/orchestration/bench/bench.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createDefaultEngine } from "../../A2_Inventory_Optimization/src/a1-default";
import { fingerprintSeries } from "../../shared/forecast-cache";
import { analyzeCatalogue } from "../../A3_Expiry_Risk/src/catalogue";
import { analyze } from "../../A4_Product_Performance/src/analyze";
import { ANALYTICS_SCHEMA, KIND_CODE, type FactTable, type ProductSeries } from "../../A4_Product_Performance/src/contract";
import { afterSale, makeCatalogue } from "../fixtures";
import { createSystemA } from "../pipeline";
import type { ForecastEngine, ForecastRequest } from "../../A2_Inventory_Optimization/src/types";

const ASOF = "2024-12-02", gc = (globalThis as { gc?: () => void }).gc;
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const time = <T,>(f: () => T): [T, number] => { const t0 = performance.now(); const r = f(); return [r, performance.now() - t0]; };
const heap = () => { gc?.(); return process.memoryUsage().heapUsed; };

/** counts how many forecast questions were asked and how many were distinct */
function counting(e: ForecastEngine) {
  const seen = new Set<string>(); let calls = 0;
  const wrapped: ForecastEngine = { ...e, forecast: (r: ForecastRequest) => { calls++; seen.add(`${fingerprintSeries(r.clean)}|${r.asOf}|${r.horizonDays}|${r.category ?? ""}|${r.mlUnitBase ?? "n"}|${(r.futureClosedDates ?? []).join(",")}`); return e.forecast(r); }, stats: () => e.stats!(), cache: e.cache };
  return { engine: wrapped, calls: () => calls, distinct: () => seen.size };
}

function syntheticFacts(n: number, days: number): FactTable {
  const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(2024, 8, 3 + i)).toISOString().slice(0, 10));
  const r = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32), rnd = r(5);
  const products = new Map<string, ProductSeries>();
  for (let p = 0; p < n; p++) {
    const mk = () => new Float64Array(days), nan = () => new Float64Array(days).fill(NaN), mean = 1 + rnd() * 20;
    const ps: ProductSeries = { productId: "p" + p, category: ["Groceries", "Household", "Personal Care", "Dairy"][p % 4], name: "p" + p, baseUnit: "pc", listedFrom: 0, kind: new Uint8Array(days), gross: mk(), returned: mk(), purchased: mk(), grossRev: mk(), discount: mk(), cogs: nan(), costedRev: mk(), costedUnits: mk(), otherAdj: mk(),
      open: nan(), close: nan(), inFrac: nan(), writeOff: nan(), damaged: mk(), expiryLoss: nan(), incoming: nan(), lastSoldIdx: days - 1, flags: [] };
    let stock = Math.round(mean * 20);
    for (let i = 0; i < days; i++) {
      const q = rnd() < 0.2 ? 0 : Math.round(mean * (0.5 + rnd())); ps.open[i] = stock; if (i % 10 === 0) { ps.purchased[i] = Math.round(mean * 9); stock += ps.purchased[i]; }
      const s = Math.min(stock, q); stock -= s; ps.gross[i] = s; ps.grossRev[i] = s * (500 + (p % 7) * 100); ps.close[i] = stock; ps.inFrac[i] = stock > 0 ? 1 : 0.5; ps.kind[i] = s > 0 ? KIND_CODE.sold : KIND_CODE.zero_sale;
    }
    products.set(ps.productId, ps);
  }
  return { schema: ANALYTICS_SCHEMA, shopId: "s", dates, shopDay: new Uint8Array(days).fill(1), closed: new Uint8Array(days), firstEventIdx: 0, products, cash: { salesPaidPaise: new Float64Array(days), creditExtendedPaise: new Float64Array(days), collectionsPaise: new Float64Array(days) }, voidedSales: 0, partialLastDay: false, viewer: "owner", warnings: [] };
}

const rows: Record<string, unknown>[] = [];
for (const n of [100, 500, 1000, 5000]) {
  const p = makeCatalogue(n, ASOF), bumped = p.map((x) => (x.productId === "p1" ? afterSale(x, ASOF) : x));
  // BEFORE: no sharing between A2 and A3, nothing remembered, whole catalogue recomputed for any change
  const offC = counting(createDefaultEngine(undefined, { cache: false }));
  analyzeCatalogue(p.slice(0, 20), { asOf: ASOF, engine: createDefaultEngine(undefined, { cache: false }) }, { withA2: true });       // JIT warm-up
  const h0 = heap(); const [refCat, tBeforeCold] = time(() => analyzeCatalogue(p, { asOf: ASOF, engine: offC.engine }, { withA2: true })); const hBefore = heap() - h0;
  const stBefore = offC.engine.stats!(), callsB = offC.calls(), distinctB = offC.distinct();
  const [refBump, tBeforeSale] = time(() => analyzeCatalogue(bumped, { asOf: ASOF, engine: createDefaultEngine(undefined, { cache: false }) }, { withA2: true }));
  // AFTER
  const onC = counting(createDefaultEngine());
  const sys = createSystemA({ engine: onC.engine, withA2: true });
  const h1 = heap(); const [runA, tAfterCold] = time(() => sys.run(p, ASOF)); const hAfter = heap() - h1;
  const stAfter = onC.engine.stats!(), callsA = onC.calls(), distinctA = onC.distinct();
  const tCached = med([0, 1, 2].map(() => time(() => sys.run(p, ASOF))[1])), [, tFp] = time(() => sys.run(p, ASOF));
  sys.invalidate({ kind: "sale", productIds: ["p1"] }); const w0 = onC.engine.stats!().forecastComputed;
  const [runS, tSale] = time(() => sys.run(bumped, ASOF, { changed: ["p1"] })); const saleWork = onC.engine.stats!().forecastComputed - w0;
  const sameCold = JSON.stringify(runA.catalogue) === JSON.stringify(refCat), sameSale = JSON.stringify(runS.catalogue) === JSON.stringify(refBump);
  // A4 on a synthetic fact table of the same size (90 days), then with the A2/A3 results as inputs
  const facts = syntheticFacts(n, 120); analyze(syntheticFacts(20, 120));
  const [an, tA4] = time(() => analyze(facts, { plans: runA.catalogue.a2Plans, expiry: runA.catalogue.reports }));
  rows.push({
    products: n, batches: p.reduce((a, x) => a + x.batches.length, 0),
    beforeColdMs: +tBeforeCold.toFixed(0), afterColdMs: +tAfterCold.toFixed(0), coldSpeedup: +(tBeforeCold / tAfterCold).toFixed(2),
    cachedMs: +tCached.toFixed(1), cachedFingerprintOnlyMs: +tFp.toFixed(1), beforeAfterOneSaleMs: +tBeforeSale.toFixed(0), afterOneSaleMs: +tSale.toFixed(1), oneSaleSpeedup: +(tBeforeSale / tSale).toFixed(0),
    oneSaleRecomputedProducts: runS.recomputed.length, oneSaleForecastComputations: saleWork,
    duplicates: { before: { forecastQuestions: callsB, distinctQuestions: distinctB, forecastsComputed: stBefore.forecastComputed, duplicateForecastComputations: stBefore.forecastComputed - distinctB, backtests: stBefore.backtestRuns, modelPredictions: stBefore.mlPredictions },
      after: { forecastQuestions: callsA, distinctQuestions: distinctA, forecastsComputed: stAfter.forecastComputed, duplicateForecastComputations: stAfter.forecastComputed - distinctA, backtests: stAfter.backtestRuns, modelPredictions: stAfter.mlPredictions } },
    outputIdenticalCold: sameCold, outputIdenticalAfterOneSale: sameSale,
    heapGrowthMB: { before: +(hBefore / 1e6).toFixed(1), after: +(hAfter / 1e6).toFixed(1) }, a4AnalyzeMs: +tA4.toFixed(0), a4Products: an.products.length,
  });
}
const here = path.dirname(fileURLToPath(import.meta.url));
const size = async (contents: string) => { const r = await build({ stdin: { contents, resolveDir: here, loader: "ts" }, bundle: true, minify: true, write: false, format: "esm", platform: "neutral", loader: { ".json": "json", ".mjs": "js" }, logLevel: "silent" }); const c = r.outputFiles[0].contents; return { bytes: c.length, gzipBytes: zlib.gzipSync(c).length }; };
const a2 = await size(`export * from "../../A2_Inventory_Optimization/src/index";`), a3 = await size(`export * from "../../A3_Expiry_Risk/src/index";`), a4 = await size(`export * from "../../A4_Product_Performance/src/index";`), orch = await size(`export * from "../index";`);
const all = await size(`export * from "../index"; export * from "../../A4_Product_Performance/src/index"; export * from "../../A3_Expiry_Risk/src/index"; export * from "../../A2_Inventory_Optimization/src/index"; export * from "../../A2_Inventory_Optimization/src/a1-default";`);
const f = (p: string) => fs.statSync(path.join(here, "../../A1_Demand_Forecasting", p)).size;
const out = {
  LABEL: "Desktop measurement (Node, this laptop). Not a smartphone result: no 2-4 GB Android device was available. Invented synthetic catalogue.",
  machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, ramGB: +(os.totalmem() / 1e9).toFixed(1), node: process.version },
  workload: "A3 catalogue of 1-4 batches per product with A2 plans and expiry advice; 120 days of history for 60% of products, 70 for 25%, 10 for 15%. 'before' = A2 and A3 with memoisation off. 'after' = shared engine cache plus the orchestration result cache.",
  timings: rows,
  size: { a2Minified: a2, a3Minified: a3, a4Minified: a4, orchestrationMinified: orch, systemAWithEmbeddedA1Assets: all, a1AssetsOnDisk: { "V2/bundle.json": f("V2/extracted/bundle.json"), "V2/forecast.mjs": f("V2/extracted/forecast.mjs"), "V1/experiment.json": f("V1/extracted/experiment.json"), "V1/systemA.mjs": f("V1/extracted/systemA.mjs") }, budgetBytes: 5 * 1024 * 1024, withinBudget: all.bytes < 5 * 1024 * 1024, shareOfBudget: +(all.bytes / (5 * 1024 * 1024)).toFixed(4) },
};
fs.writeFileSync(path.join(here, "benchmark-results.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out.timings.map((r) => ({ n: r.products, before: r.beforeColdMs, after: r.afterColdMs, cached: r.cachedMs, sale: r.afterOneSaleMs, same: [r.outputIdenticalCold, r.outputIdenticalAfterOneSale] })), null, 0), JSON.stringify(out.size.systemAWithEmbeddedA1Assets));
