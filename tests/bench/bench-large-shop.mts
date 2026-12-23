// How long a person waits in a big shop. Real ledger, barcode lookup and Tara on generated (fictional) shops. Desktop Node numbers, not phone numbers.
// Run: npx tsx tests/bench/bench-large-shop.mts [products,customers,sales ...]
import os from "node:os";
import { DeviceCore } from "../../shared/core/ledger/device";
import { project } from "../../shared/core/ledger/project";
import { lineTotal } from "../../shared/core/ledger/money";
import { findByBarcode } from "../../shared/core/ledger/barcode";
import { coreSink } from "../../shared/core/shop/commands";
import { TaraGateway } from "../../shared/ai/tara/b2/gateway";
import { TaraAssistant } from "../../shared/ai/tara/b2/assistant";
const sizes = (process.argv.slice(2).length ? process.argv.slice(2) : ["100,100,1000", "1000,300,5000", "5000,1000,10000", "20000,1000,10000"]).map((x) => x.split(",").map(Number));
const A = ["Sona", "Amrit", "Gokul", "Shree", "Navya", "Tulsi", "Kiran", "Surya", "Ganga", "Mohan", "Rani", "Vijay", "Annap", "Deepa", "Laxmi"], B = ["Atta", "Dal", "Soap", "Tel", "Masala", "Chai", "Namkeen", "Biscuit", "Powder", "Shampoo", "Rice", "Poha", "Suji", "Jam", "Sauce"];
const OVER = process.env.OVERSOLD === "1"; // a shop that never wrote its opening stock: every item it sells goes below zero
const pct = (a: number[], p: number) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(p * a.length))], r1 = (n: number) => +n.toFixed(1);
const ean = (i: number) => { const s = "890" + String(100000000 + i).slice(-9); let t = 0; for (let k = 0; k < 12; k++) t += Number(s[k]) * (k % 2 ? 3 : 1); return s + ((10 - (t % 10)) % 10); };
console.log(`${os.cpus()[0].model.trim()}, Node ${process.version}. Times in ms: median / P95`);
for (const [P, C, N] of sizes) {
  let now = Date.UTC(2025, 0, 1, 4); const d = new DeviceCore({ deviceId: "d1", deviceName: "bench", actorId: "u1", actorName: "Owner", role: "owner" }, () => now);
  for (let i = 0; i < P; i++) d.create({ k: "PRODUCT_SAVED", productId: "p" + i, name: `${A[i % 15]} ${B[Math.floor(i / 15) % 15]} ${i}`, aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000 + (i % 900), rateBase: 1, lowStockBase: 5, isNew: true, openingBase: OVER ? 0 : 5000 } as never);
  for (let i = 0; i < P; i++) d.create({ k: "BARCODE_SET", productId: "p" + i, code: ean(i) } as never);
  for (let i = 0; i < C; i++) d.create({ k: "CUSTOMER_SAVED", customerId: "c" + i, name: `${A[(i * 7) % 15]} Grahak ${i}`, isNew: true, openingDuePaise: 5000 } as never);
  const sale = (i: number) => { const p = i % P, q = 1 + (i % 5), rate = 1000 + (p % 900), line = lineTotal(q, rate, 1), cust = i % 3 ? "c" + (i % C) : undefined; now += 60_000; return { k: "SALE", customerId: cust, lines: [{ productId: "p" + p, qtyBase: q, ratePaise: rate, rateBase: 1, linePaise: line }], totalPaise: line, paidPaise: cust ? 0 : line } as never; };
  for (let i = 0; i < N; i++) d.create(sale(i));
  const evs = [...d.events.values()]; let t = performance.now(); project(evs); const rebuild = performance.now() - t;
  const time = async (n: number, f: (i: number) => unknown) => { const xs: number[] = []; for (let i = 0; i < n; i++) { const a = performance.now(); await f(i); xs.push(performance.now() - a); } return `${r1(pct(xs, 0.5))} / ${r1(pct(xs, 0.95))}`; };
  void d.book; const save = await time(20, (i) => { d.create(sale(N + i)); return d.book.stock.size; });
  const pay = await time(20, (i) => { now += 60_000; d.create({ k: "PAYMENT", customerId: "c" + i, amountPaise: 100 + i, pay: { method: "cash" } } as never); return d.book.stock.size; });
  const scan = await time(200, (i) => { const x = findByBarcode(d.book, ean((i * 97) % P)) as { status?: string }; if (!x) throw new Error("scan"); return x; });
  const g = new TaraGateway({ sink: coreSink(d), shopId: "s", deviceId: "d1", actorId: "u1", now: () => now, tzOffsetMin: 330 } as never), tara = new TaraAssistant(g);
  const say = (q: (i: number) => string, kind?: string) => time(9, async (i) => { const x = await tara.say(q(i)); if (kind && x.kind !== kind) throw new Error(`${q(i)} -> ${JSON.stringify(x).slice(0, 200)}`); });
  const out = { rebuild: r1(rebuild), "save one sale": save, "save one payment": pay, "scan lookup": scan, "Tara sale preview": await say((i) => `sold 2 ${A[i % 15]} ${B[0]} ${i} for cash`), "Tara stock": await say((i) => `${A[i % 15]} ${B[0]} ${i} stock`), "Tara today's sales": await say(() => "today's sales", "answer"), "Tara all dues": await say(() => "total udhaar", "answer"), "Tara low stock": await say(() => "which items are running low", "answer") };
  console.log(`\n${P} items, ${C} customers, ${N} bills`); for (const [k, v] of Object.entries(out)) console.log("  " + k.padEnd(20) + v);
}
