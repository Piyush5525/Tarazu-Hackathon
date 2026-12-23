// Inventory and profitability metrics. Inventory averages come from the daily opening/closing stock in the fact table (time-aligned when it was
// built from the event log) and say so; they fall back to a labelled two-point snapshot. Profit is built only from costs that were recorded
// BEFORE each sale (see facts.ts); today's purchase price is never used to rewrite history.
import { mulDiv } from "../../../../shared/core/ledger/money";
import type { ProductPlan } from "../../A2_Inventory_Optimization/src/types";
import type { ProductExpiryReport } from "../../A3_Expiry_Risk/src/risk";
import type { A4Config } from "./config";
import type { FactTable, ProductSeries } from "./contract";
import { aggregate, type Period } from "./period";

export interface InventoryMetrics {
  closingStock: number | null;
  avgStockUnits: number | null; avgStockBasis: "daily_endpoint_average" | "opening_closing_snapshot" | "unavailable";
  recentVelocityPerInStockDay: number | null;
  turnoverUnits: number | null; turnoverAnnualizedUnits: number | null;
  daysOfInventoryRemaining: number | null; daysBasis: "recent_velocity" | "a2_forecast" | "no_recent_sales" | "unavailable";
  sellThroughBps: number | null;
  excess: { units: number | null; basis: "a2_plan" | "cover_days" | "unavailable" };
  understock: { flag: boolean | null; shortfallUnits: number | null; basis: "a2_plan" | "cover_days" | "unavailable" };
  stockoutRisk: "high" | "medium" | "low" | "none" | "unknown"; stockoutBasis: "a2_plan" | "cover_days" | "unavailable";
  expiryAdjusted: { usableUnits: number | null; likelyToExpireUnsold: number | null; physicalUnits: number | null; source: "a3_report" | "unavailable"; confidence: "normal" | "low" | null };
}
export interface ProfitMetrics {
  /** owner only */
  grossProfitPaise: number | null; grossMarginBps: number | null; cogsPaise: number | null; costedRevenuePaise: number;
  costCoverageBps: number | null; reliable: boolean; reasons: string[];
  avgInventoryCostPaise: number | null; gmroiX100: number | null; turnoverCost: number | null;
}

const r2 = (x: number) => Math.round(x * 100) / 100;

export function inventoryMetrics(ps: ProductSeries, t: FactTable, p: Period, cfg: A4Config, plan?: ProductPlan | null, a3?: ProductExpiryReport | null): InventoryMetrics {
  const a = Math.max(0, p.a), b = Math.min(t.dates.length - 1, p.b), g = aggregate(ps, t, a, b);
  const closing = Number.isNaN(ps.close[b]) ? null : ps.close[b];
  let sum = 0, cnt = 0; for (let i = a; i <= b; i++) if (!Number.isNaN(ps.open[i]) && !Number.isNaN(ps.close[i])) { sum += (ps.open[i] + ps.close[i]) / 2; cnt++; }
  let avg: number | null = null, basis: InventoryMetrics["avgStockBasis"] = "unavailable";
  if (cnt >= 3) { avg = sum / cnt; basis = "daily_endpoint_average"; }
  else if (!Number.isNaN(ps.open[a]) && closing !== null) { avg = (ps.open[a] + closing) / 2; basis = "opening_closing_snapshot"; }
  // recent velocity: the last velocityWindowDays open days
  const va = Math.max(a, b - cfg.velocityWindowDays + 1), gv = aggregate(ps, t, va, b);
  const vel = gv.inStockDays >= 3 ? gv.netUnits / gv.inStockDays : null;
  let dir: number | null = null, daysBasis: InventoryMetrics["daysBasis"] = "unavailable";
  if (closing !== null) {
    if (closing <= 0) { dir = 0; daysBasis = vel === null ? "unavailable" : "recent_velocity"; }
    else if (vel !== null && vel > 0) { dir = r2(closing / vel); daysBasis = "recent_velocity"; }
    else if (vel === 0) daysBasis = "no_recent_sales";
    else if (plan?.daysOfStockRemaining != null) { dir = plan.daysOfStockRemaining; daysBasis = "a2_forecast"; }
  }
  const start = Number.isNaN(ps.open[a]) ? null : ps.open[a], denom = start === null ? null : Math.max(0, start) + g.purchasedUnits;
  const sellThrough = denom && denom > 0 ? Math.min(10000, Math.max(0, mulDiv(Math.max(0, g.netUnits), 10000, denom))) : null;
  const turnover = avg && avg > 0 ? g.netUnits / avg : null;
  let excess: InventoryMetrics["excess"] = { units: null, basis: "unavailable" };
  if (plan) excess = { units: plan.excessQty, basis: "a2_plan" };
  else if (closing !== null && vel !== null) excess = { units: Math.max(0, Math.ceil(closing - vel * cfg.excessCoverDays)), basis: "cover_days" };
  let under: InventoryMetrics["understock"] = { flag: null, shortfallUnits: null, basis: "unavailable" };
  if (plan && plan.reorderPoint !== null) under = { flag: plan.usableStock + plan.confirmedIncoming < plan.reorderPoint, shortfallUnits: Math.max(0, Math.ceil(plan.reorderPoint - plan.usableStock - plan.confirmedIncoming)), basis: "a2_plan" };
  else if (closing !== null && vel !== null) { const need = Math.ceil(vel * cfg.understockCoverDays); under = { flag: closing < need, shortfallUnits: Math.max(0, need - closing), basis: "cover_days" }; }
  let risk: InventoryMetrics["stockoutRisk"] = "unknown", rb: InventoryMetrics["stockoutBasis"] = "unavailable";
  if (plan && plan.stockoutRisk !== "unknown") { risk = plan.stockoutRisk; rb = "a2_plan"; }
  else if (dir !== null && vel !== null && vel > 0) { rb = "cover_days"; risk = dir < 3 ? "high" : dir < cfg.understockCoverDays ? "medium" : "low"; }
  else if (vel === 0 && closing !== null) { risk = "none"; rb = "cover_days"; }
  const ea: InventoryMetrics["expiryAdjusted"] = a3 ? { usableUnits: a3.usable.expectedUsable, likelyToExpireUnsold: a3.usable.likelyToExpireUnsold, physicalUnits: a3.breakdown.physical, source: "a3_report", confidence: a3.estimated.confidence } : { usableUnits: null, likelyToExpireUnsold: null, physicalUnits: null, source: "unavailable", confidence: null };
  return { closingStock: closing, avgStockUnits: avg === null ? null : r2(avg), avgStockBasis: basis, recentVelocityPerInStockDay: vel === null ? null : Math.round(vel * 1000) / 1000,
    turnoverUnits: turnover === null ? null : r2(turnover), turnoverAnnualizedUnits: turnover === null || g.days.total <= 0 ? null : r2((turnover * 365) / g.days.total), daysOfInventoryRemaining: dir, daysBasis,
    sellThroughBps: sellThrough, excess, understock: under, stockoutRisk: risk, stockoutBasis: rb, expiryAdjusted: ea };
}

export function profitMetrics(ps: ProductSeries, t: FactTable, p: Period, cfg: A4Config, inv: InventoryMetrics): ProfitMetrics {
  const none: ProfitMetrics = { grossProfitPaise: null, grossMarginBps: null, cogsPaise: null, costedRevenuePaise: 0, costCoverageBps: null, reliable: false, reasons: [], avgInventoryCostPaise: null, gmroiX100: null, turnoverCost: null };
  if (t.viewer !== "owner") return { ...none, reasons: ["OWNER_ONLY"] };
  const g = aggregate(ps, t, Math.max(0, p.a), Math.min(t.dates.length - 1, p.b)), reasons: string[] = [];
  if (g.grossRevenuePaise <= 0) return { ...none, reasons: ["NO_REVENUE"] };
  const coverage = Math.min(10000, mulDiv(g.costedRevenuePaise, 10000, g.grossRevenuePaise));
  if (g.costedRevenuePaise <= 0) return { ...none, costCoverageBps: 0, reasons: ["NO_HISTORICAL_COST_RECORDED"] };
  const gp = g.costedRevenuePaise - g.cogsPaise, margin = mulDiv(gp, 10000, g.costedRevenuePaise), reliable = coverage >= cfg.minCostCoverageBps;
  if (!reliable) reasons.push("COST_COVERAGE_BELOW_THRESHOLD");
  if (g.discountPaise > 0) reasons.push("DISCOUNT_NOT_ALLOCATED_TO_COSTED_LINES");
  let aic: number | null = null, gm: number | null = null, tc: number | null = null;
  if (g.costedUnits > 0 && inv.avgStockUnits !== null) {
    aic = mulDiv(Math.round(inv.avgStockUnits), g.cogsPaise, g.costedUnits);
    if (aic > 0 && reliable && inv.avgStockBasis === "daily_endpoint_average" && g.days.total >= 28) { gm = Math.round((gp * 100) / aic); tc = r2(g.cogsPaise / aic); }
    else if (aic > 0) reasons.push(inv.avgStockBasis !== "daily_endpoint_average" ? "GMROI_NEEDS_TIME_ALIGNED_STOCK" : g.days.total < 28 ? "GMROI_NEEDS_28_DAYS" : "GMROI_NEEDS_RELIABLE_COST");
  }
  return { grossProfitPaise: gp, grossMarginBps: margin, cogsPaise: g.cogsPaise, costedRevenuePaise: g.costedRevenuePaise, costCoverageBps: coverage, reliable, reasons, avgInventoryCostPaise: aic, gmroiX100: gm, turnoverCost: tc };
}
