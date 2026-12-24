"use client";
// Phone-side shop: durable IndexedDB (own, versioned namespace; legacy jewellery data is untouched), atomic commands, sync scheduler.
import { create } from "zustand";
import { DeviceCore, type Ident } from "./device";
import { getMeta, openHub, putMeta, RetailDb } from "./db";
import { newHubState, type Hub, type HubJoin, type HubReply, type HubRequest } from "./hub";
import { allowed, parseEv } from "./schema";
import { syncOnce, TransportError, type Ack, type Local, type PullPage, type Transport } from "./syncer";
import type { Delivery, Ev, EventData, Role } from "./types";
import type { Projection } from "./project";
import { refundProblem } from "../shop/policy";
import { signEvent } from "../sync/crypto";
import * as remote from "../sync/remote";
import { SEND_TAG, waiting } from "../sync/background";
import * as engine from "../backup/engine";
import { followMove, genOf, inParts, readMoved } from "../backup/moved";

/** server = a shop computer; hub = THIS phone is the shop server (owner, no computer); peer = a helper phone that syncs straight to the owner's phone. */
export type Mode = "server" | "hub" | "peer";
export type Creds = { mode?: Mode; token: string; shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string };

export type SyncUi = {
  state: "idle" | "syncing" | "ok" | "offline" | "revoked" | "auth" | "error";
  lastOkAt: number | null; pending: number; rejected: number; detail?: string;
  /** null = never tried. Distinguishes "no internet" from "shop server unreachable". */
  serverReachable: boolean | null; online: boolean;
  /** of the waiting entries, how many the relay already holds for the owner's phone. They are NOT synced until the owner's phone says so. */ atRelay: number;
};
/** The internet connection as the screens need it. */
export type RemoteUi = { status: remote.RemoteStatus; url: string; reachable: boolean | null; busy: boolean; lastOkAt: number | null; /** why the last try did not finish: "slow_down", "try_later", "box_full"... */ detail?: string;
  /** owner: phones waiting for a yes, and letters that have not left this phone */ joins: HubJoin[]; toSend: number; /** new phone: its own request */ asking?: { check: string; shopName?: string; name: string }; why?: string };

/** The locked backup as the screens need it. Never the same thing as "synced". `behind`: entries on this phone that are not in the backup yet. */
export type BackupUi = { on: boolean; busy: boolean; okAt: number | null; count: number; behind: number; bytes: number; problem?: string };
/** After a move: when the shop came to this phone, from a backup of when, and entries of the old phone that wait for the owner. */
export type MovedUi = { at: number; from: number; count: number; seen?: boolean };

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
  remote: RemoteUi | null;
  backup: BackupUi | null;
  movedHere: MovedUi | null; held: { count: number; hidden: number }; /** this phone was the main phone once; the shop is on another one now */ movedAway: { at: number; left: number } | null;
};
export const useShop = create<Shop>(() => ({
  phase: "boot", creds: null, rev: 0, persisted: null, storage: null, peers: 0, denied: [], remote: null, backup: null, movedHere: null, held: { count: 0, hidden: 0 }, movedAway: null,
  sync: { state: "idle", lastOkAt: null, pending: 0, rejected: 0, serverReachable: null, online: true, atRelay: 0 },
}));
const set = useShop.setState;

let db: RetailDb | null = null;
let core: DeviceCore | null = null;
const delivery = new Map<string, { d: Delivery; why?: string; cursor?: number; /** the relay holds it; the owner's phone has not answered */ sent?: boolean }>();
let lastN = 0;
let creds: Creds | null = null;
let chan: BroadcastChannel | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let backoff = 0;

export const getCore = () => core;
export const deliveryOf = (id: string): { d: Delivery; why?: string; cursor?: number; sent?: boolean } => delivery.get(id) ?? { d: "synced" as Delivery };
export const emptyBook = (): Projection | null => core?.book ?? null;

const withLock = async <T,>(name: string, fn: () => Promise<T>): Promise<T> => {
  const L = typeof navigator !== "undefined" ? navigator.locks : undefined;
  return L ? (L.request(name, fn) as Promise<T>) : fn();
};

async function pendingCount() {
  let p = 0, r = 0, at = 0;
  for (const v of delivery.values()) { if (v.d === "local") { p++; if (v.sent) at++; } else if (v.d === "rejected" || v.d === "quarantined") r++; }
  set((s) => ({ sync: { ...s.sync, pending: p, rejected: r, atRelay: at } }));
}

function bump() { set((s) => ({ rev: s.rev + 1 })); void pendingCount(); }

/** Load rows newer than what we have in memory (other tabs write too). */
async function refresh() {
  if (!db || !core) return;
  const rows = await db.events.where("n").above(lastN).toArray();
  if (!rows.length) return;
  for (const r of rows) { lastN = Math.max(lastN, r.n!); delivery.set(r.id, { d: r.delivery, why: r.why, cursor: r.cursor, sent: !!r.sentAt }); }
  core.ingest(rows.map((r) => r.ev));
  bump();
}
async function reloadDeliveryStates() {
  if (!db) return;
  const rows = await db.events.toArray();
  for (const r of rows) delivery.set(r.id, { d: r.delivery, why: r.why, cursor: r.cursor, sent: !!r.sentAt });
}

async function loadAll() {
  const rows = await db!.events.toArray();
  const ident: Ident = { deviceId: creds!.deviceId, deviceName: creds!.deviceName, actorId: creds!.memberId, actorName: creds!.memberName, role: creds!.role };
  core = new DeviceCore(ident);
  delivery.clear(); lastN = 0;
  for (const r of rows) { delivery.set(r.id, { d: r.delivery, why: r.why, cursor: r.cursor, sent: !!r.sentAt }); lastN = Math.max(lastN, r.n!); }
  core.ingest(rows.map((r) => r.ev));
}

export async function boot() {
  if (typeof indexedDB === "undefined") { set({ phase: "unpaired", setupError: "This browser cannot store data offline." }); return; }
  if (db) return;
  db = new RetailDb();
  const c = (await db.meta.get("creds"))?.value as Creds | undefined;
  if (!c) { set({ phase: "unpaired" }); await showRemote(); if ((await remote.remoteCfg(db))?.status === "pending") waitForOwner(); return; }
  await activate(c);
}

async function activate(c: Creds, here?: MovedUi) {
  creds = c;
  hub = c.mode === "hub" ? await openHub(db!) : null;
  // Entry kinds added later (CUSTOMER_EDIT, 2026-12) were skipped by an older app, which still moved its cursor past them. Read the shop
  // record once more from the start after this upgrade: entries already here are skipped by id, so nothing is doubled.
  if (c.mode !== "hub" && (((await db!.meta.get("pullVersion"))?.value as number | undefined) ?? 1) < PULL_VERSION) {
    await db!.meta.put({ key: "cursor", value: 0 }); await db!.meta.put({ key: "pullVersion", value: PULL_VERSION });
  }
  const dn = (await db!.meta.get("denied"))?.value; if (Array.isArray(dn)) set({ denied: dn as string[] });
  await loadAll();
  chan = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("tarazu-retail") : null;
  if (chan) chan.onmessage = () => { void refresh(); void reloadDeliveryStates().then(bump); };
  set({ phase: "ready", creds: c, ...(here ? { movedHere: here } : {}) });
  bump();
  void askPersist(); void showRemote(); void showBackup();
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

/** Work on the shop record: alone, and from what is on disk, because another open tab or the relay may have changed it since. */
const withHub = <T,>(fn: (h: Hub) => Promise<T>): Promise<T> => withLock("tarazu-write", async () => { hub = await openHub(db!); return fn(hub); });

function setLinks() {
  const open = [...helperLinks].some((l) => l.state === "open") || (!!peerLink && peerLink.state === "open");
  set((s) => ({ sync: { ...s.sync, serverReachable: open ? true : s.sync.serverReachable === null ? null : false, state: open && s.sync.state !== "syncing" ? (s.sync.state === "offline" ? "ok" : s.sync.state) : s.sync.state }, peers: [...helperLinks].filter((l) => l.state === "open").length }));
}

/** Owner side: answer a helper phone on a freshly opened link. */
export function serveHelper(link: LinkLike) {
  if (!hub) throw new Error("this phone is not the main phone");
  helperLinks.add(link);
  link.onRequest = async (req) => {
    const reply = await withHub((h) => h.handle(req));
    if (req.op === "key" && reply.status === 200) remoteSoon();
    if (req.op === "push") { await refresh(); chan?.postMessage("p"); bump(); for (const l of helperLinks) if (l !== link) l.poke(); remoteSoon(OWNER_WAIT); }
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
  await putMeta(db, "hub", state);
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
type PeerPage = PullPage & { me?: { gen?: number; base?: number; head?: number } };
/** Links on which the other phone has shown that it is the shop's main phone now, and not one that was replaced. */
const sure = new WeakSet<LinkLike>();
/** After the shop moved to a new phone: count anew from the backup, send my later entries again, and give back what only I still have. */
async function meetOwner(me: PeerPage["me"]): Promise<boolean> {
  const known = await genOf(db!), said = me?.gen ?? 1; if (said < known) throw new TransportError("http", 409, "old_phone");
  const mv = readMoved(me), moved = !!mv && await withLock("tarazu-write", () => db!.transaction("rw", db!.events, db!.meta, db!.mailOut, () => followMove(db!, creds!.deviceId, mv)));
  for (;;) {
    const back = (await getMeta<Ev[]>(db!, "giveBack")) ?? []; if (!back.length) break;
    const part = inParts(back)[0]; await peerRpc({ op: "return", token: creds!.token, events: part });
    const gone = new Set(part.map((e) => e.id)); await withLock("tarazu-write", async () => putMeta(db!, "giveBack", ((await getMeta<Ev[]>(db!, "giveBack")) ?? []).filter((e) => !gone.has(e.id))));
  }
  if (peerLink) sure.add(peerLink); if (moved) { await reloadDeliveryStates(); bump(); } return moved;
}
const peerTransport: Transport = {
  push: async (events) => {
    if (peerLink && !sure.has(peerLink)) {
      const p = await peerRpc<PeerPage>({ op: "pull", token: creds!.token, after: 0, limit: 1 });
      if (await meetOwner(p.me)) events = await local.outbox(events.length || 100); // earlier entries have to go again first
    }
    return peerRpc<{ acks: Ack[] }>({ op: "push", token: creds!.token, events });
  },
  pull: async (after, limit) => {
    let p = await peerRpc<PeerPage>({ op: "pull", token: creds!.token, after, limit });
    if (await meetOwner(p.me)) p = await peerRpc<PeerPage>({ op: "pull", token: creds!.token, after: await local.cursor(), limit });
    await noteDenied(p.me); void noteRelay(p.me); return p;
  },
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
export async function createInvite(role: Role = "helper") { if (hub) return withHub((h) => h.createInvite(role)); throw new Error("codes are only for the no-computer mode"); }
export async function addHelper(p: { name: string; login: string; password: string }) { return post<{ ok: boolean; memberId: string; name: string; login: string }>("/api/shop/helper", p, creds!.token); }
export async function revokeDevice(deviceId: string) { if (hub) { await withHub((h) => h.revoke(deviceId)); remoteSoon(); backupSoon(); return { ok: true }; } return post<{ ok: boolean }>("/api/shop/revoke", { deviceId }, creds!.token); }
/** Owner's phone: let a removed phone back in; it keeps its history and can send what it could not send. */
export async function restoreDevice(deviceId: string) { await withHub((h) => h.restore(deviceId)); remoteSoon(); backupSoon(); }
export type MemberRow = { id: string; name: string; role: Role; revoked: boolean; denied: string[]; granted: string[] };
/** Owner only: the people of this shop and which abilities are switched off for each helper (the shop computer, or this phone when it is the hub). */
export async function listMembers(): Promise<MemberRow[]> {
  if (hub) return withHub(async (h) => h.members());
  const r = await fetch("/api/v1/members", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()).members as MemberRow[];
}
/** Owner only: store a helper's switched-off abilities. The shop computer (or hub) refuses anyone but the owner and refuses to restrict the
 *  owner; it enforces the new list on every entry from then on. The helper's phone learns it at its next sync (pull().me.denied). */
export async function setMemberPermissions(memberId: string, denied: string[], granted: string[]) {
  if (hub) { await withHub((h) => h.setPermissions(memberId, denied, granted)); remoteSoon(); backupSoon(); return; }
  await post("/api/v1/members/permissions", { memberId, denied, granted }, creds!.token);
}
export async function listDevices() {
  if (hub) return withHub(async (h) => h.devices());
  const r = await fetch("/api/shop/devices", { headers: { authorization: `Bearer ${creds!.token}` }, cache: "no-store" });
  if (!r.ok) throw new Error(String(r.status));
  return (await r.json()).devices as { id: string; name: string; member: string; role: Role; revoked: boolean; lastSeq: number; lastSyncAt: number | null; createdAt: number; /** can be reached over the internet */ remote?: boolean }[];
}

// ---------- commands: the only way to write ----------
export class SaveError extends Error { constructor(public code: "storage_full" | "not_ready" | "permission_denied" | "moved" | "failed", msg?: string) { super(msg ?? code); } }

/** Atomically stamps, stores and queues one event. Resolves only after the IndexedDB commit; a multi-leg sale is ONE event. */
export async function command(data: EventData, opts: { reason?: string; opId?: string; at?: number } = {}): Promise<Ev> {
  if (!db || !core) throw new SaveError("not_ready");
  return withLock("tarazu-write", async () => {
    await refresh();
    try {
      const est = await navigator.storage?.estimate?.();
      if (est?.quota && est.usage !== undefined && est.quota - est.usage < 2_000_000) throw new SaveError("storage_full", "phone storage is almost full");
    } catch (e) { if (e instanceof SaveError) throw e; }
    if (hub && (await getMeta<{ movedAway?: unknown }>(db!, "hub"))?.movedAway) throw new SaveError("moved", "the shop is on another phone now");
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
    let ev = core!.create(data, opts);
    if (core!.events.size === before) return ev; // same opId: already saved
    // a phone with a key signs every entry, so nobody on the way (the relay, another phone) can write in this person's name. The owner's too: if the
    // shop moves to a new phone, helpers give back entries that were not in the backup, and the signature shows they are genuine
    { const rc = await remote.remoteCfg(db!); if (rc && (hub || rc.status !== "off")) { ev = signEvent(ev, rc.id.seed); core!.events.set(ev.id, ev); } }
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
    remoteSoon(hub ? OWNER_WAIT : HELPER_WAIT);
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
    // from the disk, not from memory: another tab may have signed or added entries
    const rows = await db!.events.where("delivery").equals("local").filter((r) => r.deviceId === creds!.deviceId).toArray();
    return rows.map((r) => r.ev).sort((a, b) => a.seq - b.seq).slice(0, limit);
  },
  async markAcks(acks) {
    await db!.transaction("rw", db!.events, async () => {
      for (const a of acks) {
        const d: Delivery | null = a.status === "accepted" || a.status === "duplicate" ? "synced" : a.status === "rejected" ? "rejected" : a.status === "quarantined" ? "quarantined" : null;
        if (!d) continue;
        const why = "reason" in a ? a.reason : undefined, cursor = "cursor" in a ? a.cursor : undefined;
        await db!.events.where("id").equals(a.id).modify({ delivery: d, why, cursor, mail: undefined, sentAt: undefined });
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
        if (have) { if (have.delivery === "local" && ev.deviceId === creds!.deviceId) await db!.events.update(have.n!, { delivery: "synced", cursor }); else if (ev.deviceId !== creds!.deviceId && have.cursor !== cursor) await db!.events.update(have.n!, { cursor }); continue; }
        const p = parseEv(ev);
        if (!p.ok) continue; // a malformed entry from the server is never trusted into the book
        await db!.events.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: "synced", cursor, ev });
        fresh++;
      }
      await db!.meta.put({ key: "cursor", value: Math.max(next, await getMeta<number>(db!, "cursor") ?? 0) }); // the relay may have brought us further already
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
  if (hub) { setLinks(); await remoteIfDue(); await backupIfDue(); return; } // the owner's phone is the server; helpers come to it, or write to it through the relay
  // no direct link right now: the internet connection does the work, and says how it went
  if (creds.mode === "peer" && useShop.getState().remote && (!peerLink || peerLink.state !== "open")) { await remoteIfDue(); return; }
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
  await remoteIfDue();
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
  const poke = () => { backoff = 0; remoteSoon(500); scheduleSync(200); };
  window.addEventListener("online", poke);
  window.addEventListener("offline", () => set((s) => ({ sync: { ...s.sync, online: false } })));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") return poke();
    void sendLater().catch(() => {}); // not allowed or not supported: the next opening sends it
    // leaving the app: a good moment to bring the backup up to date. If it is cut off, the last good one stays and the next goes on from there.
    if (hub && Date.now() - (useShop.getState().backup?.okAt ?? 0) > 120_000) void backupIfDue(true);
  });
  window.addEventListener("focus", poke);
}
export const syncSoon = () => { backoff = 0; remoteDue = 0; scheduleSync(100); };

// ---------- the internet connection (shared/core/sync/remote.ts): sealed letters through a relay, for phones that are never online together ----------
// How long a change may wait for company before it is sent, and how often to look when nothing happens. Together these decide the relay's cost:
// docs/SCALABILITY_AND_COST_REPORT.md. While the app is not on the screen it only sends what is waiting; closed, it does nothing.
const HELPER_WAIT = 3_000, OWNER_WAIT = 10_000, LOOK = [20_000, 30_000, 60_000, 120_000, 300_000];
let remoteDue = 0, /** the relay asked for quiet, or a limit is used up: nothing but a person's "Sync now" goes before this */ hold = 0, wanted = Infinity, quiet = 0, fails = 0, remoteTimer: ReturnType<typeof setTimeout> | null = null, remoteBusy = false;
// settings that belong to the person, not the shop. On a new phone they fill only what was not chosen there yet
const PREFS = ["tarazu-lang", "tarazu-digits", "tarazu-autoread", "tarazu-barcode-right"];
const prefs = {
  get: () => { const o: Record<string, string> = {}; try { for (const k of PREFS) { const v = localStorage.getItem(k); if (v !== null && v.length < 20_000) o[k] = v; } } catch { /* storage blocked */ } return o; },
  put: (p: Record<string, string>) => { try { for (const k of PREFS) if (typeof p[k] === "string" && localStorage.getItem(k) === null) localStorage.setItem(k, p[k]); } catch { /* storage blocked */ } },
};
const remoteCtx = (): remote.RemoteCtx => ({ db: db!, lock: (fn) => withLock("tarazu-write", fn), prefs });
/** The app is being left with something unsent: ask the browser to wake the service worker when there is internet (Chrome only; see sync/background.ts). */
async function sendLater() {
  if (!db || !("serviceWorker" in navigator) || !(await waiting(db))) return;
  const reg = await navigator.serviceWorker.getRegistration() as (ServiceWorkerRegistration & { sync?: { register(tag: string): Promise<void> } }) | undefined;
  await reg?.sync?.register(SEND_TAG);
}

async function showRemote(p: Partial<RemoteUi> = {}) {
  if (!db) return;
  const c = await remote.remoteCfg(db); if (!c) { set({ remote: null }); return; }
  const st = c.role === "owner" ? await getMeta<{ joins?: HubJoin[] }>(db, "hub") : undefined, toSend = await db.mailOut.where("state").equals("new").count();
  set((s) => ({ remote: { reachable: null, busy: false, ...s.remote, detail: undefined, ...p, status: c.status, url: c.url, lastOkAt: c.lastOkAt ?? null, joins: st?.joins ?? [], toSend, why: c.why, asking: c.join ? { check: c.join.check, shopName: c.join.shopName, name: c.join.name } : undefined } }));
}
/** Look again after `wait` ms (never later than already planned). */
function remoteSoon(wait = 0) {
  if (!db || typeof window === "undefined") return;
  const at = Math.max(Date.now() + wait, hold); quiet = 0;
  if (remoteBusy) { wanted = Math.min(wanted, at); return; } // a round is under way and may have passed this change already: go once more after it
  if (remoteDue && remoteDue <= at && remoteTimer) return;
  remoteDue = at; if (remoteTimer) clearTimeout(remoteTimer); remoteTimer = setTimeout(() => { remoteTimer = null; void remoteIfDue(); }, at - Date.now() + 20);
}
async function remoteIfDue(force = false) {
  if (!db || !core || !creds || remoteBusy) return;
  const cfg = await remote.remoteCfg(db); if (!cfg || cfg.status === "off") return;
  if (!force) {
    if (Date.now() < Math.max(remoteDue, hold)) return;
    if (document.visibilityState === "hidden" && !(await db.mailOut.where("state").equals("new").count()) && !(creds.role === "helper" && [...delivery.values()].some((v) => v.d === "local" && !v.sent))) return; // nothing to send and nobody looking
    if (!navigator.onLine) { set((s) => ({ sync: { ...s.sync, online: false, ...(peerLink?.state === "open" || creds?.mode === "hub" ? {} : { serverReachable: false, state: "offline" as const }) } })); return; }
  }
  await runRemote(force);
}
async function runRemote(force: boolean) {
  remoteBusy = true; void showRemote({ busy: true });
  const direct = () => !!creds && (creds.mode === "hub" || peerLink?.state === "open");
  if (!direct()) set((s) => ({ sync: { ...s.sync, state: "syncing" } }));
  let r: remote.RemoteResult;
  try { r = await withLock("tarazu-remote", () => remote.remoteRun(remoteCtx(), { force })); }
  catch (e) { r = { state: "error", detail: e instanceof Error ? e.message : String(e), got: 0, sent: 0 }; }
  remoteBusy = false;
  if (!db || !core) return;
  const ok = r.state === "ok", moved = r.got + r.sent > 0;
  fails = ok ? 0 : Math.min(fails + 1, 6); quiet = moved ? 0 : quiet + 1;
  // after trouble wait longer each time, up to 10 minutes; "slow down" and a used-up day start at 2 minutes. A little chance keeps phones from asking all at once.
  const wait = ok ? LOOK[Math.min(quiet >> 1, LOOK.length - 1)] : r.state === "revoked" ? 600_000 : Math.min(600_000, (r.state === "busy" ? 120_000 : 4_000) * 2 ** (fails - 1));
  remoteDue = Date.now() + Math.round(wait * (0.85 + Math.random() * 0.3)); hold = r.state === "busy" ? remoteDue : 0;
  if (wanted < Infinity) { const w = Math.max(0, wanted - Date.now()); wanted = Infinity; remoteDue = 0; remoteSoon(w); }
  if (r.state === "moved") { remoteDue = Date.now() + 600_000; hub = await openHub(db); await showBackup(); }
  if (moved || r.state === "revoked") { await refresh(); await reloadDeliveryStates(); const dn = await getMeta<string[]>(db, "denied"); if (dn && creds?.role === "helper") set({ denied: dn }); chan?.postMessage("p"); bump(); for (const l of helperLinks) l.poke(); }
  if (!direct()) {
    const reach = ok || r.state === "revoked";
    set((s) => ({ sync: { ...s.sync, state: ok ? "ok" : r.state === "revoked" ? "revoked" : r.state === "error" ? "error" : r.state === "off" ? s.sync.state === "syncing" ? "idle" : s.sync.state : "offline", serverReachable: reach, detail: r.detail, online: navigator.onLine, lastOkAt: ok ? Date.now() : s.sync.lastOkAt } }));
    if (ok) await persistLastOk(true);
  } else if (creds?.mode === "hub" && ok) { set((s) => ({ sync: { ...s.sync, online: true, lastOkAt: Date.now() } })); await persistLastOk(true); }
  await pendingCount(); await showRemote({ busy: false, reachable: r.state === "offline" ? false : r.state === "off" ? null : true, detail: ok || r.state === "moved" ? undefined : r.detail });
}
/** "Sync now" and "Try again": at once, whatever the plan was. */
export async function syncAll() { backoff = 0; fails = 0; remoteDue = 0; if (!hub && (creds?.mode !== "peer" || peerLink?.state === "open")) await syncNow(); await remoteIfDue(true); }
export async function remoteTurnOn(url: string) {
  if (!hub) throw new Error("only the owner's phone can do this");
  if (!(await remote.relayHealth(url))) throw Object.assign(new Error("unreachable"), { code: "unreachable" });
  const r = await withLock("tarazu-remote", () => remote.turnOn(remoteCtx(), url)); hub = await openHub(db!); await showRemote({ reachable: r.state !== "offline", detail: r.detail }); for (const l of helperLinks) l.poke(); remoteSoon(); return r;
}
export async function remoteTurnOff() { await withLock("tarazu-remote", () => remote.turnOff(remoteCtx(), !!useShop.getState().backup?.on)); hub = await openHub(db!); await showRemote({ reachable: null }); }
export const remoteInvite = (denied: string[] = []) => remote.invite(remoteCtx(), denied);
export async function remoteAnswer(pub: string, yes: boolean) { await remote.answerJoin(remoteCtx(), pub, yes); await showRemote(); await remoteIfDue(true); backupSoon(); }
/** New phone: ask to join over the internet, then wait for the owner's yes. The waiting goes on after the app is closed and opened again. */
export async function remoteJoin(p: { code: string; name: string; deviceName: string; url: string }) { db ??= new RetailDb(); await remote.askToJoin(remoteCtx(), p); await showRemote(); waitForOwner(); }
export async function remoteForgetJoin() { if (db) await remote.forgetJoin(remoteCtx()); await showRemote(); }
let asking: ReturnType<typeof setTimeout> | null = null;
function waitForOwner(turn = 0) {
  if (asking) clearTimeout(asking);
  asking = setTimeout(async () => {
    asking = null; if (!db || creds) return;
    if (document.visibilityState === "hidden") return waitForOwner(turn);
    let r: remote.RemoteResult; try { r = await withLock("tarazu-remote", () => remote.remoteRun(remoteCtx())); } catch (e) { r = { state: "error", detail: String((e as Error).message), got: 0, sent: 0 }; }
    await showRemote({ reachable: r.state !== "offline", detail: r.detail });
    if (r.joined) { await activate(r.joined); remoteSoon(); return; }
    if (r.state === "pending" || r.state === "offline" || r.state === "busy" || r.state === "error") waitForOwner(turn + 1);
  }, turn === 0 ? 50 : turn < 60 ? 4_000 : 15_000);
}
/** The owner's phone said (over the direct link) that this shop also has a relay: get ready to use it, without a new invitation. */
async function noteRelay(me: unknown) {
  const x = (me as { relay?: { url: string; room: string; owner: string } } | null)?.relay; if (!x || !db || !creds) return;
  try {
    const a = await remote.adoptRelay(remoteCtx(), creds.deviceId, x); if (!a) return;
    for (const ev of a.signed) core?.events.set(ev.id, ev);
    await peerRpc({ op: "key", token: creds.token, publicKey: a.pub }); await remote.keyKnown(remoteCtx()); await showRemote(); remoteSoon(1500);
  } catch { /* the link closed: the next pull tries again */ }
}

// ---------- locked backup of the owner's phone, and moving the shop to a new phone (shared/core/backup) ----------
/** How often at most, while the app is open. A change of people or rights does not wait. */
const BACKUP_EVERY = 10 * 60_000;
let backupBusy = false, backupNow_ = false;
async function showBackup(p: Partial<BackupUi> = {}) {
  if (!db || !creds) return;
  const b = await engine.backupMeta(db), st = creds.mode === "hub" ? await getMeta<{ held?: { why: string }[]; movedAway?: { at: number; left: number } }>(db, "hub") : undefined, here = await getMeta<MovedUi>(db, "movedHere");
  const total = b?.on ? await db.events.count() : 0, held = st?.held ?? [];
  set((s) => ({ movedHere: here ?? null, movedAway: st?.movedAway ?? null, held: { count: held.filter((h) => h.why !== "hidden").length, hidden: held.filter((h) => h.why === "hidden").length },
    backup: creds?.mode === "hub" ? { busy: false, ...s.backup, on: !!b?.on, okAt: b?.okAt ?? null, count: b?.count ?? 0, behind: Math.max(0, total - (b?.count ?? 0)), bytes: b?.bytes ?? 0, problem: b?.problem, ...p } : null }));
}
function backupSoon() { backupNow_ = true; scheduleSync(1500); }
async function backupIfDue(force = false): Promise<engine.BackupResult | null> {
  if (!db || !hub || backupBusy) return null;
  const b = await engine.backupMeta(db); if (!b?.on) { await showBackup(); return null; }
  if (!force && !backupNow_ && Date.now() - Math.max(b.okAt ?? 0, b.triedAt ?? 0) < BACKUP_EVERY) { await showBackup(); return null; }
  if (!navigator.onLine) { await showBackup(); return null; }
  backupBusy = true; backupNow_ = false; await showBackup({ busy: true });
  try {
    // one tab at a time; a normal sync may run beside it
    const r = await withLock("tarazu-backup", () => engine.backupRun(remoteCtx(), force)); if (r.state === "moved") { hub = await openHub(db!); await showRemote(); } return r;
  } finally { backupBusy = false; await showBackup({ busy: false }); }
}
export const backupMakeCode = engine.makeCode;
/** Owner, after typing the code back. The relay is needed for it, so the internet connection is switched on with it. */
export async function backupTurnOn(code: string, url: string) {
  if (!hub) throw new Error("only the owner's phone can do this");
  const c = await remote.remoteCfg(db!); if (!c || (c.status === "off" && !c.holder)) await remoteTurnOn(url);
  const r = await withLock("tarazu-backup", () => engine.backupOn(remoteCtx(), code)); await showBackup(); await showRemote(); return r;
}
export const backupNow = () => backupIfDue(true);
export async function backupTurnOff() { await withLock("tarazu-backup", () => engine.backupOff(remoteCtx())); await showBackup(); }
export const backupDownload = async () => JSON.stringify(await engine.backupFile(remoteCtx()));
export type { Found, Opened } from "../backup/engine";
const noShopYet = () => { if (creds) throw new Error("already_in_a_shop"); db ??= new RetailDb(); };
export async function restoreFind(p: { code: string; url: string; file?: string }) { noShopYet(); return p.file ? engine.findInFile(p.code, p.file) : engine.findBackup(remoteCtx(), p.code, p.url); }
export async function restoreOpen(f: engine.Found, version?: number) { noShopYet(); return engine.openBackup(remoteCtx(), f, version); }
export async function restoreHere(o: engine.Opened, deviceName: string, onStep?: (done: number, all: number) => void) {
  noShopYet(); const c = await withLock("tarazu-remote", () => engine.moveHere(remoteCtx(), o, deviceName, onStep));
  await activate(c as Creds, await getMeta<MovedUi>(db!, "movedHere")); remoteSoon();
}
/** The owner looked at the note about the new phone. */
export async function movedHereSeen() { const m = await getMeta<MovedUi>(db!, "movedHere"); if (m) await putMeta(db!, "movedHere", { ...m, seen: true }); await showBackup(); }
export const heldEntries = async () => (hub ? withHub((h) => h.heldNow()) : []);
export async function answerHeld(yes: boolean) { const r = await withHub((h) => h.answerHeld(yes)); await loadAll(); chan?.postMessage("p"); bump(); await showBackup(); remoteSoon(); backupSoon(); for (const l of helperLinks) l.poke(); return r; }

// ---------- plain backup file (a shop with a computer, or an owner without a recovery code) ----------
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
  if (remoteTimer) clearTimeout(remoteTimer); remoteTimer = null; if (asking) clearTimeout(asking); asking = null;
  await db?.delete(); db = null; core = null; creds = null; delivery.clear(); started = false;
  set({ phase: "unpaired", creds: null, rev: 0, remote: null, backup: null, movedHere: null, movedAway: null, held: { count: 0, hidden: 0 } });
}
export const saveErrorText = (e: unknown) => (e instanceof SaveError ? e.code : "failed");
export const roleOf = () => creds?.role ?? "helper";
void base;
