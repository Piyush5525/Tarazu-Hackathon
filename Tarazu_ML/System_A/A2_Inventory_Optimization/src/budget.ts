// Budget-constrained purchasing. Two passes of an explainable greedy over whole packs, integer paise only.
//   pass 1  "survival" packs: enough to cover expected demand until the next re-order chance (no safety stock)
//   pass 2  "buffer" packs: the rest of the recommendation (safety stock, order-up-to)
// Products are visited in priority order inside each pass. Nothing is ordered automatically.
import { isNonNegInt } from "./stats";
import type { BudgetLine, BudgetPlan, Importance, ProductPlan, RiskLevel, Warning } from "./types";

export interface BudgetOptions {
  /** owner-only profit per pack, paise; used to rank. Omit for a helper device. */
  marginPaisePerPack?: Map<string, number>;
  importance?: Map<string, Importance>;
}
const RISK: Record<RiskLevel, number> = { high: 3, medium: 2, unknown: 1, low: 0 };
const IMP: Record<Importance, number> = { essential: 2, normal: 1, low: 0 };

export function planBudget(plans: ProductPlan[], budgetPaise: number, opts: BudgetOptions = {}): BudgetPlan {
  const warnings: Warning[] = [];
  if (!isNonNegInt(budgetPaise)) throw new Error("budget must be a non-negative integer number of paise");
  type Item = { p: ProductPlan; packs: number; surv: number; moqPacks: number; cost: number; density: number; funded: number };
  const items: Item[] = []; const lines: BudgetLine[] = []; let unpriced = 0, wanted = 0;
  for (const p of plans) {
    if (p.recommendedQty <= 0) continue;
    if (p.packCostPaise === null || p.redacted) {
      unpriced++;
      lines.push({ productId: p.productId, recommendedQty: p.recommendedQty, fundedQty: 0, fundedPacks: 0, costPaise: 0, state: "unpriced", tranche: { survivalQty: 0, bufferQty: p.recommendedQty }, reason: "No supplier price is known, so this cannot be fitted into the budget." });
      continue;
    }
    // survival packs: cover expected demand over the window from the current position
    const needUnits = p.expectedDemand === null ? p.rawShortfall : Math.max(0, Math.ceil(p.expectedDemand - 1e-9) - p.inventoryPosition);
    const moqPacks = 1; // the first funded pack must still respect MOQ: see canFund
    let surv = Math.min(p.packs, Math.ceil(needUnits / p.packSize));
    if (p.stockStatus === "out_of_stock" || p.stockStatus === "critical") surv = Math.max(surv, Math.min(p.packs, 1));
    const margin = opts.marginPaisePerPack?.get(p.productId);
    const density = margin !== undefined ? (margin * p.packs) / (p.packCostPaise * p.packs) : (p.expectedDemand ?? 0) / (p.packCostPaise * p.packs);
    items.push({ p, packs: p.packs, surv, moqPacks, cost: p.packCostPaise, density, funded: 0 });
    wanted += p.packs * p.packCostPaise;
  }
  const imp = (i: Item) => IMP[opts.importance?.get(i.p.productId) ?? "normal"];
  items.sort((a, b) => RISK[b.p.stockoutRisk] - RISK[a.p.stockoutRisk] || b.p.priorityScore - a.p.priorityScore || imp(b) - imp(a) || b.density - a.density || (a.p.productId < b.p.productId ? -1 : 1));

  let remaining = budgetPaise;
  // MOQ in packs for the item: the plan's recommendation already honours it, so the smallest legal purchase is moqPacks of the plan
  const minPacks = (it: Item) => Math.max(1, it.p.packSize > 0 ? Math.min(it.packs, Math.ceil(minMoqUnits(it.p) / it.p.packSize)) : 1);
  const take = (it: Item, want: number) => {
    let add = Math.min(want, Math.floor(remaining / it.cost));
    if (it.funded + add < minPacks(it)) add = 0; // a purchase below the supplier's minimum is not allowed
    if (add > 0) { it.funded += add; remaining -= add * it.cost; }
  };
  for (const it of items) take(it, it.surv);
  for (const it of items) take(it, it.packs - it.funded);

  let spent = 0;
  const unmet: BudgetLine[] = [];
  for (const it of items) {
    const fundedQty = it.funded * it.p.packSize, cost = it.funded * it.cost; spent += cost;
    const state: BudgetLine["state"] = it.funded === 0 ? "unfunded" : it.funded < it.packs ? "partial" : "funded";
    const short = (it.packs - it.funded) * it.cost;
    const line: BudgetLine = {
      productId: it.p.productId, recommendedQty: it.p.recommendedQty, fundedQty, fundedPacks: it.funded, costPaise: cost, state,
      tranche: { survivalQty: it.surv * it.p.packSize, bufferQty: (it.packs - it.surv) * it.p.packSize },
      reason: state === "funded" ? "Fully funded." : state === "partial" ? `Funded ${it.funded} of ${it.packs} packs; ${short} paise short.` : `Not funded; needs ${it.packs * it.cost} paise.`,
    };
    lines.push(line); if (state !== "funded") unmet.push(line);
  }
  if (items.some((it) => it.funded < it.surv)) warnings.push({ code: "BUDGET_TOO_SMALL", severity: "warn", message: "The budget does not cover even the minimum needed to avoid running out of some products." });
  if (unpriced) warnings.push({ code: "UNPRICED_ITEMS", severity: "info", message: `${unpriced} product(s) have no supplier price and are not in this budget.` });
  if (spent + remaining !== budgetPaise || remaining < 0) throw new Error("budget arithmetic invariant broken");
  return { budgetPaise, spentPaise: spent, remainingPaise: remaining, wantedPaise: wanted, unpricedCount: unpriced, lines, unmet, autoOrder: false, warnings };
}
// the plan stores pack/MOQ only through its recommendation; the smallest legal buy is the supplier's MOQ, recoverable from the plan
function minMoqUnits(p: ProductPlan): number { return p.moqBase ?? 0; }
