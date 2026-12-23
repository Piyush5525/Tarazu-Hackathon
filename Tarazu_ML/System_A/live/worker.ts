// Message protocol for running System A in a Web Worker (or any background thread), so a sale on the main thread never waits for a forecast.
// The handler is plain TypeScript with no `self`, so it is tested in-process. `worker-entry.ts` is the one-line browser wiring.
import { project, type Projection } from "../../../shared/core/ledger/project";
import type { Ev, Role } from "../../../shared/core/ledger/types";
import type { DateKey, ForecastEngine } from "../A2_Inventory_Optimization/src/types";
import type { Analysis } from "../A4_Product_Performance/src/analyze";
import type { InvalidationEvent } from "../orchestration/pipeline";
import { LiveSystemA, type DataQuality, type LiveConfig, type OutlookRow } from "./live";
import { liveAnalyticsPort } from "./port";
import type { ExpiryRow, ReorderRow } from "../../../shared/core/shop/tara-commands";

export type ToWorker =
  | { type: "init"; shopId: string; viewer: Role; tzOffsetMin?: number; events: Ev[]; closedDates?: DateKey[] }
  | { type: "events"; events: Ev[] }
  | { type: "refresh"; asOf: DateKey; nowTs?: number }
  | { type: "analytics"; asOf: DateKey; nowTs?: number }
  | { type: "invalidate"; e: InvalidationEvent }
  | { type: "viewer"; viewer: Role }
  /** reorder suggestions (A1 forecast + A2 plan) and expiry alerts (A3) for one viewer, through the same adapter Tara reads (port.ts) */
  | { type: "insights"; id: number; viewer: Role; asOf: DateKey; nowTs?: number }
  /** 7 / 15 / 30-day demand, overstock and selling pace per item (no money in it) */
  | { type: "outlook"; id: number; viewer: Role; asOf: DateKey; nowTs?: number };
export type FromWorker =
  | { type: "ready"; events: number }
  | { type: "refreshed"; asOf: DateKey; recomputed: string[]; reused: number; changed: string[]; quality: { productId: string; name: string; observedDays: number; quality: DataQuality[] }[]; alerts: number; conflicts: number; ms: number; stale: boolean }
  | { type: "analytics"; analysis: Analysis; cached: boolean; ms: number }
  | { type: "insights"; id: number; viewer: Role; asOf: DateKey; reorder: ReorderRow[]; expiry: ExpiryRow[]; quality: { productId: string; name: string; observedDays: number; quality: DataQuality[] }[]; ms: number }
  | { type: "outlook"; id: number; asOf: DateKey; rows: OutlookRow[]; ms: number }
  | { type: "error"; message: string };

export function createLiveHandler(post: (m: FromWorker) => void, makeEngine: () => ForecastEngine, clock: () => number = () => performance.now()) {
  const events = new Map<string, Ev>(); let book: Projection | null = null, live: LiveSystemA | null = null, cfg: Pick<LiveConfig, "shopId" | "tzOffsetMin"> & { closedDates?: DateKey[] } | null = null;
  const proj = () => (book ??= project(events.values()));
  let pendingAnalytics: { asOf: DateKey; nowTs?: number } | null = null;
  return (m: ToWorker) => {
    try {
      if (m.type === "init") {
        events.clear(); book = null; for (const e of m.events) events.set(e.id, e);
        cfg = { shopId: m.shopId, tzOffsetMin: m.tzOffsetMin, closedDates: m.closedDates };
        live = new LiveSystemA({ shopId: m.shopId, viewer: m.viewer, engine: makeEngine(), tzOffsetMin: m.tzOffsetMin, closedDates: () => cfg?.closedDates ?? [],
          // analytics is built when the worker is idle: the request is remembered and served on the next "analytics" message or tick
          defer: () => { /* the host decides when; see `analytics` below */ } });
        post({ type: "ready", events: events.size });
      } else if (!live) post({ type: "error", message: "init first" });
      else if (m.type === "events") { let n = 0; for (const e of m.events) if (!events.has(e.id)) { events.set(e.id, e); n++; } if (n) book = null; }
      else if (m.type === "invalidate") live.invalidate(m.e);
      else if (m.type === "viewer") live.setViewer(m.viewer);
      else if (m.type === "refresh") {
        const t0 = clock(), r = live.refresh(proj(), m.asOf, m.nowTs); pendingAnalytics = { asOf: m.asOf, nowTs: m.nowTs };
        post({ type: "refreshed", asOf: r.asOf, recomputed: r.pipeline.recomputed, reused: r.pipeline.reused.length, changed: r.changed, quality: [...r.products.values()], alerts: r.pipeline.catalogue.alerts.length, conflicts: r.batchConflicts.filter((c) => c.open).length, ms: clock() - t0, stale: live.isAnalyticsStale() });
      } else if (m.type === "insights") {
        const t0 = clock(), b = proj(), port = liveAnalyticsPort(live, () => ({ book: b, asOf: m.asOf, nowTs: m.nowTs }));
        const reorder = port.reorder(m.viewer) as ReorderRow[], expiry = port.expiry(m.viewer) as ExpiryRow[];
        const quality = [...live.refresh(b, m.asOf, m.nowTs).products.values()];
        post({ type: "insights", id: m.id, viewer: m.viewer, asOf: m.asOf, reorder, expiry, quality, ms: clock() - t0 });
      } else if (m.type === "outlook") {
        const t0 = clock(); live.setViewer(m.viewer);
        post({ type: "outlook", id: m.id, asOf: m.asOf, rows: live.outlook(proj(), m.asOf, m.nowTs), ms: clock() - t0 });
      } else if (m.type === "analytics") {
        const t0 = clock(), a = live.analytics(proj(), m.asOf, m.nowTs); pendingAnalytics = null;
        post({ type: "analytics", analysis: a.analysis, cached: a.cached, ms: clock() - t0 });
      }
    } catch (e) { post({ type: "error", message: e instanceof Error ? e.message : String(e) }); }
    void pendingAnalytics;
  };
}
