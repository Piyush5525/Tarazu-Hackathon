// Whole-shop A4 run. Pure: facts + (optional) A2 plans + (optional) A3 reports in, one typed result out. Writes nothing.
import type { ProductPlan } from "../../A2_Inventory_Optimization/src/types";
import type { ProductExpiryReport } from "../../A3_Expiry_Risk/src/risk";
import { abcRank, fsnAll, segmentOf, SEGMENT_POLICY, xyz, type AbcItem, type FsnResult, type Segment, type XyzResult } from "./classify";
import { DEFAULT_A4, type A4Config } from "./config";
import type { FactTable } from "./contract";
import { inventoryMetrics, profitMetrics, type InventoryMetrics, type ProfitMetrics } from "./metrics";
import { aggregate, makePeriod, type PeriodSpec } from "./period";
import { recommendOne, type Recommendation } from "./recommend";
import { salesReport, type SalesReport } from "./sales";

export interface AnalyzeOptions {
  config?: Partial<A4Config>;
  /** windows to report on. Default today, 7, 15, 30, 90 */
  reports?: PeriodSpec[];
  /** classification window in days (default 90) and metrics window (default 30) */
  classDays?: number; metricsDays?: number;
  plans?: Map<string, ProductPlan> | ProductPlan[]; expiry?: Map<string, ProductExpiryReport> | ProductExpiryReport[];
  observedLeadTimeDays?: Map<string, number>;
}
export interface ProductAnalysis {
  productId: string; name: string; category: string;
  abc: AbcItem | null; abcByProfit: AbcItem | null; xyz: XyzResult; segment: Segment | null; segmentPolicy: string | null; fsn: FsnResult;
  inventory: InventoryMetrics; profit: ProfitMetrics; recommendation: Recommendation; flags: string[];
}
export interface Analysis {
  schema: "tarazu.analytics.result/1"; shopId: string; from: string; to: string; viewer: "owner" | "helper";
  config: A4Config; reports: Record<string, SalesReport>; classWindow: { days: number; from: string; to: string }; metricsWindow: { days: number; from: string; to: string };
  products: ProductAnalysis[];
  totals: { products: number; abc: Record<string, number>; xyz: Record<string, number>; fsn: Record<string, number>; actions: Record<string, number>; grossProfitPaise: number | null };
  warnings: string[];
}
const asMap = <T extends { productId: string }>(x: Map<string, T> | T[] | undefined) => (x instanceof Map ? x : new Map((x ?? []).map((v) => [v.productId, v] as const)));
const count = (xs: (string | null)[]) => { const m: Record<string, number> = {}; for (const x of xs) { const k = x ?? "none"; m[k] = (m[k] ?? 0) + 1; } return m; };

export function analyze(t: FactTable, o: AnalyzeOptions = {}): Analysis {
  const cfg: A4Config = { ...DEFAULT_A4, ...o.config }, owner = t.viewer === "owner";
  const specs = o.reports ?? ["today", 7, 15, 30, 90], reports: Record<string, SalesReport> = {};
  for (const s of specs) { const r = salesReport(t, s, cfg); reports[r.period.label] = r; }
  const cp = makePeriod(t, o.classDays ?? 90), mp = makePeriod(t, o.metricsDays ?? 30);
  const plans = asMap(o.plans), expiry = asMap(o.expiry), ps = [...t.products.values()].sort((a, b) => (a.productId < b.productId ? -1 : 1));
  const aggs = new Map(ps.map((p) => [p.productId, aggregate(p, t, Math.max(0, cp.a), Math.min(t.dates.length - 1, cp.b))] as const));
  const listedDays = (p: (typeof ps)[number]) => { const g = aggs.get(p.productId)!; return g.days.total - g.days.notListed - g.days.missing; };
  const abc = new Map(abcRank(ps.map((p) => { const g = aggs.get(p.productId)!; return { productId: p.productId, value: g.netRevenuePaise, tie: g.netUnits, provisional: listedDays(p) < cfg.provisionalShare * cp.days }; }), cfg).map((r) => [r.productId, r] as const));
  // profit-based ABC only when cost is recorded for (nearly) all the product's revenue; otherwise the product is left out, not guessed
  let abcProfit = new Map<string, AbcItem>();
  if (owner) abcProfit = new Map(abcRank(ps.flatMap((p) => { const g = aggs.get(p.productId)!, pm = profitMetrics(p, t, cp, cfg, inventoryMetrics(p, t, cp, cfg)); return pm.reliable && pm.grossProfitPaise !== null ? [{ productId: p.productId, value: pm.grossProfitPaise, tie: g.netUnits }] : []; }), cfg).map((r) => [r.productId, r] as const));
  const fsn = fsnAll(t, cp, cfg), out: ProductAnalysis[] = [];
  for (const p of ps) {
    const plan = plans.get(p.productId) ?? null, a3 = expiry.get(p.productId) ?? null;
    const x = xyz(p, t, cp, cfg), a = abc.get(p.productId) ?? null, inv = inventoryMetrics(p, t, mp, cfg, plan, a3), pr = profitMetrics(p, t, mp, cfg, inv);
    const seg = segmentOf(a?.cls ?? null, x.cls), f = fsn.get(p.productId)!;
    const rec = recommendOne({ productId: p.productId, abc: a, xyz: x, fsn: f, inv, profit: pr, flags: p.flags, plan, a3, observedLeadTimeDays: o.observedLeadTimeDays?.get(p.productId) ?? null }, cfg, t.viewer);
    out.push({ productId: p.productId, name: p.name, category: p.category, abc: a, abcByProfit: abcProfit.get(p.productId) ?? null, xyz: x, segment: seg, segmentPolicy: seg ? SEGMENT_POLICY[seg] : null, fsn: f, inventory: inv, profit: pr, recommendation: rec, flags: p.flags });
  }
  const gp = owner ? out.reduce((s, x) => s + (x.profit.reliable && x.profit.grossProfitPaise !== null ? x.profit.grossProfitPaise : 0), 0) : null;
  return { schema: "tarazu.analytics.result/1", shopId: t.shopId, from: t.dates[0], to: t.dates[t.dates.length - 1], viewer: t.viewer, config: cfg, reports,
    classWindow: { days: cp.days, from: t.dates[Math.max(0, cp.a)], to: t.dates[Math.min(t.dates.length - 1, cp.b)] }, metricsWindow: { days: mp.days, from: t.dates[Math.max(0, mp.a)], to: t.dates[Math.min(t.dates.length - 1, mp.b)] },
    products: out, totals: { products: out.length, abc: count(out.map((x) => x.abc?.cls ?? null)), xyz: count(out.map((x) => x.xyz.cls)), fsn: count(out.map((x) => x.fsn.cls)), actions: count(out.map((x) => x.recommendation.primary)), grossProfitPaise: gp }, warnings: t.warnings };
}
