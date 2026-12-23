// Plain-language sentence for Tara to read out. Every number is copied from the plan; nothing is computed here.
import { inr, qty } from "../../../../shared/core/ledger/money";
import type { BaseUnit } from "../../../../shared/core/ledger/types";
import type { ProductPlan } from "./types";

export interface ExplainOpts { unit: string; baseUnit: BaseUnit; showCost: boolean }
const q = (o: ExplainOpts, n: number) => qty(o.baseUnit, n, o.unit);

export function explain(p: ProductPlan, o: ExplainOpts): string {
  const name = p.name ?? p.productId, s: string[] = [];
  const have = `${q(o, p.usableStock)} usable${p.confirmedIncoming ? `, ${q(o, p.confirmedIncoming)} on the way` : ""}`;
  switch (p.stockStatus) {
    case "conflict": s.push(`${name}: the stock figure is in doubt (two phones disagree or it is below zero). Count it first, then I can suggest an order.`); break;
    case "out_of_stock": s.push(`${name} is out of stock.`); break;
    case "critical": s.push(`${name} will run out in about ${p.daysOfStockRemaining ?? 0} days, before an order placed today arrives in ${fmt(p.leadTimeDays)} days. You have ${have}.`); break;
    case "low": s.push(`${name} is getting low. You have ${have}.`); break;
    case "overstock": s.push(`${name}: you have more than needed (about ${q(o, p.excessQty)} extra). Do not buy more now.`); break;
    case "no_demand": s.push(`${name} has not been selling. You have ${q(o, p.currentStock)}; do not buy more.`); break;
    case "ok": s.push(`${name} is fine for now: ${have}${p.daysOfStockRemaining !== null ? `, about ${p.daysOfStockRemaining} days of selling` : ""}.`); break;
    default: s.push(`${name}: not enough sales are recorded yet to suggest an order.`);
  }
  if (p.recommendedQty > 0) {
    const pk = p.packSize > 1 ? ` (${p.packs} pack${p.packs > 1 ? "s" : ""} of ${q(o, p.packSize)})` : "";
    const cost = o.showCost && p.estimatedCostPaise !== null ? `, about ${inr(p.estimatedCostPaise)}` : "";
    const why = p.expectedDemand !== null ? ` About ${q(o, Math.ceil(p.expectedDemand))} should sell in the next ${fmt(p.horizonDays)} days.` : "";
    s.push(`Suggested order: ${q(o, p.recommendedQty)}${pk}${cost}.${why}`);
  }
  const capped = p.reasons.find((r) => r.code === "CAPPED_BY_SHELF_LIFE");
  if (capped) s.push("The amount is kept small so it sells before it expires.");
  if (p.reasons.some((r) => r.code === "CAPPED_BY_STORAGE")) s.push("The amount is limited by storage space.");
  if (p.reasons.some((r) => r.code === "INCOMING_TOO_LATE")) s.push("An order already placed arrives too late to help.");
  if (p.expiryAtRiskQty > 0) s.push(`${q(o, p.expiryAtRiskQty)} may expire before it sells.`);
  if (p.safetyStockBasis === "conservative_buffer_estimate" || p.safetyStockBasis === "low_stock_mark_estimate") s.push("This is an estimate: there is little sales history yet.");
  if (p.forecastMethod.startsWith("a1-")) s.push("Based on a trained forecast that was tested on practice data; please check it against what you know.");
  return s.join(" ");
}
const fmt = (n: number) => String(Math.round(n * 10) / 10);
