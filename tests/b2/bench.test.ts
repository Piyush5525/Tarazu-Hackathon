// B2 measurements. Skipped in the normal run; `B2_BENCH=1 npx vitest run tests/b2/bench.test.ts` writes docs/reports/b2-measurements.json.
// Only DESKTOP numbers are measured here (this machine). No phone number is claimed: see the report for how to measure on a phone.
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { describe, expect, it } from "vitest";
import { bind } from "@/ai/tara/b2/bind";
import { findEntities, productIndex, customerIndex, indexStats, resetProductIndexCache } from "@/ai/tara/b2/entities";
import { arbitrateRead } from "@/ai/tara/arbiter";
import { pad, tokenize } from "@/ai/tara/tok";
import { analyseNumeric } from "@/ai/tara/b2/numbers";
import { assessCommand } from "@/ai/tara/safety";
import { project, type Projection } from "@/core/ledger/project";
import { MemoryCatalogue } from "@/core/shop/catalogue";
import { catalogueBytes } from "../shop/harness";

const ON = !!process.env.B2_BENCH, OUT = path.resolve(import.meta.dirname, "../../docs/reports/b2-measurements.json");
const rows = (): string[][] => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.resolve(import.meta.dirname, "../../Tarazu_ML/System_C/C3_Product_Catalogue/extracted/india_catalogue.json.gz"))).toString()).rows;
function bookOf(n: number, customers: number): Projection {
  const b = project([]), R = rows(), names = new Set<string>();
  for (let i = 0; names.size < n && i < R.length * 3; i++) { const r = R[(i * 7919) % R.length]; const nm = `${r[1]} ${r[5]}${r[6]}`.slice(0, 60); if (names.has(nm)) continue; names.add(nm); const id = "p_" + names.size.toString(36).padStart(8, "0"); b.products.set(id, { productId: id, name: nm, aliases: [nm.toLowerCase()], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 0, savedBy: "x" } as never); }
  const first = ["Ram", "Rama", "Rahul", "Suresh", "Amit", "Sunil", "Anil", "Meena", "Geeta", "Sita"], last = ["Sharma", "Verma", "Gupta", "Yadav", "Singh", "Kumar", "Das", "Roy"];
  for (let i = 0; i < customers; i++) { const id = "c_" + i.toString(36).padStart(6, "0"); b.customers.set(id, { customerId: id, name: `${first[i % 10]} ${last[(i * 3) % 8]} ${i}`, isNew: true, openingDuePaise: 0, savedBy: "x" } as never); }
  return b;
}
const pct = (a: number[], p: number) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };
const time = (f: () => void, n: number) => { const t: number[] = []; for (let i = 0; i < 20; i++) f(); for (let i = 0; i < n; i++) { const a = performance.now(); f(); t.push(performance.now() - a); } return { n, p50_ms: +pct(t, 0.5).toFixed(3), p95_ms: +pct(t, 0.95).toFixed(3), max_ms: +Math.max(...t).toFixed(3) }; };

describe.skipIf(!ON)("B2 measurements (desktop)", () => {
  it("index build, lookup and full gateway-core latency at 100 / 1,000 / 5,000 / 22,000 products", () => {
    const out: Record<string, unknown> = { machine: { platform: process.platform, node: process.version, note: "one Windows laptop; DESKTOP numbers only, not a phone" } }, sizes: Record<number, unknown> = {};
    for (const n of [100, 1000, 5000, 22000]) {
      const book = bookOf(n, Math.min(400, n)), ps = [...book.products.values()], pick = (i: number) => ps[(i * 104729) % ps.length].name.split(" ").slice(0, 2).join(" ");
      const heapBefore = process.memoryUsage().heapUsed, t0 = performance.now(); productIndex(book); customerIndex(book); const build = performance.now() - t0, heap = process.memoryUsage().heapUsed - heapBefore;
      // a NEW projection of the same shop after one product edit: incremental diff vs the full rebuild it replaces
      resetProductIndexCache(); const warm = bookOf(n, 0); productIndex(warm); const edited = project([]); for (const [k, v] of warm.products) edited.products.set(k, v); const first = [...edited.products.keys()][0]; edited.products.set(first, { ...edited.products.get(first)!, name: "edited product name" } as never);
      const t1 = performance.now(); productIndex(edited); const incr = performance.now() - t1; const incrementalUsed = indexStats.incremental === 1;
      resetProductIndexCache(); const edited2 = project([]); for (const [k, v] of edited.products) edited2.products.set(k, v); const t2 = performance.now(); productIndex(edited2); const fullAgain = performance.now() - t2;
      let i = 0; const lookup = time(() => { findEntities(`Ram Sharma 0 ko 2 packet ${pick(i++)} udhaar de do`, book); }, 300);
      const warmBind = time(() => { bind(`Ram Sharma 0 ko 2 packet ${pick(i++)} udhaar de do`, book, "CREDIT_SALE"); }, 200);
      const safety = time(() => { assessCommand({ text: `Ram Sharma 0 ko 2 packet ${pick(i++)} udhaar de do`, book }); }, 200);
      sizes[n] = { products: book.products.size, customers: book.customers.size, indexBuild_ms: +build.toFixed(2), incrementalUpdate_ms: +incr.toFixed(2), incrementalUsed, fullRebuildSameBook_ms: +fullAgain.toFixed(2), indexHeap_MB: +(heap / 1048576).toFixed(2), findEntities: lookup, bind: warmBind, safetyVerdict: safety };
    }
    out.bySize = sizes;
    const cat = MemoryCatalogue.from(catalogueBytes()); const book = bookOf(1000, 400);
    out.publicCatalogue = { rows: 22008, suggest: time(() => { cat.suggest?.("maggi noodles", 5); }, 300) };
    out.arbitration = time(() => { arbitrateRead(pad(tokenize("kitna munafa hua bikri mein aaj")), "GET_PROFIT"); }, 5000);
    out.numeric = time(() => { analyseNumeric("Ram ne paanch sau aur pachhattar rupaye diye, 2 kilo aur dhai litre"); }, 2000);
    out.coldFirstCall = (() => { const b = bookOf(22000, 400); const a = performance.now(); findEntities("2 packet maggi", b); return +(performance.now() - a).toFixed(1); })();
    void book; fs.writeFileSync(OUT, JSON.stringify(out, null, 2) + "\n"); expect(out).toBeTruthy();
  }, 300_000);
});
