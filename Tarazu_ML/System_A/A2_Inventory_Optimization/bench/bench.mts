// Desktop benchmark. NOT a phone measurement. Run:  node --expose-gc --import tsx Tarazu_ML/System_A/A2_Inventory_Optimization/bench/bench.ts
import fs from "node:fs";
import os from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { build } from "esbuild";
import { createDefaultEngine } from "../src/a1-default";
import { optimizeCatalogue } from "../src/catalogue";
import { addDays } from "../src/calendar";
import type { ProductInput } from "../src/types";

const ASOF = "2024-12-02";
const rng = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
function make(n: number): ProductInput[] {
  const r = rng(42), cats = ["Groceries", "Household", "Personal Care", undefined];
  return Array.from({ length: n }, (_, i) => {
    const kind = i % 20, len = kind < 12 ? 120 : kind < 17 ? 70 : 10, mean = kind < 12 ? 8 + r() * 30 : 1 + r() * 4;
    return { productId: "p" + i, baseUnit: "pc" as const, category: cats[i % 4], history: Array.from({ length: len }, (_, k) => ({ date: addDays(ASOF, -(len - k)), units: Math.round(mean * (0.6 + 0.8 * r())) })),
      batches: [], onHandBase: Math.round(r() * mean * 10), supplier: { leadTimeDays: 1 + (i % 5), leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 6 + (i % 3) * 6, packCostPaise: 2000 + (i % 50) * 100 } };
  });
}
const gc = (globalThis as { gc?: () => void }).gc;
const engine = createDefaultEngine();
const rows: Record<string, unknown>[] = [];
for (const n of [100, 500, 1000, 5000]) {
  const inputs = make(n), times: number[] = [];
  optimizeCatalogue(inputs.slice(0, 50), { asOf: ASOF, engine });          // warm up the JIT
  gc?.(); const heap0 = process.memoryUsage().heapUsed;
  let last; for (let k = 0; k < 5; k++) { const t0 = performance.now(); last = optimizeCatalogue(inputs, { asOf: ASOF, engine }, { budgetPaise: 5_000_000 }); times.push(performance.now() - t0); }
  const heap1 = process.memoryUsage().heapUsed; gc?.(); const retained = process.memoryUsage().heapUsed - heap0;
  times.sort((a, b) => a - b);
  const mix: Record<string, number> = {}; for (const p of last!.plans) mix[p.forecastMethod] = (mix[p.forecastMethod] ?? 0) + 1;
  rows.push({ products: n, medianMs: +times[2].toFixed(1), minMs: +times[0].toFixed(1), maxMs: +times[4].toFixed(1), msPerProduct: +(times[2] / n).toFixed(4), heapGrowthDuringRunMB: +((heap1 - heap0) / 1e6).toFixed(1), heapRetainedAfterGcMB: gc ? +(retained / 1e6).toFixed(1) : "gc not exposed", forecastMix: mix });
}
const size = async (entry: string, extra: object = {}) => {
  const r = await build({ entryPoints: [entry], bundle: true, minify: true, write: false, format: "esm", platform: "neutral", ...extra, loader: { ".json": "json", ".mjs": "js" }, logLevel: "silent" });
  const code = r.outputFiles[0].contents; return { bytes: code.length, gzipBytes: (await import("node:zlib")).gzipSync(code).length };
};
const here = path.dirname(fileURLToPath(import.meta.url));
const a2Only = await size(path.join(here, "../src/index.ts"));
const withAssets = await size(path.join(here, "../src/a1-default.ts"));
const a1 = path.join(here, "../../A1_Demand_Forecasting");
const f = (p: string) => fs.statSync(path.join(a1, p)).size;
const out = {
  LABEL: "Desktop measurement (Node, this laptop). Not a smartphone result: no 2-4 GB Android device was available.",
  machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, ramGB: +(os.totalmem() / 1e9).toFixed(1), node: process.version },
  timings: rows,
  size: {
    a2SourceMinified: a2Only, a2PlusEmbeddedA1Assets: withAssets,
    a1AssetsOnDisk: { "V2/bundle.json": f("V2/extracted/bundle.json"), "V2/forecast.mjs": f("V2/extracted/forecast.mjs"), "V1/experiment.json": f("V1/extracted/experiment.json"), "V1/systemA.mjs": f("V1/extracted/systemA.mjs") },
    note: "V2 bundle + forecast module = 204,912 bytes reported by A1; fixtures/CSV reports are NOT shipped to the phone.",
    budgetBytes: 5 * 1024 * 1024,
  },
  dependencies: { runtimeNpmPackages: [], note: "A2 imports only its own files plus shared/core/ledger/money.ts and types (integer half-up mulDiv, inr, qty). Zero new npm packages; esbuild/fast-check/vitest are dev-only." },
};
fs.writeFileSync(path.join(here, "benchmark-results.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
