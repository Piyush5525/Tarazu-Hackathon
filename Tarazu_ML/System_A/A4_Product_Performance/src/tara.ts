// Read-only, permission-aware answers for Tara and a future dashboard. Codes and numbers only (the app translates through useT());
// nothing here computes a new figure from free text or writes anything. A helper's answers carry no cost, profit or margin.
import type { Analysis, ProductAnalysis } from "./analyze";
import type { SalesReport } from "./sales";

export interface Viewer { role: "owner" | "helper" }
export interface TaraAnswer { answerCode: string; params: Record<string, string | number | null>; items: Record<string, string | number | boolean | null | string[]>[]; readOnly: true; confidence: "normal" | "low"; withheld: string[]; notes: string[] }
const base = (code: string, v: Viewer, params: TaraAnswer["params"], items: TaraAnswer["items"], conf: "normal" | "low" = "normal", notes: string[] = []): TaraAnswer =>
  ({ answerCode: code, params, items, readOnly: true, confidence: conf, withheld: v.role === "owner" ? [] : ["costs", "profit", "margins"], notes });
const rep = (a: Analysis, label: string): SalesReport | null => a.reports[label] ?? null;
const byId = (a: Analysis) => new Map(a.products.map((p) => [p.productId, p]));

export function topSellers(a: Analysis, v: Viewer, label = "last_30_days", n = 5): TaraAnswer {
  const r = rep(a, label); if (!r) return base("PERIOD_NOT_COMPUTED", v, { period: label }, [], "low");
  const m = byId(a);
  return base("TOP_SELLERS", v, { period: r.period.label, from: r.period.fromDate, to: r.period.toDate, complete: r.completeness.complete ? 1 : 0 },
    r.top.slice(0, n).map((id) => { const s = r.products.find((x) => x.productId === id)!; return { productId: id, name: s.name, netUnits: s.observed.netUnits, netRevenuePaise: s.observed.netRevenuePaise, abc: m.get(id)?.abc?.cls ?? null }; }),
    r.completeness.complete ? "normal" : "low", r.completeness.reasons);
}
export function salesGrowth(a: Analysis, v: Viewer, label = "last_30_days"): TaraAnswer {
  const r = rep(a, label); if (!r) return base("PERIOD_NOT_COMPUTED", v, { period: label }, [], "low");
  const g = r.totals.growth;
  return base(g.comparable ? "SALES_GROWTH" : "SALES_GROWTH_NOT_COMPARABLE", v, { period: r.period.label, previous: r.period.previous, netRevenuePaise: r.totals.netRevenuePaise, previousNetRevenuePaise: g.previousNetRevenuePaise, revenueGrowthBps: g.revenueBps, unitsGrowthBps: g.unitsBps },
    g.comparable ? [] : g.reasons.map((x) => ({ reason: x })), g.comparable ? "normal" : "low");
}
export function growingCategories(a: Analysis, v: Viewer, label = "last_30_days"): TaraAnswer {
  const r = rep(a, label); if (!r) return base("PERIOD_NOT_COMPUTED", v, { period: label }, [], "low");
  const rows = r.categories.filter((c) => c.growth.comparable && c.growth.revenueBps !== null).sort((x, y) => y.growth.revenueBps! - x.growth.revenueBps! || (x.category < y.category ? -1 : 1));
  return base("GROWING_CATEGORIES", v, { period: r.period.label, comparable: rows.length, skipped: r.categories.length - rows.length },
    rows.filter((c) => c.growth.revenueBps! > 0).map((c) => ({ category: c.category, revenueGrowthBps: c.growth.revenueBps, netRevenuePaise: c.netRevenuePaise, shareBps: c.shareBps })), rows.length ? "normal" : "low");
}
const pick = (a: Analysis, f: (p: ProductAnalysis) => boolean) => a.products.filter(f);
export function purchaseLess(a: Analysis, v: Viewer): TaraAnswer {
  const xs = pick(a, (p) => p.recommendation.actions.some((x) => x.code === "REDUCE_STOCK" || x.code === "REVIEW_DEAD_STOCK"));
  return base("PURCHASE_LESS", v, { count: xs.length }, xs.map((p) => ({ productId: p.productId, name: p.name, action: p.recommendation.primary, fsn: p.fsn.cls, excessUnits: p.inventory.excess.units, closingStock: p.inventory.closingStock, confidence: p.recommendation.confidence })));
}
export function runningOut(a: Analysis, v: Viewer): TaraAnswer {
  const xs = pick(a, (p) => p.recommendation.actions.some((x) => x.code === "REORDER_URGENTLY" || x.code === "INCREASE_STOCK")).sort((x, y) => (x.inventory.daysOfInventoryRemaining ?? 1e9) - (y.inventory.daysOfInventoryRemaining ?? 1e9) || (x.productId < y.productId ? -1 : 1));
  const sup = pick(a, (p) => p.recommendation.suppressed.some((s) => s.code === "REORDER_URGENTLY"));
  return base("RUNNING_OUT", v, { count: xs.length, heldBackByExpiry: sup.length }, xs.map((p) => ({ productId: p.productId, name: p.name, action: p.recommendation.primary, closingStock: p.inventory.closingStock, daysRemaining: p.inventory.daysOfInventoryRemaining, stockoutRisk: p.inventory.stockoutRisk })));
}
export function mightExpireUnsold(a: Analysis, v: Viewer): TaraAnswer {
  const xs = pick(a, (p) => p.recommendation.actions.some((x) => x.code === "REVIEW_EXPIRY_LOSS" || x.code === "PRIORITISE_EARLIER_EXPIRING_BATCHES"));
  return base("MIGHT_EXPIRE_UNSOLD", v, { count: xs.length }, xs.map((p) => ({ productId: p.productId, name: p.name, expiredUnits: p.inventory.expiryAdjusted.physicalUnits === null ? null : (p.recommendation.actions.find((x) => x.code === "REVIEW_EXPIRY_LOSS")?.support.expiredUnits as number) ?? null, likelyToExpireUnsold: p.inventory.expiryAdjusted.likelyToExpireUnsold, confidence: p.inventory.expiryAdjusted.confidence })), xs.some((p) => p.inventory.expiryAdjusted.confidence === "low") ? "low" : "normal", ["Expected losses are estimates; units already expired are facts."]);
}
