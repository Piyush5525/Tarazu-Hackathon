import { generateAlerts, type Alert } from "./alerts";
import { adviseOrder, toA2Product, type OrderAdvice } from "./a2-bridge";
import { analyzeProduct, type A3Context, type A3ProductInput, type ProductExpiryReport } from "./risk";
import { recommend, type ShelfRecommendation } from "./shelf";
import { optimizeProduct } from "../../A2_Inventory_Optimization/src/optimize";
import type { A2Config, ProductPlan } from "../../A2_Inventory_Optimization/src/types";
import { DEFAULT_A3, type A3Config } from "./config";

export interface ExpiryCatalogue {
  asOf: string; reports: ProductExpiryReport[]; alerts: Alert[]; recommendations: ShelfRecommendation[];
  a2Plans?: ProductPlan[]; advice: OrderAdvice[];
  totals: { products: number; sellableUnits: number; expiredUnits: number; atRiskUnits: number; atRiskValuePaise: number | null; productsWithReview: number };
  viewer: "owner" | "helper";
}

export interface ProductAnalysis { report: ProductExpiryReport; alerts: Alert[]; plan?: ProductPlan; advice?: OrderAdvice }

const failedReport = (inp: A3ProductInput, asOf: string, e: unknown): ProductExpiryReport => ({ productId: String(inp?.productId ?? "unknown"), asOf, unit: "pc", forecast: null, batches: [], fefoOrder: [], sellFirstBatchId: null, breakdown: { physical: 0, sellable: 0, reserved: 0, expired: 0, damaged: 0, quarantined: 0, pastBestBefore: 0, dateUncertain: 0, conflictBatches: 0, consumedBatches: 0 },
  observed: { expiredQty: 0, expiredValuePaise: 0, heldQty: 0 }, estimated: { atRiskQty: 0, atRiskValuePaise: 0, confidence: "low", unassessedQty: 0 }, usable: { physical: 0, sellableNow: 0, reservedOnSellable: 0, expiredOrHeld: 0, likelyToExpireUnsold: null, expectedUsable: null, highPhysicalLowUsable: false, reasons: [] },
  conflicts: ["This product could not be checked: " + (e as Error).message], warnings: [], incomingChecked: 0 });

/** One product, end to end: expiry report, alerts, and (with `withA2`) the purchase plan and its expiry advice. Pure. */
export function analyzeOne(inp: A3ProductInput, ctx: A3Context & { a2Config?: A2Config }, withA2: boolean): ProductAnalysis {
  const cfg = ctx.config ?? DEFAULT_A3;
  try {
    const report = analyzeProduct(inp, ctx), alerts = generateAlerts(inp.shopId, inp.batches, ctx.asOf, cfg, inp.expiryRequired ?? cfg.expiryRequired);
    if (!withA2) return { report, alerts };
    const plan = optimizeProduct(toA2Product(inp, ctx), { asOf: ctx.asOf, engine: ctx.engine, config: ctx.a2Config });
    return { report, alerts, plan, advice: adviseOrder(plan, inp, ctx) };
  } catch (e) { return { report: failedReport(inp, ctx.asOf, e), alerts: [] }; }
}

/** Join per-product results into the shop view (recommendations and totals are shop-level). Redacts for a helper. */
export function assembleCatalogue(asOf: string, per: ProductAnalysis[], o: { viewer?: "owner" | "helper"; withA2?: boolean; config?: A3Config } = {}): ExpiryCatalogue {
  const cfg = o.config ?? DEFAULT_A3, viewer = o.viewer ?? "owner";
  const reports = per.map((x) => x.report), alerts = per.flatMap((x) => x.alerts), plans = per.flatMap((x) => (x.plan ? [x.plan] : [])), advice = per.flatMap((x) => (x.advice ? [x.advice] : []));
  const recs = recommend(reports, new Map(advice.map((a) => [a.productId, a])), cfg);
  const vals = reports.map((r) => r.estimated.atRiskValuePaise);
  const cat: ExpiryCatalogue = {
    asOf, reports, alerts, recommendations: recs, a2Plans: o.withA2 ? plans : undefined, advice, viewer,
    totals: { products: reports.length, sellableUnits: reports.reduce((a, r) => a + r.breakdown.sellable, 0), expiredUnits: reports.reduce((a, r) => a + r.breakdown.expired, 0), atRiskUnits: reports.reduce((a, r) => a + r.estimated.atRiskQty, 0),
      atRiskValuePaise: vals.some((x) => x === null) ? null : vals.reduce((a: number, x) => a + (x as number), 0), productsWithReview: reports.filter((r) => r.batches.some((b) => b.needsReview)).length },
  };
  return viewer === "owner" ? cat : redactCatalogue(cat);
}

/** Whole-catalogue run. With `withA2` it also plans purchases from the same batches and sizes them by shelf life. Writes nothing. */
export function analyzeCatalogue(inputs: A3ProductInput[], ctx: A3Context & { a2Config?: A2Config }, o: { viewer?: "owner" | "helper"; withA2?: boolean } = {}): ExpiryCatalogue {
  return assembleCatalogue(ctx.asOf, inputs.map((inp) => analyzeOne(inp, ctx, !!o.withA2)), { viewer: o.viewer, withA2: o.withA2, config: ctx.config });
}

/** helper view: every money field removed (set to null, or deleted for plan costs) */
export function redactCatalogue(c: ExpiryCatalogue): ExpiryCatalogue {
  return { ...c, viewer: "helper",
    reports: c.reports.map((r) => ({ ...r, observed: { ...r.observed, expiredValuePaise: null }, estimated: { ...r.estimated, atRiskValuePaise: null }, batches: r.batches.map((b) => ({ ...b, costAtRiskPaise: null })) })),
    a2Plans: c.a2Plans?.map((p) => ({ ...p, estimatedCostPaise: null, packCostPaise: null, redacted: true, explanation: p.explanation.replace(/, about ₹[\d,.]+/, "") })),
    advice: c.advice.map((a) => ({ ...a, advisedCostPaise: null })), totals: { ...c.totals, atRiskValuePaise: null } };
}
