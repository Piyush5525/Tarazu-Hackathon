// A3 -> A2 without a cycle: A3 depends on A2's types, forecast adapter and optimiser; A2 depends on neither A3 nor this file.
// Both modules use the same shared FEFO projection (System_A/shared/batch-projection.ts).
import { mulDiv } from "../../../../shared/core/ledger/money";
import { projectBatches } from "../../shared/batch-projection";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import { cleanHistory } from "../../A2_Inventory_Optimization/src/history";
import { optimizeProduct } from "../../A2_Inventory_Optimization/src/optimize";
import type { A2Config, BatchInput, ProductInput, ProductPlan } from "../../A2_Inventory_Optimization/src/types";
import { classifyBatch, fefoCompare } from "./classify";
import { DEFAULT_A3, type A3Config } from "./config";
import { buildDemandPath } from "./demand-path";
import { analyzeProduct, buildQueue, type A3Context, type A3ProductInput, type ProductExpiryReport } from "./risk";

/** A3 batch records -> the batches A2 understands. Expired / held stock is passed as such so A2 excludes it exactly once; reservations on stock that cannot be sold are NOT passed (they would be subtracted a second time). */
export function toA2Product(input: A3ProductInput, ctx: A3Context): ProductInput {
  const cfg = ctx.config ?? DEFAULT_A3;
  const batches: BatchInput[] = [], reservations: NonNullable<ProductInput["reservations"]> = [];
  for (const b of input.batches) {
    const v = classifyBatch(b, ctx.asOf, cfg, input.expiryRequired ?? cfg.expiryRequired);
    if (v.state === "consumed" || v.state === "written_off") continue;
    if (v.state === "conflict") { batches.push({ batchId: b.batchId, qty: Number.isFinite(b.qtyRemaining) ? Math.min(b.qtyRemaining, -1) : -1 }); continue; }
    const status = v.state === "expired" ? "expired" : v.state === "damaged" ? "damaged" : v.state === "available" ? "ok" : "quarantine";
    batches.push({ batchId: b.batchId, qty: v.physical, expiryDate: status === "ok" || status === "expired" ? v.cutoff : undefined, status, uncertain: v.needsReview });
    if (v.state === "available" && v.reserved > 0) reservations.push({ id: "batch:" + b.batchId, qty: v.reserved, batchId: b.batchId });
  }
  const { shopId: _s, batches: _b, incoming, history, expiryRequired: _e, ...rest } = input; void _s; void _b; void _e;
  return { ...rest, history, batches, reservations, incoming: incoming?.map(({ expiryDate: _x, ...o }) => o), onHandBase: batches.length ? undefined : 0 };
}

export interface OrderAdvice {
  productId: string;
  applicable: boolean;
  /** NO_SHELF_LIFE | NO_FORECAST | NO_ORDER | NO_REDUCTION_NEEDED | REDUCE_PURCHASE_EXPIRY */
  code: string;
  a2Qty: number; advisedQty: number; advisedPacks: number; reductionQty: number;
  expectedUnsoldIfFull: number | null; expectedUnsoldAdvised: number | null;
  /** owner-only */
  advisedCostPaise: number | null;
  confidence: "normal" | "low"; autoApply: false; notes: string[];
}

/** Largest whole-pack order whose own units are expected to sell before they expire, given the stock already on the shelf,
 *  confirmed deliveries and FEFO. Never raises A2's quantity; never applies itself. */
export function adviseOrder(plan: ProductPlan, input: A3ProductInput, ctx: A3Context): OrderAdvice {
  const cfg = ctx.config ?? DEFAULT_A3;
  const base: OrderAdvice = { productId: plan.productId, applicable: false, code: "NO_ORDER", a2Qty: plan.recommendedQty, advisedQty: plan.recommendedQty, advisedPacks: plan.packs, reductionQty: 0, expectedUnsoldIfFull: null, expectedUnsoldAdvised: null, advisedCostPaise: plan.estimatedCostPaise, confidence: "normal", autoApply: false, notes: [] };
  if (plan.recommendedQty <= 0) return base;
  const life = input.minShelfLifeAtReceiptDays ?? input.shelfLifeDays;
  if (life === undefined || !Number.isFinite(life) || life <= 0) return { ...base, code: "NO_SHELF_LIFE", notes: ["No shelf-life information, so no expiry-based limit was applied."] };
  const lead = Math.max(0, Math.ceil(plan.leadTimeDays)), window = Math.max(1, Math.floor(life * (1 - cfg.shelfMargin)));
  const days = lead + window, N = Math.min(cfg.maxPathDays, days);
  const views = input.batches.map((b) => classifyBatch(b, ctx.asOf, cfg, input.expiryRequired ?? cfg.expiryRequired));
  const sellable = views.filter((v) => v.sellable > 0).sort(fefoCompare);
  const clean = cleanHistory(input.history ?? [], ctx.asOf);
  const path = buildDemandPath(ctx.engine, { asOf: ctx.asOf, clean, category: input.category, mlUnitBase: input.mlUnitBase ?? (input.baseUnit === "pc" ? 1 : undefined), futureClosedDates: input.futureClosedDates }, N);
  if (!path) return { ...base, code: "NO_FORECAST", notes: ["No demand forecast, so no expiry-based limit was applied."] };
  const { queue } = buildQueue(input, sellable, ctx.asOf);
  const start = lead + 1, end = lead + window;
  const unsoldFor = (qty: number) => {
    const q = [...queue, { id: "proposed", qty, start, end, incoming: false, order: [addDays(ctx.asOf, end - 1), addDays(ctx.asOf, lead), "proposed"] as [string, string, string] }]
      .sort((a, b) => (a.order[0] < b.order[0] ? -1 : a.order[0] > b.order[0] ? 1 : a.order[1] < b.order[1] ? -1 : a.order[1] > b.order[1] ? 1 : a.order[2] < b.order[2] ? -1 : 1));
    const r = projectBatches(q.map((x) => ({ id: x.id, qty: x.qty, start: x.start, end: x.end })), path.daily).find((x) => x.id === "proposed")!;
    return r.assessed ? r.unsold : 0;
  };
  const pack = plan.packSize, tol = cfg.orderUnsoldTolerance;
  const ok = (packs: number) => { const q = packs * pack, u = unsoldFor(q); return u <= tol * q; };
  let lo = 0, hi = plan.packs;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (ok(mid)) lo = mid; else hi = mid - 1; }
  let packs = lo, qty = packs * pack;
  if (qty > 0 && qty < plan.moqBase) { packs = 0; qty = 0; }
  const low = path.confidence === "low" || days > N || path.selection?.confidence === "limited";
  const full = unsoldFor(plan.recommendedQty);
  return { ...base, applicable: true, code: qty < plan.recommendedQty ? "REDUCE_PURCHASE_EXPIRY" : "NO_REDUCTION_NEEDED", advisedQty: qty, advisedPacks: packs, reductionQty: plan.recommendedQty - qty,
    expectedUnsoldIfFull: full, expectedUnsoldAdvised: unsoldFor(qty), advisedCostPaise: plan.packCostPaise === null ? null : packs * plan.packCostPaise, confidence: low ? "low" : "normal",
    notes: [`Sized so at most ${Math.round(tol * 100)}% of the new units are expected to be left at their cutoff (${window} selling days after a ${lead}-day delivery).`, ...(days > N ? [`Window of ${days} days was cut to ${N}; advice has low confidence.`] : [])] };
}

export interface ExpiryAwarePlan { report: ProductExpiryReport; plan: ProductPlan; advice: OrderAdvice }
/** One call: expiry analysis -> A2 plan from the same batches -> expiry-aware purchase advice. Writes nothing. */
export function planWithExpiry(input: A3ProductInput, ctx: A3Context & { a2Config?: A2Config }): ExpiryAwarePlan {
  const report = analyzeProduct(input, ctx);
  const plan = optimizeProduct(toA2Product(input, ctx), { asOf: ctx.asOf, engine: ctx.engine, config: ctx.a2Config });
  return { report, plan, advice: adviseOrder(plan, input, ctx) };
}
void mulDiv;
