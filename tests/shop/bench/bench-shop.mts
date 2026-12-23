// Desktop benchmark of the new offline pieces. NOT a phone measurement.   npm run bench:shop
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import "fake-indexeddb/auto";
import { DeviceCore } from "../../../shared/core/ledger/device";
import { project } from "../../../shared/core/ledger/project";
import { IdbCatalogue, MemoryCatalogue, parseCatalogue } from "../../../shared/core/shop/catalogue";
import { coreSink, ShopCommands } from "../../../shared/core/shop/commands";
import { Scanner, zxingEngine } from "../../../shared/core/shop/scanner";
import { projectBatches } from "../../../shared/core/shop/batches";
import { createDefaultEngine } from "../../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/calendar";
import { LiveSystemA } from "../../../Tarazu_ML/System_A/live/live";
import { barcodePng, onCanvas, toFrame, wasmBinary } from "../barcode-fixtures";

const here = path.dirname(fileURLToPath(import.meta.url)), root = path.resolve(here, "../../..");
const gc = (globalThis as { gc?: () => void }).gc, heap = () => { gc?.(); return process.memoryUsage().heapUsed; };
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const p95 = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * 0.95))];
const out: Record<string, unknown> = { LABEL: "Desktop measurement (Node on this laptop). Not a smartphone result. Invented catalogue and ledger.", machine: { cpu: os.cpus()[0].model.trim(), cores: os.cpus().length, ramGB: +(os.totalmem() / 1e9).toFixed(1), node: process.version } };

// ---- 1. catalogue ----
const gzBytes = new Uint8Array(fs.readFileSync(path.join(root, "Tarazu_ML/System_C/C3_Product_Catalogue/extracted/india_catalogue.json.gz")));
{
  const t0 = performance.now(); const mem = MemoryCatalogue.from(gzBytes); const parseMs = performance.now() - t0;
  const { bundle } = parseCatalogue(gzBytes), keys = bundle.rows.map((r) => r[0]);
  const lat: number[] = []; for (let i = 0; i < 20000; i++) { const k = keys[(i * 7919) % keys.length], t = performance.now(); await mem.get(k); lat.push((performance.now() - t) * 1000); }
  const idb = new IdbCatalogue("bench-cat"); const ins = await idb.install(gzBytes);
  const il: number[] = []; for (let i = 0; i < 2000; i++) { const k = keys[(i * 104729) % keys.length], t = performance.now(); await idb.get(k); il.push((performance.now() - t) * 1000); }
  out.catalogue = { rows: keys.length, gunzipParseValidateMs: +parseMs.toFixed(0), memoryLookupMicros: { median: +med(lat).toFixed(2), p95: +p95(lat).toFixed(2) },
    note: "IndexedDB figures are fake-indexeddb running in Node (a JavaScript imitation), so they show the code path, not a phone's IndexedDB speed",
    fakeIdbInstallMs: +ins.ms.toFixed(0), fakeIdbLookupMicros: { median: +med(il).toFixed(1), p95: +p95(il).toFixed(1) } };
}

// ---- 2. frame decoding ----
{
  const eng = zxingEngine(() => import("zxing-wasm/reader") as never, { binary: wasmBinary() });
  const tInit = performance.now(); const png = await barcodePng("EAN-13", "8901491002905", 3); await eng.read(await toFrame(png), { tryHarder: false, tryRotate: false, tryInvert: false, maxSymbols: 4 }); const coldMs = performance.now() - tInit;
  const rows: Record<string, unknown> = {};
  for (const [name, w, h, l, t] of [["640x480", 640, 480, 170, 190], ["1280x720", 1280, 720, 440, 260], ["1920x1080", 1920, 1080, 700, 400], ["4000x3000 (12 MP, barcode small)", 4000, 3000, 1700, 1300]] as const) {
    const f = await onCanvas(png, w, h, l, t); const s1: number[] = [], s2: number[] = []; let hit1 = 0, hit2 = 0;
    for (let i = 0; i < 15; i++) { const sc = new Scanner(eng); let c = 0; (sc as unknown as { clock: () => number }).clock = () => (c += 5000); const g = { ...f, data: new Uint8ClampedArray(f.data) }; g.data[0] ^= i; const t0 = performance.now(); const r = await sc.scanFrame(g); const dt = performance.now() - t0; (r.stage === 1 ? s1 : s2).push(dt); if (r.codes.length) (r.stage === 1 ? hit1++ : hit2++); }
    rows[name] = { stage1: { n: s1.length, medianMs: s1.length ? +med(s1).toFixed(1) : null }, stage2: { n: s2.length, medianMs: s2.length ? +med(s2).toFixed(1) : null }, decoded: hit1 + hit2 + "/15" };
  }
  out.decoding = { coldFirstDecodeIncludingWasmInstantiateMs: +coldMs.toFixed(0), frames: rows, note: "One generated EAN-13 on a plain background. Real packaging, glare and motion are slower and less reliable; no phone camera was used." };
}

// ---- 3. receipts, sales, startup, incremental analytics ----
const DAY = 86_400_000, T0 = Date.UTC(2024, 9, 1, 6, 30);
function fixture(products: number, days: number) {
  const core = new DeviceCore({ deviceId: "d_owner0001", deviceName: "bench", actorId: "m_owner0001", actorName: "Meena", role: "owner" }, () => T0);
  const ids: string[] = [], batches: string[] = [];
  for (let k = 0; k < products; k++) {
    const pid = `p_bench${String(k).padStart(5, "0")}`, bid = `bt_bench${String(k).padStart(5, "0")}`; ids.push(pid); batches.push(bid);
    core.create({ k: "PRODUCT_SAVED", productId: pid, name: "Item " + k, aliases: [], baseUnit: "pc", unitLabel: "pc", ratePaise: 1000 + k, rateBase: 1, lowStockBase: 5, isNew: true, openingBase: 0, category: "Groceries", expiryTracked: true }, { at: T0 });
    core.create({ k: "STOCK_IN", productId: pid, qtyBase: 100000, costPaise: 100000 * 700, batch: { batchId: bid, expiry: { kind: "expiry", raw: addDays("2024-10-01", 400), source: "manual", verified: true } } }, { at: T0 + 1 });
  }
  for (let d = 0; d < days; d++) for (let k = 0; k < products; k++) { const q = 1 + ((d + k) % 4); core.create({ k: "SALE", lines: [{ productId: ids[k], qtyBase: q, ratePaise: 1000 + k, rateBase: 1, linePaise: q * (1000 + k), alloc: [{ batchId: batches[k], qty: q }] }], totalPaise: q * (1000 + k), paidPaise: q * (1000 + k) }, { at: T0 + d * DAY + 3_600_000 }); }
  return { core, ids, batches, asOf: addDays("2024-10-01", days) };
}
{
  const rows: unknown[] = [];
  for (const [products, days] of [[100, 60], [500, 60], [1000, 60]] as const) {
    const f = fixture(products, days), events = f.core.events.size;
    const h0 = heap(); const t0 = performance.now(); const book = project(f.core.events.values()); const projMs = performance.now() - t0;
    const tb = performance.now(); projectBatches(book); const batchMs = performance.now() - tb;
    const live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine() });
    const tc = performance.now(); const first = live.refresh(book, f.asOf); const coldMs = performance.now() - tc;
    const again = (() => { const t = performance.now(); live.refresh(book, f.asOf); return performance.now() - t; })();
    const tA = performance.now(); live.analytics(book, f.asOf); const a4Ms = performance.now() - tA;
    const sink = coreSink(f.core), cmd = new ShopCommands(sink, null, { now: () => T0 + days * DAY, tzOffsetMin: 330 });
    const sales: number[] = [], refreshAfter: number[] = [];
    for (let i = 0; i < 20; i++) {
      const k = (i * 37) % products, ts = performance.now();
      const r = await cmd.completeSale({ saleId: `sale_bench_${products}_${i}x`, paid: "full", lines: [{ productId: f.ids[k], qtyBase: 1, alloc: [{ batchId: f.batches[k], qty: 1 }] }] });
      if (!r.ok) throw new Error(JSON.stringify(r)); void f.core.book; sales.push(performance.now() - ts);
      const tr = performance.now(); const rr = live.refresh(f.core.book, f.asOf); refreshAfter.push(performance.now() - tr); if (rr.pipeline.recomputed.length !== 1) throw new Error("expected one recompute, got " + rr.pipeline.recomputed.length);
    }
    const rc: number[] = []; for (let i = 0; i < 10; i++) { const ts = performance.now(); const r = await cmd.receive({ draftId: `recv_bench_${products}_${i}x`, productId: f.ids[i], qtyBase: 10, batch: { mode: "existing", batchId: f.batches[i] } }); if (!r.ok) throw new Error("receive"); void f.core.book; rc.push(performance.now() - ts); }
    rows.push({ products, events, projectLedgerMs: +projMs.toFixed(0), projectBatchesMs: +batchMs.toFixed(0), liveColdRefreshMs: +coldMs.toFixed(0), recomputedCold: first.pipeline.recomputed.length, liveRefreshNothingChangedMs: +again.toFixed(1), analyticsBuildMs: +a4Ms.toFixed(0),
      saleCommitIncludingBookRebuildMsMedian: +med(sales).toFixed(1), saleCommitP95Ms: +p95(sales).toFixed(1), receiptCommitMsMedian: +med(rc).toFixed(1), incrementalRefreshAfterOneSaleMsMedian: +med(refreshAfter).toFixed(1), incrementalP95Ms: +p95(refreshAfter).toFixed(1), heapMBAfterColdRefresh: +((heap() - h0) / 1e6).toFixed(1) });
  }
  out.ledgerAndAnalytics = { note: "Commit time includes the ledger's own full re-projection of every event (existing behaviour of the book); 'incremental refresh' recomputes exactly one product's forecasts but still passes over the event list a few times.", rows };
}

// ---- 4. asset sizes ----
const gz = (b: Uint8Array | Buffer) => zlib.gzipSync(b, { level: 9 }).length;
const bundle = async (entry: string) => { const r = await build({ stdin: { contents: entry, resolveDir: root, loader: "ts" }, bundle: true, minify: true, write: false, format: "esm", platform: "neutral", mainFields: ["module", "main"], conditions: ["import"], external: ["node:*"], logLevel: "silent", loader: { ".json": "json" } }); const c = r.outputFiles[0].contents; return { bytes: c.length, gzipBytes: gz(c) }; };
const shopJs = await bundle(`export * from "./shared/core/shop/commands"; export * from "./shared/core/shop/scanner"; export * from "./shared/core/shop/camera"; export * from "./shared/core/shop/scan-session"; export * from "./shared/core/shop/catalogue"; export * from "./shared/core/shop/batches"; export * from "./shared/core/shop/fefo"; export * from "./shared/core/shop/gs1"; export * from "./shared/core/shop/gtin";`);
const sysA = await bundle(`export * from "./Tarazu_ML/System_A/live/live"; export * from "./Tarazu_ML/System_A/live/worker"; export * from "./Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";`);
const zr = fs.readFileSync(path.join(root, "node_modules/zxing-wasm/dist/es/reader/index.js")), wasm = fs.readFileSync(path.join(root, "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm"));
const zxJs = await bundle(`export * from "zxing-wasm/reader";`);
const catRaw = fs.statSync(path.join(root, "Tarazu_ML/System_C/C3_Product_Catalogue/extracted/india_catalogue.json")).size;
const nextStatic = path.join(root, "frontend/.next/static"); const dirSize = (d: string): number => fs.existsSync(d) ? fs.readdirSync(d, { withFileTypes: true }).reduce((a, e) => a + (e.isDirectory() ? dirSize(path.join(d, e.name)) : fs.statSync(path.join(d, e.name)).size), 0) : 0;
const items = [
  { part: "shop logic (commands, batches, FEFO, GS1, GTIN, scanner, camera, catalogue store)", ...shopJs },
  { part: "System A live + worker + A1/A2/A3/A4 (A1 model weights embedded)", ...sysA },
  { part: "zxing-wasm reader JS glue", ...zxJs },
  { part: "zxing reader WebAssembly", bytes: wasm.length, gzipBytes: gz(wasm) },
  { part: "public product catalogue (JSON.gz as shipped; 22,008 products)", bytes: fs.statSync(path.join(root, "Tarazu_ML/System_C/C3_Product_Catalogue/extracted/india_catalogue.json.gz")).size, gzipBytes: fs.statSync(path.join(root, "Tarazu_ML/System_C/C3_Product_Catalogue/extracted/india_catalogue.json.gz")).size },
];
const total = items.reduce((a, i) => ({ bytes: a.bytes + i.bytes, gzipBytes: a.gzipBytes + i.gzipBytes }), { bytes: 0, gzipBytes: 0 });
out.assets = { items, totalNew: total, budgetBytes: 5 * 1024 * 1024, totalNewShareOfBudget: +(total.bytes / (5 * 1024 * 1024)).toFixed(3), catalogueInstalledRawJsonBytes: catRaw, zxingGlueRawBytes: zr.length,
  existingAppShellStaticBytes: dirSize(nextStatic) || null, note: "bytes = what is stored on the phone (the catalogue is already compressed as shipped); gzipBytes = what would travel if served with gzip. The existing Next.js shell (frontend/.next/static) was " + (dirSize(nextStatic) ? "measured and is listed above" : "not built in this run, so it is not included") + ". The OCR scanner downloads on request and is outside this total. The catalogue installed into IndexedDB occupies more than its download size." };
fs.writeFileSync(path.join(here, "bench-shop-results.json"), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1).slice(0, 6000));
