// The owner's money report for a range of days. Pure and read-only; every figure is added up from the shop's own accepted entries.
//  - Sales are bills that still stand. Repayments of old udhaar are collections, never sales.
//  - Cost of goods uses one rule, the same as Tara's "report.profit" (tests hold the two together): the shop's average over receipts with a
//    written cost, else the buying cost saved on the item. A sale with neither is NOT given a cost: it is left out of profit and reported.
//  - Losses (date passed, damaged, lost) are kept apart from gross profit and valued only where a cost is known.
import { mulDiv } from "../ledger/money";
import type { Projection } from "../ledger/project";
import { projectBatches } from "./batches";
import { refundsOf } from "./accounting";
import { moneyFlow, paymentSummary, type ModeTotals, type MoneyFlow } from "./payments";

export type ProductProfit = { productId: string; qtyBase: number; revenuePaise: number; costedRevenuePaise: number; costPaise: number; /** null = no buying cost known for any of it */ profitPaise: number | null; marginBps: number | null; uncostedPaise: number };
export type DayProfit = { day: string; at: number; revenuePaise: number; profitPaise: number; uncostedPaise: number; bills: number };
export type Loss = { why: "expired" | "damaged" | "write_off"; count: number; paise: number; /** entries whose cost is not known: counted, not valued */ unvalued: number };
export type ProfitReport = {
  from: number; to: number; bills: number;
  revenuePaise: number; costedRevenuePaise: number; uncostedRevenuePaise: number; uncostedLines: number; uncostedProducts: string[];
  costPaise: number; grossProfitPaise: number; marginBps: number | null;
  /** true only when every sale in the range has a known cost */
  complete: boolean;
  products: ProductProfit[]; days: DayProfit[];
  losses: Loss[]; lossPaise: number; lossUnvalued: number;
  refunds: { count: number; moneyBackPaise: number; udhaarCutPaise: number; salesCutPaise: number };
  /** how the standing bills were settled */ modes: ModeTotals; /** cash and UPI in and out */ money: MoneyFlow; collectedPaise: number;
  outstandingPaise: number; advancePaise: number;
};

/** Average buying cost: paise `v` for `q` base units. null = nobody wrote a cost. */
export function costRule(book: Projection): (productId: string) => { v: number; q: number } | null {
  const pool = new Map<string, { q: number; v: number }>();
  for (const e of book.events) if (e.data.k === "STOCK_IN" && e.data.costPaise !== undefined && !book.reversedBy.has(e.id)) {
    const p = pool.get(e.data.productId) ?? { q: 0, v: 0 }; p.q += e.data.qtyBase; p.v += e.data.costPaise; pool.set(e.data.productId, p);
  }
  return (id) => { const a = pool.get(id); if (a && a.q > 0) return a; const p = book.products.get(id); return p?.costPaise !== undefined ? { v: p.costPaise, q: p.rateBase } : null; };
}
const signedBps = (n: number, of: number) => (of > 0 ? (n < 0 ? -1 : 1) * mulDiv(Math.abs(n), 10_000, of) : null);

/** `[from, to)` in milliseconds. Returns null for anyone who may not see costs, so a screen cannot leak them by mistake. */
export function profitReport(book: Projection, viewer: "owner" | "helper", from: number, to: number, tzOffsetMin = 330): ProfitReport | null {
  if (viewer !== "owner") return null;
  const cost = costRule(book), prod = new Map<string, ProductProfit>(), days = new Map<string, DayProfit>(), none = new Set<string>();
  const dayOf = (at: number) => new Date(at + tzOffsetMin * 60_000).toISOString().slice(0, 10);
  let revenue = 0, costed = 0, uncosted = 0, lines = 0, cogs = 0, bills = 0;
  for (const e of book.events) {
    if (e.data.k !== "SALE" || book.reversedBy.has(e.id) || e.at < from || e.at >= to) continue;
    const k = dayOf(e.at), d = days.get(k) ?? { day: k, at: Date.parse(k + "T00:00:00Z") - tzOffsetMin * 60_000, revenuePaise: 0, profitPaise: 0, uncostedPaise: 0, bills: 0 };
    days.set(k, d); d.bills++; bills++;
    for (const l of e.data.lines) {
      const p = prod.get(l.productId) ?? { productId: l.productId, qtyBase: 0, revenuePaise: 0, costedRevenuePaise: 0, costPaise: 0, profitPaise: null, marginBps: null, uncostedPaise: 0 };
      prod.set(l.productId, p);
      revenue += l.linePaise; d.revenuePaise += l.linePaise; p.revenuePaise += l.linePaise; p.qtyBase += l.qtyBase;
      const c = cost(l.productId);
      if (!c) { uncosted += l.linePaise; lines++; none.add(l.productId); p.uncostedPaise += l.linePaise; d.uncostedPaise += l.linePaise; continue; }
      const v = mulDiv(l.qtyBase, c.v, c.q);
      costed += l.linePaise; cogs += v; p.costedRevenuePaise += l.linePaise; p.costPaise += v; d.profitPaise += l.linePaise - v;
    }
  }
  for (const p of prod.values()) if (p.costedRevenuePaise > 0 || (p.revenuePaise === 0 && cost(p.productId))) { p.profitPaise = p.costedRevenuePaise - p.costPaise; p.marginBps = signedBps(p.profitPaise, p.costedRevenuePaise); }

  const batches = projectBatches(book, { viewer: "owner", tzOffsetMin }).batches;
  const loss = { expired: { count: 0, paise: 0, unvalued: 0 }, damaged: { count: 0, paise: 0, unvalued: 0 }, write_off: { count: 0, paise: 0, unvalued: 0 } };
  for (const e of book.events) {
    const x = e.data; if (x.k !== "STOCK_ADJUST" || x.deltaBase >= 0 || book.reversedBy.has(e.id) || e.at < from || e.at >= to) continue;
    if (x.why !== "expired" && x.why !== "damaged" && x.why !== "write_off") continue;
    // the batch's own cost when every receipt of it has one, else the item's average
    const b = x.batchId ? batches.get(x.batchId) : undefined, c = b && b.costPaise !== null && b.costPaise > 0 && b.qtyReceived > 0 ? { v: b.costPaise, q: b.qtyReceived } : cost(x.productId);
    const L = loss[x.why]; L.count++; if (c) L.paise += mulDiv(-x.deltaBase, c.v, c.q); else L.unvalued++;
  }
  const losses = (["expired", "damaged", "write_off"] as const).map((why) => ({ why, ...loss[why] }));

  const refunds = { count: 0, moneyBackPaise: 0, udhaarCutPaise: 0, salesCutPaise: 0 };
  for (const r of refundsOf(book)) if (r.rec && r.at >= from && r.at < to) { refunds.count++; refunds.moneyBackPaise += r.rec.amountPaise; refunds.udhaarCutPaise += Math.max(0, -r.rec.dueChangePaise); refunds.salesCutPaise += r.rec.originalTotalPaise - r.rec.keptTotalPaise; }

  const modes = paymentSummary(book, from, to);
  let outstanding = 0, advance = 0; for (const s of book.due.values()) { if (s.value > 0) outstanding += s.value; else advance -= s.value; }
  return {
    from, to, bills, revenuePaise: revenue, costedRevenuePaise: costed, uncostedRevenuePaise: uncosted, uncostedLines: lines, uncostedProducts: [...none],
    costPaise: cogs, grossProfitPaise: costed - cogs, marginBps: signedBps(costed - cogs, costed), complete: lines === 0,
    products: [...prod.values()].sort((a, b) => (b.profitPaise ?? -Infinity) - (a.profitPaise ?? -Infinity) || b.revenuePaise - a.revenuePaise || (a.productId < b.productId ? -1 : 1)),
    days: [...days.values()].sort((a, b) => a.at - b.at),
    losses, lossPaise: losses.reduce((a, l) => a + l.paise, 0), lossUnvalued: losses.reduce((a, l) => a + l.unvalued, 0),
    refunds, modes, money: moneyFlow(book, from, to), collectedPaise: modes.repaidCashPaise + modes.repaidUpiPaise + modes.unlabelledRepaidPaise, outstandingPaise: outstanding, advancePaise: advance,
  };
}
