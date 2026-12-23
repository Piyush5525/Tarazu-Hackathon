// System A, live: reads the accepted local ledger and drives A1 (through the A2 engine), A2, A3 and A4.
//   ledger events ──► per-product inputs (history from the facts, batches from the batch layer) ──► SystemAPipeline (cached, incremental)
//                                                                                              └─► A4 analytics (deferred, coalesced)
// It READS the ledger and never writes to it. Nothing here invents a number: a missing cost, lead time, category or batch date stays missing and is reported.
// Direction of imports: live -> orchestration -> A4/A3/A2/shared, and live -> shared/core (ledger, shop). Nothing imports live.
import type { Projection } from "../../../shared/core/ledger/project";
import type { Ev, ProductData, Role } from "../../../shared/core/ledger/types";
import { projectBatches, toBatchRecord, UNBATCHED, type BatchBook } from "../../../shared/core/shop/batches";
import type { DayRecord, DateKey, ForecastEngine, SupplierTerms } from "../A2_Inventory_Optimization/src/types";
import { addDays } from "../A2_Inventory_Optimization/src/calendar";
import { cleanHistory } from "../A2_Inventory_Optimization/src/history";
import { buildDemandPath } from "../A3_Expiry_Risk/src/demand-path";
import type { A3Incoming, A3ProductInput } from "../A3_Expiry_Risk/src/risk";
import { analyze as analyzeA4, type Analysis, type AnalyzeOptions } from "../A4_Product_Performance/src/analyze";
import { KIND_CODE, type FactTable, type ProductSeries } from "../A4_Product_Performance/src/contract";
import { buildFacts } from "../A4_Product_Performance/src/facts";
import { redactAnalysis } from "../A4_Product_Performance/src/redact";
import type { A4Config } from "../A4_Product_Performance/src/config";
import { SystemAPipeline, type InvalidationEvent, type PipelineRun } from "../orchestration/pipeline";

const A1_CATEGORIES = new Set(["Groceries", "Household", "Personal Care"]);
export const defaultA1Category = (shopCategory?: string): string | null => (shopCategory && A1_CATEGORIES.has(shopCategory) ? shopCategory : null);

export interface LiveConfig {
  shopId: string; viewer: Role; engine: ForecastEngine;
  tzOffsetMin?: number; historyDays?: number;
  /** shop closed days (festival, holiday). The ledger does not record them; none are assumed. */
  closedDates?: () => DateKey[];
  /** shop category to one of A1's three trained categories. Default: only an exact match counts. A public-catalogue category is never used. */
  a1CategoryOf?: (shopCategory?: string) => string | null;
  /** supplier terms the owner entered (lead time, pack size, minimum order, pack cost). The ledger records a supplier NAME only. */
  supplierTerms?: (p: ProductData, lastSupplier?: string) => SupplierTerms | undefined;
  /** supplier-CONFIRMED incoming orders. No such event exists in the ledger; supply them or none are assumed. */
  confirmedIncoming?: (productId: string) => A3Incoming[];
  a4?: Partial<A4Config>;
  /** how deferred analytics gets scheduled (a worker message, requestIdleCallback, setTimeout). Default: nothing runs until analytics() is called. */
  defer?: (fn: () => void) => void;
  onAnalytics?: (a: Analysis) => void;
}

export type DataQuality = { code: "INSUFFICIENT_HISTORY" | "NO_BATCH_DATA" | "STOCK_DISPUTED" | "NO_FORECAST_CATEGORY" | "LEAD_TIME_ASSUMED" | "COST_UNKNOWN" | "BATCH_CONFLICT" | "DATE_UNVERIFIED" | "BATCHES_EXCEED_STOCK"; message: string };
export interface LiveProduct { productId: string; name: string; observedDays: number; quality: DataQuality[] }
export interface LiveRun { asOf: DateKey; pipeline: PipelineRun; changed: string[]; products: Map<string, LiveProduct>; batchConflicts: BatchBook["conflicts"]; viewer: Role }
/** One item for the "what will sell" and "how items are doing" screens. No cost, price or profit is ever in it, so it is the same for the owner and a helper. */
export interface OutlookRow {
  productId: string; name: string; stock: number; observedDays: number;
  /** expected units in the next 7 / 15 / 30 days: an ESTIMATE from past sales. null = not enough history to say anything */
  demand: { d7: number; d15: number; d30: number } | null; lowConfidence: boolean;
  stockStatus: string; excessQty: number; daysLeft: number | null;
  /** F fast, S steady, N not moving, new, unknown (A4, from what was actually sold) */
  pace: string; sold30: number; growthBps: number | null;
}
export interface AnalyticsRun { analysis: Analysis; builtFromEvents: number; asOf: DateKey; cached: boolean }

/** product ids an event can change the analytics of. Money-only events (payments, credit, customers) change none. */
export function productsTouchedBy(ev: Ev, book: Projection, batches?: BatchBook): string[] {
  const x = ev.data;
  switch (x.k) {
    case "SALE": return x.lines.map((l) => l.productId);
    case "STOCK_IN": case "STOCK_ADJUST": case "STOCK_COUNT": case "PRODUCT_SAVED": case "BATCH_OPEN": case "BATCH_DATE_SET": case "BATCH_RESERVE": case "BATCH_STATUS": return [x.productId];
    case "REVERSAL": { const t = book.byId.get(x.targetId); return t ? productsTouchedBy(t, book, batches) : []; }
    case "RESOLUTION": {
      if (x.entity.startsWith("stock:")) return [x.entity.slice(6)];
      if (x.entity.startsWith("product-batches:")) return [x.entity.slice(16)];
      if (x.entity.startsWith("batch:")) { const b = batches?.batches.get(x.entity.slice(6).split(":")[0]); return b ? [b.productId] : [...book.products.keys()]; }
      return [];
    }
    default: return [];
  }
}

const dayDiff = (a: DateKey, b: DateKey) => Math.round((Date.parse(a + "T00:00:00Z") - Date.parse(b + "T00:00:00Z")) / 86_400_000);

/** one product's history rows from the A4 facts: sold and genuine-zero days carry units, stockout days are flagged (a lower bound), closed days are not demand, everything else is MISSING (omitted) */
export function historyOf(ps: ProductSeries, dates: DateKey[]): DayRecord[] {
  const out: DayRecord[] = [];
  for (let i = 0; i < dates.length; i++) {
    const k = ps.kind[i];
    if (k === KIND_CODE.sold || k === KIND_CODE.zero_sale || k === KIND_CODE.stockout) {
      const units = Math.max(0, ps.gross[i] - ps.returned[i]);
      out.push({ date: dates[i], units, ...(k === KIND_CODE.stockout ? { stockout: true } : {}), ...(ps.gross[i] > 0 ? { pricePaise: Math.max(1, Math.round((ps.grossRev[i] * 1000) / ps.gross[i])) } : {}) });
    } else if (k === KIND_CODE.closed || k === KIND_CODE.no_shop_activity) out.push({ date: dates[i], closed: true });
  }
  return out;
}

export class LiveSystemA {
  readonly pipeline: SystemAPipeline;
  private inputs = new Map<string, A3ProductInput>();
  private seen = new Set<string>(); private lastAsOf: DateKey | null = null; private lastBatches: BatchBook | null = null;
  private a4: AnalyticsRun | null = null; private a4Pending = false; private latest: { book: Projection; asOf: DateKey; nowTs?: number } | null = null; private a4StaleFlag = true; private viewer: Role;
  stats = { refreshes: 0, productInputsBuilt: 0, factBuilds: 0, analyticsRuns: 0, analyticsServedFromCache: 0 };
  constructor(private c: LiveConfig) { this.viewer = c.viewer; this.pipeline = new SystemAPipeline({ engine: c.engine, viewer: c.viewer, withA2: true }); }

  /** role changed on this phone (owner signed out, helper signed in): drop everything computed for the old role */
  setViewer(v: Role) { if (v === this.viewer) return; this.viewer = v; this.pipeline.invalidate({ kind: "permission_change", viewer: v }); this.inputs.clear(); this.a4 = null; this.a4StaleFlag = true; this.seen.clear(); this.lastAsOf = null; }
  /** the owner changed settings, supplier terms or the model: wider resets, same names as the pipeline's */
  invalidate(e: InvalidationEvent) {
    this.pipeline.invalidate(e);
    if ("productIds" in e) for (const id of e.productIds) this.inputs.delete(id);
    else { this.inputs.clear(); this.seen.clear(); this.lastAsOf = null; this.a4 = null; }
    this.a4StaleFlag = true;
  }

  /** Recompute only what changed since the last call. Cost: one pass over the event list to spot new events, then work for the touched products only. */
  refresh(book: Projection, asOf: DateKey, nowTs?: number): LiveRun {
    this.stats.refreshes++;
    const tz = this.c.tzOffsetMin ?? 330, viewer = this.viewer;
    const bb = projectBatches(book, { viewer, tzOffsetMin: tz });
    const rollover = this.lastAsOf !== null && this.lastAsOf !== asOf;
    if (rollover) { this.pipeline.invalidate({ kind: "date_rollover" }); this.inputs.clear(); }
    const dirty = new Set<string>();
    if (rollover || this.lastAsOf === null) for (const id of book.products.keys()) dirty.add(id);
    else for (const ev of book.events) { if (this.seen.has(ev.id)) continue; for (const id of productsTouchedBy(ev, book, bb)) dirty.add(id); }
    for (const ev of book.events) this.seen.add(ev.id);
    for (const id of [...this.inputs.keys()]) if (!book.products.has(id)) this.inputs.delete(id);
    // a new batch conflict or a date change can change a product without a product-level event: batches are projected per call, so compare cheaply by product signature
    for (const [pid, list] of bb.byProduct) { const sig = list.map((b) => `${b.batchId}:${b.qtyRemainingRaw}:${b.qtyReserved}:${b.status}:${b.expiry?.earliest}${b.expiry?.latest}${b.expiry?.verification}${b.bestBefore?.earliest}`).join("|"), prev = this.inputs.get(pid); if (prev && (prev as unknown as { _sig?: string })._sig !== sig) dirty.add(pid); }
    const need = new Set([...dirty].filter((id) => book.products.has(id) || this.inputs.has(id)));
    for (const id of book.products.keys()) if (!this.inputs.has(id)) need.add(id);
    if (need.size) {
      const days = this.c.historyDays ?? 120, to = addDays(asOf, -1), from = addDays(asOf, -days);
      this.stats.factBuilds++;
      const facts = buildFacts(book, { shopId: this.c.shopId, from, to, viewer, only: need, closedDates: this.c.closedDates?.(), config: { ...this.c.a4, tzOffsetMin: tz }, categoryOf: (p) => p.category });
      for (const id of need) { const p = book.products.get(id); if (!p) { this.inputs.delete(id); continue; } this.inputs.set(id, this.inputFor(book, bb, p, facts.products.get(id), facts.dates, asOf)); this.stats.productInputsBuilt++; }
    }
    const list = [...book.products.keys()].sort().map((id) => this.inputs.get(id)!).filter(Boolean);
    const run = this.pipeline.run(list, asOf, { changed: need });
    this.lastAsOf = asOf; this.lastBatches = bb;
    if (need.size || rollover) this.a4StaleFlag = true;
    const products = new Map<string, LiveProduct>();
    for (const inp of list) products.set(inp.productId, this.liveProduct(inp, book, bb));
    this.latest = { book, asOf, nowTs };
    if (this.a4StaleFlag) this.requestAnalytics();
    return { asOf, pipeline: run, changed: [...need], products, batchConflicts: bb.conflicts, viewer };
  }

  private inputFor(book: Projection, bb: BatchBook, p: ProductData, ps: ProductSeries | undefined, dates: DateKey[], asOf: DateKey): A3ProductInput {
    const list = bb.byProduct.get(p.productId) ?? [];
    const lastSupplier = [...book.events].reverse().find((e) => e.data.k === "STOCK_IN" && (e.data as { productId: string }).productId === p.productId && (e.data as { supplier?: string }).supplier)?.data as { supplier?: string } | undefined;
    const terms = this.c.supplierTerms?.(p, lastSupplier?.supplier);
    const supplier: SupplierTerms | undefined = terms ?? (lastSupplier?.supplier ? { supplierId: lastSupplier.supplier } : undefined);
    const input: A3ProductInput & { _sig?: string } = {
      shopId: this.c.shopId, productId: p.productId, name: p.name, baseUnit: p.baseUnit, unitLabel: p.unitLabel,
      category: (this.c.a1CategoryOf ?? defaultA1Category)(p.category), mlUnitBase: p.baseUnit === "pc" ? 1 : undefined,
      history: ps ? historyOf(ps, dates) : [], batches: list.map((b) => toBatchRecord(b, this.c.shopId, this.viewer)),
      stockDisputed: book.stock.get(p.productId)?.disputed || bb.conflicts.some((c) => c.kind === "batch_exceeds_stock" && c.open && c.entity === `product-batches:${p.productId}`) || undefined, supplier, lowStockBase: p.lowStockBase,
      shelfLifeDays: p.shelfLifeDays, expiryRequired: p.expiryTracked, incoming: this.c.confirmedIncoming?.(p.productId),
    };
    input._sig = list.map((b) => `${b.batchId}:${b.qtyRemainingRaw}:${b.qtyReserved}:${b.status}:${b.expiry?.earliest}${b.expiry?.latest}${b.expiry?.verification}${b.bestBefore?.earliest}`).join("|");
    void asOf;
    return input;
  }

  private liveProduct(inp: A3ProductInput, book: Projection, bb: BatchBook): LiveProduct {
    const q: DataQuality[] = [], observed = inp.history.filter((d) => d.units !== null && d.units !== undefined && !d.closed).length;
    if (observed < 28) q.push({ code: "INSUFFICIENT_HISTORY", message: `only ${observed} observed selling day(s); forecasts are low confidence` });
    if (!inp.category) q.push({ code: "NO_FORECAST_CATEGORY", message: "no trained category for this item: a plain statistical forecast is used" });
    if (!inp.supplier?.leadTimeDays) q.push({ code: "LEAD_TIME_ASSUMED", message: "no supplier lead time recorded: a default is assumed and labelled" });
    if (inp.stockDisputed) q.push({ code: "STOCK_DISPUTED", message: "the stock figure is in dispute: the owner must resolve it" });
    const list = bb.byProduct.get(inp.productId) ?? [];
    if (list.length && list.every((b) => b.unbatched)) q.push({ code: "NO_BATCH_DATA", message: "no batch or expiry information for this item" });
    else if (list.some((b) => b.unbatched)) q.push({ code: "NO_BATCH_DATA", message: "part of the stock has no batch record" });
    if (bb.conflicts.some((c) => c.kind === "batch_exceeds_stock" && c.open && c.entity === `product-batches:${inp.productId}`)) q.push({ code: "BATCHES_EXCEED_STOCK", message: "the batches add up to more than the stock figure (a recount?). Which batch lost units is not known, so none was changed." });
    if (list.some((b) => b.expiry?.verification === "conflict" || b.issues.some((i) => i.severity === "error"))) q.push({ code: "BATCH_CONFLICT", message: "a batch date or quantity is in conflict" });
    if (list.some((b) => b.expiry && b.expiry.verification === "unverified")) q.push({ code: "DATE_UNVERIFIED", message: "an expiry date has not been checked against the pack" });
    if (this.viewer === "owner" && !book.products.get(inp.productId)?.costPaise && !list.some((b) => b.costPaise)) q.push({ code: "COST_UNKNOWN", message: "no cost recorded: profit is not computed for this item" });
    return { productId: inp.productId, name: inp.name ?? inp.productId, observedDays: observed, quality: q };
  }

  /** 7 / 15 / 30-day demand (the same forecast engine A2 plans with), overstock from A2 and selling pace from A4. Reads only. */
  outlook(book: Projection, asOf: DateKey, nowTs?: number): OutlookRow[] {
    const run = this.refresh(book, asOf, nowTs), a4 = new Map(this.analytics(book, asOf, nowTs).analysis.products.map((p) => [p.productId, p] as const)), month = this.a4?.analysis.reports.last_30_days;
    const plans = new Map((run.pipeline.catalogue.a2Plans ?? []).map((p) => [p.productId, p] as const)), sales = new Map((month?.products ?? []).map((p) => [p.productId, p] as const));
    return [...this.inputs.values()].map((inp): OutlookRow => {
      const observed = run.products.get(inp.productId)?.observedDays ?? 0, plan = plans.get(inp.productId), s = sales.get(inp.productId);
      const path = observed >= 3 ? buildDemandPath(this.c.engine, { asOf, clean: cleanHistory(inp.history, asOf), category: inp.category, mlUnitBase: inp.mlUnitBase, futureClosedDates: inp.futureClosedDates }, 30) : null;
      return { productId: inp.productId, name: inp.name ?? inp.productId, stock: book.stock.get(inp.productId)?.value ?? 0, observedDays: observed,
        demand: path ? { d7: Math.round(path.cum[7]), d15: Math.round(path.cum[15]), d30: Math.round(path.cum[30]) } : null, lowConfidence: observed < 28 || path?.confidence === "low",
        stockStatus: plan?.stockStatus ?? "unknown", excessQty: plan?.excessQty ?? 0, daysLeft: plan?.daysOfStockRemaining ?? null,
        pace: a4.get(inp.productId)?.fsn.cls ?? "unknown", sold30: s?.observed.netUnits ?? 0, growthBps: s?.growth.comparable ? s.growth.unitsBps : null };
    }).sort((a, b) => (b.demand?.d30 ?? -1) - (a.demand?.d30 ?? -1) || (a.productId < b.productId ? -1 : 1));
  }

  // ---------- A4: deferred and coalesced. A sale marks it stale; it is rebuilt when the app has idle time, not after every sale ----------
  isAnalyticsStale() { return this.a4StaleFlag; }
  private requestAnalytics() {
    if (!this.c.defer || this.a4Pending) return;
    this.a4Pending = true;
    // when the host finally runs this, use the NEWEST book it was given, not the one that was current when the rebuild was requested
    this.c.defer(() => { this.a4Pending = false; const l = this.latest; if (!l) return; const r = this.analytics(l.book, l.asOf, l.nowTs); this.c.onAnalytics?.(r.analysis); });
  }
  /** Build A4 now (or return the held result if the ledger has not changed). The owner gets everything; a helper's result is redacted. */
  analytics(book: Projection, asOf: DateKey, nowTs?: number, o: { reports?: AnalyzeOptions["reports"] } = {}): AnalyticsRun {
    const key = book.events.length;
    if (this.a4 && !this.a4StaleFlag && this.a4.builtFromEvents === key && this.a4.asOf === asOf) { this.stats.analyticsServedFromCache++; return { ...this.a4, cached: true }; }
    const tz = this.c.tzOffsetMin ?? 330, viewer = this.viewer, days = Math.max(120, this.c.historyDays ?? 120);
    const facts: FactTable = buildFacts(book, { shopId: this.c.shopId, from: addDays(asOf, -days), to: asOf, viewer, closedDates: this.c.closedDates?.(), config: { ...this.c.a4, tzOffsetMin: tz }, categoryOf: (p) => p.category, nowTs });
    const run = this.pipeline.run([...this.inputs.values()], asOf, { changed: [] });
    let analysis = analyzeA4(facts, { config: this.c.a4, plans: run.catalogue.a2Plans, expiry: run.catalogue.reports, reports: o.reports });
    if (viewer === "helper") analysis = redactAnalysis(analysis);
    this.stats.analyticsRuns++; this.a4StaleFlag = false;
    this.a4 = { analysis, builtFromEvents: key, asOf, cached: false };
    return this.a4;
  }
}
