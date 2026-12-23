// Pure operations on a product's batches. Every function returns NEW records plus audit entries; nothing is mutated,
// and a prediction never calls any of these. A sale only changes the batches the person says were sold.
import { classifyBatch, fefoCompare, type BatchView } from "./classify";
import { DEFAULT_A3, type A3Config } from "./config";
import type { BatchDate, BatchRecordV1, BatchStatus, Issue } from "./contract";
import { validateBatch } from "./classify";
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";

export interface Actor { id: string; role: "owner" | "helper"; deviceId?: string; at: number; reason?: string }
export interface Pick { batchId: string; qty: number; /** the units were already reserved for this customer */ fromReservation?: boolean }
export type AuditType = "RECEIVED" | "SALE_ALLOCATION" | "FEFO_DEVIATION" | "WRITE_OFF" | "DATE_CORRECTED" | "STATUS_CHANGED" | "RESERVED";
export interface AuditEntry { type: AuditType; batchId: string; qty?: number; at: number; actorId: string; detail?: Record<string, unknown> }
export type BookResult = { ok: true; batches: BatchRecordV1[]; audit: AuditEntry[] } | { ok: false; error: string; batchId?: string; issues?: Issue[] };

const touch = (b: BatchRecordV1, a: Actor): BatchRecordV1["modified"] => ({ at: a.at, byActorId: a.id, byRole: a.role, deviceId: a.deviceId, reason: a.reason, rev: b.modified.rev + 1 });
const find = (bs: BatchRecordV1[], id: string) => bs.find((b) => b.batchId === id);
const replace = (bs: BatchRecordV1[], nb: BatchRecordV1) => bs.map((b) => (b.batchId === nb.batchId ? nb : b));

export interface Suggestion { picks: Pick[]; requested: number; allocated: number; shortfall: number; spansBatches: boolean; needsReview: boolean; reviewBatchIds: string[]; skipped: { batchId: string; why: string }[] }

/** FEFO suggestion for selling `qty` units. Suggests only; changes nothing. Never reaches into a batch that cannot be sold. */
export function suggestAllocation(batches: BatchRecordV1[], qty: number, asOf: DateKey, cfg: A3Config = DEFAULT_A3): Suggestion {
  const empty: Suggestion = { picks: [], requested: qty, allocated: 0, shortfall: Math.max(0, Number.isSafeInteger(qty) ? qty : 0), spansBatches: false, needsReview: false, reviewBatchIds: [], skipped: [] };
  if (!Number.isSafeInteger(qty) || qty <= 0) return { ...empty, shortfall: 0 };
  const views = batches.map((b) => classifyBatch(b, asOf, cfg)).sort(fefoCompare);
  const picks: Pick[] = [], review: string[] = [], skipped: Suggestion["skipped"] = []; let left = qty;
  for (const v of views) {
    if (v.physical > 0 && v.sellable === 0) { skipped.push({ batchId: v.batchId, why: v.state === "available" ? "all reserved" : v.state }); continue; }
    if (left <= 0 || v.sellable <= 0) continue;
    const take = Math.min(left, v.sellable); picks.push({ batchId: v.batchId, qty: take }); left -= take;
    if (v.needsReview) review.push(v.batchId);
  }
  return { picks, requested: qty, allocated: qty - left, shortfall: left, spansBatches: picks.length > 1, needsReview: review.length > 0, reviewBatchIds: review, skipped };
}

/** Record a sale that a person has CONFIRMED, from the batches they say were physically sold. All-or-nothing. */
export function applyConfirmedSale(batches: BatchRecordV1[], picks: Pick[], asOf: DateKey, actor: Actor, cfg: A3Config = DEFAULT_A3, suggested?: Pick[]): BookResult {
  const agg = new Map<string, { qty: number; res: number }>();
  for (const p of picks) {
    if (!Number.isSafeInteger(p.qty) || p.qty <= 0) return { ok: false, error: "QTY_NOT_POSITIVE_INTEGER", batchId: p.batchId };
    const a = agg.get(p.batchId) ?? { qty: 0, res: 0 }; a.qty += p.qty; if (p.fromReservation) a.res += p.qty; agg.set(p.batchId, a);
  }
  if (!agg.size) return { ok: false, error: "NO_PICKS" };
  let out = batches; const audit: AuditEntry[] = [];
  for (const [id, a] of agg) {
    const b = find(out, id); if (!b) return { ok: false, error: "UNKNOWN_BATCH", batchId: id };
    const v = classifyBatch(b, asOf, cfg);
    if (v.state !== "available") return { ok: false, error: "BATCH_NOT_SELLABLE", batchId: id, issues: [{ code: v.state.toUpperCase(), severity: "error", message: `Batch ${id} is ${v.state.replace(/_/g, " ")} and cannot be sold.` }] };
    const free = v.physical - v.reserved;
    if (a.res > v.reserved || a.qty - a.res > free) return { ok: false, error: "INSUFFICIENT_IN_BATCH", batchId: id };   // never silently take from another batch
    out = replace(out, { ...b, qtyRemaining: b.qtyRemaining - a.qty, qtyReserved: b.qtyReserved - a.res, status: b.qtyRemaining - a.qty === 0 ? "consumed" : b.status, modified: touch(b, actor) });
    audit.push({ type: "SALE_ALLOCATION", batchId: id, qty: a.qty, at: actor.at, actorId: actor.id, detail: a.res ? { fromReservation: a.res } : undefined });
  }
  if (suggested) {
    const norm = (ps: Pick[]) => { const m = new Map<string, number>(); for (const p of ps) m.set(p.batchId, (m.get(p.batchId) ?? 0) + p.qty); return JSON.stringify([...m].sort()); };
    if (norm(picks) !== norm(suggested)) audit.push({ type: "FEFO_DEVIATION", batchId: picks[0].batchId, at: actor.at, actorId: actor.id, detail: { suggested, actual: picks } });
  }
  return { ok: true, batches: out, audit };
}

export function receiveBatch(batches: BatchRecordV1[], rec: BatchRecordV1, actor: Actor): BookResult {
  if (find(batches, rec.batchId)) return { ok: false, error: "DUPLICATE_BATCH_ID", batchId: rec.batchId };
  const issues = validateBatch(rec).filter((i) => i.severity === "error");
  if (issues.length) return { ok: false, error: "INVALID_BATCH", batchId: rec.batchId, issues };
  const nb = { ...rec, modified: { ...rec.modified, at: actor.at, byActorId: actor.id, byRole: actor.role, deviceId: actor.deviceId } };
  return { ok: true, batches: [...batches, nb], audit: [{ type: "RECEIVED", batchId: rec.batchId, qty: rec.qtyReceived, at: actor.at, actorId: actor.id }] };
}

export function reserve(batches: BatchRecordV1[], batchId: string, qty: number, asOf: DateKey, actor: Actor, cfg: A3Config = DEFAULT_A3): BookResult {
  const b = find(batches, batchId); if (!b) return { ok: false, error: "UNKNOWN_BATCH", batchId };
  const v = classifyBatch(b, asOf, cfg);
  if (!Number.isSafeInteger(qty) || qty <= 0 || v.state !== "available" || qty > v.sellable) return { ok: false, error: "CANNOT_RESERVE", batchId };
  return { ok: true, batches: replace(batches, { ...b, qtyReserved: b.qtyReserved + qty, modified: touch(b, actor) }), audit: [{ type: "RESERVED", batchId, qty, at: actor.at, actorId: actor.id }] };
}

/** remove units from the shelf as a loss (expired, damaged). Does not touch reserved units unless the batch is unsellable. */
export function writeOff(batches: BatchRecordV1[], batchId: string, qty: number, asOf: DateKey, actor: Actor, cfg: A3Config = DEFAULT_A3): BookResult {
  const b = find(batches, batchId); if (!b) return { ok: false, error: "UNKNOWN_BATCH", batchId };
  const v = classifyBatch(b, asOf, cfg);
  const room = v.state === "available" ? v.physical - v.reserved : v.physical;
  if (!Number.isSafeInteger(qty) || qty <= 0 || qty > room) return { ok: false, error: "WRITE_OFF_EXCEEDS_STOCK", batchId };
  const left = b.qtyRemaining - qty;
  return { ok: true, batches: replace(batches, { ...b, qtyRemaining: left, qtyReserved: Math.min(b.qtyReserved, left), status: left === 0 ? "written_off" : b.status, modified: touch(b, actor) }), audit: [{ type: "WRITE_OFF", batchId, qty, at: actor.at, actorId: actor.id, detail: { state: v.state } }] };
}

export function correctDate(batches: BatchRecordV1[], batchId: string, field: "expiry" | "bestBefore" | "manufacturedOn", date: BatchDate, actor: Actor): BookResult {
  const b = find(batches, batchId); if (!b) return { ok: false, error: "UNKNOWN_BATCH", batchId };
  return { ok: true, batches: replace(batches, { ...b, [field]: date, modified: touch(b, actor) }), audit: [{ type: "DATE_CORRECTED", batchId, at: actor.at, actorId: actor.id, detail: { field, from: b[field]?.raw ?? null, to: date.raw ?? null } }] };
}

export function setStatus(batches: BatchRecordV1[], batchId: string, status: BatchStatus, actor: Actor): BookResult {
  const b = find(batches, batchId); if (!b) return { ok: false, error: "UNKNOWN_BATCH", batchId };
  return { ok: true, batches: replace(batches, { ...b, status, modified: touch(b, actor) }), audit: [{ type: "STATUS_CHANGED", batchId, at: actor.at, actorId: actor.id, detail: { from: b.status, to: status } }] };
}

/** units on hand, by what they are. Reserved is a part of available stock, never added on top. */
export interface Breakdown { physical: number; sellable: number; reserved: number; expired: number; damaged: number; quarantined: number; pastBestBefore: number; dateUncertain: number; conflictBatches: number; consumedBatches: number }
export function breakdownOf(views: BatchView[]): Breakdown {
  const z: Breakdown = { physical: 0, sellable: 0, reserved: 0, expired: 0, damaged: 0, quarantined: 0, pastBestBefore: 0, dateUncertain: 0, conflictBatches: 0, consumedBatches: 0 };
  for (const v of views) {
    z.physical += v.physical;
    if (v.state === "available") { z.sellable += v.sellable; z.reserved += v.reserved; }
    else if (v.state === "expired") z.expired += v.physical;
    else if (v.state === "damaged") z.damaged += v.physical;
    else if (v.state === "quarantined") z.quarantined += v.physical;
    else if (v.state === "past_best_before") z.pastBestBefore += v.physical;
    else if (v.state === "date_uncertain_window") z.dateUncertain += v.physical;
    else if (v.state === "conflict") z.conflictBatches++;
    else if (v.state === "consumed" || v.state === "written_off") z.consumedBatches++;
  }
  return z;
}
