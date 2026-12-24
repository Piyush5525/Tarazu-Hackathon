// The shop "server" when there is no computer: the OWNER'S PHONE runs this. It applies the same rules as backend/src/store.ts
// (sequence gaps, duplicates, quarantine, role checks, cost redaction, single-use invites), but over the owner's own event log,
// so a helper phone can use the unchanged syncOnce() through any byte pipe (a WebRTC data channel, see frontend/src/lib/p2p.ts).
// Pure and storage-agnostic: tests drive it in memory, the app backs it with IndexedDB.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { allowed, parseEv, viewFor } from "./schema";
import { isOptIn, isPermission, type Policy } from "./permissions";
import { canonical, isPub, verifyEvent } from "../sync/crypto";
import { refundProblem } from "../shop/policy";
import { refProblem } from "./customer";
import type { Ack, PullPage } from "./syncer";
import type { Ev, Role } from "./types";

export type HubMember = { id: string; name: string; role: Role; revoked: boolean; /** abilities the owner switched off */ denied?: string[]; /** opt-in abilities the owner switched on */ granted?: string[] };
export type HubDevice = { id: string; memberId: string; name: string; tokenHash: string; revoked: boolean; lastSeq: number; lastSyncAt: number | null; createdAt: number; /** public key registered by this phone; once set, every entry from it must be signed */ pubkey?: string | null;
  /** internet connection, owner's phone only: how far this phone has been sent the book through the relay */ remote?: RemoteState; /** an owner's phone that was replaced by a new one: its entries stay, but it writes no more */ replaced?: boolean };
/** `sent`: the book has been put in letters for this phone up to here. `n`: number of the last letter. `view`: the rights it was made for.
 *  `open`: letters since the phone was last heard from. `told`: what the relay was told about this phone. */
export type RemoteState = { sent: number; n: number; view: string; open: number; last?: string; /** how far this phone last said it has the book */ have?: number; told?: "active" | "revoked"; heardAt?: number; /** it has not heard yet that the shop moved to this phone */ greet?: boolean };
export type HubInvite = { codeHash: string; role: Role; expiresAt: number; usedAt: number | null; /** abilities switched off from the start */ denied?: string[]; /** internet invitation: its public part */ lookup?: string; /** the relay's own clock for the end of it */ relayEnds?: number; tries?: number };
/** A phone that asked to join over the internet and waits for the owner's yes. */
export type HubJoin = { pub: string; name: string; deviceName: string; /** the same number stands on the new phone */ check: string; at: number; denied: string[]; /** a phone that belonged to this shop already, but joined after the backup this phone was restored from */ known?: { deviceId: string; memberId: string; tokenHash: string } };
/** An entry that came back from another phone after the shop moved, and could not simply be put in the book. The owner decides; nothing is thrown away. */
export type HeldEntry = { ev: unknown; why: "old_phone" | "hidden" | "gap" | "unsigned" | "unknown_phone" | "removed_phone" | "invalid"; from: string; at: number };
export type HubQuarantine = { deviceId: string; eventId: string; reason: string; at: number };
export type HubState = { shopId: string; shopName: string; members: HubMember[]; devices: HubDevice[]; invites: HubInvite[]; quarantine: HubQuarantine[]; joins?: HubJoin[]; /** where helpers can reach this shop over the internet; absent = switched off */ relay?: { url: string; room: string; owner: string };
  /** goes up each time the shop moves to a new main phone; absent = 1 */ gen?: number; /** arrival number of the last entry this phone was restored with */ base?: number;
  /** this phone is no longer the main phone: it writes nothing and answers no helper */ movedAway?: { at: number; left: number }; /** just restored: ask the relay which phones were let in or removed since the backup */ settle?: boolean;
  held?: HeldEntry[]; /** held entries the owner said no to: kept, not counted */ leftOut?: HeldEntry[] };

/** The owner's event log. The cursor is its arrival order, so a helper pulling "after N" gets exactly what arrived after N. */
export interface HubLog {
  find(id: string): Promise<{ cursor: number; ev: Ev } | undefined>;
  hasOp(opId: string): Promise<boolean>;
  append(ev: Ev): Promise<number>;
  range(after: number, limit: number): Promise<{ cursor: number; ev: Ev }[]>;
  latest(): Promise<number>;
  /** the full form of an entry that came back without its cost */ fill?(ev: Ev): Promise<void>;
}

export type Creds = { token: string; shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string };
export type HubRequest =
  | { op: "join"; code: string; name: string; deviceName: string }
  | { op: "key"; token: string; publicKey: string }
  | { op: "push"; token: string; events: unknown[] }
  | { op: "pull"; token: string; after: number; limit: number }
  /** after the shop moved to a new phone: entries of other phones that the new one does not have */
  | { op: "return"; token: string; events: unknown[] };
export type HubReply = { status: number; body: unknown };

const INVITE_TTL_MS = 15 * 60_000;
const hash = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));
const hex = (n: number) => bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(n)));
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const newCode = () => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHABET[b % ALPHABET.length]).join("");
const norm = (c: string) => String(c ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
const sameContent = (a: Ev, b: Ev) => { const bare = ({ sig: _s, sigx: _x, ...r }: Ev) => canonical(r); return bare(a) === bare(b); };
const err = (status: number, code: string, message?: string): HubReply => ({ status, body: { error: code, message } });

export function newHubState(p: { shopName: string; ownerName: string; deviceName: string }, now = Date.now()): { state: HubState; owner: Creds } {
  const shopId = "s_" + hex(8), memberId = "m_" + hex(8), deviceId = "d_" + hex(8), token = hex(24);
  const state: HubState = {
    shopId, shopName: p.shopName,
    members: [{ id: memberId, name: p.ownerName, role: "owner", revoked: false }],
    devices: [{ id: deviceId, memberId, name: p.deviceName, tokenHash: hash(token), revoked: false, lastSeq: 0, lastSyncAt: null, createdAt: now }],
    invites: [], quarantine: [],
  };
  return { state, owner: { token, shopId, shopName: p.shopName, memberId, memberName: p.ownerName, role: "owner", deviceId, deviceName: p.deviceName } };
}

export class Hub {
  constructor(public state: HubState, private log: HubLog, private save: (s: HubState) => Promise<void> = async () => {}, private clock: () => number = Date.now) {}
  private failed: number[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  /** Owner-only: a single-use 15-minute code for a new phone. */
  async createInvite(role: Role = "helper", opts: { denied?: string[]; lookup?: string; relayEnds?: number } = {}) {
    const code = newCode(), expiresAt = this.clock() + INVITE_TTL_MS;
    if (opts.denied && !opts.denied.every(isPermission)) throw new Error("unknown permission");
    this.state.invites.push({ codeHash: hash(code), role, expiresAt, usedAt: null, ...opts });
    await this.save(this.state);
    return { code, expiresAt, role };
  }
  /** The people of this shop and what each may do (same shape as the shop computer's GET /api/v1/members). Only the owner's own phone holds the hub. */
  members() { return this.state.members.map((m) => ({ id: m.id, name: m.name, role: m.role, revoked: m.revoked, denied: m.denied ?? [], granted: m.granted ?? [] })); }
  /** Owner-only: switch abilities off (denied) or opt-in abilities on (granted) for one helper. Same rules and names as the cloud server. */
  async setPermissions(memberId: string, denied: string[], granted: string[] = []) {
    const m = this.state.members.find((x) => x.id === memberId);
    if (!m) throw new Error("no such member");
    if (m.role === "owner") throw new Error("the owner cannot be restricted");
    if (!denied.every(isPermission) || !granted.every(isOptIn)) throw new Error("unknown permission");
    m.denied = [...new Set(denied)].sort(); m.granted = [...new Set(granted)].sort();
    await this.save(this.state);
  }
  /** Directory for phone-to-phone checks (same shape the cloud server returns). */
  directory() {
    return { serverKey: "", devices: this.state.devices.map((d) => { const m = this.state.members.find((x) => x.id === d.memberId)!; return { deviceId: d.id, deviceName: d.name, memberId: m.id, memberName: m.name, role: m.role, pubkey: d.pubkey ?? null, revoked: d.revoked || m.revoked, denied: m.denied ?? [], granted: m.granted ?? [] }; }) };
  }
  private policyOf(m: HubMember): Policy { return { denied: m.denied ?? [], granted: m.granted ?? [] }; }
  async revoke(deviceId: string) {
    const d = this.state.devices.find((x) => x.id === deviceId);
    if (!d) return false;
    d.revoked = true; await this.save(this.state); return true;
  }
  /** Owner-only: let a removed phone back in. It keeps its own numbering, so entries it could not send still fit. */
  async restore(deviceId: string) {
    const d = this.state.devices.find((x) => x.id === deviceId);
    if (!d || d.replaced) return false;
    d.revoked = false; await this.save(this.state); return true;
  }
  devices() {
    return this.state.devices.map((d) => { const m = this.state.members.find((x) => x.id === d.memberId)!; return { id: d.id, name: d.name, member: m.name, role: m.role, revoked: d.revoked, replaced: !!d.replaced, lastSeq: d.lastSeq, lastSyncAt: d.lastSyncAt, createdAt: d.createdAt, remote: !!d.pubkey && !!this.state.relay }; });
  }

  /** Requests are handled one at a time: two arriving together can never interleave inside one transaction's worth of checks. */
  handle(req: HubRequest): Promise<HubReply> {
    const run = this.queue.then(() => this.dispatch(req));
    this.queue = run.catch(() => undefined);
    return run;
  }
  /** The same request from a phone that already proved who it is another way (a letter signed with its registered key, see sync/remote.ts). */
  handleFrom(pub: string, req: Extract<HubRequest, { op: "push" | "pull" }> | { op: "push"; events: unknown[] }): Promise<HubReply> {
    const run = this.queue.then(async () => {
      const device = this.state.devices.find((d) => d.pubkey === pub);
      if (!device) return err(401, "unknown_phone");
      const member = this.state.members.find((m) => m.id === device.memberId)!;
      if (device.revoked || member.revoked) return err(403, "revoked", "this phone was removed by the owner");
      try { return req.op === "push" ? await this.push({ device, member }, req.events) : await this.pull({ device, member }, req.after, req.limit); }
      catch (e) { return err(500, "hub_failed", e instanceof Error ? e.message : String(e)); }
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  // ---------- joining over the internet: the code is checked at once, but nobody is let in before the owner says yes ----------
  /** null = the request now waits for the owner. The invitation is used up here, so it cannot serve a second phone. */
  async askToJoin(p: { pub: string; lookup: string; code: string; name: string; deviceName: string; check: string; relayAt: number }): Promise<string | null> {
    const name = String(p.name ?? "").trim(), dev = String(p.deviceName ?? "").trim();
    if (!isPub(p.pub) || !name || !dev || name.length > 60 || dev.length > 60) return "bad_input";
    if (this.state.devices.some((d) => d.pubkey === p.pub) || this.state.joins?.some((j) => j.pub === p.pub)) return null;
    const inv = this.state.invites.find((i) => i.lookup === p.lookup && !i.usedAt);
    if (!inv) return "code_used";
    if (inv.codeHash !== hash(norm(p.code))) {
      inv.tries = (inv.tries ?? 0) + 1; if (inv.tries >= 5) inv.usedAt = this.clock();
      await this.save(this.state); return "bad_code";
    }
    // in time by the relay's clock (when the request arrived there), and never more than a day old on this phone
    if (p.relayAt > (inv.relayEnds ?? 0) || this.clock() > inv.expiresAt + 86_400_000) return "code_expired";
    inv.usedAt = this.clock();
    (this.state.joins ??= []).push({ pub: p.pub, name, deviceName: dev, check: p.check, at: this.clock(), denied: inv.denied ?? [] });
    await this.save(this.state); return null;
  }
  async allowJoin(pub: string): Promise<Creds | null> {
    const j = this.state.joins?.find((x) => x.pub === pub); if (!j) return null;
    this.state.joins = this.state.joins!.filter((x) => x !== j);
    if (j.known && !this.state.devices.some((d) => d.id === j.known!.deviceId)) {
      // the same phone and person as before the shop moved: its own numbering goes on, so everything it has fits in again
      if (!this.state.members.some((m) => m.id === j.known!.memberId)) this.state.members.push({ id: j.known.memberId, name: j.name, role: "helper", revoked: false, denied: j.denied });
      this.state.devices.push({ id: j.known.deviceId, memberId: j.known.memberId, name: j.deviceName, tokenHash: j.known.tokenHash, revoked: false, lastSeq: 0, lastSyncAt: null, createdAt: this.clock(), pubkey: pub });
      await this.save(this.state); return null;
    }
    const memberId = "m_" + hex(8), deviceId = "d_" + hex(8), token = hex(24);
    this.state.members.push({ id: memberId, name: j.name, role: "helper", revoked: false, denied: j.denied });
    this.state.devices.push({ id: deviceId, memberId, name: j.deviceName, tokenHash: hash(token), revoked: false, lastSeq: 0, lastSyncAt: null, createdAt: this.clock(), pubkey: pub });
    await this.save(this.state);
    return { token, shopId: this.state.shopId, shopName: this.state.shopName, memberId, memberName: j.name, role: "helper", deviceId, deviceName: j.deviceName };
  }
  /** A phone the relay still lets in, but that this phone (restored from an older backup) does not know. The owner has to say yes again. */
  async askAgain(p: { pub: string; name: string; deviceName: string; check: string; deviceId: string; memberId: string; tokenHash: string; denied?: unknown }) {
    const name = String(p.name ?? "").trim(), dev = String(p.deviceName ?? "").trim(), member = this.state.members.find((m) => m.id === p.memberId);
    if (!isPub(p.pub) || !name || !dev || name.length > 60 || dev.length > 60 || !/^d_[0-9a-f]{16}$/.test(String(p.deviceId)) || !/^m_[0-9a-f]{16}$/.test(String(p.memberId)) || !/^[0-9a-f]{64}$/.test(String(p.tokenHash))) return;
    if (member?.role === "owner" || this.state.devices.some((d) => d.pubkey === p.pub || d.id === p.deviceId) || this.state.joins?.some((j) => j.pub === p.pub)) return;
    (this.state.joins ??= []).push({ pub: p.pub, name: member?.name ?? name, deviceName: dev, check: p.check, at: this.clock(), denied: member?.denied ?? (Array.isArray(p.denied) ? p.denied.filter(isPermission) : []), known: { deviceId: p.deviceId, memberId: p.memberId, tokenHash: p.tokenHash } });
    await this.save(this.state);
  }
  // ---------- after the shop moved to this phone: entries that were not in the backup come back from other phones ----------
  /** Entries by the owner's old phone or by other helpers. A signature proves who wrote each one, whoever brings it. `ask`: nothing is taken without the owner's yes. */
  async takeBack(raw: unknown[], o: { ownerPub?: string; from: string; ask?: boolean }) {
    let added = 0; const now = this.clock(), held = (this.state.held ??= []);
    const list = raw.slice(0, 500).map((x) => ({ x, p: parseEv(x) })).sort((a, b) => (a.p.ok && b.p.ok ? (a.p.ev.deviceId < b.p.ev.deviceId ? -1 : a.p.ev.deviceId > b.p.ev.deviceId ? 1 : a.p.ev.seq - b.p.ev.seq) : 0));
    const idOf = (e: unknown) => (e as { id?: unknown })?.id;
    const hold = (ev: unknown, why: HeldEntry["why"]) => {
      const i = held.findIndex((h) => idOf(h.ev) === idOf(ev)), h = { ev, why, from: o.from, at: now };
      if (i >= 0) { if (held[i].why === "hidden" && why !== "hidden") held[i] = h; } // now the full entry is here instead of the note that something was there
      else if (!this.state.leftOut?.some((x) => x.why !== "hidden" && idOf(x.ev) === idOf(ev))) held.push(h);
    };
    for (const { x, p } of list) {
      if (!p.ok) { hold(x, "invalid"); continue; }
      const ev = p.ev, have = await this.log.find(ev.id);
      if (have) { if (ev.sigx && !have.ev.sigx && o.ownerPub && verifyEvent(ev, o.ownerPub) && ev.sig === have.ev.sig) await this.log.fill?.(ev); continue; } // the same entry, now with its cost
      if (await this.log.hasOp(ev.opId)) continue;
      const d = this.state.devices.find((y) => y.id === ev.deviceId), m = this.state.members.find((y) => y.id === d?.memberId), key = m?.role === "owner" ? o.ownerPub : d?.pubkey;
      const why: HeldEntry["why"] | null = !d || !m ? "unknown_phone" : !key || !verifyEvent(ev, key) || ev.actorId !== m.id || ev.actorRole !== m.role ? "unsigned" : ev.data.k === "WITHHELD" ? "hidden" : o.ask ? "old_phone" : m.role === "owner" ? null : d.revoked || m.revoked ? "removed_phone" : ev.seq !== d.lastSeq + 1 ? "gap" : null;
      if (why) { hold(ev, why); continue; }
      await this.log.append(ev); d!.lastSeq = Math.max(d!.lastSeq, ev.seq); added++;
    }
    await this.save(this.state); return { added, held: held.length };
  }
  /** Held entries that are still open. Those that arrived another way meanwhile are dropped from the list. */
  async heldNow(): Promise<HeldEntry[]> {
    const h = this.state.held ?? [], open: HeldEntry[] = [];
    for (const e of h) { const id = (e.ev as Partial<Ev>)?.id; if (!(id && (await this.log.find(String(id))))) open.push(e); }
    if (open.length !== h.length) { this.state.held = open; await this.save(this.state); }
    return open;
  }
  /** The owner's decision about all of them. Yes: they go into the book in their old order. No: they are kept aside and never count. */
  async answerHeld(yes: boolean) {
    const open = (await this.heldNow()).slice().sort((a, b) => ((a.ev as Ev).seq ?? 0) - ((b.ev as Ev).seq ?? 0)); let added = 0;
    for (const h of open) {
      const p = parseEv(h.ev);
      if (yes && p.ok && p.ev.data.k !== "WITHHELD" && !(await this.log.hasOp(p.ev.opId))) {
        await this.log.append(p.ev); added++;
        // a helper's own number moves on only without a hole: its phone may still send the entry in between
        const d = this.state.devices.find((x) => x.id === p.ev.deviceId); if (d && (d.replaced || p.ev.seq === d.lastSeq + 1)) d.lastSeq = Math.max(d.lastSeq, p.ev.seq);
      }
      else (this.state.leftOut ??= []).push(h);
    }
    this.state.held = []; await this.save(this.state); return { added, left: open.length - added };
  }
  async refuseJoin(pub: string) {
    const k = this.state.joins?.find((j) => j.pub === pub), d = k?.known;
    // the relay still lets this phone in, so it has to be told: keep it in the list as a removed phone
    if (k && d) { if (!this.state.members.some((m) => m.id === d.memberId)) this.state.members.push({ id: d.memberId, name: k.name, role: "helper", revoked: false, denied: k.denied }); this.state.devices.push({ id: d.deviceId, memberId: d.memberId, name: k.deviceName, tokenHash: d.tokenHash, revoked: true, lastSeq: 0, lastSyncAt: null, createdAt: this.clock(), pubkey: pub }); }
    this.state.joins = (this.state.joins ?? []).filter((j) => j.pub !== pub); await this.save(this.state); }

  private async dispatch(req: HubRequest): Promise<HubReply> {
    try {
      if (this.state.movedAway) return err(409, "moved", "the shop is on another phone now");
      if (req.op === "join") return await this.join(req);
      const a = this.auth((req as { token?: string }).token);
      if ("status" in a) return a;
      if (req.op === "key") return await this.registerKey(a, req.publicKey);
      if (req.op === "push") return await this.push(a, req.events);
      if (req.op === "pull") return await this.pull(a, req.after, req.limit);
      if (req.op === "return") { if (!Array.isArray(req.events) || req.events.length > 500) return err(400, "bad_batch"); return { status: 200, body: await this.takeBack(req.events, { ownerPub: this.state.relay?.owner, from: a.member.name }) }; }
      return err(400, "unknown");
    } catch (e) { return err(500, "hub_failed", e instanceof Error ? e.message : String(e)); }
  }

  private auth(token: unknown): { device: HubDevice; member: HubMember } | HubReply {
    if (!token || typeof token !== "string") return err(401, "no_token");
    const h = hash(token);
    const device = this.state.devices.find((d) => d.tokenHash === h);
    if (!device) return err(401, "bad_token");
    const member = this.state.members.find((m) => m.id === device.memberId)!;
    if (device.revoked || member.revoked) return err(403, "revoked", "this phone was removed by the owner");
    return { device, member };
  }

  private async join(p: { code: string; name: string; deviceName: string }): Promise<HubReply> {
    const now = this.clock();
    this.failed = this.failed.filter((t) => now - t < 60_000);
    if (this.failed.length >= 20) return err(429, "slow_down", "too many wrong codes; wait a minute");
    const name = String(p.name ?? "").trim(), dev = String(p.deviceName ?? "").trim();
    if (!name || !dev || name.length > 60 || dev.length > 60) return err(400, "bad_input");
    const inv = this.state.invites.find((i) => i.codeHash === hash(norm(p.code)));
    if (!inv) { this.failed.push(now); return err(404, "bad_code"); }
    if (inv.usedAt) return err(410, "code_used", "this code was already used");
    if (inv.expiresAt < now) return err(410, "code_expired");
    inv.usedAt = now;
    const memberId = "m_" + hex(8), deviceId = "d_" + hex(8), token = hex(24);
    this.state.members.push({ id: memberId, name, role: inv.role, revoked: false, ...(inv.denied?.length ? { denied: inv.denied } : {}) });
    this.state.devices.push({ id: deviceId, memberId, name: dev, tokenHash: hash(token), revoked: false, lastSeq: 0, lastSyncAt: null, createdAt: now });
    await this.save(this.state);
    const creds: Creds = { token, shopId: this.state.shopId, shopName: this.state.shopName, memberId, memberName: name, role: inv.role, deviceId, deviceName: dev };
    return { status: 200, body: creds };
  }

  private async registerKey(a: { device: HubDevice }, pub: unknown): Promise<HubReply> {
    if (!isPub(pub)) return err(400, "bad_input", "public key must be 64 hex characters");
    if (a.device.pubkey && a.device.pubkey !== pub) return err(409, "key_exists", "this phone already has a different key registered");
    a.device.pubkey = pub; await this.save(this.state);
    return { status: 200, body: { ok: true, deviceId: a.device.id } };
  }

  private async push(a: { device: HubDevice; member: HubMember }, raw: unknown[]): Promise<HubReply> {
    if (!Array.isArray(raw) || raw.length > 500) return err(400, "bad_batch");
    const { device, member } = a, acks: Ack[] = [], now = this.clock();
    const quarantine = (eventId: string, reason: string) => this.state.quarantine.push({ deviceId: device.id, eventId, reason, at: now });
    for (const item of raw) {
      const p = parseEv(item), idOf = String((item as { id?: unknown })?.id ?? "?");
      if (!p.ok) {
        const seq = Number((item as { seq?: unknown })?.seq);
        quarantine(idOf, "invalid: " + p.error);
        if (Number.isInteger(seq) && seq === device.lastSeq + 1 && (item as { deviceId?: string }).deviceId === device.id) device.lastSeq = seq;
        acks.push({ id: idOf, status: "rejected", reason: p.error });
        continue;
      }
      const ev = p.ev;
      const bad =
        ev.deviceId !== device.id ? "device does not match this phone's credentials" :
        ev.actorId !== member.id || ev.actorName !== member.name ? "actor does not match the signed-in person" :
        ev.actorRole !== member.role ? "role does not match" :
        ev.deviceName !== device.name ? "device name does not match" :
        device.pubkey && !ev.sig ? "this phone registered a key, so unsigned entries are refused" :
        device.pubkey && !verifyEvent(ev, device.pubkey) ? "signature does not match this phone (the entry was altered or forged)" : allowed(member.role, ev, member.denied ?? []);
      const sigBad = !!device.pubkey && (!ev.sig || !verifyEvent(ev, device.pubkey));
      const existing = await this.log.find(ev.id);
      if (existing) {
        // the same entry may come once unsigned (before this phone had a key) and once signed: only the content decides
        if (sameContent(existing.ev, ev)) {
          acks.push({ id: ev.id, status: "duplicate", cursor: existing.cursor });
          // stored, but this phone stopped before it could note the number: catch up, or every later entry would look like a gap
          if (ev.deviceId === device.id && ev.seq === device.lastSeq + 1) device.lastSeq = ev.seq;
        } else { quarantine(ev.id, "same id, different content"); acks.push({ id: ev.id, status: "quarantined", reason: "an entry with this id already exists with different content" }); }
        continue;
      }
      if (ev.seq <= device.lastSeq) { quarantine(ev.id, "sequence already used by a different event"); acks.push({ id: ev.id, status: "quarantined", reason: "device sequence already used" }); continue; }
      if (ev.seq > device.lastSeq + 1) { acks.push({ id: ev.id, status: "gap", expectedSeq: device.lastSeq + 1 }); continue; }
      if (bad) { quarantine(ev.id, bad); if (!sigBad) device.lastSeq = ev.seq; acks.push({ id: ev.id, status: "rejected", reason: bad }); continue; }
      // same refund rule as the shop computer (shared/core/shop/policy.ts): only a helper's cancellation of a paid bill is checked
      if (ev.data.k === "REVERSAL" && ev.actorRole === "helper") {
        const target = (await this.log.find(ev.data.targetId))?.ev, policies: Ev[] = [];
        for (let at = 0; ; ) { const page = await this.log.range(at, 500); if (!page.length) break; for (const r of page) if (r.ev.data.k === "POLICY_SET") policies.push(r.ev); at = page[page.length - 1].cursor; }
        const refundBad = refundProblem(ev, (id) => (id === target?.id ? target : undefined), policies);
        if (refundBad) { quarantine(ev.id, refundBad); device.lastSeq = ev.seq; acks.push({ id: ev.id, status: "rejected", reason: refundBad }); continue; }
      }
      // a repeated "new" customer or item is refused (shared/core/ledger/customer.ts); a hub holds one shop, so an edit of a customer that
      // has not arrived yet is simply kept and waits in the book
      if ((ev.data.k === "CUSTOMER_SAVED" || ev.data.k === "PRODUCT_SAVED") && ev.data.isNew) {
        const d = ev.data, isSame = (x: Ev["data"]) => x.k === d.k && (d.k === "CUSTOMER_SAVED" ? (x as { customerId: string }).customerId === d.customerId : (x as { productId: string }).productId === d.productId);
        let found = false;
        for (let at = 0; !found; ) { const page = await this.log.range(at, 500); if (!page.length) break; found = page.some((r) => isSame(r.ev.data)); at = page[page.length - 1].cursor; }
        const custBad = refProblem(ev, { customer: () => found, product: () => found });
        if (custBad) { quarantine(ev.id, custBad); device.lastSeq = ev.seq; acks.push({ id: ev.id, status: "rejected", reason: custBad }); continue; }
      }
      if (await this.log.hasOp(ev.opId)) { quarantine(ev.id, "operation id reused"); device.lastSeq = ev.seq; acks.push({ id: ev.id, status: "quarantined", reason: "operation already recorded" }); continue; }
      const cursor = await this.log.append(ev);
      device.lastSeq = ev.seq;
      acks.push({ id: ev.id, status: "accepted", cursor });
    }
    device.lastSyncAt = now;
    await this.save(this.state);
    return { status: 200, body: { acks, cursor: await this.log.latest() } };
  }

  private async pull(a: { device: HubDevice; member: HubMember }, after: number, limit: number): Promise<HubReply> {
    a.device.lastSyncAt = this.clock();
    await this.save(this.state);
    return { status: 200, body: await this.page(a, after, limit) };
  }
  /** The same page a phone would pull, made without that phone being there: it goes into a letter. null = not a phone of this shop, or removed. */
  async pageFor(pub: string, after: number, limit: number) {
    const device = this.state.devices.find((d) => d.pubkey === pub), member = this.state.members.find((m) => m.id === device?.memberId);
    return !device || !member || device.revoked || member.revoked ? null : this.page({ device, member }, after, limit);
  }
  private async page(a: { device: HubDevice; member: HubMember }, after: number, limit: number) {
    const lim = Math.max(1, Math.min(1000, (limit | 0) || 300)), from = Math.max(0, after | 0);
    const rows = await this.log.range(from, lim + 1);
    const page = rows.slice(0, lim);
    const out: PullPage & { deviceLastSeq: number; me: unknown } = {
      events: page.flatMap((r) => { const v = viewFor(a.member.role, this.policyOf(a.member), r.ev); return v ? [{ cursor: r.cursor, ev: v }] : []; }),
      nextCursor: page.length ? page[page.length - 1].cursor : from,
      hasMore: rows.length > lim,
      serverCursor: await this.log.latest(),
      deviceLastSeq: a.device.lastSeq,
      me: { shopId: this.state.shopId, shopName: this.state.shopName, role: a.member.role, memberId: a.member.id, deviceId: a.device.id, denied: a.member.role === "owner" ? [] : a.member.denied ?? [], ...(this.state.relay ? { relay: this.state.relay } : {}), ...((this.state.gen ?? 1) > 1 ? { gen: this.state.gen, base: this.state.base ?? 0, head: a.device.lastSeq } : {}) },
    };
    return out;
  }
}

/** Test/in-memory log. */
export class MemoryLog implements HubLog {
  rows: { cursor: number; ev: Ev }[] = [];
  async find(id: string) { return this.rows.find((r) => r.ev.id === id); }
  async hasOp(opId: string) { return this.rows.some((r) => r.ev.opId === opId); }
  async append(ev: Ev) { const cursor = this.rows.length + 1; this.rows.push({ cursor, ev }); return cursor; }
  async range(after: number, limit: number) { return this.rows.filter((r) => r.cursor > after).slice(0, limit); }
  async latest() { return this.rows.length; }
}
