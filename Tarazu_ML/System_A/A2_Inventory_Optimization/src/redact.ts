// A helper device never receives cost data. Cost, price, budget and margin are removed before anything leaves the owner path.
import { explain } from "./explain";
import type { BaseUnit } from "../../../../shared/core/ledger/types";
import type { CataloguePlan, ProductPlan } from "./types";

export function redactForHelper(p: ProductPlan, unit: string, baseUnit: BaseUnit): ProductPlan {
  const r: ProductPlan = { ...p, estimatedCostPaise: null, packCostPaise: null, redacted: true, warnings: p.warnings.filter((x) => x.code !== "COST_UNKNOWN") };
  r.explanation = explain(r, { unit, baseUnit, showCost: false });
  return r;
}
export function redactCatalogue(c: CataloguePlan, units: Map<string, { unit: string; baseUnit: BaseUnit }>): CataloguePlan {
  return { ...c, budget: undefined, plans: c.plans.map((p) => { const u = units.get(p.productId) ?? { unit: "pc", baseUnit: "pc" as BaseUnit }; return redactForHelper(p, u.unit, u.baseUnit); }) };
}
