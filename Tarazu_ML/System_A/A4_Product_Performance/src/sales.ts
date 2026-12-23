// Sales performance. Observed numbers are counted from records; anything adjusted for stockouts or returns is labelled estimated.
import { mulDiv } from "../../../../shared/core/ledger/money";
import type { A4Config } from "./config";
import type { FactTable, ProductSeries } from "./contract";
import { aggregate, cfgOf, makePeriod, type Agg, type Period, type PeriodSpec } from "./period";

const r3 = (x: number) => Math.round(x * 1000) / 1000;
export type CompareReason = "PREVIOUS_PERIOD_INCOMPLETE" | "PREVIOUS_PERIOD_ZERO" | "CURRENT_PERIOD_PARTIAL" | "PRODUCT_NEW_IN_PERIOD" | "FEW_OPEN_DAYS";
export interface Growth { comparable: boolean; reasons: CompareReason[]; previousNetRevenuePaise: number; previousNetUnits: number; revenueBps: number | null; unitsBps: number | null; ratePerInStockDayBps: number | null }

export interface ProductSales {
  productId: string; name: string; category: string;
  observed: { grossUnits: number; returnedUnits: number; netUnits: number; grossRevenuePaise: number; discountPaise: number; netRevenuePaise: number; returnRateBps: number | null;
    days: Agg["days"]; avgNetUnitsPerOpenDay: number | null; avgNetUnitsPerInStockDay: number | null; inStockDays: number; volatilityCvBps: number | null; eligibleDays: number };
  /** adjusted figures; never mixed into the observed ones */
  estimated: { refundPaise: number | null; demandUnitsIfAlwaysInStock: number | null; basis: string[] };
  growth: Growth;
}
export interface Completeness { complete: boolean; openDays: number; missingDays: number; noActivityDays: number; closedDays: number; partial: boolean; reasons: string[] }
export interface CategorySales { category: string; products: number; netRevenuePaise: number; netUnits: number; shareBps: number | null; growth: Growth }
export interface SalesReport {
  period: { label: string; fromDate: string; toDate: string; days: number; previous: string };
  totals: { grossUnits: number; returnedUnits: number; netUnits: number; netRevenuePaise: number; discountPaise: number; returnRateBps: number | null; growth: Growth; avgNetRevenuePerOpenDayPaise: number | null };
  completeness: Completeness;
  products: ProductSales[];
  top: string[]; lowest: string[]; lowestExcludedLowExposure: string[];
  categories: CategorySales[];
  /** money in and out of the till, kept apart from sales */
  cash: { salesPaidPaise: number; creditExtendedPaise: number; collectionsPaise: number };
}

/** signed basis points, rounded half away from zero (rises and falls round the same way) */
const bps = (cur: number, prev: number) => (prev > 0 ? (cur >= prev ? 1 : -1) * mulDiv(Math.abs(cur - prev), 10000, prev) : null);
function std(xs: number[]) { const m = xs.reduce((a, b) => a + b, 0) / xs.length; return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); }

function growthOf(ps: ProductSeries | null, t: FactTable, p: Period, cur: Agg, prev: Agg, listedDuring: boolean): Growth {
  const reasons: CompareReason[] = [];
  if (p.partial) reasons.push("CURRENT_PERIOD_PARTIAL");
  if (prev.days.missing > 0 || prev.days.noActivity + prev.days.closed > prev.days.total / 2) reasons.push("PREVIOUS_PERIOD_INCOMPLETE");
  if (listedDuring) reasons.push("PRODUCT_NEW_IN_PERIOD");
  if (cur.days.open < Math.min(3, cur.days.total)) reasons.push("FEW_OPEN_DAYS");
  if (prev.netRevenuePaise <= 0 && prev.netUnits <= 0) reasons.push("PREVIOUS_PERIOD_ZERO");
  const ok = reasons.length === 0;
  const rate = (g: Agg) => (g.inStockDays >= 3 ? g.netUnits / g.inStockDays : null), rc = rate(cur), rp = rate(prev);
  return { comparable: ok, reasons, previousNetRevenuePaise: prev.netRevenuePaise, previousNetUnits: prev.netUnits,
    revenueBps: ok ? bps(cur.netRevenuePaise, prev.netRevenuePaise) : null, unitsBps: ok ? bps(cur.netUnits, prev.netUnits) : null,
    ratePerInStockDayBps: rc !== null && rp !== null && rp > 0 && !reasons.includes("PREVIOUS_PERIOD_INCOMPLETE") && !p.partial ? Math.round(((rc - rp) / rp) * 10000) : null };
  void ps; void t;
}

export function productSales(ps: ProductSeries, t: FactTable, p: Period, cfg: A4Config): { s: ProductSales; cur: Agg; prev: Agg } {
  const cur = aggregate(ps, t, p.a, p.b), prev = aggregate(ps, t, p.prevA, p.prevB), d = cur.days;
  const avgPrice = cur.grossUnits > 0 ? cur.grossRevenuePaise : 0;
  const refund = cur.returnedUnits > 0 && avgPrice > 0 ? mulDiv(cur.returnedUnits, cur.grossRevenuePaise, cur.grossUnits) : cur.returnedUnits > 0 ? null : 0;
  const cv = cur.eligibleDaily.length >= 2 ? (() => { const m = cur.eligibleDaily.reduce((a, b) => a + b, 0) / cur.eligibleDaily.length; return m > 0 ? Math.round((std(cur.eligibleDaily) / m) * 10000) : null; })() : null;
  const basis: string[] = [];
  if (cur.returnedUnits > 0) basis.push("Refund amount is not recorded; returned units are valued at this period's average selling price.");
  let est: number | null = null;
  if (cur.inStockDays >= 3 && d.open > 0) { est = Math.round((cur.netUnits / cur.inStockDays) * d.open); basis.push("Demand if the product had always been in stock: sales per in-stock day times open days."); }
  const s: ProductSales = { productId: ps.productId, name: ps.name, category: ps.category,
    observed: { grossUnits: cur.grossUnits, returnedUnits: cur.returnedUnits, netUnits: cur.netUnits, grossRevenuePaise: cur.grossRevenuePaise, discountPaise: cur.discountPaise, netRevenuePaise: cur.netRevenuePaise,
      returnRateBps: cur.grossUnits > 0 ? mulDiv(cur.returnedUnits, 10000, cur.grossUnits) : null, days: d, avgNetUnitsPerOpenDay: d.open ? r3(cur.netUnits / d.open) : null,
      avgNetUnitsPerInStockDay: cur.inStockDays >= 1 ? r3(cur.netUnits / cur.inStockDays) : null, inStockDays: r3(cur.inStockDays), volatilityCvBps: cv, eligibleDays: d.eligible },
    estimated: { refundPaise: refund, demandUnitsIfAlwaysInStock: est, basis },
    growth: growthOf(ps, t, p, cur, prev, cur.days.notListed + prev.days.notListed > 0) };
  return { s, cur, prev };
}

export function salesReport(t: FactTable, spec: PeriodSpec, config?: Partial<A4Config>, topN = 5): SalesReport {
  const cfg = cfgOf(config), p = makePeriod(t, spec), items: ProductSales[] = [];
  const tot = { g: 0, r: 0, u: 0, rev: 0, disc: 0, prevRev: 0, prevU: 0 };
  const cat = new Map<string, { n: number; rev: number; u: number; prevRev: number; prevU: number }>();
  let open = 0, missing = 0, noAct = 0, closed = 0;
  for (const ps of [...t.products.values()].sort((a, b) => (a.productId < b.productId ? -1 : 1))) {
    const { s, cur, prev } = productSales(ps, t, p, cfg); items.push(s);
    tot.g += cur.grossUnits; tot.r += cur.returnedUnits; tot.u += cur.netUnits; tot.rev += cur.netRevenuePaise; tot.disc += cur.discountPaise; tot.prevRev += prev.netRevenuePaise; tot.prevU += prev.netUnits;
    const c = cat.get(ps.category) ?? { n: 0, rev: 0, u: 0, prevRev: 0, prevU: 0 }; c.n++; c.rev += cur.netRevenuePaise; c.u += cur.netUnits; c.prevRev += prev.netRevenuePaise; c.prevU += prev.netUnits; cat.set(ps.category, c);
  }
  const lo = Math.max(0, p.a), hi = Math.min(t.dates.length - 1, p.b);
  for (let i = lo; i <= hi; i++) { if (i < t.firstEventIdx) missing++; else if (t.closed[i]) closed++; else if (!t.shopDay[i] && cfg.noActivityIsClosed) noAct++; else open++; }
  missing += Math.max(0, -p.a) + Math.max(0, p.b - (t.dates.length - 1));
  const prevSpan = { a: Math.max(p.prevA, 0) };
  const reasons: string[] = [];
  if (missing) reasons.push(`${missing} day(s) in this period are before the shop's first record (missing, not zero).`);
  if (noAct) reasons.push(`${noAct} day(s) had no shop activity and are treated as not open.`);
  if (p.partial) reasons.push("This day is not finished.");
  if (p.prevA < t.firstEventIdx) reasons.push("The comparison period starts before the first record.");
  void prevSpan;
  const growthTotal: Growth = (() => {
    const g: CompareReason[] = [];
    if (p.partial) g.push("CURRENT_PERIOD_PARTIAL");
    if (p.prevA < t.firstEventIdx || p.prevA < 0) g.push("PREVIOUS_PERIOD_INCOMPLETE");
    if (tot.prevRev <= 0 && tot.prevU <= 0) g.push("PREVIOUS_PERIOD_ZERO");
    if (open < Math.min(3, p.days)) g.push("FEW_OPEN_DAYS");
    const ok = g.length === 0;
    return { comparable: ok, reasons: g, previousNetRevenuePaise: tot.prevRev, previousNetUnits: tot.prevU, revenueBps: ok ? bps(tot.rev, tot.prevRev) : null, unitsBps: ok ? bps(tot.u, tot.prevU) : null, ratePerInStockDayBps: null };
  })();
  const byRev = (a: ProductSales, b: ProductSales) => b.observed.netRevenuePaise - a.observed.netRevenuePaise || b.observed.netUnits - a.observed.netUnits || (a.productId < b.productId ? -1 : 1);
  const sold = items.filter((x) => x.observed.netRevenuePaise > 0).sort(byRev);
  const wholePeriod = items.filter((x) => x.observed.days.notListed === 0 && x.observed.days.open > 0);
  const exposureOf = (x: ProductSales) => (x.observed.days.open ? x.observed.inStockDays / x.observed.days.open : 0);
  const eligibleLow = wholePeriod.filter((x) => exposureOf(x) >= cfg.lowestMinExposure), lowOut = wholePeriod.filter((x) => exposureOf(x) < cfg.lowestMinExposure);
  const lowest = [...eligibleLow].sort((a, b) => -byRev(a, b)).slice(0, topN).map((x) => x.productId);
  const cashSum = (arr: Float64Array) => { let s = 0; for (let i = lo; i <= hi; i++) s += arr[i]; return s; };
  const catRows: CategorySales[] = [...cat].sort((a, b) => b[1].rev - a[1].rev || (a[0] < b[0] ? -1 : 1)).map(([category, c]) => {
    const ok = growthTotal.comparable && c.prevRev > 0;
    return { category, products: c.n, netRevenuePaise: c.rev, netUnits: c.u, shareBps: tot.rev > 0 ? mulDiv(c.rev, 10000, tot.rev) : null,
      growth: { comparable: ok, reasons: ok ? [] : growthTotal.comparable ? ["PREVIOUS_PERIOD_ZERO"] : growthTotal.reasons, previousNetRevenuePaise: c.prevRev, previousNetUnits: c.prevU, revenueBps: ok ? bps(c.rev, c.prevRev) : null, unitsBps: ok ? bps(c.u, c.prevU) : null, ratePerInStockDayBps: null } };
  });
  return {
    period: { label: p.label, fromDate: t.dates[Math.max(0, p.a)] ?? "", toDate: t.dates[Math.min(t.dates.length - 1, p.b)] ?? "", days: p.days, previous: p.prevLabel },
    totals: { grossUnits: tot.g, returnedUnits: tot.r, netUnits: tot.u, netRevenuePaise: tot.rev, discountPaise: tot.disc, returnRateBps: tot.g > 0 ? mulDiv(tot.r, 10000, tot.g) : null, growth: growthTotal, avgNetRevenuePerOpenDayPaise: open > 0 ? mulDiv(tot.rev, 1, open) : null },
    completeness: { complete: reasons.length === 0, openDays: open, missingDays: missing, noActivityDays: noAct, closedDays: closed, partial: p.partial, reasons },
    products: items, top: sold.slice(0, topN).map((x) => x.productId), lowest, lowestExcludedLowExposure: lowOut.sort(byRev).map((x) => x.productId), categories: catRows,
    cash: { salesPaidPaise: cashSum(t.cash.salesPaidPaise), creditExtendedPaise: cashSum(t.cash.creditExtendedPaise), collectionsPaise: cashSum(t.cash.collectionsPaise) },
  };
}
