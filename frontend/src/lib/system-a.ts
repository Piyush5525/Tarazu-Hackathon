"use client";
// System A (A1 demand forecast, A2 reorder plan, A3 expiry risk) on this phone, in a Web Worker so a sale never waits for a forecast.
// The worker keeps its own copy of the event set and recomputes incrementally (only products touched by new entries).
// Read-only: nothing here writes to the book. A forecast is an estimate and is shown as one, with every data-quality warning.
import type { FromWorker, ToWorker } from "../../../Tarazu_ML/System_A/live/worker";
import type { AnalyticsPort, ExpiryRow, ReorderRow } from "@/core/shop/tara-commands";
import type { Role } from "@/core/ledger/types";
import { getCore, useShop } from "@/core/ledger/client";

export type SystemAInsights = Extract<FromWorker, { type: "insights" }>;
export type SystemAOutlook = Extract<FromWorker, { type: "outlook" }>;

let worker: Worker | null = null, shopOf: string | null = null, broken: string | null = null;
const sent = new Set<string>();
const waiting = new Map<number, { ok: (r: SystemAInsights | SystemAOutlook) => void; no: (e: Error) => void }>();
let nextId = 1;

/** the shop's own day, YYYY-MM-DD, for "as of" */
export const tzOffsetMin = () => -new Date().getTimezoneOffset();
export const shopDay = (at = Date.now()) => new Date(at + tzOffsetMin() * 60_000).toISOString().slice(0, 10);

function post(m: ToWorker) { worker!.postMessage(m); }
function start(): Worker | null {
  const core = getCore(), creds = useShop.getState().creds;
  if (!core || !creds) return null;
  if (worker && shopOf === creds.shopId) return worker;
  worker?.terminate(); sent.clear();
  if (typeof Worker === "undefined") { broken = "no_worker"; return null; }
  worker = new Worker(new URL("../../../Tarazu_ML/System_A/live/worker-entry.ts", import.meta.url), { type: "module" });
  shopOf = creds.shopId; broken = null;
  worker.onmessage = (e: MessageEvent<FromWorker>) => {
    const m = e.data;
    if (m.type === "insights" || m.type === "outlook") { waiting.get(m.id)?.ok(m); waiting.delete(m.id); }
    else if (m.type === "error") { broken = m.message; for (const w of waiting.values()) w.no(new Error(m.message)); waiting.clear(); }
  };
  worker.onerror = (e) => { broken = e.message || "worker_failed"; for (const w of waiting.values()) w.no(new Error(broken)); waiting.clear(); };
  const events = [...core.events.values()];
  for (const ev of events) sent.add(ev.id);
  post({ type: "init", shopId: creds.shopId, viewer: creds.role, tzOffsetMin: tzOffsetMin(), events });
  return worker;
}

/** Send only the entries the worker has not seen yet (new sales, synced entries from the other phone). */
function catchUp() {
  const core = getCore(); if (!core || !worker) return;
  const fresh = [...core.events.values()].filter((e) => !sent.has(e.id));
  if (!fresh.length) return;
  for (const e of fresh) sent.add(e.id);
  post({ type: "events", events: fresh });
}

function ask<T extends SystemAInsights | SystemAOutlook>(type: T["type"], viewer: Role | undefined, timeoutMs: number): Promise<T> {
  const w = start();
  if (!w) return Promise.reject(new Error(broken ?? "shop_not_open"));
  catchUp();
  const id = nextId++, role = viewer ?? useShop.getState().creds?.role ?? "helper";
  return new Promise((ok, no) => {
    const t = setTimeout(() => { waiting.delete(id); no(new Error("timeout")); }, timeoutMs);
    waiting.set(id, { ok: (r) => { clearTimeout(t); ok(r as T); }, no: (e) => { clearTimeout(t); no(e); } });
    post({ type, id, viewer: role, asOf: shopDay(), nowTs: Date.now() });
  });
}
/** Reorder suggestions and expiry alerts for this person. Cost figures are removed for a helper inside System A and again by Tara's layer. */
export const systemAInsights = (viewer?: Role, timeoutMs = 20_000) => ask<SystemAInsights>("insights", viewer, timeoutMs);
/** Expected demand for 7 / 15 / 30 days, overstock and selling pace. Estimates; carries no money figures for anyone. */
export const systemAOutlook = (viewer?: Role, timeoutMs = 30_000) => ask<SystemAOutlook>("outlook", viewer, timeoutMs);

/** What Tara's command layer reads for "what should I order" and "what is expiring". */
export const systemAPort: AnalyticsPort = {
  expiry: (role): Promise<ExpiryRow[]> => systemAInsights(role).then((r) => r.expiry),
  reorder: (role): Promise<ReorderRow[]> => systemAInsights(role).then((r) => r.reorder),
};

/** Stop the worker (unpair, other shop). */
export function stopSystemA() { worker?.terminate(); worker = null; shopOf = null; sent.clear(); }
