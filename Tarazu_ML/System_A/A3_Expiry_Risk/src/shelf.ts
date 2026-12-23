// Shelf and purchasing suggestions. Every one carries a reason code and the numbers behind it. Nothing here changes
// stock, sells goods, discounts a price or places an order: autoApply is the literal type `false`.
import type { A3Config } from "./config";
import { DEFAULT_A3 } from "./config";
import type { ProductExpiryReport } from "./risk";
import type { OrderAdvice } from "./a2-bridge";

export type RecCode = "MOVE_EARLIEST_FORWARD" | "MOVE_LATER_BEHIND" | "PRIORITISE_SALE" | "REDUCE_PURCHASE" | "REVIEW_PROMOTION" | "SEPARATE_UNSELLABLE" | "REVIEW_DATE";
export interface ShelfRecommendation {
  id: string; code: RecCode; productId: string; name?: string;
  /** the batches this is about. For sale/move codes these are ONLY batches that may be sold today. */
  batchIds: string[]; priority: "high" | "medium" | "low";
  params: Record<string, number | string>;
  /** the owner decides money matters (price, purchase) */
  ownerDecision: boolean;
  autoApply: false;
}
const pr = (u: string): ShelfRecommendation["priority"] => (u === "critical" || u === "expired" || u === "high" ? "high" : u === "medium" ? "medium" : "low");

export function recommend(reports: ProductExpiryReport[], advice: Map<string, OrderAdvice> = new Map(), cfg: A3Config = DEFAULT_A3): ShelfRecommendation[] {
  const out: ShelfRecommendation[] = [];
  const add = (r: Omit<ShelfRecommendation, "id" | "autoApply">) => out.push({ ...r, id: `${r.code}|${r.productId}|${r.batchIds.join(",")}`, autoApply: false });
  for (const rep of reports) {
    const sellable = rep.fefoOrder, risk = new Map(rep.batches.map((b) => [b.batchId, b]));
    const first = sellable[0] ? risk.get(sellable[0]) : undefined;
    const distinct = new Set(sellable.map((id) => risk.get(id)!.cutoff ?? "none"));
    if (sellable.length >= 2 && distinct.size >= 2 && first) {
      add({ code: "MOVE_EARLIEST_FORWARD", productId: rep.productId, name: rep.name, batchIds: [first.batchId], priority: pr(first.urgency), ownerDecision: false, params: { cutoff: first.cutoff ?? "", daysLeft: first.sellableDays ?? -1, qty: first.sellableQty } });
      add({ code: "MOVE_LATER_BEHIND", productId: rep.productId, name: rep.name, batchIds: sellable.slice(1), priority: "low", ownerDecision: false, params: { count: sellable.length - 1 } });
    }
    const worst = rep.batches.filter((b) => (b.expectedUnsold ?? 0) > 0).sort((a, b) => (a.sellableDays ?? 1e9) - (b.sellableDays ?? 1e9))[0];
    if (worst && rep.estimated.atRiskQty > 0) {
      const ids = rep.batches.filter((b) => (b.expectedUnsold ?? 0) > 0).map((b) => b.batchId);
      add({ code: "PRIORITISE_SALE", productId: rep.productId, name: rep.name, batchIds: ids, priority: pr(worst.urgency), ownerDecision: false, params: { atRiskQty: rep.estimated.atRiskQty, daysLeft: worst.sellableDays ?? -1, confidence: rep.estimated.confidence } });
      add({ code: "REDUCE_PURCHASE", productId: rep.productId, name: rep.name, batchIds: ids, priority: "medium", ownerDecision: true, params: { atRiskQty: rep.estimated.atRiskQty, suggestedReduction: advice.get(rep.productId)?.reductionQty ?? 0 } });
    }
    for (const b of rep.batches) if (b.assessment === "assessed" && (b.expectedUnsold ?? 0) > 0 && b.state === "available" && (b.sellableDays ?? 1e9) <= cfg.promotionReviewDays)
      add({ code: "REVIEW_PROMOTION", productId: rep.productId, name: rep.name, batchIds: [b.batchId], priority: pr(b.urgency), ownerDecision: true, params: { expectedUnsold: b.expectedUnsold!, daysLeft: b.sellableDays ?? -1 } });
    const un = rep.batches.filter((b) => ["expired", "damaged", "quarantined", "past_best_before", "date_uncertain_window"].includes(b.state) && b.physical > 0);
    if (un.length) add({ code: "SEPARATE_UNSELLABLE", productId: rep.productId, name: rep.name, batchIds: un.map((b) => b.batchId), priority: un.some((b) => b.state === "expired") ? "high" : "medium", ownerDecision: false, params: { qty: un.reduce((a, b) => a + b.physical, 0), states: [...new Set(un.map((b) => b.state))].join(",") } });
    const rv = rep.batches.filter((b) => b.needsReview && b.physical > 0);
    if (rv.length) add({ code: "REVIEW_DATE", productId: rep.productId, name: rep.name, batchIds: rv.map((b) => b.batchId), priority: "medium", ownerDecision: false, params: { reasons: [...new Set(rv.flatMap((b) => b.reviewReasons))].join(",") } });
  }
  const o = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => o[a.priority] - o[b.priority] || (a.id < b.id ? -1 : 1));
}
