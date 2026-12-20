// Durable shop server: SQLite (Node's built-in driver, no native build), one process, one data directory.
// Server-only. Never import from client code.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allowed, parseEv, viewFor } from "@/core/ledger/schema";
import { canSee, isOptIn, isPermission, OPT_IN, PERMISSIONS, type Policy } from "@/core/ledger/permissions";
import { buildCatalog } from "@/core/ledger/catalog";
import { EventEmitter } from "node:events";
import { buildReport } from "@/core/ledger/reports";
import { project } from "@/core/ledger/project";
import { ackText, isPub, newIdentity, open as openSealed, seal, sealedText, signText, verifyEvent, type Identity, type Sealed } from "@/core/sync/crypto";
import type { Ev, Role } from "@/core/ledger/types";

type Db = import("node:sqlite").DatabaseSync;
const sqlite = (process as unknown as { getBuiltinModule(n: string): typeof import("node:sqlite") }).getBuiltinModule("node:sqlite");

const hash = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));
const token = () => randomBytes(32).toString("base64url");
const rid = () => randomBytes(9).toString("base64url");
const ALPHA = "23456789ABCDEFGHJKMNPQRSTVWXYZ"; // no 0/O/1/I/L
const code = () => Array.from(randomBytes(8), (b) => ALPHA[b % ALPHA.length]).join("");

export const INVITE_TTL_MS = 15 * 60_000;

export type Auth = { shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string; /** abilities the owner switched off for this person (helpers only) */ denied: string[]; /** opt-in abilities the owner switched on (view_costs, view_profit, export_records) */ granted: string[] };
export const policyOf = (a: Auth): Policy => ({ denied: a.denied, granted: a.granted });
export class ApiError extends Error { constructor(public status: number, public code: string, msg?: string) { super(msg ?? code); } }

export type Ack =
  | { id: string; status: "accepted"; cursor: number }
  | { id: string; status: "duplicate"; cursor: number }
  | { id: string; status: "rejected" | "quarantined"; reason: string }
  | { id: string; status: "gap"; expectedSeq: number };

const SCHEMA = `
CREATE TABLE IF NOT EXISTS shops (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','helper')), revoked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS devices (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), member_id TEXT NOT NULL REFERENCES members(id), name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE, revoked INTEGER NOT NULL DEFAULT 0, last_seq INTEGER NOT NULL DEFAULT 0, last_sync_at INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS invites (code_hash TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), role TEXT NOT NULL, created_by TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER);
CREATE TABLE IF NOT EXISTS events (
  cursor INTEGER PRIMARY KEY AUTOINCREMENT, shop_id TEXT NOT NULL, event_id TEXT NOT NULL, op_id TEXT NOT NULL, device_id TEXT NOT NULL, device_seq INTEGER NOT NULL,
  actor_id TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, body_hash TEXT NOT NULL, received_at INTEGER NOT NULL,
  UNIQUE (shop_id, event_id), UNIQUE (shop_id, device_id, device_seq), UNIQUE (shop_id, op_id));
CREATE INDEX IF NOT EXISTS events_shop_cursor ON events (shop_id, cursor);
CREATE TABLE IF NOT EXISTS quarantine (id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id TEXT NOT NULL, device_id TEXT NOT NULL, event_id TEXT, device_seq INTEGER, reason TEXT NOT NULL, body TEXT, at INTEGER NOT NULL);
`;

/** Schema history. MIGRATIONS[i] takes a database from version i to i+1 (stored in PRAGMA user_version). Never edit an entry that has shipped: append a new one.
 *  Version 1 is the original schema; it is idempotent (IF NOT EXISTS), so a database made before versioning existed (user_version 0) upgrades in place without data loss. */
const SCHEMA_V2 = `
ALTER TABLE devices ADD COLUMN pubkey TEXT;
ALTER TABLE members ADD COLUMN denied TEXT NOT NULL DEFAULT '[]';
ALTER TABLE events ADD COLUMN via TEXT;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id TEXT NOT NULL, member_id TEXT, device_id TEXT, action TEXT NOT NULL, detail TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS audit_shop ON audit (shop_id, id);
CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id TEXT NOT NULL, file TEXT NOT NULL, bytes INTEGER NOT NULL, events INTEGER NOT NULL, by_member TEXT, at INTEGER NOT NULL);
`;
/** v3: opt-in view abilities, and read models (daily totals) that are rebuilt from the event log by cursor, never the source of truth. */
const SCHEMA_V3 = `
ALTER TABLE members ADD COLUMN granted TEXT NOT NULL DEFAULT '[]';
CREATE TABLE IF NOT EXISTS day_summary (shop_id TEXT NOT NULL, day TEXT NOT NULL, sales_paise INTEGER NOT NULL DEFAULT 0, cash_paise INTEGER NOT NULL DEFAULT 0, credit_paise INTEGER NOT NULL DEFAULT 0,
  bills INTEGER NOT NULL DEFAULT 0, payments_paise INTEGER NOT NULL DEFAULT 0, payment_count INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (shop_id, day));
CREATE TABLE IF NOT EXISTS reversed (shop_id TEXT NOT NULL, target_id TEXT NOT NULL, reversal_id TEXT NOT NULL, PRIMARY KEY (shop_id, target_id));
CREATE TABLE IF NOT EXISTS summary_state (shop_id TEXT PRIMARY KEY, cursor INTEGER NOT NULL);
`;
export const MIGRATIONS: string[] = [SCHEMA, SCHEMA_V2, SCHEMA_V3];
export const SCHEMA_VERSION = MIGRATIONS.length;

export class Store {
  db: Db;
  constructor(private file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new sqlite.DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
    this.migrate();
  }
  schemaVersion(): number { return Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version); }
  private migrate() {
    const cur = this.schemaVersion();
    if (cur > MIGRATIONS.length) { this.db.close(); throw new Error(`this database is from a newer Tarazu (schema ${cur}, this build knows ${MIGRATIONS.length}); refusing to open it`); }
    if (cur < MIGRATIONS.length && this.file !== ":memory:") this.safetyCopy(cur);
    for (let v = cur; v < MIGRATIONS.length; v++) {
      this.db.exec("BEGIN IMMEDIATE");
      try { this.db.exec(MIGRATIONS[v]); this.db.exec(`PRAGMA user_version = ${v + 1}`); this.db.exec("COMMIT"); } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    }
  }
  /** Before ANY schema upgrade of a database that already holds data: a full, integrity-checked copy next to it. If the copy cannot be made and verified,
   *  the upgrade does not run. TARAZU_NO_AUTO_MIGRATE=1 refuses to upgrade at all (use backend/scripts/migrate-check.ts first, then unset it). */
  private safetyCopy(from: number) {
    const has = (this.db.prepare("SELECT COUNT(*) c FROM sqlite_master WHERE type='table' AND name='shops'").get() as { c: number }).c > 0;
    if (!has) return;                                                    // brand-new database: nothing to protect
    if (process.env.TARAZU_NO_AUTO_MIGRATE) { this.db.close(); throw new Error(`database is at schema ${from}, this build needs ${MIGRATIONS.length}; automatic upgrade is switched off (TARAZU_NO_AUTO_MIGRATE). Run: npx tsx backend/scripts/migrate-check.ts <db> first`); }
    const dest = path.join(path.dirname(this.file), "backups", `pre-upgrade-v${from}-to-v${MIGRATIONS.length}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "")}.sqlite`);
    this.backup(dest);
    const chk = new sqlite.DatabaseSync(dest, { readOnly: true });
    try {
      const ok = (chk.prepare("PRAGMA integrity_check").get() as Record<string, string>).integrity_check;
      const n = (t: string, db: Db) => Number((db.prepare(`SELECT COUNT(*) c FROM ${t}`).get() as { c: number }).c);
      const same = n("shops", chk) === n("shops", this.db) && n("events", chk) === n("events", this.db) && n("members", chk) === n("members", this.db);
      if (ok !== "ok" || !same) throw new Error("the pre-upgrade backup did not verify; the upgrade was NOT applied");
    } finally { chk.close(); }
  }
  /** A consistent copy of the live database (safe while phones are syncing). Refuses to overwrite. */
  backup(dest: string) {
    if (fs.existsSync(dest)) throw new Error("backup file already exists");
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    this.db.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
  }
  private tx<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = fn(); this.db.exec("COMMIT"); return r; } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  close() { this.db.close(); }

  // ---------- real-time: "something new after cursor N" (no content, so nothing private travels on the channel) ----------
  readonly bus = new EventEmitter().setMaxListeners(0);
  private announce(shopId: string) { this.bus.emit("shop:" + shopId, this.latest(shopId)); }
  /** Resolves with the newest cursor as soon as it exceeds `after`, or with the current cursor after `timeoutMs` (long-poll fallback behind proxies that buffer SSE). */
  wait(a: Auth, after: number, timeoutMs = 25_000, signal?: AbortSignal): Promise<{ cursor: number; changed: boolean }> {
    const cur = this.latest(a.shopId);
    if (cur > after) return Promise.resolve({ cursor: cur, changed: true });
    return new Promise((resolve) => {
      const ch = "shop:" + a.shopId;
      const done = (c: number, changed: boolean) => { clearTimeout(t); this.bus.off(ch, on); signal?.removeEventListener("abort", ab); resolve({ cursor: c, changed }); };
      const on = (c: number) => { if (c > after) done(c, true); };
      const ab = () => done(this.latest(a.shopId), false);
      const t = setTimeout(() => done(this.latest(a.shopId), false), Math.max(100, Math.min(timeoutMs, 55_000)));
      this.bus.on(ch, on); signal?.addEventListener("abort", ab);
    });
  }
  /** Subscribe to cursor announcements (SSE). Returns the unsubscribe function. */
  subscribe(a: Auth, fn: (cursor: number) => void) { const ch = "shop:" + a.shopId; this.bus.on(ch, fn); return () => this.bus.off(ch, fn); }

  // ---------- pairing ----------
  createShop(p: { shopName: string; ownerName: string; deviceName: string }) {
    const names = [p.shopName, p.ownerName, p.deviceName].map((s) => String(s ?? "").trim());
    if (names.some((n) => !n || n.length > 60)) throw new ApiError(400, "bad_input", "names must be 1-60 characters");
    return this.tx(() => {
      const shopId = "s_" + rid(), memberId = "m_" + rid(), deviceId = "d_" + rid(), tok = token(), now = Date.now();
      this.db.prepare("INSERT INTO shops VALUES (?,?,?)").run(shopId, names[0], now);
      this.db.prepare("INSERT INTO members (id,shop_id,name,role,created_at) VALUES (?,?,?,?,?)").run(memberId, shopId, names[1], "owner", now);
      this.db.prepare("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES (?,?,?,?,?,?)").run(deviceId, shopId, memberId, names[2], hash(tok), now);
      this.audit({ shopId, memberId, deviceId }, "shop_created");
      return { shopId, shopName: names[0], memberId, memberName: names[1], role: "owner" as Role, deviceId, deviceName: names[2], token: tok };
    });
  }

  auth(tok: string | null | undefined): Auth {
    if (!tok) throw new ApiError(401, "no_token");
    const r = this.db.prepare(`SELECT d.id did, d.name dname, d.revoked drev, m.id mid, m.name mname, m.role role, m.revoked mrev, m.denied denied, m.granted granted, s.id sid, s.name sname
      FROM devices d JOIN members m ON m.id=d.member_id JOIN shops s ON s.id=d.shop_id WHERE d.token_hash=?`).get(hash(tok)) as Record<string, string | number> | undefined;
    if (!r) throw new ApiError(401, "bad_token");
    if (r.drev || r.mrev) throw new ApiError(403, "revoked", "this phone was removed by the owner");
    return { shopId: String(r.sid), shopName: String(r.sname), memberId: String(r.mid), memberName: String(r.mname), role: r.role as Role, deviceId: String(r.did), deviceName: String(r.dname), denied: JSON.parse(String(r.denied ?? "[]")) as string[], granted: JSON.parse(String(r.granted ?? "[]")) as string[] };
  }

  createInvite(a: Auth, role: Role = "helper") {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    const c = code(), exp = Date.now() + INVITE_TTL_MS;
    this.db.prepare("INSERT INTO invites VALUES (?,?,?,?,?,NULL)").run(hash(c), a.shopId, role, a.memberId, exp);
    return { code: c, expiresAt: exp, role };
  }

  private failed: number[] = [];
  join(p: { code: string; name: string; deviceName: string }) {
    const now = Date.now();
    this.failed = this.failed.filter((t) => now - t < 60_000);
    if (this.failed.length >= 20) throw new ApiError(429, "slow_down", "too many wrong codes; wait a minute");
    const c = String(p.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const name = String(p.name ?? "").trim(), dev = String(p.deviceName ?? "").trim();
    if (!name || !dev || name.length > 60 || dev.length > 60) throw new ApiError(400, "bad_input");
    return this.tx(() => {
      const inv = this.db.prepare("SELECT * FROM invites WHERE code_hash=?").get(hash(c)) as { shop_id: string; role: Role; expires_at: number; used_at: number | null } | undefined;
      if (!inv) { this.failed.push(now); throw new ApiError(404, "bad_code"); }
      if (inv.used_at) throw new ApiError(410, "code_used", "this code was already used");
      if (inv.expires_at < now) throw new ApiError(410, "code_expired");
      this.db.prepare("UPDATE invites SET used_at=? WHERE code_hash=?").run(now, hash(c));
      const memberId = "m_" + rid(), deviceId = "d_" + rid(), tok = token();
      const shop = this.db.prepare("SELECT name FROM shops WHERE id=?").get(inv.shop_id) as { name: string };
      this.db.prepare("INSERT INTO members (id,shop_id,name,role,created_at) VALUES (?,?,?,?,?)").run(memberId, inv.shop_id, name, inv.role, now);
      this.db.prepare("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES (?,?,?,?,?,?)").run(deviceId, inv.shop_id, memberId, dev, hash(tok), now);
      this.audit({ shopId: inv.shop_id, memberId, deviceId }, "helper_joined", { name, role: inv.role });
      return { shopId: inv.shop_id, shopName: shop.name, memberId, memberName: name, role: inv.role, deviceId, deviceName: dev, token: tok };
    });
  }

  devices(a: Auth) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    return (this.db.prepare(`SELECT d.id, d.name, d.revoked, d.last_seq lastSeq, d.last_sync_at lastSyncAt, d.created_at createdAt, m.name member, m.role
      FROM devices d JOIN members m ON m.id=d.member_id WHERE d.shop_id=? ORDER BY d.created_at`).all(a.shopId) as Record<string, unknown>[]).map((r) => ({ ...r, revoked: !!r.revoked }));
  }

  revoke(a: Auth, deviceId: string) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    if (deviceId === a.deviceId) throw new ApiError(400, "cannot_revoke_self");
    const r = this.db.prepare("UPDATE devices SET revoked=1 WHERE id=? AND shop_id=?").run(deviceId, a.shopId);
    if (!r.changes) throw new ApiError(404, "no_such_device");
    this.audit(a, "device_revoked", { deviceId });
    return { ok: true };
  }

  // ---------- sync ----------
  /** Validate and store. Each event is acknowledged on its own; the batch is one transaction so cursors are assigned atomically. */
  push(a: Auth, raw: unknown[]): { acks: Ack[]; cursor: number } {
    if (!Array.isArray(raw) || raw.length > 500) throw new ApiError(400, "bad_batch");
    const r = this.tx(() => {
      const acks = this.ingest(a.shopId, a.deviceId, raw, () => a, false, null);
      this.db.prepare("UPDATE devices SET last_sync_at=? WHERE id=?").run(Date.now(), a.deviceId);
      return { acks, cursor: this.latest(a.shopId) };
    });
    if (r.acks.some((k) => k.status === "accepted")) this.announce(a.shopId);
    return r;
  }

  /** The one place an event is judged. `pick` says which registered device an event claims to come from: for a direct push that is
   *  the authenticated phone; for a RELAYED push it is the event's own origin device, and the signature must prove it. */
  private ingest(shopId: string, callerDeviceId: string, raw: unknown[], pick: (item: unknown) => Auth | string, requireSig: boolean, via: string | null): Ack[] {
    const acks: Ack[] = [], now = Date.now();
    const quarantine = (devId: string, e: unknown, reason: string, seq?: number) => {
      const o = (e ?? {}) as Partial<Ev>;
      this.db.prepare("INSERT INTO quarantine (shop_id,device_id,event_id,device_seq,reason,body,at) VALUES (?,?,?,?,?,?,?)").run(shopId, devId, String(o.id ?? ""), seq ?? null, reason, JSON.stringify(e).slice(0, 20000), now);
    };
    const lastSeq = (devId: string) => (this.db.prepare("SELECT last_seq FROM devices WHERE id=?").get(devId) as { last_seq: number }).last_seq;
    const setSeq = (devId: string, n: number) => this.db.prepare("UPDATE devices SET last_seq=? WHERE id=?").run(n, devId);
    for (const item of raw) {
      const p = parseEv(item), idOf = String((item as { id?: unknown })?.id ?? "?");
      const o = pick(item);
      if (typeof o === "string") { quarantine(callerDeviceId, item, o); acks.push({ id: idOf, status: "rejected", reason: o }); continue; }
      const a = o;
      if (!p.ok) {
        // a malformed event can not be placed in anyone's history; if its seq is next, it still consumes that seq so later events are not blocked
        const seq = Number((item as { seq?: unknown })?.seq);
        quarantine(a.deviceId, item, "invalid: " + p.error, seq);
        // ... but never for a RELAYED entry: its content is unverifiable, so a relay could burn the origin phone's next number with garbage
        if (!requireSig && Number.isInteger(seq) && seq === lastSeq(a.deviceId) + 1 && (item as { deviceId?: string }).deviceId === a.deviceId) setSeq(a.deviceId, seq);
        acks.push({ id: idOf, status: "rejected", reason: p.error });
        continue;
      }
      const ev = p.ev;
      const key = (this.db.prepare("SELECT pubkey FROM devices WHERE id=?").get(a.deviceId) as { pubkey: string | null }).pubkey;
      const sigBad = requireSig && !key ? "the origin phone has no registered key, so its entries cannot be relayed"
        : key && !ev.sig ? "this phone registered a key, so unsigned entries are refused"
        : key && !verifyEvent(ev, key) ? "signature does not match the origin phone (the entry was altered or forged)" : null;
      const bad =
        sigBad ??
        (ev.deviceId !== a.deviceId ? "device does not match this phone's credentials" :
        ev.actorId !== a.memberId || ev.actorName !== a.memberName ? "actor does not match the signed-in person" :
        ev.actorRole !== a.role ? "role does not match" :
        ev.deviceName !== a.deviceName ? "device name does not match" : allowed(a.role, ev, a.denied));
      const body = JSON.stringify(ev), bh = hash(body);
      const existing = this.db.prepare("SELECT cursor, body_hash FROM events WHERE shop_id=? AND event_id=?").get(shopId, ev.id) as { cursor: number; body_hash: string } | undefined;
      if (existing) {
        if (existing.body_hash === bh) acks.push({ id: ev.id, status: "duplicate", cursor: existing.cursor });
        else { quarantine(a.deviceId, ev, "same id, different content", ev.seq); acks.push({ id: ev.id, status: "quarantined", reason: "an entry with this id already exists with different content" }); }
        continue;
      }
      const last = lastSeq(a.deviceId);
      if (ev.seq <= last) { quarantine(a.deviceId, ev, "sequence already used by a different event", ev.seq); acks.push({ id: ev.id, status: "quarantined", reason: "device sequence already used" }); continue; }
      if (ev.seq > last + 1) { acks.push({ id: ev.id, status: "gap", expectedSeq: last + 1 }); continue; }
      // A rejected entry normally consumes its sequence number so the phone's later entries are not blocked. NOT when the signature failed:
      // then the entry is not provably from that phone, and a relay must not be able to burn the real entry's number with a tampered copy.
      if (bad) { quarantine(a.deviceId, ev, bad, ev.seq); if (!sigBad) setSeq(a.deviceId, ev.seq); acks.push({ id: ev.id, status: "rejected", reason: bad }); continue; }
      const dupOp = this.db.prepare("SELECT 1 FROM events WHERE shop_id=? AND op_id=?").get(shopId, ev.opId);
      if (dupOp) { quarantine(a.deviceId, ev, "operation id reused", ev.seq); setSeq(a.deviceId, ev.seq); acks.push({ id: ev.id, status: "quarantined", reason: "operation already recorded" }); continue; }
      const r = this.db.prepare("INSERT INTO events (shop_id,event_id,op_id,device_id,device_seq,actor_id,kind,body,body_hash,received_at,via) VALUES (?,?,?,?,?,?,?,?,?,?,?)")
        .run(shopId, ev.id, ev.opId, ev.deviceId, ev.seq, ev.actorId, ev.data.k, body, bh, now, via);
      setSeq(a.deviceId, ev.seq);
      acks.push({ id: ev.id, status: "accepted", cursor: Number(r.lastInsertRowid) });
    }
    return acks;
  }

  // ---------- device keys, relay, permissions, reports, backups, audit (Phase 1 backend) ----------
  private audit(a: Pick<Auth, "shopId" | "memberId" | "deviceId">, action: string, detail?: unknown) {
    this.db.prepare("INSERT INTO audit (shop_id,member_id,device_id,action,detail,at) VALUES (?,?,?,?,?,?)").run(a.shopId, a.memberId, a.deviceId, action, detail === undefined ? null : JSON.stringify(detail).slice(0, 2000), Date.now());
  }
  /** The server's own signing identity (proofs for relayed acknowledgements and pull pages). Created once, kept in the database. */
  serverIdentity(): Identity {
    const row = this.db.prepare("SELECT value FROM meta WHERE key='server_identity'").get() as { value: string } | undefined;
    if (row) return JSON.parse(row.value) as Identity;
    const id = newIdentity();
    this.db.prepare("INSERT OR IGNORE INTO meta (key,value) VALUES ('server_identity',?)").run(JSON.stringify(id));
    return JSON.parse((this.db.prepare("SELECT value FROM meta WHERE key='server_identity'").get() as { value: string }).value) as Identity;
  }
  serverKey() { return { publicKey: this.serverIdentity().pub, algorithm: "ed25519" }; }

  /** A phone registers its PUBLIC key once. It can never be replaced silently (a stolen token must not be able to swap it). */
  registerKey(a: Auth, pub: unknown) {
    if (!isPub(pub)) throw new ApiError(400, "bad_input", "public key must be 64 hex characters");
    const cur = (this.db.prepare("SELECT pubkey FROM devices WHERE id=?").get(a.deviceId) as { pubkey: string | null }).pubkey;
    if (cur && cur !== pub) throw new ApiError(409, "key_exists", "this phone already has a different key registered");
    if (!cur) { this.db.prepare("UPDATE devices SET pubkey=? WHERE id=?").run(pub, a.deviceId); this.audit(a, "key_registered", { pub }); }
    return { ok: true, deviceId: a.deviceId };
  }
  /** Who is in the shop and how to verify them: needed by a phone that talks to another phone with no server in between. */
  directory(a: Auth) {
    const rows = this.db.prepare(`SELECT d.id deviceId, d.name deviceName, d.pubkey, d.revoked drev, m.id memberId, m.name memberName, m.role, m.revoked mrev, m.denied, m.granted
      FROM devices d JOIN members m ON m.id=d.member_id WHERE d.shop_id=? ORDER BY d.created_at`).all(a.shopId) as Record<string, string | number | null>[];
    return { serverKey: this.serverKey().publicKey, devices: rows.map((r) => ({ deviceId: r.deviceId, deviceName: r.deviceName, memberId: r.memberId, memberName: r.memberName, role: r.role, pubkey: r.pubkey, revoked: !!(r.drev || r.mrev), denied: JSON.parse(String(r.denied)), granted: JSON.parse(String(r.granted ?? "[]")) })) };
  }
  private originAuth(shopId: string, deviceId: string): Auth | string {
    const r = this.db.prepare(`SELECT d.id did, d.name dname, d.revoked drev, m.id mid, m.name mname, m.role role, m.revoked mrev, m.denied denied, m.granted granted, s.id sid, s.name sname
      FROM devices d JOIN members m ON m.id=d.member_id JOIN shops s ON s.id=d.shop_id WHERE d.id=? AND d.shop_id=?`).get(deviceId, shopId) as Record<string, string | number> | undefined;
    if (!r) return "unknown origin phone for this shop";
    if (r.drev || r.mrev) return "the origin phone was removed by the owner";
    return { shopId: String(r.sid), shopName: String(r.sname), memberId: String(r.mid), memberName: String(r.mname), role: r.role as Role, deviceId: String(r.did), deviceName: String(r.dname), denied: JSON.parse(String(r.denied)), granted: JSON.parse(String(r.granted ?? "[]")) };
  }

  /** A nearby phone forwards entries written by ANOTHER phone. Trust comes from the signature of the origin phone, never from the relay. */
  relayPush(relay: Auth, items: unknown[]) {
    if (!Array.isArray(items) || items.length > 500) throw new ApiError(400, "bad_batch");
    const seed = this.serverIdentity().seed;
    const out = this.tx(() => {
      const envs = items.map((x) => (x && typeof x === "object" && "ev" in (x as object) ? (x as { ev: unknown; hops?: number }) : { ev: x, hops: 0 }));
      const hopsBad = (e: { hops?: number }) => Number(e.hops ?? 0) > 1 ? "relay loop: an entry may be forwarded by one phone only" : null;
      // an owner's entry that carries cost data comes sealed to THIS server: open it, and the signature on the full entry decides
      const seedHex = seed;
      const evs = envs.map((e) => { const x = (e as { x?: Sealed }).x; if (!x) return e.ev; try { return JSON.parse(openSealed(x, seedHex)) as unknown; } catch { return e.ev; } });
      const reasons = new Map<unknown, string>(); envs.forEach((e, i) => { const h = hopsBad(e); if (h) reasons.set(evs[i], h); });
      const acks = this.ingest(relay.shopId, relay.deviceId, evs, (item) => reasons.get(item) ?? this.originAuth(relay.shopId, String((item as { deviceId?: unknown })?.deviceId ?? "")), true, relay.deviceId);
      this.db.prepare("UPDATE devices SET last_sync_at=? WHERE id=?").run(Date.now(), relay.deviceId);
      const proved = acks.map((k) => ({ ...k, proof: signText("ack", ackText(relay.shopId, k.id, k.status, "cursor" in k ? k.cursor : undefined), seed) }));
      this.audit(relay, "relay_push", { events: evs.length, accepted: acks.filter((k) => k.status === "accepted").length });
      return { acks: proved, cursor: this.latest(relay.shopId), serverKey: this.serverKey().publicKey };
    });
    if (out.acks.some((k) => k.status === "accepted")) this.announce(relay.shopId);
    return out;
  }
  /** Pull on behalf of another phone. The page is sealed to THAT phone's key, so the relay carries it without being able to read it. */
  relayPull(relay: Auth, forDeviceId: string, after: number, limit = 300) {
    const t = this.originAuth(relay.shopId, forDeviceId);
    if (typeof t === "string") throw new ApiError(404, "no_such_device", t);
    const key = (this.db.prepare("SELECT pubkey FROM devices WHERE id=?").get(forDeviceId) as { pubkey: string | null }).pubkey;
    if (!key) throw new ApiError(409, "no_key", "the target phone has no registered key");
    const lim = Math.max(1, Math.min(500, limit | 0)), from = Math.max(0, after | 0);
    const rows = this.db.prepare("SELECT cursor, body FROM events WHERE shop_id=? AND cursor>? ORDER BY cursor LIMIT ?").all(relay.shopId, from, lim + 1) as { cursor: number; body: string }[];
    const page = rows.slice(0, lim), nextCursor = page.length ? page[page.length - 1].cursor : from;
    const plain = JSON.stringify({ shopId: relay.shopId, forDeviceId, events: page.flatMap((r) => { const v = viewFor(t.role, policyOf(t), JSON.parse(r.body) as Ev); return v ? [{ cursor: r.cursor, ev: v }] : []; }), nextCursor, serverCursor: this.latest(relay.shopId) });
    const sealed = seal(plain, key);
    this.audit(relay, "relay_pull", { forDeviceId, events: page.length });
    return { forDeviceId, sealed, serverSig: signText("page", sealedText(sealed, forDeviceId), this.serverIdentity().seed), nextCursor, hasMore: rows.length > lim, serverKey: this.serverKey().publicKey };
  }

  setPermissions(a: Auth, memberId: string, denied: unknown, granted: unknown = []) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    if (!Array.isArray(denied) || !denied.every(isPermission)) throw new ApiError(400, "bad_input", `denied must be a list of: ${PERMISSIONS.join(", ")}`);
    if (!Array.isArray(granted) || !granted.every(isOptIn)) throw new ApiError(400, "bad_input", `granted must be a list of: ${OPT_IN.join(", ")}`);
    const m = this.db.prepare("SELECT role FROM members WHERE id=? AND shop_id=?").get(memberId, a.shopId) as { role: Role } | undefined;
    if (!m) throw new ApiError(404, "no_such_member");
    if (m.role === "owner") throw new ApiError(400, "owner_unrestricted", "the owner cannot be restricted");
    const list = [...new Set(denied)].sort(), gl = [...new Set(granted)].sort();
    this.db.prepare("UPDATE members SET denied=?, granted=? WHERE id=?").run(JSON.stringify(list), JSON.stringify(gl), memberId);
    this.audit(a, "permissions_changed", { memberId, denied: list, granted: gl });
    return { memberId, denied: list, granted: gl };
  }
  members(a: Auth): { id: string; name: string; role: Role; revoked: boolean; denied: string[]; granted: string[]; createdAt: number }[] {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    return (this.db.prepare("SELECT id, name, role, revoked, denied, granted, created_at createdAt FROM members WHERE shop_id=? ORDER BY created_at").all(a.shopId) as { id: string; name: string; role: Role; revoked: number; denied: string; granted: string; createdAt: number }[])
      .map((m) => ({ ...m, revoked: !!m.revoked, denied: JSON.parse(m.denied) as string[], granted: JSON.parse(m.granted) as string[] }));
  }
  /** What THIS caller is allowed to do and see (for the app to hide controls; the server enforces regardless). */
  me(a: Auth) {
    const p = policyOf(a);
    const can = (v: Parameters<typeof canSee>[2]) => canSee(a.role, p, v);
    return { shopId: a.shopId, shopName: a.shopName, role: a.role, memberId: a.memberId, deviceId: a.deviceId, denied: a.denied, granted: a.granted,
      view: { customers: can("view_customers"), balances: can("view_balances"), inventory: can("view_inventory"), costs: can("view_costs"), profit: can("view_profit"), export: can("export_records") } };
  }
  activity(a: Auth, limit = 100, before = 0) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    const lim = Math.max(1, Math.min(500, limit | 0));
    return (before ? this.db.prepare("SELECT id, member_id memberId, device_id deviceId, action, detail, at FROM audit WHERE shop_id=? AND id<? ORDER BY id DESC LIMIT ?").all(a.shopId, before, lim)
      : this.db.prepare("SELECT id, member_id memberId, device_id deviceId, action, detail, at FROM audit WHERE shop_id=? ORDER BY id DESC LIMIT ?").all(a.shopId, lim)) as Record<string, unknown>[];
  }

  // ---------- read models: cached, incremental, and always rebuildable from the event log ----------
  private evCache = new Map<string, { cursor: number; evs: Ev[] }>();
  /** All events of a shop in cursor order. Kept in memory and extended by cursor, so a request after one new entry parses ONE entry, not the whole history. */
  private shopEvents(shopId: string): Ev[] {
    const c = this.evCache.get(shopId) ?? { cursor: 0, evs: [] };
    const rows = this.db.prepare("SELECT cursor, body FROM events WHERE shop_id=? AND cursor>? ORDER BY cursor").all(shopId, c.cursor) as { cursor: number; body: string }[];
    for (const r of rows) { c.evs.push(JSON.parse(r.body) as Ev); c.cursor = r.cursor; }
    this.evCache.set(shopId, c);
    return c.evs;
  }
  private reportCache = new Map<string, { cursor: number; value: unknown }>();
  private memo<T>(shopId: string, key: string, fn: (evs: Ev[]) => T): T {
    const evs = this.shopEvents(shopId), cur = this.evCache.get(shopId)!.cursor, k = shopId + "|" + key, hit = this.reportCache.get(k);
    if (hit && hit.cursor === cur) return hit.value as T;
    if (this.reportCache.size > 400) this.reportCache.clear();
    const value = fn(evs); this.reportCache.set(k, { cursor: cur, value }); return value;
  }
  /** Bring day_summary up to the newest event by replaying only the entries after its cursor. A reversal that arrives before its target is remembered, so order never matters. */
  private catchUp(shopId: string) {
    const st = this.db.prepare("SELECT cursor FROM summary_state WHERE shop_id=?").get(shopId) as { cursor: number } | undefined;
    const from = st?.cursor ?? 0, rows = this.db.prepare("SELECT cursor, body FROM events WHERE shop_id=? AND cursor>? ORDER BY cursor").all(shopId, from) as { cursor: number; body: string }[];
    if (!rows.length) return;
    const IST = (at: number) => new Date(at + 5.5 * 3600_000).toISOString().slice(0, 10);
    const bump = this.db.prepare(`INSERT INTO day_summary (shop_id,day,sales_paise,cash_paise,credit_paise,bills,payments_paise,payment_count) VALUES (?,?,?,?,?,?,?,?)
      ON CONFLICT(shop_id,day) DO UPDATE SET sales_paise=sales_paise+excluded.sales_paise, cash_paise=cash_paise+excluded.cash_paise, credit_paise=credit_paise+excluded.credit_paise, bills=bills+excluded.bills, payments_paise=payments_paise+excluded.payments_paise, payment_count=payment_count+excluded.payment_count`);
    const contrib = (e: Ev, sign: 1 | -1) => {
      const x = e.data, d = IST(e.at);
      if (x.k === "SALE") bump.run(shopId, d, sign * x.totalPaise, sign * x.paidPaise, sign * (x.totalPaise - x.paidPaise), sign, 0, 0);
      else if (x.k === "CREDIT_GIVEN" && !x.note?.startsWith("opening")) bump.run(shopId, d, 0, 0, sign * x.amountPaise, 0, 0, 0);
      else if (x.k === "PAYMENT") bump.run(shopId, d, 0, 0, 0, 0, sign * x.amountPaise, sign);
    };
    this.tx(() => {
      for (const r of rows) {
        const e = JSON.parse(r.body) as Ev;
        if (e.data.k === "REVERSAL") {
          const t = e.data.targetId;
          if (this.db.prepare("SELECT 1 FROM reversed WHERE shop_id=? AND target_id=?").get(shopId, t)) continue;       // a duplicate reversal changes nothing
          this.db.prepare("INSERT INTO reversed VALUES (?,?,?)").run(shopId, t, e.id);
          const tr = this.db.prepare("SELECT body FROM events WHERE shop_id=? AND event_id=? AND cursor<=?").get(shopId, t, r.cursor) as { body: string } | undefined;
          if (tr) contrib(JSON.parse(tr.body) as Ev, -1);
        } else if (!this.db.prepare("SELECT 1 FROM reversed WHERE shop_id=? AND target_id=?").get(shopId, e.id)) contrib(e, 1);
      }
      this.db.prepare("INSERT INTO summary_state VALUES (?,?) ON CONFLICT(shop_id) DO UPDATE SET cursor=excluded.cursor").run(shopId, rows[rows.length - 1].cursor);
    });
  }
  /** Headline numbers per day from the incremental table: O(days), independent of how many events exist. Same figures as report(), checked by tests. */
  summary(a: Auth, fromDay?: string, toDay?: string) {
    this.catchUp(a.shopId);
    const rows = this.db.prepare("SELECT day, sales_paise salesPaise, cash_paise cashPaise, credit_paise creditPaise, bills, payments_paise paymentsPaise, payment_count paymentCount FROM day_summary WHERE shop_id=? AND day>=? AND day<=? ORDER BY day")
      .all(a.shopId, fromDay ?? "0000-00-00", toDay ?? "9999-99-99") as Record<string, number | string>[];
    const sum = (k: string) => rows.reduce((t, r) => t + Number(r[k]), 0);
    return { cursor: this.latest(a.shopId), days: rows, totals: { salesPaise: sum("salesPaise"), cashPaise: sum("cashPaise"), creditPaise: sum("creditPaise"), bills: sum("bills"), paymentsPaise: sum("paymentsPaise"), paymentCount: sum("paymentCount") } };
  }
  /** Mask a full report down to what this person may see. Computed from the full event set so figures are right; only the display is cut. */
  private mask(r: ReturnType<typeof buildReport>, a: Auth): ReturnType<typeof buildReport> & { hidden: string[] } {
    const p = policyOf(a), hidden: string[] = [];
    const out = JSON.parse(JSON.stringify(r)) as ReturnType<typeof buildReport> & { hidden: string[] };
    if (a.role !== "owner") {
      if (!canSee(a.role, p, "view_balances")) { out.outstanding = { totalPaise: 0, advancePaise: 0, byCustomer: [] }; hidden.push("outstanding"); }
      else if (!canSee(a.role, p, "view_customers")) out.outstanding.byCustomer = out.outstanding.byCustomer.map((c, i) => ({ ...c, name: `Customer ${i + 1}` }));
      if (!canSee(a.role, p, "view_inventory")) { out.inventory = { lowStock: [], valuationPaise: 0, valuedItems: 0, unvaluedItems: 0 }; hidden.push("inventory"); }
      if (!canSee(a.role, p, "view_costs")) { out.inventory.valuationPaise = 0; out.inventory.valuedItems = 0; out.inventory.unvaluedItems = 0; hidden.push("valuation"); }
      if (!(canSee(a.role, p, "view_costs") && canSee(a.role, p, "view_profit"))) { out.profit = null; hidden.push("profit"); }
    }
    out.hidden = hidden;
    return out;
  }
  /** Business report from the shop's full event set (memoised per newest entry). Cost, valuation and profit follow the caller's rights. */
  report(a: Auth, from?: number, to?: number) {
    const full = this.memo(a.shopId, `report|${from ?? ""}|${to ?? ""}`, (evs) => buildReport(evs, { from, to, withCost: true }));
    return this.mask(full, a);
  }
  /** Customers with balances, for someone allowed to see them. */
  customers(a: Auth) {
    const p = policyOf(a);
    if (!canSee(a.role, p, "view_customers")) throw new ApiError(403, "not_allowed", 'the owner has switched off "view_customers" for this person');
    const book = this.memo(a.shopId, "book", (evs) => project(evs));
    const bal = canSee(a.role, p, "view_balances");
    return { customers: [...book.customers.values()].map((c) => ({ customerId: c.customerId, name: c.name, phone: c.phone, duePaise: bal ? book.due.get(c.customerId)?.value ?? 0 : null, disputed: bal ? !!book.due.get(c.customerId)?.disputed : null })).sort((x, y) => (x.customerId < y.customerId ? -1 : 1)) };
  }
  /** Products with stock and (only if allowed) cost price. */
  inventory(a: Auth) {
    const p = policyOf(a);
    if (!canSee(a.role, p, "view_inventory")) throw new ApiError(403, "not_allowed", 'the owner has switched off "view_inventory" for this person');
    const book = this.memo(a.shopId, "book", (evs) => project(evs)), cost = canSee(a.role, p, "view_costs");
    return { products: [...book.products.values()].map((x) => ({ productId: x.productId, name: x.name, baseUnit: x.baseUnit, ratePaise: x.ratePaise, rateBase: x.rateBase, stockBase: book.stock.get(x.productId)?.value ?? 0, disputed: !!book.stock.get(x.productId)?.disputed, lowStockBase: x.lowStockBase, categoryId: x.categoryId, variantOf: x.variantOf, costPaise: cost ? x.costPaise ?? null : null })).sort((x, y) => (x.productId < y.productId ? -1 : 1)) };
  }
  /** Suppliers, purchases, categories, variants, unit conversions and supplier history. Money figures follow "view_costs". */
  catalog(a: Auth) {
    const p = policyOf(a);
    if (!canSee(a.role, p, "view_inventory")) throw new ApiError(403, "not_allowed", 'the owner has switched off "view_inventory" for this person');
    const money = canSee(a.role, p, "view_costs");
    return this.memo(a.shopId, "catalog|" + money, (evs) => buildCatalog(this.memo(a.shopId, "book", () => project(evs)), money));
  }
  /** All entries this person is allowed to hold, as JSON lines. Export is an owner right unless granted ("export_records"). */
  exportRecords(a: Auth) {
    if (!canSee(a.role, policyOf(a), "export_records")) throw new ApiError(403, "not_allowed", 'exporting records needs the owner\'s permission ("export_records")');
    const out: Ev[] = [];
    for (const e of this.shopEvents(a.shopId)) { const v = viewFor(a.role, policyOf(a), e); if (v) out.push(v); }
    this.audit(a, "export", { events: out.length });
    return { shopId: a.shopId, count: out.length, cursor: this.latest(a.shopId), events: out };
  }
  /** Open and settled conflicts exactly as the phones compute them (same project()). Helpers see them; only the owner can resolve (a RESOLUTION event). */
  conflicts(a: Auth) {
    const book = this.memo(a.shopId, "book", (evs) => project(evs));
    const p = policyOf(a);
    const hide = (c: { entity: string }) => a.role !== "owner" && ((c.entity.startsWith("due:") && !canSee(a.role, p, "view_balances")) || (c.entity.startsWith("stock:") && !canSee(a.role, p, "view_inventory")));
    const list = book.conflicts.filter((c) => !hide(c));
    return { conflicts: list, openCount: list.filter((c) => c.open).length };
  }
  /** Consistent snapshot of the whole server database into data/backups, recorded for the owner. */
  makeBackup(a: Auth, dir: string) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    const file = path.join(dir, "backups", `manual-${new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "").replace("T", "-")}-${rid().slice(0, 4)}.sqlite`);
    this.backup(file);
    const bytes = fs.statSync(file).size, n = Number((this.db.prepare("SELECT COUNT(*) c FROM events WHERE shop_id=?").get(a.shopId) as { c: number }).c);
    this.db.prepare("INSERT INTO backups (shop_id,file,bytes,events,by_member,at) VALUES (?,?,?,?,?,?)").run(a.shopId, path.basename(file), bytes, n, a.memberId, Date.now());
    this.audit(a, "backup_created", { file: path.basename(file) });
    return { file: path.basename(file), bytes, events: n };
  }
  backups(a: Auth) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    return this.db.prepare("SELECT id, file, bytes, events, at FROM backups WHERE shop_id=? ORDER BY id DESC LIMIT 100").all(a.shopId) as Record<string, unknown>[];
  }

  latest(shopId: string): number {
    return Number((this.db.prepare("SELECT COALESCE(MAX(cursor),0) c FROM events WHERE shop_id=?").get(shopId) as { c: number }).c);
  }

  /** One page of events after a cursor, in cursor order, redacted to what this role may hold. */
  pull(a: Auth, after: number, limit = 300) {
    const lim = Math.max(1, Math.min(1000, limit | 0));
    const rows = this.db.prepare("SELECT cursor, body FROM events WHERE shop_id=? AND cursor>? ORDER BY cursor LIMIT ?").all(a.shopId, Math.max(0, after | 0), lim + 1) as { cursor: number; body: string }[];
    const page = rows.slice(0, lim);
    this.db.prepare("UPDATE devices SET last_sync_at=? WHERE id=?").run(Date.now(), a.deviceId);
    const last = this.db.prepare("SELECT last_seq FROM devices WHERE id=?").get(a.deviceId) as { last_seq: number };
    return {
      events: page.flatMap((r) => { const v = viewFor(a.role, policyOf(a), JSON.parse(r.body) as Ev); return v ? [{ cursor: r.cursor, ev: v }] : []; }),
      nextCursor: page.length ? page[page.length - 1].cursor : Math.max(0, after | 0),
      hasMore: rows.length > lim,
      serverCursor: this.latest(a.shopId),
      deviceLastSeq: last.last_seq,
      me: { shopId: a.shopId, shopName: a.shopName, role: a.role, memberId: a.memberId, deviceId: a.deviceId },
    };
  }

  quarantined(a: Auth) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    return this.db.prepare("SELECT id, device_id deviceId, event_id eventId, reason, at FROM quarantine WHERE shop_id=? ORDER BY id DESC LIMIT 100").all(a.shopId);
  }
}

const g = globalThis as unknown as { __tarazuStore?: Store };
export function getStore(): Store {
  if (!g.__tarazuStore) {
    const dir = process.env.TARAZU_DATA_DIR || path.join(process.cwd(), "data");
    g.__tarazuStore = new Store(path.join(dir, process.env.TARAZU_DB || "tarazu.sqlite"));
  }
  return g.__tarazuStore;
}
