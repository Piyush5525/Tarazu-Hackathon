// Durable shop server: SQLite (Node's built-in driver, no native build), one process, one data directory.
// Server-only. Never import from client code.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allowed, parseEv, redactFor } from "@/core/ledger/schema";
import type { Ev, Role } from "@/core/ledger/types";

type Db = import("node:sqlite").DatabaseSync;
const sqlite = (process as unknown as { getBuiltinModule(n: string): typeof import("node:sqlite") }).getBuiltinModule("node:sqlite");

const hash = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));
const token = () => randomBytes(32).toString("base64url");
const rid = () => randomBytes(9).toString("base64url");

export const MIN_PASSWORD = 6;
export const MAX_LOGIN_TRIES = 8;

/** Indian mobile numbers: +91 / 0 prefixes dropped; 10 digits starting 6-9. Returns null if it is not one. */
export function normPhone(raw: unknown): string | null {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** What a person types to log in: an email (lower-cased) or an Indian mobile number (10 digits). Null if it is neither. */
export function normLogin(raw: unknown): string | null {
  const t = String(raw ?? "").trim();
  if (!t) return null;
  if (t.includes("@")) return t.length <= 120 && EMAIL.test(t) ? t.toLowerCase() : null;
  return normPhone(t);
}
export const maskLogin = (l: string) => l.includes("@") ? l.replace(/^(.{1,2}).*(@.*)$/, "$1•••$2") : l.slice(0, 2) + "••••" + l.slice(-4);

const pwHash = (pw: string, salt: string) => scryptSync(pw, salt, 32).toString("hex");
function pwArg(raw: unknown): string {
  const pw = String(raw ?? "");
  if (pw.length < MIN_PASSWORD) throw new ApiError(400, "weak_password", `password needs at least ${MIN_PASSWORD} characters`);
  if (pw.length > 128) throw new ApiError(400, "bad_input", "password is too long");
  return pw;
}

export type Auth = { shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string };
export class ApiError extends Error { constructor(public status: number, public code: string, msg?: string, public extra?: Record<string, unknown>) { super(msg ?? code); } }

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
/** Version 2 (kept as shipped): phone numbers and the OTP table. The OTP table is no longer used; it stays so old databases keep opening. */
const V2_OTP = (db: Db) => {
  const cols = db.prepare("PRAGMA table_info(members)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "phone")) db.exec("ALTER TABLE members ADD COLUMN phone TEXT");   // idempotent, like version 1
  db.exec(V2_TABLES);
};
const V2_TABLES = `
CREATE UNIQUE INDEX IF NOT EXISTS members_phone ON members (phone) WHERE phone IS NOT NULL AND revoked = 0;
CREATE TABLE IF NOT EXISTS otps (id TEXT PRIMARY KEY, shop_id TEXT NOT NULL REFERENCES shops(id), member_id TEXT NOT NULL REFERENCES members(id),
  code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS otps_member ON otps (member_id, created_at);
`;
/** Version 3: email-or-phone + password login. Additive: members made earlier have no password until they set one while signed in. A phone saved by version 2 becomes the login name. */
const V3_PASSWORD = (db: Db) => {
  const cols = (db.prepare("PRAGMA table_info(members)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("login")) db.exec("ALTER TABLE members ADD COLUMN login TEXT");
  if (!cols.includes("pass_salt")) db.exec("ALTER TABLE members ADD COLUMN pass_salt TEXT");
  if (!cols.includes("pass_hash")) db.exec("ALTER TABLE members ADD COLUMN pass_hash TEXT");
  if (!cols.includes("fails")) db.exec("ALTER TABLE members ADD COLUMN fails INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("locked_until")) db.exec("ALTER TABLE members ADD COLUMN locked_until INTEGER");
  db.exec("UPDATE members SET login=phone WHERE login IS NULL AND phone IS NOT NULL");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS members_login ON members (login) WHERE login IS NOT NULL AND revoked = 0");
};
export const MIGRATIONS: (string | ((db: Db) => void))[] = [SCHEMA, V2_OTP, V3_PASSWORD];
export const SCHEMA_VERSION = MIGRATIONS.length;

export class Store {
  db: Db;
  constructor(file: string) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db = new sqlite.DatabaseSync(file);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;");
    this.migrate();
  }
  schemaVersion(): number { return Number((this.db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version); }
  private migrate() {
    const cur = this.schemaVersion();
    if (cur > MIGRATIONS.length) { this.db.close(); throw new Error(`this database is from a newer Tarazu (schema ${cur}, this build knows ${MIGRATIONS.length}); refusing to open it`); }
    for (let v = cur; v < MIGRATIONS.length; v++) {
      this.db.exec("BEGIN IMMEDIATE");
      try { const m = MIGRATIONS[v]; if (typeof m === "string") this.db.exec(m); else m(this.db); this.db.exec(`PRAGMA user_version = ${v + 1}`); this.db.exec("COMMIT"); } catch (e) { this.db.exec("ROLLBACK"); throw e; }
    }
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

  // ---------- pairing ----------
  createShop(p: { shopName: string; ownerName: string; deviceName: string; login?: string; password?: string }) {
    const names = [p.shopName, p.ownerName, p.deviceName].map((s) => String(s ?? "").trim());
    if (names.some((n) => !n || n.length > 60)) throw new ApiError(400, "bad_input", "names must be 1-60 characters");
    const cr = this.credArg(p.login, p.password);
    return this.tx(() => {
      const shopId = "s_" + rid(), memberId = "m_" + rid(), deviceId = "d_" + rid(), tok = token(), now = Date.now();
      this.db.prepare("INSERT INTO shops VALUES (?,?,?)").run(shopId, names[0], now);
      this.db.prepare("INSERT INTO members (id,shop_id,name,role,created_at,login,pass_salt,pass_hash) VALUES (?,?,?,?,?,?,?,?)").run(memberId, shopId, names[1], "owner", now, cr.login, cr.salt, cr.hash);
      this.db.prepare("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES (?,?,?,?,?,?)").run(deviceId, shopId, memberId, names[2], hash(tok), now);
      return { shopId, shopName: names[0], memberId, memberName: names[1], role: "owner" as Role, deviceId, deviceName: names[2], token: tok };
    });
  }

  auth(tok: string | null | undefined): Auth {
    if (!tok) throw new ApiError(401, "no_token");
    const r = this.db.prepare(`SELECT d.id did, d.name dname, d.revoked drev, m.id mid, m.name mname, m.role role, m.revoked mrev, s.id sid, s.name sname
      FROM devices d JOIN members m ON m.id=d.member_id JOIN shops s ON s.id=d.shop_id WHERE d.token_hash=?`).get(hash(tok)) as Record<string, string | number> | undefined;
    if (!r) throw new ApiError(401, "bad_token");
    if (r.drev || r.mrev) throw new ApiError(403, "revoked", "this phone was removed by the owner");
    return { shopId: String(r.sid), shopName: String(r.sname), memberId: String(r.mid), memberName: String(r.mname), role: r.role as Role, deviceId: String(r.did), deviceName: String(r.dname) };
  }

  // ---------- email-or-phone + password login ----------
  /** The owner makes a helper's account: name, email-or-mobile and password. The helper then logs in on their own phone. No codes.
   *  Giving an existing helper's login again sets a new password (for a helper who forgot theirs). */
  addHelper(a: Auth, p: { name: unknown; login: unknown; password: unknown }) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    const name = String(p.name ?? "").trim();
    if (!name || name.length > 60) throw new ApiError(400, "bad_input", "name must be 1-60 characters");
    const nl = normLogin(p.login);
    const same = nl ? this.db.prepare("SELECT id FROM members WHERE login=? AND shop_id=? AND role='helper' AND revoked=0").get(nl, a.shopId) as { id: string } | undefined : undefined;
    if (same && nl) {
      const pw = pwArg(p.password), salt = randomBytes(16).toString("hex");
      this.db.prepare("UPDATE members SET pass_salt=?, pass_hash=?, fails=0, locked_until=NULL, name=? WHERE id=?").run(salt, pwHash(pw, salt), name, same.id);
      return { ok: true, memberId: same.id, name, login: maskLogin(nl), reset: true };
    }
    const cr = this.credArg(p.login, p.password);
    if (!cr.login) throw new ApiError(400, "bad_login", "enter the helper's email or mobile number");
    const id = "m_" + rid();
    this.db.prepare("INSERT INTO members (id,shop_id,name,role,created_at,login,pass_salt,pass_hash) VALUES (?,?,?,?,?,?,?,?)").run(id, a.shopId, name, "helper", Date.now(), cr.login, cr.salt, cr.hash);
    return { ok: true, memberId: id, name, login: maskLogin(cr.login) };
  }

  /** Optional on create: both blank is fine, one without the other or a bad value is an error. */
  private credArg(rawLogin: unknown, rawPw: unknown): { login: string | null; salt: string | null; hash: string | null } {
    const blankL = rawLogin === undefined || rawLogin === null || String(rawLogin).trim() === "";
    const blankP = rawPw === undefined || rawPw === null || String(rawPw) === "";
    if (blankL && blankP) return { login: null, salt: null, hash: null };
    if (blankL) throw new ApiError(400, "bad_login", "enter your email or mobile number");
    const login = normLogin(rawLogin);
    if (!login) throw new ApiError(400, "bad_login", "enter a valid email or a 10-digit mobile number");
    if (this.db.prepare("SELECT 1 FROM members WHERE login=? AND revoked=0").get(login)) throw new ApiError(409, "login_taken", "this email or number is already used by someone in a shop");
    const pw = pwArg(rawPw), salt = randomBytes(16).toString("hex");
    return { login, salt, hash: pwHash(pw, salt) };
  }
  /** A signed-in person adds or changes their own login name and password. */
  setCredentials(a: Auth, rawLogin: unknown, rawPw: unknown) {
    const login = normLogin(rawLogin);
    if (!login) throw new ApiError(400, "bad_login", "enter a valid email or a 10-digit mobile number");
    const other = this.db.prepare("SELECT id FROM members WHERE login=? AND revoked=0").get(login) as { id: string } | undefined;
    if (other && other.id !== a.memberId) throw new ApiError(409, "login_taken", "this email or number is already used by someone in a shop");
    const pw = pwArg(rawPw), salt = randomBytes(16).toString("hex");
    this.db.prepare("UPDATE members SET login=?, pass_salt=?, pass_hash=? WHERE id=?").run(login, salt, pwHash(pw, salt), a.memberId);
    return { ok: true, login: maskLogin(login) };
  }
  myLogin(a: Auth): string | null {
    const r = this.db.prepare("SELECT login FROM members WHERE id=? AND pass_hash IS NOT NULL").get(a.memberId) as { login: string | null } | undefined;
    return r?.login ? maskLogin(r.login) : null;
  }

  private loginFails: number[] = [];
  /** Email or phone + password. On success this phone becomes a new device of that person.
   *  A wrong name and a wrong password get the same answer, so it can not be used to find out who has an account. */
  login(p: { login: unknown; password: unknown; deviceName: unknown }) {
    const now = Date.now();
    this.loginFails = this.loginFails.filter((t) => now - t < 60_000);
    if (this.loginFails.length >= MAX_LOGIN_TRIES * 3) throw new ApiError(429, "slow_down", "too many wrong tries; wait a minute");
    const login = normLogin(p.login), pw = String(p.password ?? ""), dev = String(p.deviceName ?? "").trim() || "Phone";
    if (!login) throw new ApiError(400, "bad_login", "enter a valid email or a 10-digit mobile number");
    if (!pw || pw.length > 128 || dev.length > 60) throw new ApiError(400, "bad_input");
    const m = this.db.prepare(`SELECT m.id mid, m.name mname, m.role role, m.pass_salt salt, m.pass_hash hash, m.fails fails, m.locked_until locked, s.id sid, s.name sname
      FROM members m JOIN shops s ON s.id=m.shop_id WHERE m.login=? AND m.revoked=0`).get(login) as
      { mid: string; mname: string; role: Role; salt: string | null; hash: string | null; fails: number | null; locked: number | null; sid: string; sname: string } | undefined;
    const bad = () => { this.loginFails.push(now); return new ApiError(401, "bad_login_or_password", "wrong email/number or password"); };
    if (!m || !m.salt || !m.hash) { pwHash(pw, "0".repeat(32)); throw bad(); }   // same work either way
    if (m.locked && m.locked > now) throw new ApiError(429, "locked", "too many wrong tries for this account; wait a few minutes", { retryAfter: m.locked - now });
    const x = Buffer.from(pwHash(pw, m.salt), "hex"), y = Buffer.from(m.hash, "hex");
    if (x.length !== y.length || !timingSafeEqual(x, y)) {
      const f = (m.fails ?? 0) + 1;
      this.db.prepare("UPDATE members SET fails=?, locked_until=? WHERE id=?").run(f >= MAX_LOGIN_TRIES ? 0 : f, f >= MAX_LOGIN_TRIES ? now + 5 * 60_000 : null, m.mid);
      throw bad();
    }
    return this.tx(() => {
      this.db.prepare("UPDATE members SET fails=0, locked_until=NULL WHERE id=?").run(m.mid);
      const deviceId = "d_" + rid(), tok = token();
      this.db.prepare("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES (?,?,?,?,?,?)").run(deviceId, m.sid, m.mid, dev, hash(tok), now);
      return { shopId: m.sid, shopName: m.sname, memberId: m.mid, memberName: m.mname, role: m.role, deviceId, deviceName: dev, token: tok };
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
    return { ok: true };
  }

  // ---------- sync ----------
  /** Validate and store. Each event is acknowledged on its own; the batch is one transaction so cursors are assigned atomically. */
  push(a: Auth, raw: unknown[]): { acks: Ack[]; cursor: number } {
    if (!Array.isArray(raw) || raw.length > 500) throw new ApiError(400, "bad_batch");
    return this.tx(() => {
      const acks: Ack[] = [];
      const now = Date.now();
      const dev = () => this.db.prepare("SELECT last_seq FROM devices WHERE id=?").get(a.deviceId) as { last_seq: number };
      const quarantine = (e: unknown, reason: string, seq?: number) => {
        const o = (e ?? {}) as Partial<Ev>;
        this.db.prepare("INSERT INTO quarantine (shop_id,device_id,event_id,device_seq,reason,body,at) VALUES (?,?,?,?,?,?,?)").run(a.shopId, a.deviceId, String(o.id ?? ""), seq ?? null, reason, JSON.stringify(e).slice(0, 20000), now);
      };
      for (const item of raw) {
        const p = parseEv(item);
        const idOf = String((item as { id?: unknown })?.id ?? "?");
        if (!p.ok) {
          // a malformed event can not be placed in anyone's history; if its seq is next, it still consumes that seq so later events are not blocked
          const seq = Number((item as { seq?: unknown })?.seq);
          const last = dev().last_seq;
          quarantine(item, "invalid: " + p.error, seq);
          if (Number.isInteger(seq) && seq === last + 1 && (item as { deviceId?: string }).deviceId === a.deviceId) this.db.prepare("UPDATE devices SET last_seq=? WHERE id=?").run(seq, a.deviceId);
          acks.push({ id: idOf, status: "rejected", reason: p.error });
          continue;
        }
        const ev = p.ev;
        const bad =
          ev.deviceId !== a.deviceId ? "device does not match this phone's credentials" :
          ev.actorId !== a.memberId || ev.actorName !== a.memberName ? "actor does not match the signed-in person" :
          ev.actorRole !== a.role ? "role does not match" :
          ev.deviceName !== a.deviceName ? "device name does not match" : allowed(a.role, ev);
        const body = JSON.stringify(ev), bh = hash(body);
        const existing = this.db.prepare("SELECT cursor, body_hash FROM events WHERE shop_id=? AND event_id=?").get(a.shopId, ev.id) as { cursor: number; body_hash: string } | undefined;
        if (existing) {
          if (existing.body_hash === bh) acks.push({ id: ev.id, status: "duplicate", cursor: existing.cursor });
          else { quarantine(ev, "same id, different content", ev.seq); acks.push({ id: ev.id, status: "quarantined", reason: "an entry with this id already exists with different content" }); }
          continue;
        }
        const last = dev().last_seq;
        if (ev.seq <= last) { quarantine(ev, "sequence already used by a different event", ev.seq); acks.push({ id: ev.id, status: "quarantined", reason: "device sequence already used" }); continue; }
        if (ev.seq > last + 1) { acks.push({ id: ev.id, status: "gap", expectedSeq: last + 1 }); continue; }
        if (bad) { quarantine(ev, bad, ev.seq); this.db.prepare("UPDATE devices SET last_seq=? WHERE id=?").run(ev.seq, a.deviceId); acks.push({ id: ev.id, status: "rejected", reason: bad }); continue; }
        const dupOp = this.db.prepare("SELECT 1 FROM events WHERE shop_id=? AND op_id=?").get(a.shopId, ev.opId);
        if (dupOp) { quarantine(ev, "operation id reused", ev.seq); this.db.prepare("UPDATE devices SET last_seq=? WHERE id=?").run(ev.seq, a.deviceId); acks.push({ id: ev.id, status: "quarantined", reason: "operation already recorded" }); continue; }
        const r = this.db.prepare("INSERT INTO events (shop_id,event_id,op_id,device_id,device_seq,actor_id,kind,body,body_hash,received_at) VALUES (?,?,?,?,?,?,?,?,?,?)")
          .run(a.shopId, ev.id, ev.opId, ev.deviceId, ev.seq, ev.actorId, ev.data.k, body, bh, now);
        this.db.prepare("UPDATE devices SET last_seq=? WHERE id=?").run(ev.seq, a.deviceId);
        acks.push({ id: ev.id, status: "accepted", cursor: Number(r.lastInsertRowid) });
      }
      this.db.prepare("UPDATE devices SET last_sync_at=? WHERE id=?").run(now, a.deviceId);
      return { acks, cursor: this.latest(a.shopId) };
    });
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
      events: page.map((r) => ({ cursor: r.cursor, ev: redactFor(a.role, JSON.parse(r.body) as Ev) })),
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
