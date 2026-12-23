// Explainable, advice-only actions. Reads A4 classes and metrics, and (when given) A2's plan and A3's expiry report; adds no forecast of its own.
// Conflicts are resolved by a fixed priority AND shown: every action that was dropped is listed in `suppressed` with the reason.
import type { ProductPlan } from "../../A2_Inventory_Optimization/src/types";
import type { ProductExpiryReport } from "../../A3_Expiry_Risk/src/risk";
import type { A4Config } from "./config";
import type { AbcItem, FsnResult, XyzResult } from "./classify";
import type { InventoryMetrics, ProfitMetrics } from "./metrics";

export type ActionCode = "REORDER_URGENTLY" | "PRIORITISE_EARLIER_EXPIRING_BATCHES" | "REVIEW_EXPIRY_LOSS" | "INCREASE_STOCK" | "REDUCE_STOCK" | "REVIEW_DEAD_STOCK" | "REVIEW_SUPPLIER_LEAD_TIME" | "REVIEW_LOW_MARGIN" | "MAINTAIN_STOCK" | "INSUFFICIENT_HISTORY";
const RANK: Record<ActionCode, number> = { REORDER_URGENTLY: 1, PRIORITISE_EARLIER_EXPIRING_BATCHES: 2, REVIEW_EXPIRY_LOSS: 3, INCREASE_STOCK: 4, REDUCE_STOCK: 5, REVIEW_DEAD_STOCK: 6, REVIEW_SUPPLIER_LEAD_TIME: 7, REVIEW_LOW_MARGIN: 8, MAINTAIN_STOCK: 9, INSUFFICIENT_HISTORY: 10 };

export interface ActionItem { code: ActionCode; rank: number; reasons: string[]; support: Record<string, number | string | boolean | null>; ownerOnly: boolean }
export interface Suppressed { code: ActionCode; by: string; why: string }
export interface Recommendation {
  productId: string; primary: ActionCode; actions: ActionItem[]; suppressed: Suppressed[];
  confidence: "normal" | "low"; warnings: string[]; autoApply: false;
}
export interface RecInput {
  productId: string; abc: AbcItem | null; xyz: XyzResult; fsn: FsnResult; inv: InventoryMetrics; profit: ProfitMetrics; flags: string[];
  plan?: ProductPlan | null; a3?: ProductExpiryReport | null;
  /** an observed supplier lead time, days. The ledger does not record one today; supply it or this check stays silent */
  observedLeadTimeDays?: number | null;
}

export function recommendOne(x: RecInput, cfg: A4Config, viewer: "owner" | "helper"): Recommendation {
  const items: ActionItem[] = [], suppressed: Suppressed[] = [], warnings: string[] = [];
  const add = (code: ActionCode, reasons: string[], support: ActionItem["support"], ownerOnly = false) => { if (ownerOnly && viewer !== "owner") return; items.push({ code, rank: RANK[code], reasons, support, ownerOnly }); };
  const sup = (code: ActionCode, by: string, why: string) => suppressed.push({ code, by, why });
  const { inv, fsn, plan, a3 } = x;
  const thin = fsn.cls === "new" || (fsn.cls === "unknown" && fsn.reasons.includes("INSUFFICIENT_AVAILABILITY"));
  const vel = inv.recentVelocityPerInStockDay, close = inv.closingStock;
  const atRisk = a3?.estimated.atRiskQty ?? 0, expiredNow = a3?.observed.expiredQty ?? 0;
  const lead = plan?.leadTimeDays ?? null;
  for (const f of x.flags) warnings.push(f.toUpperCase());

  // 1. expiry facts first: they are about stock already on the shelf
  if (a3 && (atRisk > 0 || expiredNow > 0)) {
    add("REVIEW_EXPIRY_LOSS", [expiredNow > 0 ? "EXPIRED_STOCK_ON_SHELF" : "EXPECTED_TO_EXPIRE_UNSOLD"], { expiredUnits: expiredNow, atRiskUnits: atRisk, confidence: a3.estimated.confidence, observedAndEstimatedKeptApart: true });
    if (atRisk > 0 && a3.fefoOrder.length >= 1 && a3.sellFirstBatchId) add("PRIORITISE_EARLIER_EXPIRING_BATCHES", ["SELL_FIRST_BATCH_AT_RISK"], { sellFirstBatchId: a3.sellFirstBatchId, atRiskUnits: atRisk });
  }

  // 2. not enough history: no stock-level advice on a guess
  if (thin) {
    add("INSUFFICIENT_HISTORY", fsn.reasons, { listedDays: fsn.listedDays, inStockDays: fsn.inStockDays });
    for (const c of ["INCREASE_STOCK", "REDUCE_STOCK", "REVIEW_DEAD_STOCK", "REVIEW_LOW_MARGIN"] as ActionCode[]) sup(c, "INSUFFICIENT_HISTORY", "Too little time on sale or in stock to judge this product.");
    if (plan && plan.priority === "urgent" && plan.recommendedQty > 0) add("REORDER_URGENTLY", ["A2_URGENT_WHILE_HISTORY_THIN"], { a2RecommendedQty: plan.recommendedQty, stockoutRisk: plan.stockoutRisk });
  } else {
    // 3. running out
    const runningOut = inv.stockoutRisk === "high" || (close !== null && close <= 0 && (vel ?? 0) > 0) || (lead !== null && inv.daysOfInventoryRemaining !== null && inv.daysOfInventoryRemaining < lead);
    const leadDemand = plan?.leadTimeDemand ?? (vel !== null && lead !== null ? vel * lead : null);
    const coveredByUsable = a3 && leadDemand !== null && inv.expiryAdjusted.usableUnits !== null && inv.expiryAdjusted.usableUnits >= leadDemand;
    if (runningOut) {
      if (atRisk > 0 && coveredByUsable) { sup("REORDER_URGENTLY", "EXPIRY_ADJUSTED_STOCK", "Stock that can still be sold before it expires already covers the demand until a delivery arrives; sell the earlier-expiring batches first."); }
      else add("REORDER_URGENTLY", [close !== null && close <= 0 ? "OUT_OF_STOCK_WITH_DEMAND" : "COVER_SHORTER_THAN_LEAD_TIME"], { closingStock: close, daysRemaining: inv.daysOfInventoryRemaining, leadTimeDays: lead, a2RecommendedQty: plan?.recommendedQty ?? null, usableAfterExpiry: inv.expiryAdjusted.usableUnits, basis: inv.stockoutBasis });
    } else if (inv.understock.flag && fsn.cls === "F") {
      if (atRisk > 0) sup("INCREASE_STOCK", "EXPIRY_AT_RISK", "Some of the stock on hand is expected to expire unsold; use it first before buying more.");
      else add("INCREASE_STOCK", ["FAST_MOVER_BELOW_TARGET"], { closingStock: close, shortfallUnits: inv.understock.shortfallUnits, basis: inv.understock.basis, a2RecommendedQty: plan?.recommendedQty ?? null });
    }
    // 4. too much
    const excess = inv.excess.units ?? 0;
    if (excess > 0 && !runningOut) {
      if (fsn.cls === "N" && (close ?? 0) > 0) add("REVIEW_DEAD_STOCK", ["NO_SALE_WHILE_IN_STOCK"], { closingStock: close, inStockDaysSinceLastSale: fsn.inStockDaysSinceLastSale, excessUnits: excess });
      else if (fsn.cls === "S" || fsn.cls === "N") add("REDUCE_STOCK", ["EXCESS_FOR_SLOW_MOVER"], { excessUnits: excess, basis: inv.excess.basis, cls: fsn.cls });
      else if (fsn.cls === "F") sup("REDUCE_STOCK", "FAST_MOVER", "Stock is above target but the product is fast-moving; review the next purchase instead of cutting stock.");
    } else if (fsn.cls === "N" && (close ?? 0) > 0 && !items.some((i) => i.code === "REVIEW_DEAD_STOCK")) add("REVIEW_DEAD_STOCK", ["NO_SALE_WHILE_IN_STOCK"], { closingStock: close, inStockDaysSinceLastSale: fsn.inStockDaysSinceLastSale });
    // 5. supplier
    if (x.observedLeadTimeDays != null && lead !== null && x.observedLeadTimeDays >= lead * 1.5 && x.observedLeadTimeDays - lead >= 2) add("REVIEW_SUPPLIER_LEAD_TIME", ["OBSERVED_LEAD_TIME_LONGER_THAN_STATED"], { statedDays: lead, observedDays: x.observedLeadTimeDays });
    // 6. margin (owner only)
    if (x.profit.reliable && x.profit.grossMarginBps !== null && x.profit.grossMarginBps < cfg.lowMarginBps) add("REVIEW_LOW_MARGIN", ["MARGIN_BELOW_LIMIT"], { grossMarginBps: x.profit.grossMarginBps, limitBps: cfg.lowMarginBps, coverageBps: x.profit.costCoverageBps }, true);
  }
  if (!items.length) {
    const classified = fsn.cls === "F" || fsn.cls === "S";
    if (classified) add("MAINTAIN_STOCK", ["NO_ISSUE_FOUND"], { cls: fsn.cls, closingStock: close, daysRemaining: inv.daysOfInventoryRemaining });
    else add("INSUFFICIENT_HISTORY", fsn.reasons.length ? fsn.reasons : ["NOT_ENOUGH_COMPARABLE_DATA"], { cls: fsn.cls });
  }
  items.sort((a, b) => a.rank - b.rank);
  const low = fsn.cls === "unknown" || x.xyz.cls === "unknown" || (plan?.warnings.some((w) => w.code === "LIMITED_FORECAST_CONFIDENCE") ?? false) || a3?.estimated.confidence === "low" || (plan?.forecastMethod === "none");
  if (plan && plan.forecastMethod === "none") warnings.push("NO_FORECAST");
  return { productId: x.productId, primary: items[0].code, actions: items, suppressed, confidence: low ? "low" : "normal", warnings: [...new Set(warnings)], autoApply: false };
}
