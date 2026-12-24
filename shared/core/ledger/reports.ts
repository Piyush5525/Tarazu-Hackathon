// Server-side business reports, all derived from the same event set and the same project() the phones use. Integer paise only.
// Phase 2 (assistant, predictions) should call this, never recompute money itself.
import { mulDiv } from "./money";
import { moneyFlow, type MoneyFlow } from "../shop/payments";
import { costRule } from "../shop/profit";
import { project, summarize, type Projection } from "./project";
import type { Ev } from "./types";

export type Report = {
  from: number | null; to: number | null; eventCount: number;
  sales: { totalPaise: number; cashPaise: number; creditPaise: number; count: number };
  /** cash and UPI that came in and went back, the same figures the phones show. `cashCollected` below only splits the bills that still stand. */
  money: MoneyFlow;
  cashCollected: { saleCashPaise: number; repaymentsPaise: number; totalPaise: number };
  outstanding: { totalPaise: number; advancePaise: number; byCustomer: { customerId: string; name: string; duePaise: number; disputed: boolean }[] };
  inventory: { lowStock: { productId: string; name: string; stockBase: number; minBase: number }[]; valuationPaise: number; valuedItems: number; unvaluedItems: number };
  profit: { grossPaise: number; saleLinesCounted: number; saleLinesWithoutCost: number } | null;
  byActor: { actorId: string; name: string; role: string; counts: Record<string, number>; salesPaise: number; paymentsPaise: number }[];
  daily: { day: string; salesPaise: number; bills: number }[];
  openConflicts: number;
};
const day = (at: number) => new Date(at + 5.5 * 3600_000).toISOString().slice(0, 10); // India (UTC+5:30) calendar day

/** `withCost` = the caller may see cost and profit (owner). A helper's report has profit = null and no valuation. */
export function buildReport(events: Iterable<Ev>, opts: { from?: number; to?: number; withCost: boolean }): Report {
  const book: Projection = project(events), from = opts.from ?? -Infinity, to = opts.to ?? Infinity;
  const s = summarize(book, from, to);
  const inRange = (e: Ev) => e.at >= from && e.at < to;
  const byActor = new Map<string, Report["byActor"][number]>(), daily = new Map<string, { salesPaise: number; bills: number }>();
  const cost = costRule(book); // the one buying-cost rule of the app: the owner's screens and Tara say the same profit
  let gross = 0, counted = 0, nocost = 0;
  for (const e of book.events) {
    if (!inRange(e)) continue;
    const a = byActor.get(e.actorId) ?? { actorId: e.actorId, name: e.actorName, role: e.actorRole, counts: {}, salesPaise: 0, paymentsPaise: 0 };
    a.counts[e.data.k] = (a.counts[e.data.k] ?? 0) + 1;
    const live = !book.reversedBy.has(e.id);
    if (e.data.k === "SALE" && live) {
      a.salesPaise += e.data.totalPaise;
      const d = daily.get(day(e.at)) ?? { salesPaise: 0, bills: 0 }; d.salesPaise += e.data.totalPaise; d.bills++; daily.set(day(e.at), d);
      for (const l of e.data.lines) {
        const c = cost(l.productId); if (!c) { nocost++; continue; }
        gross += l.linePaise - mulDiv(l.qtyBase, c.v, c.q); counted++;
      }
    }
    if (e.data.k === "PAYMENT" && live) a.paymentsPaise += e.data.amountPaise;
    byActor.set(e.actorId, a);
  }
  let valuation = 0, valued = 0, unvalued = 0;
  const low: Report["inventory"]["lowStock"] = [];
  for (const [id, st] of book.stock) {
    const p = book.products.get(id); if (!p) continue;
    if (st.value <= p.lowStockBase) low.push({ productId: id, name: p.name, stockBase: st.value, minBase: p.lowStockBase });
    if (opts.withCost) { const c = cost(id); if (!c) unvalued++; else { valuation += mulDiv(Math.max(0, st.value), c.v, c.q); valued++; } }
  }
  const dues = [...book.due].map(([customerId, st]) => ({ customerId, name: book.customers.get(customerId)?.name ?? customerId, duePaise: st.value, disputed: st.disputed })).filter((d) => d.duePaise !== 0).sort((a, b) => b.duePaise - a.duePaise || (a.customerId < b.customerId ? -1 : 1));
  return {
    from: Number.isFinite(from) ? from : null, to: Number.isFinite(to) ? to : null, eventCount: book.events.length,
    sales: { totalPaise: s.salesPaise, cashPaise: s.cashSalesPaise, creditPaise: s.salesPaise - s.cashSalesPaise, count: s.saleCount },
    money: moneyFlow(book, from, to),
    cashCollected: { saleCashPaise: s.cashSalesPaise, repaymentsPaise: s.paymentsPaise, totalPaise: s.cashInPaise },
    outstanding: { totalPaise: s.outstandingPaise, advancePaise: s.advancePaise, byCustomer: dues },
    inventory: { lowStock: low.sort((a, b) => (a.productId < b.productId ? -1 : 1)), valuationPaise: valuation, valuedItems: valued, unvaluedItems: unvalued },
    profit: opts.withCost ? { grossPaise: gross, saleLinesCounted: counted, saleLinesWithoutCost: nocost } : null,
    byActor: [...byActor.values()].sort((a, b) => (a.actorId < b.actorId ? -1 : 1)),
    daily: [...daily].sort(([a], [b]) => (a < b ? -1 : 1)).map(([d, v]) => ({ day: d, ...v })),
    openConflicts: s.openConflicts,
  };
}
