// Every kind of money and stock entry, at random, on two phones, against a book that this test keeps itself with its own arithmetic (whole
// numbers, BigInt rounding). Nothing of the app's money code is used to work out what is expected. All places that show money must agree:
// ledger, dashboard, owner's report, the shop computer's report, day by day, and Tara.
import { describe, expect, it } from "vitest";
import { project, summarize, type Projection } from "@/core/ledger/project";
import { buildReport } from "@/core/ledger/reports";
import { moneyFlow } from "@/core/shop/payments";
import { profitReport } from "@/core/shop/profit";
import { TaraCommands } from "@/core/shop/tara-commands";
import { auditAccounts } from "@/core/shop/accounting";
import { clock, D, makeShop, ok, type Phone } from "./harness";

type Way = "cash" | "upi"; const DAY = 86_400_000, T0 = Date.UTC(2025, 0, 10, 4, 0);
/** a x b / c, halves up: the test's own */
const share = (a: number, b: number, c: number) => Number((2n * BigInt(a) * BigInt(b) + BigInt(c)) / (2n * BigInt(c)));
const rng = (seed: number) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
type Item = { id: string; rate: number; per: number; /** saved buying price for `per` */ saved?: number; inQty: number; inCost: number; stock: number };
type Bill = { id: string; at: number; way: Way; who?: string; lines: { it: Item; qty: number; rate: number }[]; paid: number; lost: boolean; gone: boolean };
type Money = { at: number; way: Way; paise: number; bill?: Bill; out?: boolean };
const total = (b: Bill) => b.lines.reduce((a, l) => a + share(l.qty, l.rate, l.it.per), 0);

class Hand {
  items: Item[] = []; due = new Map<string, number>(); bills: Bill[] = []; repaid: Money[] = []; back: Money[] = []; returned: { bill: Bill; paise: number; money: number }[] = [];
  owe(c: string, p: number) { this.due.set(c, (this.due.get(c) ?? 0) + p); }
  /** goods come back: first the unpaid part of the bill gets smaller, then money goes back */
  take(b: Bill, i: number, qty: number, via: Way, at: number) {
    const was = total(b); b.lines[i].qty -= qty; b.lines[i].it.stock += qty; b.lines = b.lines.filter((l) => l.qty > 0); const cut = was - total(b), unpaid = was - b.paid, off = Math.min(unpaid, cut), money = cut - off;
    if (off) this.owe(b.who!, -off); b.paid -= money; this.returned.push({ bill: b, paise: cut, money }); if (money) this.back.push({ at, way: via, paise: money, out: true }); return money;
  }
  cancel(b: Bill) { for (const l of b.lines) l.it.stock += l.qty; if (b.who) this.owe(b.who, -(total(b) - b.paid)); b.gone = true; }
  cost(it: Item, qty: number): number | null { return it.inQty ? share(qty, it.inCost, it.inQty) : it.saved !== undefined ? share(qty, it.saved, it.per) : null; }
  want(from = 0, to = Infinity) {
    const inside = (at: number) => at >= from && at < to, w = { gross: 0, returned: 0, net: 0, bills: 0, cashIn: 0, cashOut: 0, upiIn: 0, upiOut: 0, upiLost: 0, cogs: 0, costed: 0, uncosted: 0 };
    const came = (at: number, way: Way, p: number, lost = false) => { if (!inside(at)) return; if (lost && way === "upi") w.upiLost += p; else if (way === "cash") w.cashIn += p; else w.upiIn += p; };
    for (const r of this.returned) if (inside(r.bill.at)) { w.returned += r.paise; w.gross += r.paise; }
    for (const r of this.returned) came(r.bill.at, r.bill.way, r.money, r.bill.lost);
    for (const b of this.bills) if (!b.gone && b.lines.length && inside(b.at)) { w.bills++; const t = total(b); w.net += t; w.gross += t; came(b.at, b.way, b.paid, b.lost); for (const l of b.lines) { const c = this.cost(l.it, l.qty), p = share(l.qty, l.rate, l.it.per); if (c === null) w.uncosted += p; else { w.costed += p; w.cogs += c; } } }
    for (const m of this.repaid) came(m.at, m.way, m.paise); for (const m of this.back) if (inside(m.at)) { if (m.way === "cash") w.cashOut += m.paise; else w.upiOut += m.paise; }
    return w;
  }
}
const pay = (w: Way) => (w === "upi" ? { method: "upi" as const, source: "shopkeeper_attested" as const } : { method: "cash" as const });
const seen = (f: ReturnType<typeof moneyFlow>) => ({ gross: f.grossSalesPaise, returned: f.returnedGoodsPaise, net: f.netSalesPaise, bills: f.bills, cashIn: f.cash.receivedPaise, cashOut: f.cash.refundedPaise, upiIn: f.upi.receivedPaise, upiOut: f.upi.refundedPaise, upiLost: f.upiNotReceivedPaise });

async function play(seed: number, steps: number) {
  clock.now = T0; const r = rng(seed), pick = <T,>(l: T[]) => l[Math.floor(r() * l.length)], s = await makeShop(), O = s.owner, H = s.helper, hand = new Hand(); let n = 0; const id = () => D(++n), way = (): Way => (r() < 0.5 ? "cash" : "upi");
  const item = (name: string, x: { rate: number; per?: number; saved?: number; open?: number; unit?: string }) => { const it: Item = { id: "item-" + name.toLowerCase() + "01", rate: x.rate, per: x.per ?? 1, saved: x.saved, inQty: 0, inCost: 0, stock: x.open ?? 0 }; O.make({ k: "PRODUCT_SAVED", productId: it.id, name, aliases: [], baseUnit: (x.unit ?? "pc") as never, unitLabel: x.unit === "g" ? "kg" : "pc", ratePaise: it.rate, rateBase: it.per, costPaise: it.saved, lowStockBase: 0, isNew: true, openingBase: it.stock }); hand.items.push(it); };
  item("Soap", { rate: 4500, saved: 3710, open: 5000 }); item("Sugar", { rate: 4333, per: 1000, saved: 3907, open: 900_000, unit: "g" }); item("Toy", { rate: 9900, open: 5000 }); /* nobody wrote what it cost */ item("Tea", { rate: 1099, open: 5000 }); // its cost comes only with a delivery
  for (const [c, open] of [["cust-asha01", 25_000], ["cust-asha02", 0], ["cust-ravi01", 0]] as const) { O.make({ k: "CUSTOMER_SAVED", customerId: c, name: c.startsWith("cust-asha") ? "Asha" : "Ravi", isNew: true, openingDuePaise: open }); hand.due.set(c, open); } // two customers with the same name
  await O.sync(); await H.sync(); const both = async () => { await O.sync(); await H.sync(); await O.sync(); };
  for (let i = 0; i < steps; i++) {
    clock.now += Math.floor(r() * 90) * 60_000; const ph: Phone = r() < 0.55 ? O : H, x = r(), it = pick(hand.items), who = pick([...hand.due.keys()]);
    if (x < 0.42) {
      const lines = [it, ...(r() < 0.4 ? [pick(hand.items.filter((y) => y !== it))] : [])].map((y) => ({ it: y, qty: y.per > 1 ? 50 + Math.floor(r() * 2400) : 1 + Math.floor(r() * 6), rate: y.rate })), b: Bill = { id: "", at: clock.now, way: way(), lines, paid: 0, lost: false, gone: false }, t = total(b), k = r();
      b.paid = k < 0.6 ? t : k < 0.8 ? 0 : Math.floor(t * r()); if (b.paid < t || r() < 0.2) b.who = who;
      const e = ok(await ph.cmd.completeSale({ saleId: id(), paid: b.paid === t ? "full" : b.paid === 0 ? "none" : b.paid, ...(b.who ? { customerId: b.who } : {}), ...(b.paid ? { pay: pay(b.way) } : {}), lines: lines.map((l) => ({ productId: l.it.id, qtyBase: l.qty })) } as never)).events[0]; b.id = e.id;
      expect((e.data as { totalPaise: number }).totalPaise).toBe(t); for (const l of lines) l.it.stock -= l.qty; if (b.who) hand.owe(b.who, t - b.paid); hand.bills.push(b);
    } else if (x < 0.54) { const p = 100 + Math.floor(r() * 9000), w = way(); ph.make({ k: "PAYMENT", customerId: who, amountPaise: p, pay: pay(w) }, { opId: id() }); hand.owe(who, -p); hand.repaid.push({ at: clock.now, way: w, paise: p }); }
    else if (x < 0.58) { const p = 100 * (1 + Math.floor(r() * 50)); ph.make({ k: "CREDIT_GIVEN", customerId: who, amountPaise: p }, { opId: id() }); hand.owe(who, p); }
    else if (x < 0.75) { // goods come back; only bills the owner's phone has
      const b = pick(hand.bills.filter((y) => !y.gone && y.lines.length && O.book.byId.has(y.id))); if (!b) continue; const k = Math.floor(r() * b.lines.length), l = b.lines[k], q = r() < 0.3 ? l.qty : 1 + Math.floor(r() * l.qty), via = way(), p = l.it.id;
      const res = ok(await O.cmd.refundSale({ returnId: id(), saleEventId: b.id, returns: [{ productId: p, qtyBase: q }], refundVia: via })); expect(res.refundPaise).toBe(hand.take(b, k, q, via, clock.now)); if (res.keptSaleId) b.id = res.keptSaleId;
    } else if (x < 0.79) { const b = pick(hand.bills.filter((y) => !y.gone && y.lines.length && O.book.byId.has(y.id))); if (!b) continue; O.make({ k: "REVERSAL", targetId: b.id }, { opId: id() }); hand.cancel(b); }
    else if (x < 0.85) { const q = it.per > 1 ? 1000 * (1 + Math.floor(r() * 20)) : 1 + Math.floor(r() * 40), c = r() < 0.7 && it.id !== "item-toy01" ? share(q, it.rate, it.per) - Math.floor(r() * 3000) : undefined, cost = c === undefined ? undefined : Math.max(0, c); ok(await O.cmd.receive({ draftId: id(), productId: it.id, qtyBase: q, costPaise: cost } as never)); it.stock += q; if (cost !== undefined) { it.inQty += q; it.inCost += cost; } }
    else if (x < 0.88) { it.rate += 1 + Math.floor(r() * 300); const p = O.book.products.get(it.id)!; O.make({ k: "PRODUCT_SAVED", productId: it.id, name: p.name, aliases: [], baseUnit: p.baseUnit, unitLabel: p.unitLabel, ratePaise: it.rate, rateBase: it.per, costPaise: it.saved, lowStockBase: 0 } as never, { opId: id() }); await both(); }
    else if (x < 0.91) { const u = pick(hand.bills.filter((y) => !y.gone && !y.lost && y.way === "upi" && y.paid > 0 && O.book.byId.has(y.id))); if (!u) continue; ok(await O.cmd.reconcilePayment({ opId: id(), targetId: u.id, status: "failed" })); u.lost = true; }
    else if (x < 0.94) { const q = 1 + Math.floor(r() * 3); O.make({ k: "STOCK_ADJUST", productId: it.id, deltaBase: -q, why: "damaged" }, { opId: id() }); it.stock -= q; }
    else await both();
  }
  await both(); await H.sync(); return { O, H, hand };
}
async function check(book: Projection, hand: Hand, sink: Phone["sink"], owner: boolean) {
  const w = hand.want(), { cogs, costed, uncosted, ...flow } = w;
  expect(Object.fromEntries([...hand.due.keys()].map((c) => [c, book.due.get(c)?.value ?? 0]))).toEqual(Object.fromEntries(hand.due)); expect(Object.fromEntries(hand.items.map((i) => [i.id, book.stock.get(i.id)?.value]))).toEqual(Object.fromEntries(hand.items.map((i) => [i.id, i.stock])));
  expect(seen(moneyFlow(book))).toEqual(flow); expect(summarize(book).salesPaise).toBe(w.net); expect(summarize(book).outstandingPaise).toBe([...hand.due.values()].reduce((a, v) => a + Math.max(0, v), 0)); expect(auditAccounts(book).issues).toEqual([]);
  for (let d = 0; d * DAY + T0 < clock.now + DAY; d++) { const a = Date.UTC(2025, 0, 9, 18, 30) + d * DAY, { cogs: _c, costed: _d, uncosted: _u, ...f } = hand.want(a, a + DAY); expect({ d, ...seen(moneyFlow(book, a, a + DAY)) }).toEqual({ d, ...f }); }
  if (!owner) { expect(profitReport(book, "helper", 0, Infinity)).toBeNull(); return; }
  const p = profitReport(book, "owner", 0, Infinity)!, srv = buildReport(book.events, { withCost: true });
  expect({ net: p.revenuePaise, costed: p.costedRevenuePaise, uncosted: p.uncostedRevenuePaise, cogs: p.costPaise, profit: p.grossProfitPaise }).toEqual({ net: w.net, costed, uncosted, cogs, profit: costed - cogs });
  expect(seen(srv.money)).toEqual(flow); expect(srv.profit!.grossPaise).toBe(costed - cogs); expect(srv.sales.totalPaise).toBe(w.net); expect(srv.daily.reduce((a, d) => a + d.salesPaise, 0)).toBe(w.net);
  const t = new TaraCommands({ sink, now: () => clock.now, tzOffsetMin: 330 }), ask = async (command: string) => ((await t.execute({ command, input: { from: "2025-01-01", to: "2026-12-31" } } as never)) as unknown as { data: { numbers: Record<string, number> } }).data.numbers;
  const a = await ask("report.sales"), b = await ask("report.profit");
  expect([a.receivedCashPaise, a.refundedCashPaise, a.netCashPaise, a.receivedUpiPaise, a.refundedUpiPaise, a.netUpiPaise, a.upiNotReceivedPaise]).toEqual([w.cashIn, w.cashOut, w.cashIn - w.cashOut, w.upiIn, w.upiOut, w.upiIn - w.upiOut, w.upiLost]);
  expect([b.revenuePaise, b.costedRevenuePaise, b.costOfGoodsPaise, b.profitOnCostedPaise, b.uncostedRevenuePaise]).toEqual([w.net, costed, cogs, costed - cogs, uncosted]);
}

describe("money and stock, every kind of entry against a hand-kept book", () => {
  const first = Number(process.env.FINANCE_FIRST ?? 1), seeds = Array.from({ length: Number(process.env.FINANCE_SEEDS ?? 12) }, (_, i) => first + i);
  it.each(seeds)("seed %i: both phones, every screen, every day, Tara, and the same entries read in another order", async (seed) => {
    const { O, H, hand } = await play(seed, 140); await check(O.book, hand, O.sink, true); await check(H.book, hand, H.sink, false);
    const r = rng(seed + 999), mixed = [...O.core.events.values()].map((e) => [r(), e] as const).sort((a, b) => a[0] - b[0]).map((x) => x[1]); await check(project(JSON.parse(JSON.stringify(mixed))), hand, O.sink, true); // as after a restore
  }, 60_000);
  it("a UPI payment that never arrived: the answer given after a part return covers the returned part too", async () => {
    clock.now = T0; const { owner: o } = await makeShop(); o.make({ k: "PRODUCT_SAVED", productId: "item-oil01", name: "Oil", aliases: [], baseUnit: "pc", unitLabel: "pc", ratePaise: 3_000, rateBase: 1, lowStockBase: 0, isNew: true, openingBase: 10 });
    const sale = ok(await o.cmd.completeSale({ saleId: D(2), paid: "full", pay: pay("upi"), lines: [{ productId: "item-oil01", qtyBase: 3 }] } as never)).events[0].id, back = ok(await o.cmd.refundSale({ returnId: D(3), saleEventId: sale, returns: [{ productId: "item-oil01", qtyBase: 1 }], refundVia: "cash" }));
    ok(await o.cmd.reconcilePayment({ opId: D(4), targetId: back.keptSaleId!, status: "failed" })); const f = moneyFlow(o.book); expect([f.upi.receivedPaise, f.upiNotReceivedPaise, f.cash.refundedPaise]).toEqual([0, 9_000, 3_000]); // Rs 90 never came, Rs 30 went out
  });
  it("a delivery with a known price changes the profit everywhere in the same way", async () => {
    clock.now = T0; const { owner: o } = await makeShop(); o.make({ k: "PRODUCT_SAVED", productId: "item-oil01", name: "Oil", aliases: [], baseUnit: "pc", unitLabel: "pc", ratePaise: 15_000, rateBase: 1, costPaise: 10_000, lowStockBase: 0, isNew: true, openingBase: 0 });
    ok(await o.cmd.receive({ draftId: D(1), productId: "item-oil01", qtyBase: 10, costPaise: 120_000 } as never)); ok(await o.cmd.completeSale({ saleId: D(2), paid: "full", lines: [{ productId: "item-oil01", qtyBase: 2 }] } as never));
    // bought at Rs 120 each, not the Rs 100 on the item's card: Rs 300 - Rs 240
    expect(profitReport(o.book, "owner", 0, Infinity)!.grossProfitPaise).toBe(6_000); const srv = buildReport(o.book.events, { withCost: true }); expect(srv.profit!.grossPaise).toBe(6_000); expect(srv.inventory.valuationPaise).toBe(8 * 12_000);
  });
});
