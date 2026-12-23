// Whole-catalogue run: every product, then an optional budget pass. One bad product never stops the rest.
import { optimizeProduct, type RunContext } from "./optimize";
import { planBudget, type BudgetOptions } from "./budget";
import { redactCatalogue } from "./redact";
import type { BaseUnit } from "../../../../shared/core/ledger/types";
import type { CataloguePlan, ProductInput, ProductPlan } from "./types";

export interface CatalogueOptions { budgetPaise?: number; viewerRole?: Role2; allowMargin?: boolean }
type Role2 = "owner" | "helper";

export function optimizeCatalogue(inputs: ProductInput[], ctx: RunContext, opts: CatalogueOptions & { viewerRole?: Role2 } = {}): CataloguePlan {
  const plans: ProductPlan[] = [];
  const units = new Map<string, { unit: string; baseUnit: BaseUnit }>();
  for (const inp of inputs) {
    if (inp && typeof inp.productId === "string") units.set(inp.productId, { unit: inp.unitLabel ?? (inp.baseUnit === "pc" ? "pc" : inp.baseUnit), baseUnit: inp.baseUnit });
    try { plans.push(optimizeProduct(inp, ctx)); }
    catch (e) { plans.push(failedPlan(inp, ctx, (e as Error).message)); }
  }
  const owner = (opts.viewerRole ?? "owner") === "owner";
  let budget;
  if (owner && opts.budgetPaise !== undefined) {
    const bo: BudgetOptions = { importance: new Map(inputs.filter((i) => i && typeof i.productId === "string").map((i) => [i.productId, i.importance ?? "normal"])) };
    if (opts.allowMargin) bo.marginPaisePerPack = new Map(inputs.filter((i) => i && i.marginPaisePerPack !== undefined).map((i) => [i.productId, i.marginPaisePerPack!]));
    budget = planBudget(plans, opts.budgetPaise, bo);
  }
  const out: CataloguePlan = { asOf: ctx.asOf, plans, budget, modelVersion: ctx.engine.modelVersion, engineStatus: ctx.engine.status };
  return owner ? out : redactCatalogue(out, units);
}

function failedPlan(inp: ProductInput, ctx: RunContext, msg: string): ProductPlan {
  const pos = { physicalOnHand: 0, usable: 0, heldQty: 0, expiredQty: 0, sellable: 0, expiryAtRisk: 0, reserved: 0, reservedInPosition: 0, incomingCounted: 0, incomingLate: 0, incomingByArrival: 0, inventoryPosition: 0, availableByArrival: 0 };
  return {
    productId: String(inp?.productId ?? "unknown"), forecastDate: ctx.asOf, horizonDays: 0, horizonMethod: "statistical", expectedDemand: null, dailyRate: null, forecastMethod: "none", modelHorizons: [],
    currentStock: 0, usableStock: 0, confirmedIncoming: 0, leadTimeDays: 0, leadTimeBasis: "assumed_default", reviewDays: 0, leadTimeDemand: null, safetyStock: null, safetyStockBasis: "none",
    reorderPoint: null, targetInventory: null, inventoryPosition: 0, recommendedQty: 0, rawShortfall: 0, packSize: 1, packs: 0, moqBase: 0, estimatedCostPaise: null, packCostPaise: null,
    daysOfStockRemaining: null, stockStatus: "unknown", stockoutRisk: "unknown", priority: "none", priorityScore: 0, excessQty: 0, expiryAtRiskQty: 0, position: pos, reasons: [{ code: "NO_HISTORY", params: {} }],
    explanation: "This product could not be checked.", warnings: [{ code: "PRODUCT_FAILED", severity: "error", message: msg }], modelVersion: ctx.engine.modelVersion, redacted: false,
  };
}
