// Plain-arithmetic "what is selling" view. Everything is counted from this shop's own entries.
// Integer maths only. These are estimates from past sales, never promises; the screen says so.
import type { Projection } from "./project";

const DAY = 86_400_000;
export type Insights = {
  /** how many days of sales history exist, and whether it is enough to forecast */
  spanDays: number; saleCount: number; enough: boolean;
  today: { paise: number; bills: number };
  week: { paise: number; bills: number; prevPaise: number };
  /** last 7 days, oldest first */
  daily: { dayStart: number; paise: number }[];
  /** best sellers in the last 30 days (by money) */
  top: { productId: string; qtyBase: number; paise: number }[];
  /** in stock but not sold for `slowDays` (or never sold, once there is enough history) */
  slow: { productId: string; stockBase: number; lastSoldAt: number | null }[];
  /** will run out soon at the recent pace */
  runout: { productId: string; stockBase: number; daysLeft: number; suggestBase: number }[];
  /** customers who owe, biggest first */
  chase: { customerId: string; duePaise: number; lastPaidAt: number | null; lastSaleAt: number | null }[];
};

export const SLOW_DAYS = 14, WINDOW_DAYS = 14, RUNOUT_DAYS = 7, ORDER_DAYS = 14;

export function insights(book: Projection, now: number): Insights {
  const dayStart = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const today0 = dayStart(now);
  const sales = book.events.filter((e) => e.data.k === "SALE" && book.status.get(e.id) === "applied");
  const first = sales.reduce((a, e) => Math.min(a, e.at), sales.length ? Infinity : now); // not Math.min(...all): that breaks at about 100,000 bills
  const spanDays = Math.max(0, Math.floor((now - first) / DAY));
  const out: Insights = { spanDays, saleCount: sales.length, enough: sales.length >= 5 && spanDays >= 3, today: { paise: 0, bills: 0 }, week: { paise: 0, bills: 0, prevPaise: 0 }, daily: [], top: [], slow: [], runout: [], chase: [] };

  for (let i = 6; i >= 0; i--) out.daily.push({ dayStart: today0 - i * DAY, paise: 0 });
  const perProd = new Map<string, { qty30: number; paise30: number; qtyW: number; last: number }>();
  for (const e of sales) {
    if (e.data.k !== "SALE") continue;
    const age = now - e.at;
    if (e.at >= today0) { out.today.paise += e.data.totalPaise; out.today.bills++; }
    // seven calendar days, today included: the same days the bars on the Report page show
    if (e.at >= today0 - 6 * DAY) { out.week.paise += e.data.totalPaise; out.week.bills++; } else if (e.at >= today0 - 13 * DAY) out.week.prevPaise += e.data.totalPaise;
    const slot = out.daily.find((d) => e.at >= d.dayStart && e.at < d.dayStart + DAY); if (slot) slot.paise += e.data.totalPaise;
    for (const l of e.data.lines) {
      const p = perProd.get(l.productId) ?? { qty30: 0, paise30: 0, qtyW: 0, last: 0 };
      if (age < 30 * DAY) { p.qty30 += l.qtyBase; p.paise30 += l.linePaise; }
      if (age < WINDOW_DAYS * DAY) p.qtyW += l.qtyBase;
      p.last = Math.max(p.last, e.at); perProd.set(l.productId, p);
    }
  }
  out.top = [...perProd].filter(([, v]) => v.paise30 > 0).sort((a, b) => b[1].paise30 - a[1].paise30 || a[0].localeCompare(b[0])).slice(0, 5).map(([productId, v]) => ({ productId, qtyBase: v.qty30, paise: v.paise30 }));

  const window = Math.max(1, Math.min(WINDOW_DAYS, spanDays));
  for (const p of book.products.values()) {
    const stock = book.stock.get(p.productId)?.value ?? p.openingBase ?? 0;
    const v = perProd.get(p.productId);
    if (out.enough && stock > 0 && spanDays >= SLOW_DAYS && (!v || now - v.last >= SLOW_DAYS * DAY)) out.slow.push({ productId: p.productId, stockBase: stock, lastSoldAt: v?.last ?? null });
    if (out.enough && v && v.qtyW > 0 && stock >= 0) {
      const daysLeft = Math.floor((stock * window) / v.qtyW);
      if (daysLeft <= RUNOUT_DAYS) out.runout.push({ productId: p.productId, stockBase: stock, daysLeft, suggestBase: Math.max(0, Math.ceil((v.qtyW * ORDER_DAYS) / window) - stock) });
    }
  }
  out.slow.sort((a, b) => b.stockBase - a.stockBase);
  out.runout.sort((a, b) => a.daysLeft - b.daysLeft);

  // once through the book, not once for each customer who owes
  const paid = new Map<string, number>(), took = new Map<string, number>(), later = (m: Map<string, number>, id: string, at: number) => m.set(id, Math.max(m.get(id) ?? 0, at));
  for (const e of book.events) {
    const d = e.data; if ((d.k !== "PAYMENT" && d.k !== "SALE" && d.k !== "CREDIT_GIVEN") || !d.customerId || book.status.get(e.id) !== "applied") continue;
    later(d.k === "PAYMENT" ? paid : took, d.customerId, e.at);
  }
  for (const c of book.customers.values()) {
    const due = book.due.get(c.customerId)?.value ?? c.openingDuePaise ?? 0;
    if (due <= 0) continue;
    out.chase.push({ customerId: c.customerId, duePaise: due, lastPaidAt: paid.get(c.customerId) ?? null, lastSaleAt: took.get(c.customerId) ?? null });
  }
  out.chase.sort((a, b) => b.duePaise - a.duePaise || a.customerId.localeCompare(b.customerId));
  return out;
}
