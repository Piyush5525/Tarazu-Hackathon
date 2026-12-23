// Desktop benchmark. NOT a phone measurement.  node --expose-gc --import tsx Tarazu_ML/System_A/A3_Expiry_Risk/bench/bench.mts
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { build } from "esbuild";
import { createDefaultEngine } from "../../A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import { analyzeCatalogue } from "../src/catalogue";
import { BATCH_SCHEMA, type BatchRecordV1 } from "../src/contract";
import { parseBatchDate } from "../src/dates";
import type { A3ProductInput } from "../src/risk";

const ASOF = "2024-12-02";
const rng = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
function make(n: number): A3ProductInput[] {
  const r = rng(42), cats = ["Groceries", "Household", "Personal Care", undefined];
  return Array.from({ length: n }, (_, i) => {
    const kind = i % 20, len = kind < 12 ? 120 : kind < 17 ? 70 : 10, mean = kind < 12 ? 8 + r() * 30 : 1 + r() * 4, id = "p" + i, nb = 1 + (i % 4);   // 1 to 4 batches each
    const batches: BatchRecordV1[] = Array.from({ length: nb }, (_, j) => {
      const q = Math.max(1, Math.round(mean * (2 + r() * 8))), life = 3 + Math.floor(r() * 60), roll = r();
      const ex = roll < 0.06 ? parseBatchDate("12/2024", "expiry") : roll < 0.1 ? undefined : roll < 0.13 ? parseBatchDate(addDays(ASOF, -2), "expiry", "manual", true) : parseBatchDate(addDays(ASOF, life), "expiry", "manual", true);
      return { schema: BATCH_SCHEMA, shopId: "s", productId: id, batchId: `${id}-b${j}`, receiptDate: addDays(ASOF, -5 - j * 7), qtyReceived: q, qtyRemaining: q, qtyReserved: roll > 0.9 ? Math.floor(q / 4) : 0, costPaise: q * 500, status: roll > 0.97 ? "damaged" : "available", expiry: ex, modified: { at: 1, byActorId: "o", byRole: "owner", rev: 1 } };
    });
    return { shopId: "s", productId: id, name: id, baseUnit: "pc", unitLabel: "pc", category: cats[i % 4], history: Array.from({ length: len }, (_, k) => ({ date: addDays(ASOF, -(len - k)), units: Math.round(mean * (0.6 + 0.8 * r())) })),
      batches, shelfLifeDays: 30, expiryRequired: true, supplier: { leadTimeDays: 1 + (i % 5), leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 6 + (i % 3) * 6, packCostPaise: 2000 + (i % 50) * 100 } };
  });
}
const gc = (globalThis as { gc?: () => void }).gc, engine = createDefaultEngine(), rows: Record<string, unknown>[] = [];
for (const n of [100, 500, 1000, 5000]) {
  for (const withA2 of [false, true]) {
    const inputs = make(n), times: number[] = [];
    analyzeCatalogue(inputs.slice(0, 50), { asOf: ASOF, engine }, { withA2 });       // warm up
    gc?.(); const heap0 = process.memoryUsage().heapUsed; let last;
    for (let k = 0; k < 5; k++) { const t0 = performance.now(); last = analyzeCatalogue(inputs, { asOf: ASOF, engine }, { withA2 }); times.push(performance.now() - t0); }
    const heap1 = process.memoryUsage().heapUsed; gc?.(); const retained = process.memoryUsage().heapUsed - heap0; times.sort((a, b) => a - b);
    rows.push({ products: n, batches: inputs.reduce((a, p) => a + p.batches.length, 0), mode: withA2 ? "A3 + A2 plans and order advice" : "A3 only", medianMs: +times[2].toFixed(1), minMs: +times[0].toFixed(1), maxMs: +times[4].toFixed(1), msPerProduct: +(times[2] / n).toFixed(4),
      heapGrowthDuringRunMB: +((heap1 - heap0) / 1e6).toFixed(1), heapRetainedAfterGcMB: gc ? +(retained / 1e6).toFixed(1) : "gc not exposed", alerts: last!.alerts.length, recommendations: last!.recommendations.length, productsWithBatchesAtRisk: last!.reports.filter((x) => x.estimated.atRiskQty > 0).length });
  }
}
const here = path.dirname(fileURLToPath(import.meta.url));
const size = async (contents: string) => {
  const r = await build({ stdin: { contents, resolveDir: here, loader: "ts" }, bundle: true, minify: true, write: false, format: "esm", platform: "neutral", loader: { ".json": "json", ".mjs": "js" }, logLevel: "silent" });
  const code = r.outputFiles[0].contents; return { bytes: code.length, gzipBytes: zlib.gzipSync(code).length };
};
const a3Only = await size(`export * from "../src/index";`);
const a2Only = await size(`export * from "../../A2_Inventory_Optimization/src/index";`);
const all = await size(`export * from "../src/index"; export * from "../../A2_Inventory_Optimization/src/a1-default";`);
const tests = (await import("node:child_process")).execSync("git ls-files -o -c --exclude-standard -- .", { cwd: path.join(here, ".."), encoding: "utf8" });
void tests;
const out = {
  LABEL: "Desktop measurement (Node, this laptop). Not a smartphone result: no 2-4 GB Android device was available.",
  machine: { cpu: os.cpus()[0].model, cores: os.cpus().length, ramGB: +(os.totalmem() / 1e9).toFixed(1), node: process.version },
  workload: "1 to 4 batches per product; about 6% month-only dates, 4% unknown, 3% already expired, 3% damaged, 10% with reservations; 120 days of history for 60% of products, 70 for 25%, 10 for 15%.",
  timings: rows,
  size: { a3SourceMinified: a3Only, a2SourceMinified: a2Only, a1Plus_a2Plus_a3WithEmbeddedA1Assets: all, budgetBytes: 5 * 1024 * 1024, withinBudget: all.bytes < 5 * 1024 * 1024, shareOfBudget: +(all.bytes / (5 * 1024 * 1024)).toFixed(4) },
  dependencies: { runtimeNpmPackages: [], note: "A3 imports its own files, A2's files, the shared projection and shared/core/ledger/money.ts. esbuild, fast-check and vitest are dev-only." },
};
fs.writeFileSync(path.join(here, "benchmark-results.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
