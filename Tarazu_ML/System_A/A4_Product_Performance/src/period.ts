import { DEFAULT_A4, type A4Config } from "./config";
import { KIND_CODE, type FactTable, type ProductSeries } from "./contract";

export type PeriodSpec = "today" | number | { from: string; to: string };
export interface Period { label: string; a: number; b: number; days: number; partial: boolean; prevA: number; prevB: number; prevLabel: string }

/** Windows end on the last COMPLETE day; "today" is its own report and is flagged partial while the day is running.
 *  The previous period is the equivalent one: today -> same weekday last week, everything else -> the same number of days just before. */
export function makePeriod(t: FactTable, spec: PeriodSpec): Period {
  const n = t.dates.length, last = n - 1, lastComplete = t.partialLastDay ? n - 2 : last;
  if (spec === "today") return { label: "today", a: last, b: last, days: 1, partial: t.partialLastDay, prevA: last - 7, prevB: last - 7, prevLabel: "same weekday last week" };
  if (typeof spec === "number") { const b = lastComplete, a = b - spec + 1; return { label: `last_${spec}_days`, a, b, days: spec, partial: false, prevA: a - spec, prevB: a - 1, prevLabel: `the ${spec} days before` }; }
  const a = t.dates.indexOf(spec.from), b = t.dates.indexOf(spec.to);
  if (a < 0 || b < a) throw new Error("custom range is outside the fact table or reversed");
  const days = b - a + 1; return { label: "custom", a, b, days, partial: t.partialLastDay && b === last, prevA: a - days, prevB: a - 1, prevLabel: `the ${days} days before` };
}

export interface Agg {
  days: { total: number; open: number; eligible: number; sold: number; zeroSale: number; stockout: number; closed: number; noActivity: number; notListed: number; missing: number };
  grossUnits: number; returnedUnits: number; netUnits: number; grossRevenuePaise: number; discountPaise: number; netRevenuePaise: number;
  purchasedUnits: number; inStockDays: number;
  /** owner-only; NaN-free: coverage tells how much revenue had a known cost at sale time */
  cogsPaise: number; costedRevenuePaise: number; costedUnits: number;
  /** daily net units over eligible days, in date order */
  eligibleDaily: number[]; eligibleIdx: number[];
}
const empty = (): Agg => ({ days: { total: 0, open: 0, eligible: 0, sold: 0, zeroSale: 0, stockout: 0, closed: 0, noActivity: 0, notListed: 0, missing: 0 }, grossUnits: 0, returnedUnits: 0, netUnits: 0, grossRevenuePaise: 0, discountPaise: 0, netRevenuePaise: 0,
  purchasedUnits: 0, inStockDays: 0, cogsPaise: 0, costedRevenuePaise: 0, costedUnits: 0, eligibleDaily: [], eligibleIdx: [] });

/** range clamped to the table; days outside count as missing */
export function aggregate(ps: ProductSeries, t: FactTable, a: number, b: number): Agg {
  const g = empty(), n = t.dates.length;
  for (let i = a; i <= b; i++) {
    g.days.total++;
    if (i < 0 || i >= n) { g.days.missing++; continue; }
    const k = ps.kind[i];
    if (k === KIND_CODE.missing) { g.days.missing++; continue; }
    if (k === KIND_CODE.not_listed) { g.days.notListed++; continue; }
    if (k === KIND_CODE.closed) { g.days.closed++; continue; }
    if (k === KIND_CODE.no_shop_activity) { g.days.noActivity++; }
    else { g.days.open++; if (k === KIND_CODE.sold) { g.days.sold++; g.days.eligible++; } else if (k === KIND_CODE.zero_sale) { g.days.zeroSale++; g.days.eligible++; } else g.days.stockout++; g.inStockDays += Number.isNaN(ps.inFrac[i]) ? 0 : ps.inFrac[i]; }
    // sales on a day the shop was 'not active' cannot exist (a sale is activity), so totals are safe to add for every listed day
    g.grossUnits += ps.gross[i]; g.returnedUnits += ps.returned[i]; g.grossRevenuePaise += ps.grossRev[i]; g.discountPaise += ps.discount[i]; g.purchasedUnits += ps.purchased[i];
    if (!Number.isNaN(ps.cogs[i])) g.cogsPaise += ps.cogs[i]; g.costedRevenuePaise += ps.costedRev[i]; g.costedUnits += ps.costedUnits[i];
    if (k === KIND_CODE.sold || k === KIND_CODE.zero_sale) { g.eligibleDaily.push(ps.gross[i] - ps.returned[i]); g.eligibleIdx.push(i); }
  }
  g.netUnits = g.grossUnits - g.returnedUnits; g.netRevenuePaise = g.grossRevenuePaise - g.discountPaise;
  return g;
}
export const cfgOf = (c?: Partial<A4Config>): A4Config => ({ ...DEFAULT_A4, ...c });
