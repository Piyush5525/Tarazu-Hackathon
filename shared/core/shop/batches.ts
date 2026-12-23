// Batch layer projection: tarazu.batch/1 records rebuilt from the same event set as the ledger.
// Rules (mirrors the stock rules in ledger/project.ts):
//  - batch events never change a stock figure; STOCK_IN / STOCK_ADJUST / SALE do, exactly as before
//  - a batch's remaining quantity = received + adjustments - confirmed sale allocations. It is NEVER topped up from another batch
//  - concurrent date corrections are kept side by side; only an OWNER event that has seen all of them closes the conflict
//  - a batch that goes below zero (two phones sold the last packet) is flagged, not clamped and not moved to another batch
import { parseBatchDate, mergeReadings } from "../../../Tarazu_ML/System_A/A3_Expiry_Risk/src/dates";
import { BATCH_SCHEMA, type BatchDate, type BatchRecordV1, type BatchStatus, type Issue } from "../../../Tarazu_ML/System_A/A3_Expiry_Risk/src/contract";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { covers, type Projection } from "../ledger/project";
import type { DateRec, Ev, Role } from "../ledger/types";

const hid = (s: string) => "x_" + bytesToHex(sha256(utf8ToBytes(s))).slice(0, 14);
export const UNBATCHED = (productId: string) => `unbatched:${productId}`;
export const isUnbatched = (batchId: string) => batchId.startsWith("unbatched:");

export type ShopConflictKind = "batch_date" | "batch_oversold" | "barcode_identity" | "batch_exceeds_stock";
export type ShopConflict = {
  id: string; kind: ShopConflictKind; entity: string; open: boolean;
  proposals: { evId: string; by: string; device: string; role: Role; value: string; at: number }[];
  memberIds: string[]; resolution?: { evId: string; by: string; at: number; decision: string };
};
export type BatchView = {
  batchId: string; productId: string; lot?: string; receivedOn: string;
  qtyReceived: number; qtyAllocated: number; qtyAdjusted: number;
  /** received + adjusted - allocated. May be negative: that is a flagged shortage, not something to hide */
  qtyRemainingRaw: number; qtyReserved: number; status: BatchStatus;
  expiry?: BatchDate; bestBefore?: BatchDate; manufacturedOn?: BatchDate;
  noDate: boolean; fromOpeningLot: boolean; unbatched: boolean;
  /** owner-only: null for a helper view or when any receipt of this batch has no recorded cost */
  costPaise: number | null; supplier?: string;
  eventIds: string[]; lastEv?: Ev; issues: Issue[];
};
export type BatchBook = {
  batches: Map<string, BatchView>; byProduct: Map<string, BatchView[]>;
  conflicts: ShopConflict[]; issues: Issue[];
};

const dayOf = (at: number, tz: number) => new Date(at + tz * 60_000).toISOString().slice(0, 10);
const RESTRICT: Record<BatchStatus, number> = { available: 0, quarantined: 1, damaged: 2, written_off: 3, consumed: 0 };

type Cand = { ev: Ev; rec: DateRec | null };
const toDate = (r: DateRec): BatchDate => parseBatchDate(r.raw, r.kind === "manufacture" ? "manufacture" : r.kind, r.source, r.verified);
const sig = (c: Cand) => { if (!c.rec) return "none"; const d = toDate(c.rec); return d.verification === "invalid" ? `bad:${c.rec.raw.trim().toUpperCase()}` : `${d.kind}|${d.earliest}|${d.latest}`; };

/** Walk candidates in causal order. An owner event that has seen every head closes a conflict; a helper's does not (it becomes one more proposal). */
export function resolveHeads(cands: Cand[], keyOf: (c: Cand) => string): { heads: Cand[]; open: boolean; closedBy?: Cand; everConflicted: boolean } {
  let heads: Cand[] = [], everConflicted = false, closedBy: Cand | undefined;
  for (const c of cands) {
    const seen = heads.filter((h) => covers(c.ev, h.ev));
    const conflicting = new Set(heads.map(keyOf)).size > 1;
    if (conflicting && c.ev.actorRole !== "owner") { heads = [...heads, c]; continue; }
    if (conflicting) closedBy = c;
    heads = [...heads.filter((h) => !seen.includes(h)), c];
    if (new Set(heads.map(keyOf)).size > 1) { everConflicted = true; closedBy = undefined; }
  }
  const open = new Set(heads.map(keyOf)).size > 1;
  if (open) everConflicted = true;
  return { heads, open, closedBy: open ? undefined : closedBy, everConflicted };
}

const memo = new WeakMap<Projection, Map<string, BatchBook>>();
/** Memoised per projection object: a preview and the confirmation that follows it share one pass over the events. */
export function projectBatches(book: Projection, o: { viewer?: Role; tzOffsetMin?: number } = {}): BatchBook {
  const key = `${o.viewer ?? "owner"}|${o.tzOffsetMin ?? 330}`; let m = memo.get(book);
  if (!m) memo.set(book, (m = new Map()));
  let r = m.get(key); if (!r) m.set(key, (r = computeBatches(book, o)));
  return r;
}
function computeBatches(book: Projection, o: { viewer?: Role; tzOffsetMin?: number }): BatchBook {
  const viewer = o.viewer ?? "owner", tz = o.tzOffsetMin ?? 330;
  const batches = new Map<string, BatchView>();
  const cands = new Map<string, Map<"expiry" | "best_before" | "manufacture", Cand[]>>();
  const touch = new Map<string, Ev[]>();
  const statuses = new Map<string, Ev[]>();
  const costMissing = new Set<string>();
  const issues: Issue[] = [];
  const lotSeen = new Map<string, Set<string>>();
  const note = (id: string, ev: Ev) => { (touch.get(id) ?? touch.set(id, []).get(id)!).push(ev); };
  const issue = (b: BatchView | null, code: string, message: string, severity: Issue["severity"] = "warn") => { (b ? b.issues : issues).push({ code, severity, message }); };

  const get = (productId: string, batchId: string, ev: Ev, opening = false): BatchView | null => {
    let b = batches.get(batchId);
    if (b && b.productId !== productId) { issue(null, "BATCH_ID_REUSED_FOR_OTHER_PRODUCT", `batch ${batchId} is already another product's`, "error"); return null; }
    if (!b) {
      b = { batchId, productId, receivedOn: dayOf(ev.at, tz), qtyReceived: 0, qtyAllocated: 0, qtyAdjusted: 0, qtyRemainingRaw: 0, qtyReserved: 0, status: "available", noDate: false, fromOpeningLot: opening, unbatched: false, costPaise: viewer === "owner" ? 0 : null, eventIds: [], issues: [] };
      batches.set(batchId, b); cands.set(batchId, new Map());
    }
    return b;
  };
  const addDates = (b: BatchView, ev: Ev, m: { expiry?: DateRec; bestBefore?: DateRec; manufactured?: DateRec; noDate?: boolean; lot?: string; receivedOn?: string }) => {
    const c = cands.get(b.batchId)!, push = (w: "expiry" | "best_before" | "manufacture", rec?: DateRec) => { if (rec) (c.get(w) ?? c.set(w, []).get(w)!).push({ ev, rec }); };
    push("expiry", m.expiry); push("best_before", m.bestBefore); push("manufacture", m.manufactured);
    if (m.noDate) b.noDate = true;
    if (m.receivedOn && b.eventIds.length <= 1) b.receivedOn = m.receivedOn;
    if (m.lot) { const s = lotSeen.get(b.batchId) ?? lotSeen.set(b.batchId, new Set()).get(b.batchId)!; s.add(m.lot); b.lot ??= m.lot; }
  };

  for (const ev of book.events) {
    if (book.reversedBy.has(ev.id)) continue;
    const x = ev.data;
    if (x.k === "STOCK_IN" && x.batch) {
      const b = get(x.productId, x.batch.batchId, ev); if (!b) continue;
      b.qtyReceived += x.qtyBase; b.eventIds.push(ev.id); b.lastEv = ev; note(b.batchId, ev); addDates(b, ev, x.batch);
      if (x.supplier) b.supplier ??= x.supplier;
      if (viewer === "owner") { if (x.costPaise === undefined) costMissing.add(b.batchId); else b.costPaise = (b.costPaise ?? 0) + x.costPaise; }
    } else if (x.k === "BATCH_OPEN") {
      const b = get(x.productId, x.batchId, ev, true); if (!b) continue;
      b.qtyReceived += x.qtyBase; b.eventIds.push(ev.id); b.lastEv = ev; note(b.batchId, ev); addDates(b, ev, x.meta ?? {});
      if (viewer === "owner") costMissing.add(b.batchId);
    } else if (x.k === "BATCH_DATE_SET") {
      const b = get(x.productId, x.batchId, ev); if (!b) continue;
      const c = cands.get(b.batchId)!, w = x.which;
      (c.get(w) ?? c.set(w, []).get(w)!).push({ ev, rec: x.date }); b.eventIds.push(ev.id); b.lastEv = ev; note(b.batchId, ev);
      if (x.date === null && w === "expiry") b.noDate = true;
    } else if (x.k === "BATCH_RESERVE") {
      const b = batches.get(x.batchId); if (!b || b.productId !== x.productId) { issue(null, "RESERVE_UNKNOWN_BATCH", `reserve on unknown batch ${x.batchId}`); continue; }
      b.qtyReserved += x.qty; note(b.batchId, ev); b.eventIds.push(ev.id);
    } else if (x.k === "BATCH_STATUS") {
      const b = batches.get(x.batchId); if (!b || b.productId !== x.productId) { issue(null, "STATUS_UNKNOWN_BATCH", `status on unknown batch ${x.batchId}`); continue; }
      (statuses.get(b.batchId) ?? statuses.set(b.batchId, []).get(b.batchId)!).push(ev); note(b.batchId, ev); b.eventIds.push(ev.id);
    } else if (x.k === "STOCK_ADJUST" && x.batchId) {
      const b = batches.get(x.batchId); if (!b || b.productId !== x.productId) { issue(null, "ADJUST_UNKNOWN_BATCH", `adjustment on unknown batch ${x.batchId}`); continue; }
      b.qtyAdjusted += x.deltaBase; note(b.batchId, ev); b.eventIds.push(ev.id); b.lastEv = ev;
    } else if (x.k === "SALE") {
      for (const l of x.lines) for (const a of l.alloc ?? []) {
        const b = batches.get(a.batchId);
        if (!b || b.productId !== l.productId) { issue(null, "ALLOC_UNKNOWN_BATCH", `sale ${ev.id.slice(0, 6)} allocated to unknown batch ${a.batchId}`, "error"); continue; }
        b.qtyAllocated += a.qty; note(b.batchId, ev); b.eventIds.push(ev.id); b.lastEv = ev;
      }
    }
  }

  const conflicts: ShopConflict[] = [];
  const owner = (e: Ev) => e.actorRole === "owner";
  const resolveAck = (entity: string, evs: Ev[]) => book.events.find((r) => r.data.k === "RESOLUTION" && r.actorRole === "owner" && (r.data as { entity: string }).entity === entity && (r.data as { decision: string }).decision === "ack" && evs.every((e) => covers(r, e)));
  const mk = (kind: ShopConflictKind, entity: string, open: boolean, props: ShopConflict["proposals"], ids: string[], res?: Ev): ShopConflict => ({
    id: hid(kind + entity + ids.slice().sort().join()), kind, entity, open, proposals: props, memberIds: ids.slice().sort(),
    resolution: res ? { evId: res.id, by: res.actorName, at: res.at, decision: res.actorRole === "owner" ? "owner" : "later" } : undefined,
  });

  for (const b of batches.values()) {
    // dates
    for (const w of ["expiry", "best_before", "manufacture"] as const) {
      const list = cands.get(b.batchId)?.get(w) ?? [];
      if (!list.length) continue;
      const ordered = list; // pushed while walking book.events, so already in causal order
      const r = resolveHeads(ordered, sig);
      const dated = r.heads.filter((h) => h.rec);
      let date: BatchDate | undefined;
      if (r.open) {
        const parsed = dated.map((h) => toDate(h.rec!));
        date = parsed.length > 1 ? parsed.reduce((a, c) => mergeReadings(a, c)) : parsed[0] ? { ...parsed[0], verification: "conflict", alternates: ["(cleared)", parsed[0].raw ?? ""] } : undefined;
        if (date && date.verification !== "conflict") date = { ...date, verification: "conflict" };
      } else if (dated.length) date = toDate(dated[dated.length - 1].rec!);
      if (w === "expiry") { b.expiry = date; if (date) b.noDate = false; } else if (w === "best_before") b.bestBefore = date; else b.manufacturedOn = date;
      if (r.open || r.everConflicted) conflicts.push(mk("batch_date", `batch:${b.batchId}:${w}`, r.open, r.heads.map((h) => ({ evId: h.ev.id, by: h.ev.actorName, device: h.ev.deviceName, role: h.ev.actorRole, value: h.rec?.raw ?? "(cleared)", at: h.ev.at })), list.map((c) => c.ev.id), r.closedBy?.ev));
      if (date?.verification === "invalid") issue(b, `DATE_INVALID_${w.toUpperCase()}`, `${w} date "${date.raw}" cannot be a real date (${date.problem})`, "error");
    }
    const lots = lotSeen.get(b.batchId); if (lots && lots.size > 1) issue(b, "LOT_NUMBERS_DISAGREE", `receipts of this batch give different lot numbers: ${[...lots].join(", ")}`);
    // status: most restrictive among the latest/concurrent ones
    const ss = statuses.get(b.batchId) ?? [];
    if (ss.length) {
      const maximal = ss.filter((s) => !ss.some((t) => t !== s && covers(t, s)));
      const sts = maximal.map((s) => (s.data as { status: BatchStatus }).status);
      b.status = sts.reduce((a, c) => (RESTRICT[c] > RESTRICT[a] ? c : a), sts[0]);
      if (new Set(sts).size > 1) issue(b, "STATUS_CONCURRENT", `phones disagree on this batch's status (${[...new Set(sts)].join(" / ")}); the stricter one is shown`);
    }
    b.qtyRemainingRaw = b.qtyReceived + b.qtyAdjusted - b.qtyAllocated;
    if (viewer === "owner" && costMissing.has(b.batchId)) b.costPaise = null;
    if (b.qtyRemainingRaw < 0) {
      const evs = touch.get(b.batchId) ?? [], ack = resolveAck(`batch:${b.batchId}`, evs);
      issue(b, "BATCH_OVERSOLD", `${-b.qtyRemainingRaw} more packs were sold from this batch than it holds. Nothing was moved from another batch.`, "error");
      conflicts.push(mk("batch_oversold", `batch:${b.batchId}`, !ack, evs.filter((e) => e.data.k === "SALE" || e.data.k === "STOCK_ADJUST").slice(-4).map((e) => ({ evId: e.id, by: e.actorName, device: e.deviceName, role: e.actorRole, value: e.data.k, at: e.at })), evs.map((e) => e.id), ack));
    }
    if (b.qtyReserved < 0) issue(b, "RESERVE_BELOW_ZERO", "more was released than was held");
    if (b.qtyReserved > Math.max(0, b.qtyRemainingRaw)) issue(b, "RESERVED_MORE_THAN_REMAINING", "more is held than is left in the batch");
  }

  // stock the ledger has that no batch accounts for: an explicit unbatched lot with no date. Never a silent top-up.
  const byProduct = new Map<string, BatchView[]>();
  for (const b of batches.values()) (byProduct.get(b.productId) ?? byProduct.set(b.productId, []).get(b.productId)!).push(b);
  for (const [pid, st] of book.stock) {
    const list = byProduct.get(pid) ?? [], batched = list.reduce((s, b) => s + Math.max(0, b.qtyRemainingRaw), 0), extra = st.value - batched;
    if (extra > 0) {
      const p = book.products.get(pid), first = book.events.find((e) => e.data.k === "PRODUCT_SAVED" && (e.data as { productId: string }).productId === pid);
      const u: BatchView = { batchId: UNBATCHED(pid), productId: pid, receivedOn: first ? dayOf(first.at, tz) : "1970-01-01", qtyReceived: extra, qtyAllocated: 0, qtyAdjusted: 0, qtyRemainingRaw: extra, qtyReserved: 0, status: "available", noDate: true, fromOpeningLot: false, unbatched: true, costPaise: null, eventIds: [], issues: [{ code: "NO_BATCH_DATA", severity: "info", message: "stock with no batch record: expiry unknown" }] };
      void p; batches.set(u.batchId, u); list.push(u); byProduct.set(pid, list);
    } else if (extra < 0 && list.length) {
      const evs = book.events.filter((e) => (e.data.k === "STOCK_COUNT" || e.data.k === "SALE" || e.data.k === "STOCK_ADJUST") && JSON.stringify(e.data).includes(pid));
      const ack = resolveAck(`product-batches:${pid}`, evs);
      issue(null, "BATCHES_EXCEED_STOCK", `batches of ${pid} hold ${batched} but the stock figure is ${st.value}`, "error");
      conflicts.push(mk("batch_exceeds_stock", `product-batches:${pid}`, !ack, [], list.flatMap((b) => b.eventIds), ack));
    }
  }
  conflicts.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { batches, byProduct, conflicts, issues };
}

/** the A3 contract record for one batch. `viewer = helper` never carries cost. */
export function toBatchRecord(b: BatchView, shopId: string, viewer: Role, barcode?: string): BatchRecordV1 {
  const consumed = b.qtyRemainingRaw <= 0;
  const rem = Math.max(0, b.qtyRemainingRaw);
  return {
    schema: BATCH_SCHEMA, shopId, productId: b.productId, barcode, batchId: b.batchId, mfrBatchNo: b.lot,
    manufacturedOn: b.manufacturedOn, expiry: b.expiry, bestBefore: b.bestBefore, receiptDate: b.receivedOn,
    qtyReceived: Math.max(b.qtyReceived, 0), qtyRemaining: rem, qtyReserved: Math.min(Math.max(0, b.qtyReserved), rem),
    costPaise: viewer === "owner" && b.costPaise !== null ? b.costPaise : 0,
    supplierId: b.supplier, status: consumed ? "consumed" : b.status,
    modified: { at: b.lastEv?.at ?? 0, byActorId: b.lastEv?.actorId ?? "system", byRole: b.lastEv?.actorRole ?? "owner", deviceId: b.lastEv?.deviceId, rev: Math.max(1, b.eventIds.length) },
  };
}

// ---------- barcode identity ----------
export type BarcodeIndex = { byGtin: Map<string, { productId: string; origin: string; ev: Ev; conflict?: string[] }>; byProduct: Map<string, string[]>; conflicts: ShopConflict[] };
export function barcodeIndex(book: Projection): BarcodeIndex {
  const per = new Map<string, Cand[]>(), links = new Map<string, Ev>();
  for (const ev of book.events) {
    if (ev.data.k !== "BARCODE_LINKED" || book.reversedBy.has(ev.id)) continue;
    const l = ev.data; (per.get(l.gtin14) ?? per.set(l.gtin14, []).get(l.gtin14)!).push({ ev, rec: null }); links.set(ev.id, ev);
  }
  const byGtin: BarcodeIndex["byGtin"] = new Map(), byProduct = new Map<string, string[]>(), conflicts: ShopConflict[] = [];
  for (const [g, list] of per) {
    const pid = (c: Cand) => (c.ev.data as { productId: string }).productId;
    const r = resolveHeads(list, pid), last = r.heads[r.heads.length - 1];
    const ids = [...new Set(r.heads.map(pid))];
    byGtin.set(g, { productId: pid(last), origin: (last.ev.data as { origin: string }).origin, ev: last.ev, ...(r.open ? { conflict: ids } : {}) });
    if (r.open || r.everConflicted) conflicts.push({ id: hid("bc" + g + list.map((c) => c.ev.id).join()), kind: "barcode_identity", entity: `barcode:${g}`, open: r.open, proposals: r.heads.map((h) => ({ evId: h.ev.id, by: h.ev.actorName, device: h.ev.deviceName, role: h.ev.actorRole, value: pid(h), at: h.ev.at })), memberIds: list.map((c) => c.ev.id), resolution: r.closedBy ? { evId: r.closedBy.ev.id, by: r.closedBy.ev.actorName, at: r.closedBy.ev.at, decision: "owner" } : undefined });
    for (const p of ids) (byProduct.get(p) ?? byProduct.set(p, []).get(p)!).push(g);
  }
  return { byGtin, byProduct, conflicts };
}
