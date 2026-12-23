// Offline expiry reminders. Pure: the same batches and date always give the same alerts, with stable ids so a phone can
// de-duplicate notifications. Delivering a notification is NOT done here.
import { shortHash } from "../../../../shared/core/ledger/money";
import { addDays, diffDays } from "../../A2_Inventory_Optimization/src/calendar";
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";
import { classifyBatch } from "./classify";
import { DEFAULT_A3, type A3Config, type ThresholdDef, type ThresholdId } from "./config";
import type { BatchDate, BatchRecordV1 } from "./contract";
import { addMonths } from "./dates";

export type AlertKind = "expiry" | "best_before" | "review";
export interface Alert {
  /** stable: same batch + kind + level + date label => same id, on every device */
  id: string; shopId: string; productId: string; batchId: string;
  kind: AlertKind; threshold: ThresholdId | "review"; severity: ThresholdDef["severity"] | "review";
  /** the date being counted down to (earliest the label allows) */
  cutoff?: DateKey; daysLeft?: number; qty: number;
  reasonCode: string; needsReview: boolean; exactDate: boolean;
}
export type Resolution = "depleted" | "written_off" | "date_corrected" | "superseded" | "no_longer_applicable";
export interface AlertState extends Alert { state: "open" | "resolved"; firstSeen: DateKey; lastSeen: DateKey; resolution?: { reason: Resolution; on: DateKey } }

const usable = (d?: BatchDate) => !!d && d.verification !== "invalid" && d.precision !== "unknown" && !!d.earliest && !!d.latest;
const triggerDate = (cutoff: DateKey, t: ThresholdDef) => (t.unit === "month" ? addMonths(cutoff, -t.n) : addDays(cutoff, -t.n));
const mkId = (parts: string[]) => "al_" + shortHash(parts.join("|"));

export function generateAlerts(shopId: string, batches: BatchRecordV1[], asOf: DateKey, cfg: A3Config = DEFAULT_A3, expiryRequired = cfg.expiryRequired): Alert[] {
  const out: Alert[] = [];
  for (const b of batches) {
    const v = classifyBatch(b, asOf, cfg, expiryRequired);
    if (v.state === "consumed" || v.state === "written_off" || v.state === "conflict" || v.physical <= 0) continue;
    const base = { shopId, productId: b.productId, batchId: b.batchId, qty: v.physical };
    if (v.state !== "damaged" && v.state !== "quarantined") {
      for (const [field, kind] of [[b.expiry, "expiry"], [b.bestBefore, "best_before"]] as const) {
        if (!usable(field)) continue;
        const cutoff = field!.earliest!, latest = field!.latest!, exact = cutoff === latest;
        let lvl: ThresholdDef | undefined;
        if (asOf > latest) lvl = cfg.thresholds.find((t) => t.unit === "expired");
        else for (const t of cfg.thresholds) if (t.unit !== "expired" && triggerDate(cutoff, t) <= asOf) lvl = t;
        if (!lvl) continue;
        const expired = lvl.unit === "expired";
        out.push({ ...base, id: mkId([shopId, b.productId, b.batchId, kind, lvl.id, cutoff]), kind, threshold: lvl.id, severity: kind === "best_before" && !expired && lvl.severity !== "info" ? "notice" : lvl.severity,
          cutoff, daysLeft: diffDays(cutoff, asOf), reasonCode: `${kind === "expiry" ? "EXPIRY" : "BEST_BEFORE"}_${expired ? "PASSED" : lvl.id.toUpperCase()}`, needsReview: v.needsReview, exactDate: exact });
      }
    }
    if (v.needsReview && v.state !== "damaged" && v.state !== "quarantined") {
      const why = [...v.reviewReasons].sort().join("+");
      out.push({ ...base, id: mkId([shopId, b.productId, b.batchId, "review", why]), kind: "review", threshold: "review", severity: "review", reasonCode: v.reviewReasons[0] ?? "REVIEW", needsReview: true, exactDate: false });
    }
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** Compare today's alerts with what was already raised. Returns what to notify (new ids only) and what to close, with a reason. */
export function reconcileAlerts(prev: AlertState[], current: Alert[], batches: BatchRecordV1[], asOf: DateKey): { state: AlertState[]; notify: Alert[]; resolved: AlertState[]; reopened: AlertState[] } {
  const cur = new Map(current.map((a) => [a.id, a])), known = new Map(prev.map((a) => [a.id, a]));
  const byBatch = new Map(batches.map((b) => [b.batchId, b]));
  const state: AlertState[] = [], notify: Alert[] = [], resolved: AlertState[] = [], reopened: AlertState[] = [];
  for (const p of prev) {
    const c = cur.get(p.id);
    if (c) {
      const wasResolved = p.state === "resolved";
      const next: AlertState = { ...c, state: "open", firstSeen: p.firstSeen, lastSeen: asOf };
      state.push(next); if (wasResolved) reopened.push(next);   // same id came back (date reverted): no second notification
    } else if (p.state === "open") {
      const b = byBatch.get(p.batchId);
      let reason: Resolution = "no_longer_applicable";
      if (!b || b.status === "consumed" || b.qtyRemaining <= 0) reason = b?.status === "written_off" ? "written_off" : "depleted";
      else if (b.status === "written_off") reason = "written_off";
      else if (p.kind === "review" || (p.kind === "expiry" ? b.expiry : b.bestBefore)?.earliest !== p.cutoff) reason = "date_corrected";   // a changed date wins over "superseded"
      else if (current.some((a) => a.batchId === p.batchId && a.kind === p.kind && a.id !== p.id && a.kind !== "review")) reason = "superseded";
      const r: AlertState = { ...p, state: "resolved", resolution: { reason, on: asOf } }; state.push(r); resolved.push(r);
    } else state.push(p);
  }
  for (const c of current) if (!known.has(c.id)) { state.push({ ...c, state: "open", firstSeen: asOf, lastSeen: asOf }); notify.push(c); }
  const sev = (a: Alert) => ["expired", "critical", "urgent", "warning", "review", "notice", "info"].indexOf(a.severity);
  state.sort((a, b) => sev(a) - sev(b) || (a.id < b.id ? -1 : 1)); notify.sort((a, b) => sev(a) - sev(b) || (a.id < b.id ? -1 : 1));
  return { state, notify, resolved, reopened };
}
