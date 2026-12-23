// Deterministic projection of an event SET into the shop's book. The result depends only on which events exist,
// never on the order they arrived in, so two phones holding the same events always show the same book.
//
// Rules (see docs/ps3-architecture.md):
//  - movements (sale, stock in, payment, ...) are signed deltas and merge by addition, once each
//  - an absolute edit (stock count, balance set) is concurrent with another event unless its author had SEEN it (vector clock)
//  - concurrent absolutes, or an absolute concurrent with a movement, are kept side by side as a conflict; the book shows the
//    last uncontested figure until the OWNER resolves it. A resolution is itself an event; it is stale if it did not see every proposal.
//  - reversal undoes every leg of the original once; a second reversal of the same original is preserved and flagged
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { entityDue, entityStock, type Ev, type ProductData, type CustomerData } from "./types";

export const covers = (a: Ev, b: Ev) => (a.vv[b.deviceId] ?? 0) >= b.seq;
export const concurrent = (a: Ev, b: Ev) => a.id !== b.id && !covers(a, b) && !covers(b, a);
const lc = (e: Ev) => { let s = 0; for (const k in e.vv) s += e.vv[k]; return s; };
/** Linear extension of causality: if A was seen by B then A sorts first. Ties broken by id, so every phone sorts alike. */
export const byOrder = (a: Ev, b: Ev) => lc(a) - lc(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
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

export type EvStatus = "applied" | "reversed" | "reversal" | "disputed" | "waiting" | "duplicate_reversal" | "info";
export type Effect = { entity: string; before: number; after: number };
export type EntityState = { value: number; disputed: boolean; conflictIds: string[] };

export type Projection = {
  events: Ev[]; // total order
  byId: Map<string, Ev>;
  products: Map<string, ProductData & { savedBy: string }>;
  customers: Map<string, CustomerData & { savedBy: string }>;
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
  const events = [...byId.values()].sort(byOrder);

  const products = new Map<string, ProductData & { savedBy: string }>();
  const customers = new Map<string, CustomerData & { savedBy: string }>();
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
      products.set(x.productId, { ...x, isNew: prev?.isNew ?? x.isNew, openingBase: prev?.openingBase ?? x.openingBase, costPaise: x.costPaise ?? prev?.costPaise, savedBy: who(e) });
    } else if (x.k === "CUSTOMER_SAVED") {
      const prev = customers.get(x.customerId);
      customers.set(x.customerId, { ...x, isNew: prev?.isNew ?? x.isNew, openingDuePaise: prev?.openingDuePaise ?? x.openingDuePaise, savedBy: who(e) });
    } else if (x.k === "BARCODE_SET") {
      if (!x.off) barcodes.set(x.code, x.productId);
      else if (barcodes.get(x.code) === x.productId || !barcodes.has(x.code)) barcodes.set(x.code, null); // taking a code off one item never takes it off another
    }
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
      for (const { entity, d } of deltasOf(e)) push(entity, { t: "delta", ev: e, d });
      if (!status.has(e.id)) status.set(e.id, "applied");
    }
  }

  const stock = new Map<string, EntityState>();
  const due = new Map<string, EntityState>();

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
  return { events, byId, products, customers, barcodes, stock, due, conflicts, status, effects, reversedBy };
}

function walk(entity: string, list: Contrib[], byId: Map<string, Ev>, status: Map<string, EvStatus>, effects: Map<string, Effect[]>, conflicts: Conflict[]): EntityState {
  const order = (a: Contrib, b: Contrib) => byOrder(a.ev, b.ev);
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

  const openIds = conflicts.filter((x) => x.entity === entity && x.open).map((x) => x.id);
  void byId;
  return { value, disputed: openIds.length > 0, conflictIds: openIds.length ? openIds : ids };
}

// ---------- reporting (owner overview) ----------

export type Summary = {
  salesPaise: number; cashSalesPaise: number; newCreditPaise: number; collectedPaise: number; paymentsPaise: number; cashInPaise: number;
  saleCount: number; paymentCount: number; outstandingPaise: number; advancePaise: number; lowStock: string[]; openConflicts: number;
};

/** All from effective events only. A repayment is never counted as revenue. */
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
  return JSON.stringify({ st, du, cf, ev: p.events.map((e) => e.id) });
}
