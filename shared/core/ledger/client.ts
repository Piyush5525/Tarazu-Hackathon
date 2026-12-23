"use client";
// Phone-side shop: durable IndexedDB (own, versioned namespace; legacy jewellery data is untouched), atomic commands, sync scheduler.
import Dexie, { type Table } from "dexie";
import { create } from "zustand";
import { DeviceCore, type Ident } from "./device";
import { Hub, newHubState, type HubLog, type HubReply, type HubRequest, type HubState } from "./hub";
import { allowed, parseEv } from "./schema";
import { syncOnce, TransportError, type Ack, type Local, type PullPage, type Transport } from "./syncer";
import type { Delivery, Ev, EventData, Role } from "./types";
import type { Projection } from "./project";
import { refundProblem } from "../shop/policy";

/** server = a shop computer; hub = THIS phone is the shop server (owner, no computer); peer = a helper phone that syncs straight to the owner's phone. */
export type Mode = "server" | "hub" | "peer";
export type Creds = { mode?: Mode; token: string; shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string };
type Row = { n?: number; id: string; deviceId: string; seq: number; delivery: Delivery; cursor?: number; why?: string; ev: Ev };

class RetailDb extends Dexie {
  events!: Table<Row, number>;
  meta!: Table<{ key: string; value: unknown }, string>;
  constructor() {
    super("tarazu-retail-v1");
    // Later versions add .upgrade() steps; pending (delivery = local) rows must survive every migration.
    this.version(1).stores({ events: "++n,&id,deviceId,delivery,[deviceId+seq]", meta: "key" });
    this.version(2).stores({ events: "++n,&id,deviceId,delivery,[deviceId+seq],ev.opId", meta: "key" }); // the owner's phone checks operation ids when it acts as the shop server
  }
}

export type SyncUi = {
  state: "idle" | "syncing" | "ok" | "offline" | "revoked" | "auth" | "error";
  lastOkAt: number | null; pending: number; rejected: number; detail?: string;
  /** null = never tried. Distinguishes "no internet" from "shop server unreachable". */
  serverReachable: boolean | null; online: boolean;
};

type Shop = {
  phase: "boot" | "unpaired" | "ready";
  creds: Creds | null;
  rev: number;
  sync: SyncUi;
  persisted: boolean | null;
  storage: { usage: number; quota: number } | null;
  setupError?: string;
  /** helper phones connected right now (owner's phone) */
  peers: number;
  /** abilities the owner switched off for THIS person, as the shop computer last said (helpers; [] for the owner). Only hides buttons:
   *  the shop computer enforces them. */
  denied: string[];
};
export const useShop = create<Shop>(() => ({
  phase: "boot", creds: null, rev: 0, persisted: null, storage: null, peers: 0, denied: [],
  sync: { state: "idle", lastOkAt: null, pending: 0, rejected: 0, serverReachable: null, online: true },
}));
const set = useShop.setState;

let db: RetailDb | null = null;
let core: DeviceCore | null = null;
const delivery = new Map<string, { d: Delivery; why?: string; cursor?: number }>();
let lastN = 0;
let creds: Creds | null = null;
let chan: BroadcastChannel | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let backoff = 0;

export const getCore = () => core;
export const deliveryOf = (id: string) => delivery.get(id) ?? { d: "synced" as Delivery };
export const emptyBook = (): Projection | null => core?.book ?? null;

const withLock = async <T,>(name: string, fn: () => Promise<T>): Promise<T> => {
  const L = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return L ? (L.request(name, fn) as Promise<T>) : fn();
};

async function pendingCount() {
  let p = 0, r = 0;
  for (const v of delivery.values()) { if (v.d === "local") p++; else if (v.d === "rejected" || v.d === "quarantined") r++; }
  set((s) => ({ sync: { ...s.sync, pending: p, rejected: r } }));
}

function bump() { set((s) => ({ rev: s.rev + 1 })); void pendingCount(); }

/** Load rows newer than what we have in memory (other tabs write too). */
async function refresh() {
  if (!db || !core) return;
  const rows = await db.events.where("n").above(lastN).toArray();
  if (!rows.length) return;
  for (const r of rows) { lastN = Math.max(lastN, r.n!); delivery.set(r.id, { d: r.delivery, why: r.why, cursor: r.cursor }); }
  core.ingest(rows.map((r) => r.ev));
  bump();
}
async function reloadDeliveryStates() {
  if (!db) return;
  const rows = await db.events.toArray();
  for (const r of rows) delivery.set(r.id, { d: r.delivery, why: r.why, cursor: r.cursor });
}

async function loadAll() {
  const rows = await db!.events.toArray();
  const ident: Ident = { deviceId: creds!.deviceId, deviceName: creds!.deviceName, actorId: creds!.memberId, actorName: creds!.memberName, role: creds!.role };
  core = new DeviceCore(ident);
  delivery.clear(); lastN = 0;
  for (const r of rows) { delivery.set(r.id, { d: r.delivery, why: r.why, cursor: r.cursor }); lastN = Math.max(lastN, r.n!); }
  core.ingest(rows.map((r) => r.ev));
}

export async function boot() {
  if (typeof indexedDB === "undefined") { set({ phase: "unpaired", setupError: "This browser cannot store data offline." }); return; }
  if (db) return;
  db = new RetailDb();
  const c = (await db.meta.get("creds"))?.value as Creds | undefined;
  if (!c) { set({ phase: "unpaired" }); return; }
  await activate(c);
}

async function activate(c: Creds) {
  creds = c;
  hub = null;
  if (c.mode === "hub") { const st = (await db!.meta.get("hub"))?.value as HubState | undefined; if (!st) throw new Error("the shop record on this phone is missing"); hub = new Hub(st, dexLog(), saveHub); }
  // Entry kinds added later (CUSTOMER_EDIT, 2026-12) were skipped by an older app, which still moved its cursor past them. Read the shop
  // record once more from the start after this upgrade: entries already here are skipped by id, so nothing is doubled.
  if (c.mode !== "hub" && (((await db!.meta.get("pullVersion"))?.value as number | undefined) ?? 1) < PULL_VERSION) {
    await db!.meta.put({ key: "cursor", value: 0 }); await db!.meta.put({ key: "pullVersion", value: PULL_VERSION });
  }
  const dn = (await db!.meta.get("denied"))?.value; if (Array.isArray(dn)) set({ denied: dn as string[] });
  await loadAll();
  chan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("tarazu-retail") : null;
  if (chan) chan.onmessage = () => { void refresh(); void reloadDeliveryStates().then(bump); };
  set({ phase: "ready", creds: c });
  bump();
  void askPersist();
  startSyncLoop();
}

const PULL_VERSION = 2;

async function askPersist() {
  try {
    const persisted = (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false;
    const est = await navigator.storage?.estimate?.();
    set({ persisted, storage: est ? { usage: est.usage ?? 0, quota: est.quota ?? 0 } : null });
  } catch { /* not supported */ }
}

// ---------- no computer: the owner's phone is the shop server, a helper's phone syncs straight to it ----------
/** What the app needs from a phone-to-phone link (implemented by frontend/src/lib/p2p.ts PeerLink). */
export interface LinkLike {
  state: string;
  request(body: HubRequest, timeoutMs?: number): Promise<HubReply>;
  poke(): void; close(): void;
  onRequest?: (req: HubRequest) => Promise<HubReply>;
  onPoke?: () => void;
  onState?: (s: "connecting" | "open" | "closed") => void;
}
let hub: Hub | null = null;
let peerLink: LinkLike | null = null;
const helperLinks = new Set<LinkLike>();
export const modeOf = (): Mode => creds?.mode ?? "server";

const dexLog = (): HubLog => ({
  find: async (id) => { const r = await db!.events.where("id").equals(id).first(); return r ? { cursor: r.n!, ev: r.ev } : undefined; },
  hasOp: async (op) => (await db!.events.where("ev.opId").equals(op).count()) > 0,
  append: async (ev) => db!.events.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: "synced", ev }),
  range: async (after, limit) => (await db!.events.where("n").above(after).limit(limit).toArray()).map((r) => ({ cursor: r.n!, ev: r.ev })),
  latest: async () => (await db!.events.orderBy("n").last())?.n ?? 0,
});
const saveHub = async (st: HubState) => { await db!.meta.put({ key: "hub", value: JSON.parse(JSON.stringify(st)) }); };

function setLinks() {
  const open = [...helperLinks].some((l) => l.state === "open") || (!!peerLink && peerLink.state === "open");
  set((s) => ({ sync: { ...s.sync, serverReachable: open ? true : s.sync.serverReachable === null ? null : false, state: open && s.sync.state !== "syncing" ? (s.sync.state === "offline" ? "ok" : s.sync.state) : s.sync.state }, peers: [...helperLinks].filter((l) => l.state === "open").length }));
}

/** Owner side: answer a helper phone on a freshly opened link. */
export function serveHelper(link: LinkLike) {
  if (!hub) throw new Error("this phone is not the main phone");
  helperLinks.add(link);
  link.onRequest = async (req) => {
    const reply = await withLock("tarazu-write", () => hub!.handle(req));
    if (req.op === "push") { await refresh(); chan?.postMessage("p"); bump(); for (const l of helperLinks) if (l !== link) l.poke(); }
    return reply;
  };
  link.onState = () => { if (link.state === "closed") helperLinks.delete(link); setLinks(); };
  setLinks();
}
/** Helper side: use this link as the shop connection from now on, and sync right away. */
export function attachOwnerLink(link: LinkLike) {
  if (peerLink && peerLink !== link) peerLink.close();
  peerLink = link;
  link.onPoke = () => syncSoon();
  link.onState = () => { setLinks(); if (link.state === "open") syncSoon(); };
  setLinks();
  if (link.state === "open") syncSoon();
}
export const hasOwnerLink = () => !!peerLink && peerLink.state === "open";

export async function pairCreateLocal(p: { shopName: string; ownerName: string; deviceName: string }) {
  db ??= new RetailDb();
  const { state, owner } = newHubState(p);
  const c: Creds = { ...owner, mode: "hub" };
  await db.meta.put({ key: "hub", value: JSON.parse(JSON.stringify(state)) });
  await db.meta.put({ key: "creds", value: c });
  await activate(c);
}
/** Helper side: join through a link to the owner's phone with the single-use code from the owner's connect code. */
export async function pairJoinPeer(link: LinkLike, p: { code: string; name: string; deviceName: string }) {
  db ??= new RetailDb();
  const reply = await link.request({ op: "join", code: p.code, name: p.name, deviceName: p.deviceName });
  if (reply.status !== 200) { const b = reply.body as { error?: string; message?: string }; throw Object.assign(new Error(b.message || b.error || String(reply.status)), { code: b.error, status: reply.status }); }
  const c: Creds = { ...(reply.body as Creds), mode: "peer" };
  await db.meta.put({ key: "creds", value: c });
  await activate(c);
  attachOwnerLink(link);
}
async function peerRpc<T>(req: HubRequest): Promise<T> {
  if (!peerLink || peerLink.state !== "open") throw new TransportError("network");
  let r: HubReply;
  try { r = await peerLink.request(req); } catch { throw new TransportError("network"); }
  if (r.status !== 200) throw new TransportError("http", r.status, (r.body as { error?: string })?.error ?? "");
  return r.body as T;
}
const peerTransport: Transport = {
  push: (events) => peerRpc<{ acks: Ack[] }>({ op: "push", token: creds!.token, events }),
  pull: async (after, limit) => { const p = await peerRpc<PullPage & { me?: unknown }>({ op: "pull", token: creds!.token, after, limit }); await noteDenied(p.me); return p; },
};
/** what the owner switched off for this person, as the shop computer or the owner's hub phone reports it on every pull; kept for restarts */
async function noteDenied(me: unknown) {
  const dn = (me as { denied?: unknown } | null)?.denied;
  if (Array.isArray(dn) && dn.every((x) => typeof x === "string") && JSON.stringify(dn) !== JSON.stringify(useShop.getState().denied)) { set({ denied: dn as string[] }); await db?.meta.put({ key: "denied", value: dn }); }
}

// ---------- pairing ----------
async function post<T>(url: string, body: unknown, token?: string): Promise<T> {
  let r: Response;
  try { r = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) }); }
  catch { throw new Error("unreachable"); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.message || j.error || String(r.status)), { code: j.error as string, status: r.status, left: typeof j.left === "number" ? j.left : undefined });
  return j as T;
}
export async function pairCreate(p: { shopName: string; ownerName: string; deviceName: string; login?: string; password?: string }) {
  db ??= new RetailDb();
  const c = await post<Creds>("/api/shop/create", p);
  await db.meta.put({ key: "creds", value: c });
  await activate(c);
}
/** Email-or-phone + password login, for a person who already belongs to a shop (needs the shop computer once). */
export async function passwordLogin(p: { login: string; password: string; deviceName: string }) {
  db ??= new RetailDb();
  const c = await post<Creds>("/api/auth/login", p);
  await db.meta.put({ key: "creds", value: c });
  await activate(c);
}
export async function requestPasswordReset(login: string) { return post<{ ok: boolean; resendAfter: number; email: string }>("/api/auth/reset-request", { login }); }
export async function confirmPasswordReset(p: { login: string; code: string; password: string }) { return post<{ ok: boolean }>("/api/auth/reset-confirm", p); }
export async function setMyCredentials(login: string, password: string) { return post<{ ok: boolean; login: string }>("/api/shop/credentials", { login, password }, creds!.token); }
export async function myAccount() {
  const r = await fetch("/api/shop/me", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as { shopName: string; role: Role; memberName: string; deviceName: string; login: string | null };
}
export async function createInvite(role: Role = "helper") { if (hub) return hub.createInvite(role); throw new Error("codes are only for the no-computer mode"); }
export async function addHelper(p: { name: string; login: string; password: string }) { return post<{ ok: boolean; memberId: string; name: string; login: string }>("/api/shop/helper", p, creds!.token); }
export async function revokeDevice(deviceId: string) { if (hub) { await hub.revoke(deviceId); return { ok: true }; } return post<{ ok: boolean }>("/api/shop/revoke", { deviceId }, creds!.token); }
export type MemberRow = { id: string; name: string; role: Role; revoked: boolean; denied: string[]; granted: string[] };
/** Owner only: the people of this shop and which abilities are switched off for each helper (the shop computer, or this phone when it is the hub). */
export async function listMembers(): Promise<MemberRow[]> {
  if (hub) return hub.members();
  const r = await fetch("/api/v1/members", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()).members as MemberRow[];
}
/** Owner only: store a helper's switched-off abilities. The shop computer (or hub) refuses anyone but the owner and refuses to restrict the
 *  owner; it enforces the new list on every entry from then on. The helper's phone learns it at its next sync (pull().me.denied). */
export async function setMemberPermissions(memberId: string, denied: string[], granted: string[]) {
  if (hub) { await hub.setPermissions(memberId, denied, granted); return; }
  await post("/api/v1/members/permissions", { memberId, denied, granted }, creds!.token);
}
export async function listDevices() {
  if (hub) return hub.devices();
  const r = await fetch("/api/shop/devices", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()).devices as { id: string; name: string; member: string; role: Role; revoked: boolean; lastSeq: number; lastSyncAt: number | null; createdAt: number }[];
}

// ---------- commands: the only way to write ----------
export class SaveError extends Error { constructor(public code: "storage_full" | "not_ready" | "permission_denied" | "failed", msg?: string) { super(msg ?? code); } }

/** Atomically stamps, stores and queues one event. Resolves only after the IndexedDB commit; a multi-leg sale is ONE event. */
export async function command(data: EventData, opts: { reason?: string; opId?: string; at?: number } = {}): Promise<Ev> {
  if (!db || !core) throw new SaveError("not_ready");
  return withLock("tarazu-write", async () => {
    await refresh();
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota && est.usage !== undefined && est.quota - est.usage < 2_000_000) throw new SaveError("storage_full", "phone storage is almost full");
    } catch (e) { if (e instanceof SaveError) throw e; }
    const before = core!.events.size;
    // once this phone knows the owner switched customer management off for this helper, a new customer or a customer edit is not even
    // recorded here (the shop computer would refuse it): the same rule the server uses, whichever screen asked. A repeat of an operation
    // that is already saved is still answered as saved. Read from the phone's store, so a second open tab is held to it too.
    if (creds!.role === "helper" && (data.k === "CUSTOMER_SAVED" || data.k === "CUSTOMER_EDIT")) {
      const dn = (await db!.meta.get("denied"))?.value, known = Array.isArray(dn) ? (dn as string[]) : useShop.getState().denied;
      const why = allowed("helper", { data } as Ev, known);
      if (why && !(opts.opId && [...core!.events.values()].some((e) => e.opId === opts.opId))) throw new SaveError("permission_denied", why);
    }
    // the shop's refund rule applies on this phone too, not only at the server: a helper cannot even record a cash refund the owner has not allowed
    if (data.k === "REVERSAL" && creds!.role === "helper") {
      const probe = { data, actorRole: "helper", vv: { ...core!.known, [core!.ident.deviceId]: core!.seq + 1 } } as unknown as Ev;
      const bad = refundProblem(probe, (id) => core!.events.get(id), core!.events.values());
      if (bad) throw new SaveError("failed", bad);
    }
    const ev = core!.create(data, opts);
    if (core!.events.size === before) return ev; // same opId: already saved
    try {
      const d: Delivery = hub ? "synced" : "local"; // the owner's phone IS the shop record: nothing to send
      const n = await db!.events.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: d, ev });
      lastN = Math.max(lastN, n);
      delivery.set(ev.id, { d });
    } catch (e) {
      core!.discard(ev);
      const name = (e as { name?: string })?.name;
      throw new SaveError(name === "QuotaExceededError" ? "storage_full" : "failed", String((e as Error)?.message ?? e));
    }
    chan?.postMessage("w");
    bump();
    scheduleSync(300);
    for (const l of helperLinks) l.poke();
    return ev;
  });
}

// ---------- sync ----------
const base = () => (typeof location !== "undefined" ? "" : "");
async function http<T>(url: string, init?: RequestInit): Promise<T> {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 10_000);
  let r: Response;
  try { r = await fetch(base() + url, { ...init, signal: ctl.signal, cache: "no-store", headers: { ...(init?.headers ?? {}), authorization: `Bearer ${creds!.token}`, "content-type": "application/json" } }); }
  catch { throw new TransportError("network"); } finally { clearTimeout(t); }
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new TransportError("http", r.status, j.error ?? ""); }
  return r.json();
}
const transport: Transport = {
  push: (events) => http<{ acks: Ack[] }>("/api/sync/push", { method: "POST", body: JSON.stringify({ events }) }),
  pull: async (after, limit) => {
    const p = await http<PullPage & { me: unknown }>(`/api/sync/pull?after=${after}&limit=${limit}`);
    await noteDenied(p.me);
    return p;
  },
};
const local: Local = {
  async outbox(limit) {
    const out: Ev[] = [];
    for (const [id, v] of delivery) if (v.d === "local") { const e = core!.events.get(id); if (e && e.deviceId === creds!.deviceId) out.push(e); }
    return out.sort((a, b) => a.seq - b.seq).slice(0, limit);
  },
  async markAcks(acks) {
    await db!.transaction("rw", db!.events, async () => {
      for (const a of acks) {
        const d: Delivery | null = a.status === "accepted" || a.status === "duplicate" ? "synced" : a.status === "rejected" ? "rejected" : a.status === "quarantined" ? "quarantined" : null;
        if (!d) continue;
        const why = "reason" in a ? a.reason : undefined, cursor = "cursor" in a ? a.cursor : undefined;
        await db!.events.where("id").equals(a.id).modify({ delivery: d, why, cursor });
        delivery.set(a.id, { d, why, cursor });
      }
    });
    chan?.postMessage("d");
    bump();
  },
  async applyPage(items, next) {
    let fresh = 0;
    await db!.transaction("rw", db!.events, db!.meta, async () => {
      for (const { cursor, ev } of items) {
        const have = await db!.events.where("id").equals(ev.id).first();
        if (have) { if (have.delivery === "local" && ev.deviceId === creds!.deviceId) await db!.events.update(have.n!, { delivery: "synced", cursor }); continue; }
        const p = parseEv(ev);
        if (!p.ok) continue; // a malformed entry from the server is never trusted into the book
        await db!.events.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: "synced", cursor, ev });
        fresh++;
      }
      await db!.meta.put({ key: "cursor", value: next });
    });
    await refresh();
    await reloadDeliveryStates();
    if (fresh) chan?.postMessage("p");
    return fresh;
  },
  async cursor() { return ((await db!.meta.get("cursor"))?.value as number | undefined) ?? 0; },
};

let running = false;
export async function syncNow(): Promise<void> {
  if (!db || !core || !creds || running) return;
  if (hub) { setLinks(); return; } // the owner's phone is the server; helpers come to it
  running = true;
  set((s) => ({ sync: { ...s.sync, state: "syncing" } }));
  try {
    await withLock("tarazu-sync", async () => {
      const r = await syncOnce(local, creds!.mode === "peer" ? peerTransport : transport);
      const reach = r.state === "ok" ? true : r.state === "offline" ? false : true;
      set((s) => ({
        sync: { ...s.sync, state: r.state === "ok" ? "ok" : r.state, serverReachable: reach, lastOkAt: r.state === "ok" ? Date.now() : s.sync.lastOkAt, detail: r.detail, online: typeof navigator === "undefined" ? true : navigator.onLine },
      }));
      backoff = r.state === "ok" ? 0 : Math.min(60_000, (backoff || 2000) * 2);
      if (r.state === "ok" || r.state === "offline") { await persistLastOk(r.state === "ok"); }
    });
  } finally { running = false; await pendingCount(); }
}
async function persistLastOk(ok: boolean) { if (ok) await db?.meta.put({ key: "lastOk", value: Date.now() }); }

function scheduleSync(ms: number) {
  if (timer) clearTimeout(timer);
  timer = setTimeout(async () => { await syncNow(); scheduleSync(backoff ? backoff + Math.random() * 1500 : 15_000 + Math.random() * 3000); }, ms);
}
let started = false;
function startSyncLoop() {
  if (started || typeof window === "undefined") return;
  started = true;
  void db!.meta.get("lastOk").then((v) => v && set((s) => ({ sync: { ...s.sync, lastOkAt: v.value as number } })));
  scheduleSync(500);
  const poke = () => { backoff = 0; scheduleSync(200); };
  window.addEventListener("online", poke);
  window.addEventListener("offline", () => set((s) => ({ sync: { ...s.sync, online: false } })));
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") poke(); });
  window.addEventListener("focus", poke);
}
export const syncSoon = () => { backoff = 0; scheduleSync(100); };

// ---------- backup / restore ----------
export async function exportBackup(): Promise<string> {
  const rows = await db!.events.toArray();
  return JSON.stringify({ format: "tarazu-backup-1", exportedAt: Date.now(), shopId: creds!.shopId, shopName: creds!.shopName, deviceId: creds!.deviceId, events: rows.map((r) => ({ ev: r.ev, delivery: r.delivery })) });
}
/** Validates every entry; skips what is already here (by id and by operation id). Entries from another phone's identity are not re-sent. */
export async function restoreBackup(text: string): Promise<{ added: number; duplicates: number; invalid: number; foreign: number }> {
  let j: { format?: string; shopId?: string; events?: { ev: unknown; delivery?: Delivery }[] };
  try { j = JSON.parse(text); } catch { throw new Error("not a Tarazu backup file"); }
  if (j.format !== "tarazu-backup-1" || !Array.isArray(j.events)) throw new Error("not a Tarazu backup file");
  if (j.shopId !== creds!.shopId) throw new Error("this backup belongs to a different shop");
  const out = { added: 0, duplicates: 0, invalid: 0, foreign: 0 };
  await withLock("tarazu-write", async () => {
    await refresh();
    const ops = new Set([...core!.events.values()].map((e) => e.opId));
    for (const item of j.events!) {
      const p = parseEv(item.ev);
      if (!p.ok) { out.invalid++; continue; }
      if (core!.events.has(p.ev.id) || ops.has(p.ev.opId)) { out.duplicates++; continue; }
      if (p.ev.deviceId !== creds!.deviceId) { out.foreign++; continue; } // other phones' entries come back through sync
      const n = await db!.events.add({ id: p.ev.id, deviceId: p.ev.deviceId, seq: p.ev.seq, delivery: "local", ev: p.ev });
      lastN = Math.max(lastN, n); out.added++;
    }
    await refresh(); await loadAll(); bump();
  });
  if (out.added) syncSoon();
  return out;
}

export async function readiness() {
  const checks: { id: string; ok: boolean; detail: string }[] = [];
  const sw = typeof navigator !== "undefined" && "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  checks.push({ id: "sw", ok: !!sw?.active, detail: sw?.active ? "app files saved on this phone" : "not installed yet (open once while connected to the shop server)" });
  let cached = 0;
  try { const names = await caches.keys(); for (const n of names) cached += (await (await caches.open(n)).keys()).length; } catch { /* no cache API */ }
  checks.push({ id: "cache", ok: cached > 20, detail: `${cached} files cached` });
  checks.push({ id: "shop", ok: !!creds, detail: creds ? `${creds.shopName} · ${creds.memberName} (${creds.role})` : "not paired" });
  checks.push({ id: "data", ok: !!core && core.events.size > 0, detail: `${core?.events.size ?? 0} entries on this phone` });
  const per = await navigator.storage?.persisted?.().catch(() => false);
  checks.push({ id: "persist", ok: !!per, detail: per ? "browser promised not to clear this data" : "browser may clear data when storage is low; install the app to home screen" });
  const est = await navigator.storage?.estimate?.().catch(() => undefined);
  const free = est?.quota ? est.quota - (est.usage ?? 0) : 0;
  checks.push({ id: "space", ok: free > 20_000_000 || !est, detail: est ? `${Math.round(free / 1_000_000)} MB free` : "unknown" });
  return checks;
}

export async function dropLocalDataAndUnpair() {
  for (const l of helperLinks) l.close(); helperLinks.clear(); peerLink?.close(); peerLink = null; hub = null;
  await db?.delete(); db = null; core = null; creds = null; delivery.clear(); started = false;
  set({ phase: "unpaired", creds: null, rev: 0 });
}
export const saveErrorText = (e: unknown) => (e instanceof SaveError ? e.code : "failed");
export const roleOf = () => creds?.role ?? "helper";
void base;
