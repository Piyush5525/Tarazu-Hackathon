// System A orchestration: one place that runs A1 (through the A2 engine), A2 and A3 for a catalogue, and feeds A4.
// Pure TypeScript. It owns its caches explicitly, reads no clock and touches no network or storage.
//
//  - forecasts are computed once per product series and shared by A2, A3 and A4 (the engine's content-addressed cache)
//  - each product's full result is kept, keyed by everything it depends on, and reused until that key changes
//  - the app tells the pipeline what changed (invalidate), so one sale recomputes one product, not the shop
//  - a helper pipeline is given inputs with every cost removed, so no owner-only number is ever computed or cached for it
// Dependency direction: orchestration -> A4, A3, A2, shared. Nothing imports orchestration.
import { hash32 } from "../shared/forecast-cache";
import type { ForecastEngine, DateKey } from "../A2_Inventory_Optimization/src/types";
import type { A2Config } from "../A2_Inventory_Optimization/src/types";
import { analyzeOne, assembleCatalogue, type ExpiryCatalogue, type ProductAnalysis } from "../A3_Expiry_Risk/src/catalogue";
import { DEFAULT_A3, type A3Config } from "../A3_Expiry_Risk/src/config";
import type { A3ProductInput } from "../A3_Expiry_Risk/src/risk";
import { analyze as analyzeA4, type Analysis, type AnalyzeOptions } from "../A4_Product_Performance/src/analyze";
import type { FactTable } from "../A4_Product_Performance/src/contract";

export type InvalidationEvent =
  | { kind: "sale" | "return" | "stock_correction" | "batch_change" | "supplier_change"; productIds: string[] }
  | { kind: "date_rollover" }
  | { kind: "settings_change" | "model_change" }
  | { kind: "permission_change"; viewer: "owner" | "helper" };

export interface PipelineOptions { engine: ForecastEngine; viewer?: "owner" | "helper"; a2Config?: A2Config; a3Config?: A3Config; withA2?: boolean }
export interface PipelineStats { runs: number; productsRecomputed: number; productsReused: number; fingerprintsComputed: number; invalidations: number }
export interface PipelineRun { asOf: DateKey; catalogue: ExpiryCatalogue; recomputed: string[]; reused: string[] }

/** copy of a product input with every owner-only money field removed (helper pipelines compute from this) */
export function stripCosts(p: A3ProductInput): A3ProductInput {
  return { ...p, batches: p.batches.map((b) => ({ ...b, costPaise: 0 })), supplier: p.supplier ? { ...p.supplier, packCostPaise: undefined } : p.supplier };
}

/** everything a product's result depends on, hashed. Cheap relative to a forecast; skipped when the app names what changed. */
export function fingerprintProduct(p: A3ProductInput, asOf: DateKey, ctxKey: string): string {
  let h = "";
  const hist = p.history ?? [];
  for (let i = 0; i < hist.length; i++) { const r = hist[i]; h += r.date + ":" + (r.units ?? "n") + (r.closed ? "c" : "") + (r.stockout ? "s" : "") + (r.pricePaise ?? "") + ";"; }
  const { history: _h, ...rest } = p; void _h;
  return hash32(asOf + "|" + ctxKey + "|" + JSON.stringify(rest) + "|" + h) + hist.length.toString(36);
}

export class SystemAPipeline {
  private results = new Map<string, { key: string; asOf: DateKey; value: ProductAnalysis }>();
  private viewer: "owner" | "helper";
  private ctxKey: string;
  private s: PipelineStats = { runs: 0, productsRecomputed: 0, productsReused: 0, fingerprintsComputed: 0, invalidations: 0 };
  constructor(private o: PipelineOptions) { this.viewer = o.viewer ?? "owner"; this.ctxKey = this.makeCtxKey(); }
  private makeCtxKey() { return hash32(this.o.engine.modelVersion + JSON.stringify(this.o.a2Config ?? null) + JSON.stringify(this.o.a3Config ?? DEFAULT_A3) + this.viewer + !!this.o.withA2); }
  get engine() { return this.o.engine; }
  stats(): PipelineStats { return { ...this.s }; }
  /** results currently held, for tests and diagnostics */
  size() { return this.results.size; }

  /** Tell the pipeline what changed. Per-product events drop only that product; everything else is a deliberate wider reset. */
  invalidate(e: InvalidationEvent): void {
    this.s.invalidations++;
    if (e.kind === "sale" || e.kind === "return" || e.kind === "stock_correction" || e.kind === "batch_change" || e.kind === "supplier_change") { for (const id of e.productIds) this.results.delete(id); return; }
    if (e.kind === "date_rollover") { this.results.clear(); return; }                                  // asOf is part of every key; entries are stale by definition
    if (e.kind === "settings_change" || e.kind === "model_change") { this.results.clear(); this.o.engine.cache?.clear(); this.ctxKey = this.makeCtxKey(); return; }
    if (e.kind === "permission_change") { this.results.clear(); this.viewer = e.viewer; this.ctxKey = this.makeCtxKey(); }   // nothing computed for the previous role may be reused for the new one
  }

  /** Analyse the catalogue. `changed` (product ids) makes it incremental: any product not named, and already held for this date, is reused untouched
   *  without even hashing its inputs. Without `changed`, every product is checked by fingerprint, so a stale result can never be returned. */
  run(products: A3ProductInput[], asOf: DateKey, o: { changed?: Iterable<string> } = {}): PipelineRun {
    this.s.runs++;
    const changed = o.changed ? new Set(o.changed) : null, recomputed: string[] = [], reused: string[] = [], per: ProductAnalysis[] = [];
    const ctx = { asOf, engine: this.o.engine, config: this.o.a3Config, a2Config: this.o.a2Config };
    for (const input of products) {
      const held = this.results.get(input.productId);
      if (changed && held && held.asOf === asOf && !changed.has(input.productId)) { per.push(held.value); reused.push(input.productId); this.s.productsReused++; continue; }
      const src = this.viewer === "owner" ? input : stripCosts(input);
      const key = (this.s.fingerprintsComputed++, fingerprintProduct(src, asOf, this.ctxKey));
      if (held && held.key === key) { per.push(held.value); reused.push(input.productId); this.s.productsReused++; continue; }
      const value = analyzeOne(src, ctx, !!this.o.withA2);
      this.results.set(input.productId, { key, asOf, value }); per.push(value); recomputed.push(input.productId); this.s.productsRecomputed++;
    }
    const keep = new Set(products.map((p) => p.productId)); for (const id of this.results.keys()) if (!keep.has(id)) this.results.delete(id);   // a removed product leaves no result behind
    return { asOf, recomputed, reused, catalogue: assembleCatalogue(asOf, per, { viewer: this.viewer, withA2: this.o.withA2, config: this.o.a3Config }) };
  }

  /** A3 + A2 results feed A4: the same forecasts, computed once. */
  withA4(products: A3ProductInput[], asOf: DateKey, facts: FactTable, a4?: Omit<AnalyzeOptions, "plans" | "expiry">, o: { changed?: Iterable<string> } = {}): { run: PipelineRun; analysis: Analysis } {
    const run = this.run(products, asOf, o);
    return { run, analysis: analyzeA4(facts, { ...a4, plans: run.catalogue.a2Plans, expiry: run.catalogue.reports }) };
  }
}
export const createSystemA = (o: PipelineOptions) => new SystemAPipeline(o);
