// Read-only, permission-aware answers for Tara. No function here writes anything or calls a model. Each answer is
// {answerCode, params, items}: the app translates the code (en/hi/bn); the numbers come only from the reports.
// A helper never receives money: cost keys are absent from the result, not just null.
import type { OrderAdvice } from "./a2-bridge";
import type { ProductExpiryReport } from "./risk";
import type { ShelfRecommendation } from "./shelf";

export interface Viewer { role: "owner" | "helper" }
export interface TaraAnswer<T> { answerCode: string; params: Record<string, number | string>; items: T[]; readOnly: true; confidence: "normal" | "low"; withheld: string[] }
const owner = (v: Viewer) => v.role === "owner";
const wrap = <T>(answerCode: string, params: TaraAnswer<T>["params"], items: T[], v: Viewer, confidence: "normal" | "low" = "normal"): TaraAnswer<T> => ({ answerCode, params, items, readOnly: true, confidence, withheld: owner(v) ? [] : ["costs", "values"] });

export interface ExpiringItem { productId: string; name?: string; batchId: string; kind: "expiry" | "best_before" | undefined; cutoff: string; daysLeft: number; qty: number; expectedUnsold: number | null; needsReview: boolean; valueAtRiskPaise?: number | null }
/** "Which products will expire within N days?" Sellable batches only; held and expired stock is answered by shelfRearrangement. */
export function expiringWithin(reports: ProductExpiryReport[], days: number, v: Viewer): TaraAnswer<ExpiringItem> {
  const items: ExpiringItem[] = [];
  for (const r of reports) for (const b of r.batches) {
    if (b.state !== "available" || b.cutoff === undefined || b.daysToCutoff === undefined || b.daysToCutoff < 0 || b.daysToCutoff > days || b.sellableQty <= 0) continue;
    const it: ExpiringItem = { productId: r.productId, name: r.name, batchId: b.batchId, kind: b.cutoffKind, cutoff: b.cutoff, daysLeft: b.daysToCutoff, qty: b.sellableQty, expectedUnsold: b.expectedUnsold, needsReview: b.needsReview };
    if (owner(v)) it.valueAtRiskPaise = b.costAtRiskPaise;
    items.push(it);
  }
  items.sort((a, b) => a.daysLeft - b.daysLeft || (a.productId < b.productId ? -1 : 1) || (a.batchId < b.batchId ? -1 : 1));
  return wrap("EXPIRING_WITHIN", { days, count: items.length }, items, v, items.some((i) => i.needsReview) ? "low" : "normal");
}

export interface SellFirstItem { productId: string; name?: string; batchId: string; cutoff: string | null; daysLeft: number | null; qty: number; thenBatchIds: string[]; needsReview: boolean }
export function sellFirst(report: ProductExpiryReport, v: Viewer): TaraAnswer<SellFirstItem> {
  const first = report.batches.find((b) => b.batchId === report.sellFirstBatchId);
  if (!first) return wrap("NOTHING_SELLABLE", { productId: report.productId }, [], v);
  return wrap("SELL_FIRST", { productId: report.productId }, [{ productId: report.productId, name: report.name, batchId: first.batchId, cutoff: first.cutoff ?? null, daysLeft: first.sellableDays ?? null, qty: first.sellableQty, thenBatchIds: report.fefoOrder.slice(1), needsReview: first.needsReview }], v, first.needsReview ? "low" : "normal");
}

export interface RiskItem { productId: string; name?: string; atRiskQty: number; confidence: "normal" | "low"; valueAtRiskPaise?: number | null }
export function stockAtRisk(reports: ProductExpiryReport[], v: Viewer): TaraAnswer<RiskItem> {
  const items: RiskItem[] = reports.filter((r) => r.estimated.atRiskQty > 0).map((r) => { const it: RiskItem = { productId: r.productId, name: r.name, atRiskQty: r.estimated.atRiskQty, confidence: r.estimated.confidence }; if (owner(v)) it.valueAtRiskPaise = r.estimated.atRiskValuePaise; return it; })
    .sort((a, b) => b.atRiskQty - a.atRiskQty || (a.productId < b.productId ? -1 : 1));
  const params: TaraAnswer<RiskItem>["params"] = { totalAtRiskQty: items.reduce((a, i) => a + i.atRiskQty, 0), products: items.length, isEstimate: "true" };
  if (owner(v)) { const vals = reports.map((r) => r.estimated.atRiskValuePaise); params.totalAtRiskValuePaise = vals.some((x) => x === null) ? "unknown" : vals.reduce((a: number, x) => a + (x as number), 0); }
  return wrap("STOCK_AT_RISK", params, items, v, items.some((i) => i.confidence === "low") ? "low" : "normal");
}

export interface ShelfItem { code: string; productId: string; name?: string; batchIds: string[]; priority: string; params: Record<string, number | string> }
export function shelfRearrangement(recs: ShelfRecommendation[], v: Viewer): TaraAnswer<ShelfItem> {
  const items = recs.filter((r) => ["MOVE_EARLIEST_FORWARD", "MOVE_LATER_BEHIND", "SEPARATE_UNSELLABLE"].includes(r.code)).map(({ code, productId, name, batchIds, priority, params }) => ({ code, productId, name, batchIds, priority, params }));
  return wrap("SHELF_REARRANGEMENT", { count: items.length }, items, v);
}

export interface ReduceItem { productId: string; name?: string; a2Qty: number; advisedQty: number; reductionQty: number; reasonCode: string; confidence: "normal" | "low"; advisedCostPaise?: number | null }
export function purchasesToReduce(advice: OrderAdvice[], v: Viewer): TaraAnswer<ReduceItem> {
  const items: ReduceItem[] = advice.filter((a) => a.applicable && a.reductionQty > 0).map((a) => { const it: ReduceItem = { productId: a.productId, a2Qty: a.a2Qty, advisedQty: a.advisedQty, reductionQty: a.reductionQty, reasonCode: a.code, confidence: a.confidence }; if (owner(v)) it.advisedCostPaise = a.advisedCostPaise; return it; })
    .sort((a, b) => b.reductionQty - a.reductionQty || (a.productId < b.productId ? -1 : 1));
  return wrap("PURCHASES_TO_REDUCE", { count: items.length }, items, v, items.some((i) => i.confidence === "low") ? "low" : "normal");
}
