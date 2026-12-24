// Deterministic projection of an event SET into the shop's book. The result depends only on which events exist,
// never on the order they arrived in, so two phones holding the same events always show the same book.
//
// Rules (see docs/design/ps3-architecture.md):
//  - movements (sale, stock in, payment, ...) are signed deltas and merge by addition, once each
//  - an absolute edit (stock count, balance set) is concurrent with another event unless its author had SEEN it (vector clock)
//  - concurrent absolutes, or an absolute concurrent with a movement, are kept side by side as a conflict; the book shows the
//    last uncontested figure until the OWNER resolves it. A resolution is itself an event; it is stale if it did not see every proposal.
//  - reversal undoes every leg of the original once; a second reversal of the same original is preserved and flagged
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { entityDue, entityStock, type Ev, type ProductData, type CustomerData, type CustomerField } from "./types";

export const covers = (a: Ev, b: Ev) => (a.vv[b.deviceId] ?? 0) >= b.seq;
export const concurrent = (a: Ev, b: Ev) => a.id !== b.id && !covers(a, b) && !covers(b, a);
const lc = (e: Ev) => { let s = 0; for (const k in e.vv) s += e.vv[k]; return s; };
/** Linear extension of causality: if A was seen by B then A sorts first. Ties broken by id, so every phone sorts alike. */
export const byOrder = (a: Ev, b: Ev) => lc(a) - lc(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
/** Same total order as `byOrder`, but each event's clock sum is computed once instead of at every comparison. */
function sortedEvents(list: Ev[]): Ev[] {
  const key = new Map<Ev, number>();
  for (const e of list) key.set(e, lc(e));
  return list.sort((a, b) => key.get(a)! - key.get(b)! || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
const hid = (s: string) => "c_" + bytesToHex(sha256(utf8ToBytes(s))).slice(0, 14);

const REVERSIBLE = new Set(["SALE", "STOCK_IN", "STOCK_ADJUST", "CREDIT_GIVEN", "PAYMENT", "PURCHASE", "SUPPLIER_PAYMENT"]);

/** Signed effect of one event on each entity. */
export function deltasOf(e: Ev): { entity: string; d: number }[] {
  const x = e.data, out = new Map<string, number>();
  const add = (k: string, d: number) => { if (d) out.set(k, (out.get(k) ?? 0) + d); };
  switch (x.k) {
    case "PRODUCT_SAVED": if (x.isNew && x.openingBase) add(entityStock(x.productId), x.openingBase); break;
    case "CUSTOMER_SAVED": if (x.isNew && x.openingDuePaise) add(entityDue(x.customerId), x.openingDuePaise); break;
    case "SALE":
      for (const l of x.lines) add(entityStock(l.productId), -l.qtyBase);
      if (x.customerId) add(entityDue(x.customerId), x.totalPaise - x.paidPaise);
      break;
    case "STOCK_IN": add(entityStock(x.productId), x.qtyBase); break;
    case "PURCHASE": for (const l of x.lines) add(entityStock(l.productId), l.qtyBase); break;
    case "STOCK_ADJUST": add(entityStock(x.productId), x.deltaBase); break;
    case "CREDIT_GIVEN": add(entityDue(x.customerId), x.amountPaise); break;
    case "PAYMENT": add(entityDue(x.customerId), -x.amountPaise); break;
  }
  return [...out].map(([entity, d]) => ({ entity, d }));
}

export type Proposal = { evId: string; by: string; device: string; value: number; at: number; reason?: string; role: string };
export type Movement = { evId: string; by: string; device: string; delta: number; at: number; kind: string };
export type ConflictKind = "value" | "count_vs_movement" | "oversold" | "dup_payment" | "dup_reversal";
export type Conflict = {
  id: string; kind: ConflictKind; entity: string; open: boolean;
  /** last uncontested figure: the book without the contested absolutes */
  baseValue: number;
  proposals: Proposal[]; movements: Movement[];
  memberIds: string[];
  resolution?: { evId: string; by: string; at: number; decision: string; value?: number; reason?: string };
  staleResolutionIds: string[];
  competingResolutionIds: string[];
  /** payments flagged as duplicates: both ids */
  pair?: [string, string];
};

/** two phones wrote different values for the same customer field without seeing each other. Both are kept; the owner chooses (a later owner
 *  edit of that field that has seen every value closes it). The profile shows the last value in the shared order meanwhile, marked. */
export type FieldConflict = { id: string; customerId: string; field: CustomerField; proposals: { evId: string; by: string; device: string; role: string; value: string | null; at: number }[] };

export type EvStatus = "applied" | "reversed" | "reversal" | "disputed" | "waiting" | "duplicate_reversal" | "info";
export type Effect = { entity: string; before: number; after: number };
export type EntityState = { value: number; disputed: boolean; conflictIds: string[] };

export type Projection = {
  events: Ev[]; // total order
  byId: Map<string, Ev>;
  products: Map<string, ProductData & { savedBy: string }>;
  customers: Map<string, CustomerData & { savedBy: string; /** fields two phones disagree on, waiting for the owner */ disputedFields?: CustomerField[] }>;
  /** open customer-profile disagreements (CUSTOMER_EDIT) */
  customerConflicts: FieldConflict[];
  /** barcode -> productId; null = the code was taken off */
  barcodes: Map<string, string | null>;
  stock: Map<string, EntityState>;
  due: Map<string, EntityState>;
  conflicts: Conflict[];
  status: Map<string, EvStatus>;
  effects: Map<string, Effect[]>;
  reversedBy: Map<string, string>;
};

type Contrib =
  | { t: "delta"; ev: Ev; d: number }
  | { t: "abs"; ev: Ev; value: number }
  | { t: "res"; ev: Ev; decision: string; value?: number; resolves: string[] };

const who = (e: Ev) => e.actorName;

export function project(input: Iterable<Ev>): Projection {
  const byId = new Map<string, Ev>();
  for (const e of input) if (!byId.has(e.id)) byId.set(e.id, e);
  const events = sortedEvents([...byId.values()]);

  const products = new Map<string, ProductData & { savedBy: string }>();
  const customers = new Map<string, CustomerData & { savedBy: string; disputedFields?: CustomerField[] }>();
  /** the one save of each customer (key "c:" + id) and each item (key "p:" + id) whose opening balance or opening stock counts: the first in the
   *  shared order. A repeated "new" save of the same id (an older app, a replayed request) can never add the old balance or the opening stock a
   *  second time; an import run twice gives new ids, so a different customer or item. Real stock movements are separate entries and all count. */
  const firstSave = new Map<string, string>();
  const barcodes = new Map<string, string | null>();
  const status = new Map<string, EvStatus>();
  const effects = new Map<string, Effect[]>();
  const reversedBy = new Map<string, string>();
  const conflicts: Conflict[] = [];
  const contribs = new Map<string, Contrib[]>();
  const push = (entity: string, c: Contrib) => { let a = contribs.get(entity); if (!a) contribs.set(entity, (a = [])); a.push(c); };

  // masters: later in causal order wins; opening quantities/dues are one-time deltas
  for (const e of events) {
    const x = e.data;
    if (x.k === "PRODUCT_SAVED") {
      const prev = products.get(x.productId);
      if (!prev) firstSave.set("p:" + x.productId, e.id);
      products.set(x.productId, { ...x, isNew: prev ? prev.isNew : x.isNew, openingBase: prev ? prev.openingBase : x.openingBase, costPaise: x.costPaise ?? prev?.costPaise, savedBy: who(e) });
    } else if (x.k === "CUSTOMER_SAVED") {
      const prev = customers.get(x.customerId);
      if (!prev) firstSave.set("c:" + x.customerId, e.id);
      customers.set(x.customerId, { ...x, altPhone: prev?.altPhone, address: prev?.address, isNew: prev ? prev.isNew : x.isNew, openingDuePaise: prev ? prev.openingDuePaise : x.openingDuePaise, savedBy: who(e) });
    } else if (x.k === "BARCODE_SET") {
      if (!x.off) barcodes.set(x.code, x.productId);
      else if (barcodes.get(x.code) === x.productId || !barcodes.has(x.code)) barcodes.set(x.code, null); // taking a code off one item never takes it off another
    }
  }

  // customer profile edits, field by field. Within one field: an edit that has seen the current value(s) replaces them; two values written
  // without seeing each other stay side by side (a conflict). While one is open only an OWNER edit that has seen them all settles it; a
  // helper's edit then joins as one more proposal. Edits of a customer this phone does not know yet wait.
  const customerConflicts: FieldConflict[] = [];
  {
    const byCust = new Map<string, Ev[]>();
    for (const e of events) if (e.data.k === "CUSTOMER_EDIT") { if (!customers.has(e.data.customerId)) { status.set(e.id, "waiting"); continue; } (byCust.get(e.data.customerId) ?? byCust.set(e.data.customerId, []).get(e.data.customerId)!).push(e); }
    for (const [cid, list] of byCust) {
      const c = { ...customers.get(cid)! }, disputed: CustomerField[] = [];
      for (const field of ["name", "phone", "altPhone", "address", "note"] as CustomerField[]) {
        const val = (e: Ev) => ((e.data as { set: Record<string, string | null> }).set[field] ?? null);
        let S: Ev[] = [];
        for (const e of list) {
          if (!(field in (e.data as { set: object }).set)) continue;
          const open = new Set(S.map(val)).size > 1;
          S = !open || e.actorRole === "owner" ? S.filter((a) => !covers(e, a)).concat(e) : S.concat(e);
        }
        if (!S.length) continue;
        const v = val(S[S.length - 1]);
        if (field === "name") { if (v) c.name = v; } else (c as Record<string, unknown>)[field] = v ?? undefined;
        if (new Set(S.map(val)).size > 1) {
          disputed.push(field);
          customerConflicts.push({ id: hid("cust" + cid + field + S.map((e) => e.id).sort().join()), customerId: cid, field, proposals: S.map((e) => ({ evId: e.id, by: who(e), device: e.deviceName, role: e.actorRole, value: val(e), at: e.at })) });
        }
      }
      if (disputed.length) c.disputedFields = disputed;
      customers.set(cid, c);
    }
    customerConflicts.sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  // owner-verified customer aliases: the latest add / remove of each name wins (total order); an alias of an unknown customer is ignored
  {
    const live = new Map<string, Map<string, string>>();
    for (const e of events) if (e.data.k === "CUSTOMER_ALIAS") { const x = e.data, key = aliasKey(x.alias); if (!key || !customers.has(x.customerId)) continue; let m = live.get(x.customerId); if (!m) live.set(x.customerId, (m = new Map())); if (x.op === "add") m.set(key, x.alias.trim()); else m.delete(key); }
    for (const [cid, m] of live) if (m.size) customers.set(cid, { ...customers.get(cid)!, aliases: [...m.values()] });
  }

  // reversals: at most one effective per original (first in total order). Others are preserved and flagged.
  const revs = events.filter((e) => e.data.k === "REVERSAL");
  const dupRev: Ev[] = [];
  for (const r of revs) {
    const t = byId.get((r.data as { targetId: string }).targetId);
    if (!t || !REVERSIBLE.has(t.data.k)) { status.set(r.id, "waiting"); continue; }
    if (reversedBy.has(t.id)) { status.set(r.id, "duplicate_reversal"); dupRev.push(r); continue; }
    reversedBy.set(t.id, r.id);
    status.set(r.id, "reversal");
    status.set(t.id, "reversed");
  }

  for (const e of events) {
    const x = e.data;
    if (x.k === "REVERSAL") {
      const t = byId.get(x.targetId);
      if (t && reversedBy.get(t.id) === e.id) for (const { entity, d } of deltasOf(t)) push(entity, { t: "delta", ev: e, d: -d });
      continue;
    }
    if (x.k === "STOCK_COUNT") push(entityStock(x.productId), { t: "abs", ev: e, value: x.countedBase });
    else if (x.k === "BALANCE_SET") push(entityDue(x.customerId), { t: "abs", ev: e, value: x.duePaise });
    else if (x.k === "RESOLUTION") push(x.entity, { t: "res", ev: e, decision: x.decision, value: x.value, resolves: x.resolves });
    else {
      const repeatSave = (x.k === "CUSTOMER_SAVED" && firstSave.get("c:" + x.customerId) !== e.id) || (x.k === "PRODUCT_SAVED" && firstSave.get("p:" + x.productId) !== e.id);
      if (!repeatSave) for (const { entity, d } of deltasOf(e)) push(entity, { t: "delta", ev: e, d });
      if (!status.has(e.id)) status.set(e.id, "applied");
    }
  }

  const stock = new Map<string, EntityState>();
  const due = new Map<string, EntityState>();
  const entityOrder = new Map<string, number>();
  for (const k of contribs.keys()) entityOrder.set(k, entityOrder.size);

  for (const [entity, list] of contribs) {
    const r = walk(entity, list, byId, status, effects, conflicts);
    (entity.startsWith("stock:") ? stock : due).set(entity.slice(entity.indexOf(":") + 1), r);
  }

  // duplicate payments: same customer, same amount, different ids, close in display time, from different devices (or seconds apart)
  const pays = events.filter((e) => e.data.k === "PAYMENT" && !reversedBy.has(e.id));
  const byCust = new Map<string, Ev[]>();
  for (const p of pays) { const c = (p.data as { customerId: string }).customerId; (byCust.get(c) ?? byCust.set(c, []).get(c)!).push(p); }
  for (const [cid, list] of byCust) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const a = list[i], b = list[j];
      const A = a.data as { amountPaise: number }, B = b.data as { amountPaise: number };
      const dt = Math.abs(a.at - b.at);
      if (A.amountPaise !== B.amountPaise || dt > 10 * 60_000) continue;
      if (a.deviceId === b.deviceId && dt > 60_000) continue;
      const ent = entityDue(cid), ids = [a.id, b.id].sort() as [string, string];
      const rz = events.filter((e) => e.data.k === "RESOLUTION" && (e.data as { entity: string }).entity === ent && (e.data as { resolves: string[] }).resolves.some((x) => ids.includes(x)));
      const good = rz.find((r) => r.actorRole === "owner" && covers(r, a) && covers(r, b) && (r.data as { decision: string }).decision === "keep_both");
      conflicts.push({
        id: hid(ent + "dup" + ids.join()), kind: "dup_payment", entity: ent, open: !good, baseValue: due.get(cid)?.value ?? 0,
        proposals: [], movements: [a, b].map((p) => ({ evId: p.id, by: who(p), device: p.deviceName, delta: -(p.data as { amountPaise: number }).amountPaise, at: p.at, kind: "PAYMENT" })),
        memberIds: ids, pair: ids, staleResolutionIds: rz.filter((r) => r !== good && !(covers(r, a) && covers(r, b))).map((r) => r.id), competingResolutionIds: [],
        resolution: good ? { evId: good.id, by: who(good), at: good.at, decision: "keep_both", reason: good.reason } : undefined,
      });
      if (!good) { status.set(a.id, "disputed"); status.set(b.id, "disputed"); }
    }
  }

  for (const r of dupRev) {
    const t = (r.data as { targetId: string }).targetId, ent = "rev:" + t;
    const ack = events.find((e) => e.data.k === "RESOLUTION" && (e.data as { entity: string }).entity === ent && e.actorRole === "owner" && covers(e, r));
    conflicts.push({
      id: hid("duprev" + t + r.id), kind: "dup_reversal", entity: ent, open: !ack, baseValue: 0, proposals: [], memberIds: [reversedBy.get(t)!, r.id],
      movements: [reversedBy.get(t)!, r.id].map((i) => { const v = byId.get(i)!; return { evId: i, by: who(v), device: v.deviceName, delta: 0, at: v.at, kind: "REVERSAL" }; }),
      staleResolutionIds: [], competingResolutionIds: [],
      resolution: ack ? { evId: ack.id, by: who(ack), at: ack.at, decision: "ack", reason: ack.reason } : undefined,
    });
  }

  conflicts.sort((a, b) => (a.id < b.id ? -1 : 1));
  for (const e of events) if (!status.has(e.id)) status.set(e.id, "applied");
  const out: Projection = { events, byId, products, customers, customerConflicts, barcodes, stock, due, conflicts, status, effects, reversedBy };
  orders.set(out, entityOrder);
  return out;
}

// ---------- incremental append ----------
// Replaying every event after each local save is O(all events). A freshly created local event has seen everything this phone holds, so it sorts
// LAST (its clock sum is larger than any known event's) and is concurrent with nothing. For plain movements on entities that have no conflict
// and stay non-negative, the replay result is therefore the previous book plus that one movement. Anything else returns null and the caller
// does the full replay. tests/ledger-incremental.test.ts proves the two paths give identical books, event by event.
const orders = new WeakMap<Projection, Map<string, number>>();
const FAST_KINDS = new Set(["SALE", "STOCK_IN", "STOCK_ADJUST", "CREDIT_GIVEN", "BARCODE_LINKED", "BATCH_OPEN", "BATCH_DATE_SET", "BATCH_RESERVE", "BATCH_STATUS"]);

export function extendProjection(prev: Projection, e: Ev): Projection | null {
  const order = orders.get(prev);
  if (!order || !FAST_KINDS.has(e.data.k) || prev.byId.has(e.id)) return null;
  const last = prev.events[prev.events.length - 1];
  if (last && (!(lc(e) > lc(last)) || !covers(e, last))) return null;
  const ds = deltasOf(e), plan: { entity: string; d: number; cur: number; idx: number }[] = [];
  let next = order.size;
  for (const { entity, d } of ds) {
    const st = (entity.startsWith("stock:") ? prev.stock : prev.due).get(entity.slice(entity.indexOf(":") + 1));
    if (st && (st.disputed || st.conflictIds.length)) return null;
    if (prev.conflicts.some((c) => c.entity === entity)) return null;
    const cur = st?.value ?? 0;
    if (cur + d < 0) return null; // oversold / advance rules live in the full walk
    plan.push({ entity, d, cur, idx: order.get(entity) ?? next++ });
  }
  const stock = new Map(prev.stock), due = new Map(prev.due), effects = new Map(prev.effects), status = new Map(prev.status), byId = new Map(prev.byId);
  const nextOrder = new Map(order);
  plan.sort((a, b) => a.idx - b.idx);
  const fx: Effect[] = [];
  for (const p of plan) {
    if (!nextOrder.has(p.entity)) nextOrder.set(p.entity, p.idx);
    (p.entity.startsWith("stock:") ? stock : due).set(p.entity.slice(p.entity.indexOf(":") + 1), { value: p.cur + p.d, disputed: false, conflictIds: [] });
    fx.push({ entity: p.entity, before: p.cur, after: p.cur + p.d });
  }
  if (fx.length) effects.set(e.id, fx);
  status.set(e.id, "applied"); byId.set(e.id, e);
  const out: Projection = { ...prev, events: [...prev.events, e], byId, stock, due, effects, status };
  orders.set(out, nextOrder);
  return out;
}

function walk(entity: string, list: Contrib[], byId: Map<string, Ev>, status: Map<string, EvStatus>, effects: Map<string, Effect[]>, conflicts: Conflict[]): EntityState {
  const order = (a: Contrib, b: Contrib) => byOrder(a.ev, b.ev), firstOwn = conflicts.length; // each entity is walked once: its conflicts are the ones added below
  list.sort(order);
  const abs = list.filter((c): c is Extract<Contrib, { t: "abs" }> => c.t === "abs");
  const deltas = list.filter((c): c is Extract<Contrib, { t: "delta" }> => c.t === "delta");
  const ress = list.filter((c): c is Extract<Contrib, { t: "res" }> => c.t === "res" && c.ev.actorRole === "owner");

  // 1. contested absolutes: concurrent with another absolute or with a movement
  type Cl = { members: Extract<Contrib, { t: "abs" }>[]; moves: Set<Ev>; follow: Extract<Contrib, { t: "abs" }>[] };
  const parent = new Map<string, string>();
  const find = (x: string): string => { let p = parent.get(x) ?? x; while (p !== (parent.get(p) ?? p)) p = parent.get(p) ?? p; return p; };
  const contested = new Set<string>();
  const moveOf = new Map<string, Set<Ev>>();
  for (const s of abs) {
    parent.set(s.ev.id, parent.get(s.ev.id) ?? s.ev.id);
    for (const o of abs) if (o !== s && concurrent(s.ev, o.ev)) { contested.add(s.ev.id); contested.add(o.ev.id); parent.set(find(s.ev.id), find(o.ev.id)); }
    for (const d of deltas) if (concurrent(s.ev, d.ev)) { contested.add(s.ev.id); (moveOf.get(s.ev.id) ?? moveOf.set(s.ev.id, new Set()).get(s.ev.id)!).add(d.ev); }
  }
  const comps = new Map<string, Cl>();
  for (const s of abs) {
    if (!contested.has(s.ev.id)) continue;
    const root = find(s.ev.id);
    const c = comps.get(root) ?? comps.set(root, { members: [], moves: new Set(), follow: [] }).get(root)!;
    c.members.push(s);
    for (const m of moveOf.get(s.ev.id) ?? []) c.moves.add(m);
  }
  const clusters = [...comps.values()];

  // 2. resolutions per cluster, and owner-authored clean absolutes that supersede a whole cluster
  const targets = (r: Extract<Contrib, { t: "res" }>, c: Cl) => r.resolves.some((id) => c.members.some((m) => m.ev.id === id));
  const validRes = (c: Cl) => ress.filter((r) => r.decision !== "ack" && targets(r, c) && c.members.concat(c.follow).every((m) => covers(r.ev, m.ev)));
  const closers = (c: Cl) => abs.filter((s) => !contested.has(s.ev.id) && s.ev.actorRole === "owner" && c.members.every((m) => covers(s.ev, m.ev)) && !c.members.includes(s));
  // helper absolutes made after seeing an open dispute are proposals, not decisions
  for (const s of abs) {
    if (contested.has(s.ev.id) || s.ev.actorRole === "owner") continue;
    for (const c of clusters) {
      if (!c.members.some((m) => covers(s.ev, m.ev))) continue;
      const closedBefore = validRes(c).some((r) => covers(s.ev, r.ev)) || closers(c).some((o) => covers(s.ev, o.ev));
      if (!closedBefore) { c.follow.push(s); contested.add(s.ev.id); }
    }
  }

  // 3. effective resolution = maximal valid ones; competing if they disagree
  type Eff = { c: Cl; res?: Extract<Contrib, { t: "res" }>; closer?: Extract<Contrib, { t: "abs" }>; competing: string[]; stale: string[] };
  const eff = new Map<Cl, Eff>();
  for (const c of clusters) {
    const decisions = [...validRes(c), ...closers(c).map((o) => ({ ...o, decision: "value", value: o.value, resolves: [] as string[] }))] as (Extract<Contrib, { t: "res" }> & { t: any })[];
    const maximal = decisions.filter((x) => !decisions.some((y) => y !== x && y.ev.id !== x.ev.id && covers(y.ev, x.ev)));
    const distinct = new Set(maximal.map((m) => m.value));
    const stale = ress.filter((r) => r.decision !== "ack" && targets(r, c) && !validRes(c).includes(r)).map((r) => r.ev.id);
    if (maximal.length && distinct.size === 1) {
      const pick = maximal.sort(order)[0];
      eff.set(c, { c, res: pick.t === "res" ? pick : undefined, closer: pick.t === "abs" ? (pick as unknown as Extract<Contrib, { t: "abs" }>) : undefined, competing: [], stale });
    } else eff.set(c, { c, competing: maximal.length > 1 ? maximal.map((m) => m.ev.id) : [], stale });
  }
  const effRes = new Set<Contrib>();
  for (const f of eff.values()) if (f.res) effRes.add(f.res);
  // value resolutions that target no cluster at all (e.g. an owner's verified count for an oversold item) apply directly
  const orphanRes = ress.filter((r) => r.decision === "value" && !clusters.some((c) => targets(r, c)));

  // 4. walk in causal order
  let value = 0;
  const seenDeltas: Extract<Contrib, { t: "delta" }>[] = [];
  const note = (ev: Ev, before: number, after: number) => { const a = effects.get(ev.id) ?? effects.set(ev.id, []).get(ev.id)!; a.push({ entity, before, after }); };
  const setTo = (ev: Ev, v: number) => {
    const missed = seenDeltas.reduce((s, d) => s + (covers(ev, d.ev) ? 0 : d.d), 0); // movements the author had not seen stay on top
    const b = value; value = v + missed; note(ev, b, value);
  };
  for (const c of list) {
    if (c.t === "delta") { const b = value; value += c.d; seenDeltas.push(c); note(c.ev, b, value); }
    else if (c.t === "abs") {
      if (contested.has(c.ev.id)) { status.set(c.ev.id, "disputed"); const b = value; note(c.ev, b, b); }
      else setTo(c.ev, c.value);
    } else if (c.t === "res") {
      if (effRes.has(c) || orphanRes.includes(c)) { if (c.value !== undefined) setTo(c.ev, c.value); }
      else note(c.ev, value, value);
    }
  }

  // 5. emit conflicts
  const ids: string[] = [];
  const isStock = entity.startsWith("stock:");
  for (const c of clusters) {
    const f = eff.get(c)!;
    const members = [...c.members, ...c.follow];
    const open = !f.res && !f.closer;
    const kind: ConflictKind = members.length > 1 ? "value" : "count_vs_movement";
    const mem = members.map((m) => m.ev.id).sort();
    const id = hid(entity + kind + mem.join());
    const resEv = f.res?.ev ?? f.closer?.ev;
    conflicts.push({
      id, kind, entity, open, baseValue: value,
      proposals: members.sort(order).map((m) => ({ evId: m.ev.id, by: who(m.ev), device: m.ev.deviceName, value: m.value, at: m.ev.at, reason: m.ev.reason, role: m.ev.actorRole })),
      movements: [...c.moves].sort(byOrder).map((e) => ({ evId: e.id, by: who(e), device: e.deviceName, delta: (deltas.find((d) => d.ev === e)?.d ?? 0), at: e.at, kind: e.data.k })),
      memberIds: mem,
      resolution: resEv ? { evId: resEv.id, by: who(resEv), at: resEv.at, decision: f.closer ? "value" : (f.res as { decision: string }).decision, value: f.res?.value ?? f.closer?.value, reason: resEv.reason } : undefined,
      staleResolutionIds: f.stale, competingResolutionIds: f.competing,
    });
    ids.push(id);
    if (open) for (const m of members) status.set(m.ev.id, "disputed");
  }

  // oversold: movements drove stock below zero; keep every movement, flag it, never clamp
  if (isStock && value < 0) {
    const ack = ress.find((r) => r.decision === "ack" && deltas.every((d) => covers(r.ev, d.ev)));
    const id = hid(entity + "oversold");
    const neg = deltas.filter((d) => d.d < 0).slice(-4);
    conflicts.push({
      id, kind: "oversold", entity, open: !ack, baseValue: value, proposals: [], memberIds: neg.map((d) => d.ev.id),
      movements: neg.map((d) => ({ evId: d.ev.id, by: who(d.ev), device: d.ev.deviceName, delta: d.d, at: d.ev.at, kind: d.ev.data.k })),
      staleResolutionIds: [], competingResolutionIds: [],
      resolution: ack ? { evId: ack.ev.id, by: who(ack.ev), at: ack.ev.at, decision: "ack", reason: ack.ev.reason } : undefined,
    });
    ids.push(id);
  }
  // advance created by concurrent payments (not an ordinary pre-payment)
  if (!isStock && value < 0) {
    const pays = deltas.filter((d) => d.d < 0 && d.ev.data.k === "PAYMENT");
    const conc = pays.some((a) => pays.some((b) => concurrent(a.ev, b.ev)));
    if (conc) {
      const ack = ress.find((r) => r.decision === "ack" && deltas.every((d) => covers(r.ev, d.ev)));
      conflicts.push({
        id: hid(entity + "advance"), kind: "oversold", entity, open: !ack, baseValue: value, proposals: [], memberIds: pays.map((d) => d.ev.id),
        movements: pays.map((d) => ({ evId: d.ev.id, by: who(d.ev), device: d.ev.deviceName, delta: d.d, at: d.ev.at, kind: "PAYMENT" })),
        staleResolutionIds: [], competingResolutionIds: [],
        resolution: ack ? { evId: ack.ev.id, by: who(ack.ev), at: ack.ev.at, decision: "ack", reason: ack.ev.reason } : undefined,
      });
    }
  }

  const openIds = conflicts.slice(firstOwn).filter((x) => x.open).map((x) => x.id);
  void byId;
  return { value, disputed: openIds.length > 0, conflictIds: openIds.length ? openIds : ids };
}

// ---------- reporting (owner overview) ----------

export type Summary = {
  salesPaise: number; cashSalesPaise: number; newCreditPaise: number; collectedPaise: number; paymentsPaise: number; cashInPaise: number;
  saleCount: number; paymentCount: number; outstandingPaise: number; advancePaise: number; lowStock: string[]; openConflicts: number;
};

/** All from effective events only. A repayment is never counted as revenue. `cashSalesPaise` is the paid part (cash and UPI) of the bills that still stand and
 *  `cashInPaise` adds repayments. They do not know how a refund went back: for cash and UPI in hand use `moneyFlow` (shop/payments.ts). */
export function summarize(p: Projection, from = -Infinity, to = Infinity): Summary {
  let sales = 0, cashSales = 0, credit = 0, pays = 0, sc = 0, pc = 0;
  for (const e of p.events) {
    if (e.at < from || e.at >= to) continue;
    const x = e.data;
    if (x.k === "SALE" && !p.reversedBy.has(e.id)) { sales += x.totalPaise; cashSales += x.paidPaise; credit += x.totalPaise - x.paidPaise; sc++; }
    else if (x.k === "CREDIT_GIVEN" && !p.reversedBy.has(e.id) && !x.note?.startsWith("opening")) credit += x.amountPaise;
    else if (x.k === "PAYMENT" && !p.reversedBy.has(e.id)) { pays += x.amountPaise; pc++; }
  }
  let out = 0, adv = 0;
  for (const s of p.due.values()) { if (s.value > 0) out += s.value; else adv += -s.value; }
  const low: string[] = [];
  for (const [id, s] of p.stock) { const pr = p.products.get(id); if (pr && s.value <= pr.lowStockBase) low.push(id); }
  return { salesPaise: sales, cashSalesPaise: cashSales, newCreditPaise: credit, collectedPaise: pays, paymentsPaise: pays, cashInPaise: cashSales + pays, saleCount: sc, paymentCount: pc, outstandingPaise: out, advancePaise: adv, lowStock: low, openConflicts: p.conflicts.filter((c) => c.open).length };
}

/** Canonical comparison string: used by tests to prove two phones hold the identical book. */
export function fingerprint(p: Projection): string {
  const st = [...p.stock].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v.value}${v.disputed ? "!" : ""}`);
  const du = [...p.due].sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}=${v.value}${v.disputed ? "!" : ""}`);
  const cf = p.conflicts.map((c) => `${c.id}:${c.open ? "open" : "done"}:${c.baseValue}`);
  const cu = [...p.customers.values()].sort((a, b) => (a.customerId < b.customerId ? -1 : 1)).map((c) => [c.customerId, c.name, c.phone ?? "", c.altPhone ?? "", c.address ?? "", c.note ?? "", (c.aliases ?? []).join("|")].join("/"));
  return JSON.stringify({ st, du, cf, cu, ccf: p.customerConflicts.map((c) => c.id), ev: p.events.map((e) => e.id) });
}

/** the comparison form of an alias: NFC, lower case, single spaces, no punctuation. Empty when the text has no letter. */
export function aliasKey(a: string): string {
  const k = a.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}\s]/gu, " ").replace(/\s+/g, " ").trim();
  return /\p{L}/u.test(k) && [...k].length <= 40 ? k : "";
}
