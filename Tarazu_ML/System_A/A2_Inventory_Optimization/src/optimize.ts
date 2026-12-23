// Per-product inventory optimisation. Deterministic, integer quantities, integer paise, no I/O.
//   ROP    = expected demand over the lead time + safety stock
//   Target = expected demand over lead time + review period + safety stock
//   Buy    = max(0, Target - inventory position), then pack / MOQ / shelf-life / storage limits.
import { cleanHistory } from "./history";
import { computePosition } from "./position";
import { explain } from "./explain";
import { DEFAULT_CONFIG } from "./config";
import { addDays, isDateKey } from "./calendar";
import { isNonNeg, isNonNegInt, mean, sd, zForService } from "./stats";
import type {
  A2Config, DateKey, ForecastEngine, ForecastResult, Priority, ProductInput, ProductPlan, Reason, RiskLevel, StockStatus, Warning,
} from "./types";

export interface RunContext { asOf: DateKey; engine: ForecastEngine; config?: A2Config }

const SAFE = Number.MAX_SAFE_INTEGER;
const w = (code: string, severity: Warning["severity"], message: string): Warning => ({ code, severity, message });

export function optimizeProduct(input: ProductInput, ctx: RunContext): ProductPlan {
  const cfg = ctx.config ?? DEFAULT_CONFIG, warnings: Warning[] = [], reasons: Reason[] = [];
  const asOf = ctx.asOf;
  if (!isDateKey(asOf)) throw new Error("asOf must be a YYYY-MM-DD date");

  // ---- supplier terms: bad numbers are dropped with a warning, never trusted ----
  const sup = input.supplier ?? {};
  const bad = (name: string) => warnings.push(w("INVALID_INPUT", "warn", `${name} was not a valid number and was ignored.`));
  let packSize = 1; if (sup.packSizeBase !== undefined) { if (isNonNegInt(sup.packSizeBase) && sup.packSizeBase >= 1) packSize = sup.packSizeBase; else bad("Pack size"); }
  let moq = 0; if (sup.moqBase !== undefined) { if (isNonNegInt(sup.moqBase)) moq = sup.moqBase; else bad("Minimum order"); }
  const moqR = moq ? Math.ceil(moq / packSize) * packSize : 0;
  let packCost: number | null = null; if (sup.packCostPaise !== undefined) { if (isNonNegInt(sup.packCostPaise) && sup.packCostPaise > 0) packCost = sup.packCostPaise; else bad("Pack price"); }
  let reviewDays = cfg.defaultReviewDays; if (sup.reviewDays !== undefined) { if (isNonNeg(sup.reviewDays)) reviewDays = sup.reviewDays; else bad("Review period"); }

  let L = cfg.defaultLeadTimeDays, sdL = cfg.leadTimeCvAssumed * L;
  let leadBasis: ProductPlan["leadTimeBasis"] = "assumed_default";
  const past = (sup.pastLeadTimesDays ?? []).filter(isNonNeg);
  if ((sup.pastLeadTimesDays?.length ?? 0) !== past.length) bad("Some past delivery times");
  if (past.length >= 3) { L = mean(past); sdL = sd(past); leadBasis = "supplier_history"; }
  else if (sup.leadTimeDays !== undefined && isNonNeg(sup.leadTimeDays)) {
    L = sup.leadTimeDays; leadBasis = "supplier_stated";
    if (sup.leadTimeSdDays !== undefined && isNonNeg(sup.leadTimeSdDays)) sdL = sup.leadTimeSdDays;
    else { sdL = cfg.leadTimeCvAssumed * L; warnings.push(w("LEAD_TIME_SPREAD_ESTIMATED", "info", "Supplier lead-time variability is not known; an assumed spread was used.")); }
  } else {
    if (sup.leadTimeDays !== undefined) bad("Lead time");
    warnings.push(w("LEAD_TIME_ASSUMED", "warn", `No supplier lead time; ${cfg.defaultLeadTimeDays} days is assumed.`));
  }
  const P = L + reviewDays;

  // ---- demand ----
  const clean = cleanHistory(input.history ?? [], asOf);
  warnings.push(...clean.warnings);
  const mlUnitBase = input.mlUnitBase ?? (input.baseUnit === "pc" ? 1 : undefined);
  const horizon = Math.max(P, 1);
  const req = (h: number) => ({ asOf, horizonDays: h, clean, category: input.category, mlUnitBase, futureClosedDates: input.futureClosedDates });
  const fP: ForecastResult = ctx.engine.forecast(req(horizon));
  warnings.push(...fP.warnings);
  let expP = fP.expected, expL: number | null = null;
  if (expP !== null) {
    expL = L <= 0 ? 0 : L === horizon ? expP : (L >= 1 ? ctx.engine.forecast(req(L)).expected : null) ?? (expP * L) / horizon;
    if (expL !== null && expL > expP) expL = expP; // lead-time demand is part of the window demand
  }
  let rate = expP !== null ? expP / horizon : null;

  const pr = computePosition(input, asOf, L, P, rate, cfg);
  const pos = pr.pos; warnings.push(...pr.warnings);
  // reservations already inside the forecast: demand cannot be smaller than what is promised
  if (expP !== null && cfg.reservationsIncludedInForecast && pos.reserved > expP) { expP = pos.reserved; rate = expP / horizon; }

  const unitsKnown = rate !== null;
  const lowMark = isNonNegInt(input.lowStockBase) ? input.lowStockBase : 0;
  const importance = input.importance ?? "normal";
  let SS: number | null = null, ssBasis: ProductPlan["safetyStockBasis"] = "none";
  let rop: number | null = null, target: number | null = null;
  const dL = expL ?? 0;

  if (unitsKnown && expP !== null) {
    if (fP.sigma !== null) {
      const z = zForService(cfg.serviceLevel[importance]);
      const sigmaTot = Math.sqrt(fP.sigma ** 2 + (rate! * sdL) ** 2);
      SS = Math.ceil(z * sigmaTot - 1e-9);
      ssBasis = fP.sigmaSource === "forecast_error_benchmark" ? "forecast_error" : "history_variability";
    } else {
      SS = Math.ceil(cfg.conservativeBufferDays * rate! - 1e-9);
      ssBasis = "conservative_buffer_estimate";
      warnings.push(w("SAFETY_STOCK_ESTIMATE", "warn", `Too little sales history for a statistical buffer; safety stock is an estimate of ${cfg.conservativeBufferDays} days of selling.`));
    }
    rop = Math.ceil(dL - 1e-9) + SS; target = Math.ceil(expP - 1e-9) + SS;
  } else if (lowMark > 0) {
    // no demand estimate: the shop's own low-stock mark is the only information; order back up to twice the mark
    SS = lowMark; ssBasis = "low_stock_mark_estimate"; rop = lowMark; target = 2 * lowMark;
    reasons.push({ code: "NO_HISTORY_LOW_MARK", params: { mark: lowMark } });
    warnings.push(w("NO_DEMAND_ESTIMATE", "warn", "Not enough sales to forecast; using the shop's own low-stock mark as a stand-in."));
  } else {
    reasons.push({ code: "NO_HISTORY", params: {} });
  }

  // ---- trigger and quantity ----
  const ip = pos.inventoryPosition;
  const rawShortfall = target !== null ? Math.max(0, target - ip) : 0;
  const orderNow = target !== null && rop !== null && !pr.conflict && (cfg.orderTrigger === "target" ? ip < target : ip <= rop) && rawShortfall > 0;
  let qty = 0, packs = 0;
  if (orderNow) {
    packs = Math.ceil(rawShortfall / packSize); qty = packs * packSize;
    if (qty < moqR) { qty = moqR; packs = qty / packSize; }
  }
  if (pr.conflict && target !== null && ip <= (rop ?? -1)) reasons.push({ code: "STOCK_CONFLICT", params: {} });

  // storage / shelf-life ceilings (round DOWN to whole packs)
  if (qty > 0) {
    const caps: { cap: number; code: "CAPPED_BY_STORAGE" | "CAPPED_BY_SHELF_LIFE" }[] = [];
    if (input.maxStorageBase !== undefined) {
      if (isNonNegInt(input.maxStorageBase)) caps.push({ cap: Math.max(0, input.maxStorageBase - pos.physicalOnHand - pos.incomingCounted), code: "CAPPED_BY_STORAGE" });
      else bad("Storage limit");
    }
    const life = input.minShelfLifeAtReceiptDays ?? input.shelfLifeDays;
    if (life !== undefined) {
      if (isNonNeg(life) && rate !== null) {
        const window = life * (1 - cfg.shelfMargin);
        const atArrival = Math.max(0, pos.sellable + pos.incomingCounted - pos.reservedInPosition - dL);
        caps.push({ cap: Math.max(0, Math.floor(rate * window - atArrival)), code: "CAPPED_BY_SHELF_LIFE" });
      } else if (!isNonNeg(life)) bad("Shelf life");
    }
    for (const c of caps) {
      if (qty > c.cap) {
        const capped = Math.floor(c.cap / packSize) * packSize;
        reasons.push({ code: c.code, params: { wanted: qty, allowed: capped } });
        qty = capped >= moqR ? capped : 0; packs = qty / packSize;
        if (capped < moqR && capped > 0) reasons.push({ code: "MOQ_BLOCKED", params: { moq: moqR, allowed: capped } });
        if (qty === 0 && capped === 0) warnings.push(w("NOTHING_FITS", "warn", c.code === "CAPPED_BY_SHELF_LIFE" ? "Anything bought now would not sell before it expires." : "There is no storage room for more of this product."));
      }
    }
  }
  if (qty > SAFE || !Number.isSafeInteger(qty)) { qty = 0; packs = 0; warnings.push(w("QTY_OVERFLOW", "error", "Quantity was too large to be valid and was dropped.")); }

  let cost: number | null = null;
  if (qty > 0) {
    if (packCost !== null) { cost = packs * packCost; if (!Number.isSafeInteger(cost)) { cost = null; warnings.push(w("COST_OVERFLOW", "error", "Cost was too large to be valid.")); } }
    else warnings.push(w("COST_UNKNOWN", "info", "No supplier price is known, so the cost of this order cannot be worked out."));
  }

  // ---- status, risk, priority ----
  const availNow = pos.usable - pos.reservedInPosition;
  let risk: RiskLevel = "unknown";
  const need = dL + (SS ?? 0);
  if (unitsKnown) {
    if (rate === 0) risk = "low";
    else if (pos.availableByArrival <= 0 || pos.availableByArrival < dL) risk = "high";
    else if (pos.availableByArrival < need) risk = "medium";
    else risk = "low";
  } else if (lowMark > 0 && availNow <= 0) risk = "high";
  else if (lowMark > 0 && availNow < lowMark) risk = "medium";

  const cover = rate && rate > 0 ? Math.max(0, availNow) / rate : null;
  const totalCoverUnits = pos.usable + pos.incomingCounted - pos.reservedInPosition;
  const limitDays = Math.max(cfg.overstockCoverDays, 3 * P);
  const excess = rate !== null && rate > 0 ? Math.max(0, Math.floor(totalCoverUnits - rate * limitDays)) : 0;
  const overstock = rate !== null && rate > 0 && excess > 0 && !orderNow;

  let status: StockStatus;
  if (pr.conflict) status = "conflict";
  else if (unitsKnown && rate! > 0) status = availNow <= 0 ? "out_of_stock" : risk === "high" ? "critical" : orderNow ? "low" : overstock ? "overstock" : "ok";
  else if (unitsKnown) status = pos.physicalOnHand > 0 ? "no_demand" : "ok";
  else if (lowMark > 0) status = availNow <= 0 ? "out_of_stock" : availNow < lowMark ? "low" : "unknown";
  else status = availNow <= 0 && pr.pos.physicalOnHand === 0 && !pr.conflict ? "unknown" : "unknown";

  if (status === "out_of_stock") reasons.unshift({ code: "STOCKED_OUT", params: {} });
  else if (status === "critical") reasons.unshift({ code: "WILL_RUN_OUT_BEFORE_DELIVERY", params: { days: round1(cover ?? 0), lead: round1(L) } });
  else if (status === "low") reasons.unshift({ code: "BELOW_REORDER_POINT", params: { stock: ip, rop: rop ?? 0 } });
  else if (status === "overstock") reasons.unshift({ code: "OVERSTOCK", params: { excess } });
  else if (status === "no_demand") reasons.unshift({ code: "NO_DEMAND", params: {} });
  else if (status === "ok") reasons.unshift({ code: "ENOUGH_STOCK", params: { days: cover === null ? 0 : round1(cover) } });
  if (pos.incomingCounted > 0 && !orderNow && target !== null) reasons.push({ code: "INCOMING_COVERS", params: { qty: pos.incomingCounted } });
  if (pos.incomingLate > 0) reasons.push({ code: "INCOMING_TOO_LATE", params: { qty: pos.incomingLate } });
  if (pos.expiryAtRisk > 0) { reasons.push({ code: "EXPIRY_RISK", params: { qty: pos.expiryAtRisk } }); }

  // priority: explainable, from risk and how little cover is left; never a probability
  const impW = importance === "essential" ? 1.15 : importance === "low" ? 0.8 : 1;
  const coverRatio = need > 0 ? Math.max(0, pos.availableByArrival) / need : 1;
  let score = status === "out_of_stock" ? 100 : Math.round(100 * Math.min(1, (1 - Math.min(1, coverRatio)) * impW));
  if (!orderNow && status !== "out_of_stock" && status !== "critical") score = Math.min(score, 30);
  if (status === "conflict") score = Math.max(score, 60);
  let priority: Priority;
  if (status === "out_of_stock" || status === "critical") priority = "urgent";
  else if (status === "conflict") priority = "high";
  else if (orderNow) priority = risk === "medium" ? "high" : "medium";
  else if (status === "overstock" || status === "no_demand" || pos.expiryAtRisk > 0) priority = "low";
  else priority = "none";
  if (qty === 0 && status === "out_of_stock" && (unitsKnown || lowMark > 0)) warnings.push(w("OUT_OF_STOCK_NO_ORDER", "warn", "Out of stock but no order fits the shelf-life, storage or minimum-order limits."));

  const plan: ProductPlan = {
    productId: input.productId, name: input.name, forecastDate: asOf, horizonDays: horizon, horizonMethod: fP.horizonMethod,
    expectedDemand: expP, dailyRate: rate, forecastMethod: fP.method, modelHorizons: fP.modelHorizons,
    currentStock: pos.physicalOnHand, usableStock: pos.usable, confirmedIncoming: pos.incomingCounted,
    leadTimeDays: L, leadTimeBasis: leadBasis, reviewDays, leadTimeDemand: expL === null ? null : Math.ceil(expL - 1e-9),
    safetyStock: SS, safetyStockBasis: ssBasis, reorderPoint: rop, targetInventory: target, inventoryPosition: ip,
    recommendedQty: qty, rawShortfall, packSize, packs, moqBase: moqR, estimatedCostPaise: cost, packCostPaise: packCost,
    daysOfStockRemaining: cover === null ? null : round1(cover), stockStatus: status, stockoutRisk: risk, priority, priorityScore: score,
    excessQty: excess, expiryAtRiskQty: pos.expiryAtRisk, position: pos, reasons, explanation: "", warnings: dedupe(warnings),
    modelVersion: `${ctx.engine.modelVersion}/${fP.method}`, redacted: false,
  };
  plan.explanation = explain(plan, { unit: input.unitLabel ?? (input.baseUnit === "pc" ? "pc" : input.baseUnit), baseUnit: input.baseUnit, showCost: true });
  return plan;
}

const round1 = (x: number) => Math.round(x * 10) / 10;
function dedupe(a: Warning[]): Warning[] { const s = new Set<string>(); return a.filter((x) => { const k = x.code + x.message; if (s.has(k)) return false; s.add(k); return true; }); }
export { addDays };
