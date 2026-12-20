"use client";
// Phone-side shop: durable IndexedDB (own, versioned namespace; legacy jewellery data is untouched), atomic commands, sync scheduler.
import Dexie, { type Table } from "dexie";
import { create } from "zustand";
import { DeviceCore, type Ident } from "./device";
import { parseEv } from "./schema";
import { syncOnce, TransportError, type Ack, type Local, type PullPage, type Transport } from "./syncer";
import type { Delivery, Ev, EventData, Role } from "./types";
import type { Projection } from "./project";

export type Creds = { token: string; shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string };
type Row = { n?: number; id: string; deviceId: string; seq: number; delivery: Delivery; cursor?: number; why?: string; ev: Ev };

class RetailDb extends Dexie {
  events!: Table<Row, number>;
  meta!: Table<{ key: string; value: unknown }, string>;
  constructor() {
    super("tarazu-retail-v1");
    // Later versions add .upgrade() steps; pending (delivery = local) rows must survive every migration.
    this.version(1).stores({ events: "++n,&id,deviceId,delivery,[deviceId+seq]", meta: "key" });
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
};
export const useShop = create<Shop>(() => ({
  phase: "boot", creds: null, rev: 0, persisted: null, storage: null,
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
  await loadAll();
  chan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("tarazu-retail") : null;
  if (chan) chan.onmessage = () => { void refresh(); void reloadDeliveryStates().then(bump); };
  set({ phase: "ready", creds: c });
  bump();
  void askPersist();
  startSyncLoop();
}

async function askPersist() {
  try {
    const persisted = (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false;
    const est = await navigator.storage?.estimate?.();
    set({ persisted, storage: est ? { usage: est.usage ?? 0, quota: est.quota ?? 0 } : null });
  } catch { /* not supported */ }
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
export async function pairCreate(p: { shopName: string; ownerName: string; deviceName: string; phone?: string }) {
  db ??= new RetailDb();
  const c = await post<Creds>("/api/shop/create", p);
  await db.meta.put({ key: "creds", value: c });
  await activate(c);
}
export async function pairJoin(p: { code: string; name: string; deviceName: string; phone?: string }) {
  db ??= new RetailDb();
  const c = await post<Creds>("/api/shop/join", p);
  await db.meta.put({ key: "creds", value: c });
  await activate(c);
}
/** OTP login: the 6-digit code shows on the shop computer and on the owner's phone (no SMS, no internet). */
export async function otpRequest(phone: string) { return post<{ ok: boolean; expiresAt: number; resendAfter: number; phone: string }>("/api/auth/otp-request", { phone }); }
export async function otpVerify(p: { phone: string; code: string; deviceName: string }) {
  db ??= new RetailDb();
  const c = await post<Creds>("/api/auth/otp-verify", p);
  await db.meta.put({ key: "creds", value: c });
  await activate(c);
}
export async function setMyPhone(phone: string) { return post<{ ok: boolean; phone: string }>("/api/shop/phone", { phone }, creds!.token); }
export async function myAccount() {
  const r = await fetch("/api/shop/me", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()) as { shopName: string; role: Role; memberName: string; deviceName: string; phone: string | null };
}
export type PendingOtp = { memberName: string; role: Role; phone: string; code: string; expiresAt: number };
export async function pendingOtps(): Promise<PendingOtp[]> {
  const r = await fetch("/api/shop/otps", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()).items;
}
export async function createInvite(role: Role = "helper") { return post<{ code: string; expiresAt: number; role: Role }>("/api/shop/invite", { role }, creds!.token); }
export async function revokeDevice(deviceId: string) { return post<{ ok: boolean }>("/api/shop/revoke", { deviceId }, creds!.token); }
export async function listDevices() {
  const r = await fetch("/api/shop/devices", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()).devices as { id: string; name: string; member: string; role: Role; revoked: boolean; lastSeq: number; lastSyncAt: number | null; createdAt: number }[];
}

// ---------- commands: the only way to write ----------
export class SaveError extends Error { constructor(public code: "storage_full" | "not_ready" | "failed", msg?: string) { super(msg ?? code); } }

/** Atomically stamps, stores and queues one event. Resolves only after the IndexedDB commit; a multi-leg sale is ONE event. */
export async function command(data: EventData, opts: { reason?: string; opId?: string } = {}): Promise<Ev> {
  if (!db || !core) throw new SaveError("not_ready");
  return withLock("tarazu-write", async () => {
    await refresh();
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota && est.usage !== undefined && est.quota - est.usage < 2_000_000) throw new SaveError("storage_full", "phone storage is almost full");
    } catch (e) { if (e instanceof SaveError) throw e; }
    const before = core!.events.size;
    const ev = core!.create(data, opts);
    if (core!.events.size === before) return ev; // same opId: already saved
    try {
      const n = await db!.events.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: "local", ev });
      lastN = Math.max(lastN, n);
      delivery.set(ev.id, { d: "local" });
    } catch (e) {
      core!.discard(ev);
      const name = (e as { name?: string })?.name;
      throw new SaveError(name === "QuotaExceededError" ? "storage_full" : "failed", String((e as Error)?.message ?? e));
    }
    chan?.postMessage("w");
    bump();
    scheduleSync(300);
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
  running = true;
  set((s) => ({ sync: { ...s.sync, state: "syncing" } }));
  try {
    await withLock("tarazu-sync", async () => {
      const r = await syncOnce(local, transport);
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
  await db?.delete(); db = null; core = null; creds = null; delivery.clear(); started = false;
  set({ phase: "unpaired", creds: null, rev: 0 });
}
export const saveErrorText = (e: unknown) => (e instanceof SaveError ? e.code : "failed");
export const roleOf = () => creds?.role ?? "helper";
void base;
