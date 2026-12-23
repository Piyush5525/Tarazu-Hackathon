// Expiry risk for one product. For every sellable batch: how many selling days it has, how much of the PRODUCT's demand
// it can actually claim after earlier-expiring batches took theirs, and what is expected to be left on the shelf.
import { mulDiv } from "../../../../shared/core/ledger/money";
import { projectBatches, type ProjBatch } from "../../shared/batch-projection";
import { addDays, diffDays } from "../../A2_Inventory_Optimization/src/calendar";
import { cleanHistory } from "../../A2_Inventory_Optimization/src/history";
import type { DateKey, DayRecord, ForecastEngine, IncomingOrder, ProductInput, Warning } from "../../A2_Inventory_Optimization/src/types";
import { breakdownOf, type Breakdown } from "./batchbook";
import { classifyBatch, fefoCompare, type BatchState, type BatchView, type CutoffBasis } from "./classify";
import { DEFAULT_A3, type A3Config } from "./config";
import type { BatchRecordV1 } from "./contract";
import { buildDemandPath, type DemandPath } from "./demand-path";

export interface A3Incoming extends IncomingOrder { /** last sellable day of the incoming goods, if the supplier states it */ expiryDate?: DateKey }
export interface A3ProductInput extends Omit<ProductInput, "batches" | "reservations" | "incoming" | "history" | "onHandBase"> {
  shopId: string; history: DayRecord[]; batches: BatchRecordV1[]; incoming?: A3Incoming[]; expiryRequired?: boolean;
}
export interface A3Context { asOf: DateKey; engine: ForecastEngine; config?: A3Config }

export type Urgency = "expired" | "critical" | "high" | "medium" | "low" | "none";
export type ShelfAction = "SELL_FIRST" | "MOVE_BEHIND" | "REMOVE_FROM_SHELF" | "HOLD_APART" | "REVIEW_DATE" | "DECIDE_PAST_BEST_BEFORE" | "NONE";
export type Assessment = "assessed" | "beyond_horizon" | "no_forecast" | "no_date" | "unsellable";

export interface BatchRisk {
  batchId: string; state: BatchState; physical: number; reserved: number; sellableQty: number; heldQty: number;
  cutoff?: DateKey; cutoffKind?: "expiry" | "best_before"; cutoffBasis: CutoffBasis;
  /** selling days left including today */
  sellableDays?: number; daysToCutoff?: number;
  /** the whole product's expected demand from today to this batch's cutoff */
  demandBeforeCutoff: number | null;
  /** part of that demand that earlier-expiring batches take first */
  servedByEarlierBatches: number | null;
  expectedSold: number | null; expectedUnsold: number | null;
  /** owner-only. Cost of the units expected to be left, share of the whole batch cost, half-up paise. */
  costAtRiskPaise: number | null;
  urgency: Urgency; shelfAction: ShelfAction; assessment: Assessment;
  confidence: "normal" | "low";
  needsReview: boolean; reviewReasons: string[]; warnings: Warning[];
}
export interface UsableExplanation {
  physical: number; sellableNow: number; reservedOnSellable: number; expiredOrHeld: number; likelyToExpireUnsold: number | null;
  /** what is realistically left to sell: sellable now, less what is expected to expire unsold */
  expectedUsable: number | null;
  /** physical stock is high but usable stock is much lower */
  highPhysicalLowUsable: boolean; reasons: string[];
}
export interface ProductExpiryReport {
  productId: string; name?: string; asOf: DateKey; unit: string;
  forecast: { method: string; modelVersion: string; confidence: "normal" | "low"; lowReasons: string[]; days: number; selection?: DemandPath["selection"]; monotoneFixed: boolean } | null;
  batches: BatchRisk[]; fefoOrder: string[]; sellFirstBatchId: string | null;
  breakdown: Breakdown;
  /** facts read from labels today (separate from estimates below) */
  observed: { expiredQty: number; expiredValuePaise: number | null; heldQty: number };
  /** model estimates, not facts: units expected to be unsold when their cutoff arrives */
  estimated: { atRiskQty: number; atRiskValuePaise: number | null; confidence: "normal" | "low"; unassessedQty: number };
  usable: UsableExplanation;
  conflicts: string[]; warnings: Warning[]; incomingChecked: number;
}

const unitOf = (p: { unitLabel?: string; baseUnit: string }) => p.unitLabel ?? (p.baseUnit === "pc" ? "pc" : p.baseUnit);
export const BIG = Number.MAX_SAFE_INTEGER;

export function urgencyOf(state: BatchState, daysLeft: number | undefined, unsold: number | null, needsReview: boolean): Urgency {
  if (state === "expired") return "expired";
  let u: Urgency;
  if (unsold === null) u = daysLeft === undefined ? "none" : daysLeft <= 7 ? "high" : daysLeft <= 30 ? "medium" : "low";
  else if (unsold === 0) u = "none";
  else u = daysLeft === undefined ? "low" : daysLeft <= 7 ? "critical" : daysLeft <= 15 ? "high" : daysLeft <= 30 ? "medium" : "low";
  if (needsReview && (u === "none" || u === "low")) u = "medium";
  return u;
}

export interface QItem { id: string; qty: number; start: number; end: number; incoming: boolean; order: [string, string, string] }
/** Everything that competes for this product's demand, in FEFO order: sellable batches plus confirmed incoming goods. */
export function buildQueue(input: A3ProductInput, sellable: BatchView[], asOf: DateKey): { queue: QItem[]; incomingChecked: number } {
  const queue: QItem[] = sellable.map((v) => ({ id: v.batchId, qty: v.sellable, start: 1, end: v.sellableDays === undefined ? BIG : v.sellableDays, incoming: false, order: [v.cutoff ?? "9999-12-31", v.receiptDate, v.batchId] }));
  let incomingChecked = 0;
  for (const o of input.incoming ?? []) {
    if (!o || !o.confirmed || (o.status ?? "open") !== "open" || !Number.isSafeInteger(o.qty) || o.qty <= 0) continue;
    const lag = Math.max(0, diffDays(o.expectedDate, asOf)); incomingChecked++;
    queue.push({ id: "incoming:" + o.id, qty: o.qty, start: lag + 1, end: o.expiryDate ? diffDays(o.expiryDate, asOf) + 1 : BIG, incoming: true, order: [o.expiryDate ?? "9999-12-31", o.expectedDate, "incoming:" + o.id] });
  }
  queue.sort(cmpQ);
  return { queue, incomingChecked };
}
export const cmpQ = (a: QItem, b: QItem) => (a.order[0] < b.order[0] ? -1 : a.order[0] > b.order[0] ? 1 : a.order[1] < b.order[1] ? -1 : a.order[1] > b.order[1] ? 1 : a.order[2] < b.order[2] ? -1 : a.order[2] > b.order[2] ? 1 : 0);

export function analyzeProduct(input: A3ProductInput, ctx: A3Context): ProductExpiryReport {
  const cfg = ctx.config ?? DEFAULT_A3, asOf = ctx.asOf, warnings: Warning[] = [], conflicts: string[] = [];
  const views = input.batches.map((b) => classifyBatch(b, asOf, cfg, input.expiryRequired ?? cfg.expiryRequired));
  const recs = new Map(input.batches.map((b) => [b.batchId, b]));
  for (const v of views) if (v.state === "conflict") conflicts.push(`Batch ${v.batchId}: quantity is below zero or invalid; counted as 0.`);
  const seen = new Set<string>(); for (const b of input.batches) { if (seen.has(b.batchId)) conflicts.push(`Batch id ${b.batchId} appears twice.`); seen.add(b.batchId); }
  for (const b of input.batches) if (b.productId !== input.productId) conflicts.push(`Batch ${b.batchId} belongs to product ${b.productId}.`);

  // ---- the batches that can be sold today, in FEFO order; competing incoming goods join the same queue ----
  const sellable = views.filter((v) => v.sellable > 0).sort(fefoCompare);
  const clean = cleanHistory(input.history ?? [], asOf);
  const { queue, incomingChecked } = buildQueue(input, sellable, asOf);

  const finiteEnds = queue.filter((q) => q.end < BIG).map((q) => q.end);
  const N = finiteEnds.length ? Math.min(cfg.maxPathDays, Math.max(...finiteEnds)) : 0;
  const path = N > 0 ? buildDemandPath(ctx.engine, { asOf, clean, category: input.category, mlUnitBase: input.mlUnitBase ?? (input.baseUnit === "pc" ? 1 : undefined), futureClosedDates: input.futureClosedDates }, N) : null;
  if (N > 0 && !path) warnings.push({ code: "NO_FORECAST", severity: "warn", message: "Not enough sales history to forecast demand, so expiry loss cannot be estimated. Dates are still checked." });
  if (path) for (const w of path.warnings) if (w.severity !== "info" || w.code === "BENCHMARK_ONLY") warnings.push(w);
  if (path?.monotoneFixed) warnings.push({ code: "PATH_ADJUSTED", severity: "info", message: "Two forecast horizons disagreed; cumulative demand was raised to stay non-decreasing." });

  const proj = path ? projectBatches(queue.map<ProjBatch>((q) => ({ id: q.id, qty: q.qty, start: q.start, end: q.end })), path.daily) : null;
  const res = new Map(proj?.map((r) => [r.id, r]));
  const soldBefore = new Map<string, number>();            // demand already served by batches that sort ahead of this one
  if (proj) { let acc = 0; for (const q of queue) { soldBefore.set(q.id, acc); acc += res.get(q.id)!.soldExact; } }

  const pathLow = path?.confidence === "low";
  const sellFirst = sellable.length ? sellable[0].batchId : null;
  const rank = new Map(sellable.map((v, i) => [v.batchId, i]));
  const risks: BatchRisk[] = views.slice().sort((a, b) => (rank.has(a.batchId) ? rank.get(a.batchId)! : 1e6) - (rank.has(b.batchId) ? rank.get(b.batchId)! : 1e6) || fefoCompare(a, b)).map((v) => {
    const r = res.get(v.batchId), w: Warning[] = [];
    let assessment: Assessment, sold: number | null = null, unsold: number | null = null, dem: number | null = null, served: number | null = null;
    if (v.sellable <= 0) assessment = "unsellable";
    else if (v.cutoff === undefined) assessment = "no_date";
    else if (!path || !r) assessment = "no_forecast";
    else if (!r.assessed) assessment = "beyond_horizon";
    else { assessment = "assessed"; sold = r.sold; unsold = r.unsold; dem = path.cum[Math.min(v.sellableDays!, path.days)]; served = soldBefore.get(v.batchId)!; }
    if (v.state === "expired") w.push({ code: "EXPIRED_ON_SHELF", severity: "error", message: `${v.physical} unit(s) are past their expiry date. Take them off the shelf; they are not counted as sellable.` });
    if (v.state === "past_best_before") w.push({ code: "PAST_BEST_BEFORE", severity: "warn", message: "Past its best-before date. Not counted as sellable until the owner decides." });
    if (v.state === "date_uncertain_window") w.push({ code: "DATE_UNCERTAIN", severity: "warn", message: "The label gives only a month or the dates disagree, and today is inside that uncertainty. Check the pack; not counted as sellable." });
    for (const i of v.issues) if (i.severity !== "info") w.push({ code: i.code, severity: i.severity === "error" ? "error" : "warn", message: i.message });
    if (assessment === "no_date" && v.needsReview) w.push({ code: "EXPIRY_UNKNOWN", severity: "warn", message: "No expiry date is recorded for this batch. Ask the shopkeeper to read it off the pack." });
    if (v.cutoffBasis === "earliest_possible") w.push({ code: "CUTOFF_EARLIEST_POSSIBLE", severity: "info", message: "Only a month is known, so the first day of that month is used for planning. The real date may be later." });
    if (assessment === "beyond_horizon") w.push({ code: "BEYOND_HORIZON", severity: "info", message: `Expires after ${cfg.maxPathDays} days; no loss is estimated.` });
    const urgency = urgencyOf(v.state, v.sellableDays !== undefined && v.state === "available" ? v.sellableDays : v.daysToCutoff, assessment === "assessed" ? unsold : null, v.needsReview && v.state === "available");
    const rec = recs.get(v.batchId)!;
    const cost = unsold !== null && rec.qtyReceived > 0 && v.costPaise > 0 ? mulDiv(unsold, v.costPaise, rec.qtyReceived) : null;
    let action: ShelfAction = "NONE";
    if (v.state === "expired") action = "REMOVE_FROM_SHELF";
    else if (v.state === "damaged" || v.state === "quarantined") action = "HOLD_APART";
    else if (v.state === "past_best_before") action = "DECIDE_PAST_BEST_BEFORE";
    else if (v.state === "date_uncertain_window" || (v.state === "available" && v.needsReview && assessment === "no_date")) action = "REVIEW_DATE";
    else if (v.state === "available") action = v.batchId === sellFirst ? "SELL_FIRST" : "MOVE_BEHIND";
    return { batchId: v.batchId, state: v.state, physical: v.physical, reserved: v.reserved, sellableQty: v.sellable, heldQty: v.held, cutoff: v.cutoff, cutoffKind: v.cutoffKind, cutoffBasis: v.cutoffBasis,
      sellableDays: v.sellableDays, daysToCutoff: v.daysToCutoff, demandBeforeCutoff: dem, servedByEarlierBatches: served, expectedSold: sold, expectedUnsold: unsold, costAtRiskPaise: cost,
      urgency, shelfAction: action, assessment, confidence: pathLow || v.needsReview || v.cutoffBasis === "earliest_possible" || path?.selection?.confidence === "limited" ? "low" : "normal",
      needsReview: v.needsReview, reviewReasons: v.reviewReasons, warnings: w };
  });

  const breakdown = breakdownOf(views);
  const atRisk = risks.reduce((a, r) => a + (r.expectedUnsold ?? 0), 0);
  const unassessed = risks.filter((r) => r.assessment === "beyond_horizon" || r.assessment === "no_forecast").reduce((a, r) => a + r.sellableQty, 0);
  const costKnown = risks.filter((r) => (r.expectedUnsold ?? 0) > 0).every((r) => r.costAtRiskPaise !== null);
  const expired = views.filter((v) => v.state === "expired");
  const expiredValue = expired.length && expired.every((v) => v.costPaise > 0 && v.qtyReceived > 0) ? expired.reduce((a, v) => a + mulDiv(v.physical, v.costPaise, v.qtyReceived), 0) : expired.length ? null : 0;
  const heldTotal = breakdown.expired + breakdown.damaged + breakdown.quarantined + breakdown.pastBestBefore + breakdown.dateUncertain;
  const expectedUsable = path || !sellable.some((v) => v.cutoff !== undefined) ? Math.max(0, breakdown.sellable - atRisk) : null;
  const reasons: string[] = [];
  if (breakdown.expired) reasons.push("EXPIRED_STOCK"); if (breakdown.damaged) reasons.push("DAMAGED_STOCK"); if (breakdown.quarantined) reasons.push("QUARANTINED_STOCK");
  if (breakdown.pastBestBefore) reasons.push("PAST_BEST_BEFORE_STOCK"); if (breakdown.dateUncertain) reasons.push("DATE_UNCERTAIN_STOCK");
  if (breakdown.reserved) reasons.push("RESERVED_STOCK"); if (atRisk > 0) reasons.push("LIKELY_TO_EXPIRE_UNSOLD");
  const highLow = breakdown.physical > 0 && (expectedUsable ?? breakdown.sellable) * 2 < breakdown.physical && reasons.length > 0;
  return {
    productId: input.productId, name: input.name, asOf, unit: unitOf(input),
    forecast: path ? { method: path.method, modelVersion: path.modelVersion, confidence: path.confidence, lowReasons: path.lowReasons, days: path.days, selection: path.selection, monotoneFixed: path.monotoneFixed } : null,
    batches: risks, fefoOrder: sellable.map((v) => v.batchId), sellFirstBatchId: sellFirst, breakdown,
    observed: { expiredQty: breakdown.expired, expiredValuePaise: expiredValue, heldQty: breakdown.damaged + breakdown.quarantined + breakdown.pastBestBefore + breakdown.dateUncertain },
    estimated: { atRiskQty: atRisk, atRiskValuePaise: atRisk === 0 ? 0 : costKnown ? risks.reduce((a, r) => a + (r.costAtRiskPaise ?? 0), 0) : null, confidence: risks.some((r) => r.assessment === "assessed" && r.confidence === "low") || !path ? "low" : "normal", unassessedQty: unassessed },
    usable: { physical: breakdown.physical, sellableNow: breakdown.sellable, reservedOnSellable: breakdown.reserved, expiredOrHeld: heldTotal, likelyToExpireUnsold: path || atRisk === 0 ? atRisk : null, expectedUsable, highPhysicalLowUsable: highLow, reasons },
    conflicts, warnings, incomingChecked,
  };
}
void addDays;
