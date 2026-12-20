// Ledger scale benchmark on the real code: build N sales, time create() (per-event stamping), full rebuild project(), and insights.
// Node only (no IndexedDB, no browser): browser save latency is measured separately. Run: npx tsx tests/bench/bench-ledger.ts [N]
import { DeviceCore } from "../../shared/core/ledger/device";
import { project } from "../../shared/core/ledger/project";
import { lineTotal } from "../../shared/core/ledger/money";
const N = Number(process.argv[2] ?? 10000);
const d = new DeviceCore({ deviceId: "d1", deviceName: "bench", actorId: "u1", actorName: "Owner", role: "owner" }, () => 1);
const P = 200, C = 300;
for (let i = 0; i < P; i++) d.create({ k: "PRODUCT_SAVED", productId: "p" + i, name: "Item " + i, aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000 + i, rateBase: 1, lowStockBase: 5, isNew: true, openingBase: 1_000_000 });
for (let i = 0; i < C; i++) d.create({ k: "CUSTOMER_SAVED", customerId: "c" + i, name: "Cust " + i, isNew: true, openingDuePaise: 5000 });
const lat: number[] = [];
for (let i = 0; i < N; i++) {
  const p = i % P, q = 1 + (i % 5), rate = 1000 + p, line = lineTotal(q, rate, 1), cust = i % 3 ? "c" + (i % C) : undefined;
  const t0 = performance.now();
  d.create({ k: "SALE", customerId: cust, lines: [{ productId: "p" + p, qtyBase: q, ratePaise: rate, rateBase: 1, linePaise: line }], totalPaise: line, paidPaise: cust ? 0 : line });
  lat.push(performance.now() - t0);
}
const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.floor(p * a.length)];
const evs = [...d.events.values()];
const t1 = performance.now(); const book = project(evs); const rebuild = performance.now() - t1;
const mem = process.memoryUsage();
console.log(JSON.stringify({ events: evs.length, createP50ms: +pct(lat, 0.5).toFixed(3), createP95ms: +pct(lat, 0.95).toFixed(3), createP99ms: +pct(lat, 0.99).toFixed(3), fullRebuildMs: Math.round(rebuild), products: book.products.size, heapMB: Math.round(mem.heapUsed / 1048576) }));
