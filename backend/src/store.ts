// Durable shop server: SQLite (Node's built-in driver, no native build), one process, one data directory.
// Server-only. Never import from client code.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allowed, parseEv, redactFor } from "@/core/ledger/schema";
import type { Ev, Role } from "@/core/ledger/types";

type Db = import("node:sqlite").DatabaseSync;
const sqlite = (process as unknown as { getBuiltinModule(n: string): typeof import("node:sqlite") }).getBuiltinModule("node:sqlite");

const hash = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));
const token = () => randomBytes(32).toString("base64url");
const rid = () => randomBytes(9).toString("base64url");
const ALPHA = "23456789ABCDEFGHJKMNPQRSTVWXYZ"; // no 0/O/1/I/L
const code = () => Array.from(randomBytes(8), (b) => ALPHA[b % ALPHA.length]).join("");

export const INVITE_TTL_MS = 15 * 60_000;
export const OTP_TTL_MS = 5 * 60_000;
export const OTP_MAX_TRIES = 5;
const OTP_RESEND_MS = 30_000;
const otpCode = () => String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));

/** Indian mobile numbers: +91 / 0 prefixes dropped; 10 digits starting 6-9. Returns null if it is not one. */
export function normPhone(raw: unknown): string | null {
  let d = String(raw ?? "").replace(/\D/g, "");
  if (d.length === 12 && d.startsWith("91")) d = d.slice(2);
  else if (d.length === 11 && d.startsWith("0")) d = d.slice(1);
  return /^[6-9]\d{9}$/.test(d) ? d : null;
}
export const maskPhone = (p: string) => p.slice(0, 2) + "••••" + p.slice(-4);

/** Where a fresh login code is shown. Never a paid service: by default the shop computer's own console. */
export type OtpNotice = { shopName: string; memberName: string; role: Role; phone: string; code: string; expiresAt: number };
export const consoleOtpSink = (n: OtpNotice) => {
  const line = "=".repeat(46);
  console.log(`\n${line}\n  TARAZU LOGIN CODE   ${n.code.slice(0, 3)} ${n.code.slice(3)}\n  for ${n.memberName} (${n.role}) · ${maskPhone(n.phone)} · ${n.shopName}\n  valid until ${new Date(n.expiresAt).toLocaleTimeString("en-IN")} · tell it only to that person\n${line}\n`);
};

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
/** Version 2: phone numbers for OTP login. Additive only: existing members simply have no phone until they add one. */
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
export const MIGRATIONS: (string | ((db: Db) => void))[] = [SCHEMA, V2_OTP];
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
  createShop(p: { shopName: string; ownerName: string; deviceName: string; phone?: string }) {
    const names = [p.shopName, p.ownerName, p.deviceName].map((s) => String(s ?? "").trim());
    if (names.some((n) => !n || n.length > 60)) throw new ApiError(400, "bad_input", "names must be 1-60 characters");
    const phone = this.phoneArg(p.phone);
    return this.tx(() => {
      const shopId = "s_" + rid(), memberId = "m_" + rid(), deviceId = "d_" + rid(), tok = token(), now = Date.now();
      this.db.prepare("INSERT INTO shops VALUES (?,?,?)").run(shopId, names[0], now);
      this.db.prepare("INSERT INTO members (id,shop_id,name,role,created_at,phone) VALUES (?,?,?,?,?,?)").run(memberId, shopId, names[1], "owner", now, phone);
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

  createInvite(a: Auth, role: Role = "helper") {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    const c = code(), exp = Date.now() + INVITE_TTL_MS;
    this.db.prepare("INSERT INTO invites VALUES (?,?,?,?,?,NULL)").run(hash(c), a.shopId, role, a.memberId, exp);
    return { code: c, expiresAt: exp, role };
  }

  private failed: number[] = [];
  join(p: { code: string; name: string; deviceName: string; phone?: string }) {
    const now = Date.now();
    this.failed = this.failed.filter((t) => now - t < 60_000);
    if (this.failed.length >= 20) throw new ApiError(429, "slow_down", "too many wrong codes; wait a minute");
    const c = String(p.code ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
    const name = String(p.name ?? "").trim(), dev = String(p.deviceName ?? "").trim();
    if (!name || !dev || name.length > 60 || dev.length > 60) throw new ApiError(400, "bad_input");
    const phone = this.phoneArg(p.phone);
    return this.tx(() => {
      const inv = this.db.prepare("SELECT * FROM invites WHERE code_hash=?").get(hash(c)) as { shop_id: string; role: Role; expires_at: number; used_at: number | null } | undefined;
      if (!inv) { this.failed.push(now); throw new ApiError(404, "bad_code"); }
      if (inv.used_at) throw new ApiError(410, "code_used", "this code was already used");
      if (inv.expires_at < now) throw new ApiError(410, "code_expired");
      this.db.prepare("UPDATE invites SET used_at=? WHERE code_hash=?").run(now, hash(c));
      const memberId = "m_" + rid(), deviceId = "d_" + rid(), tok = token();
      const shop = this.db.prepare("SELECT name FROM shops WHERE id=?").get(inv.shop_id) as { name: string };
      this.db.prepare("INSERT INTO members (id,shop_id,name,role,created_at,phone) VALUES (?,?,?,?,?,?)").run(memberId, inv.shop_id, name, inv.role, now, phone);
      this.db.prepare("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES (?,?,?,?,?,?)").run(deviceId, inv.shop_id, memberId, dev, hash(tok), now);
      return { shopId: inv.shop_id, shopName: shop.name, memberId, memberName: name, role: inv.role, deviceId, deviceName: dev, token: tok };
    });
  }

  // ---------- phone numbers and OTP login ----------
  /** Optional phone on create/join: blank is fine, a wrong or taken number is an error. */
  private phoneArg(raw: unknown): string | null {
    if (raw === undefined || raw === null || String(raw).trim() === "") return null;
    const p = normPhone(raw);
    if (!p) throw new ApiError(400, "bad_phone", "enter a 10-digit mobile number");
    if (this.db.prepare("SELECT 1 FROM members WHERE phone=? AND revoked=0").get(p)) throw new ApiError(409, "phone_taken", "this number is already used by someone in a shop");
    return p;
  }
  /** A signed-in person adds or changes their own login number. */
  setPhone(a: Auth, raw: unknown) {
    const p = normPhone(raw);
    if (!p) throw new ApiError(400, "bad_phone", "enter a 10-digit mobile number");
    const other = this.db.prepare("SELECT id FROM members WHERE phone=? AND revoked=0").get(p) as { id: string } | undefined;
    if (other && other.id !== a.memberId) throw new ApiError(409, "phone_taken", "this number is already used by someone in a shop");
    this.db.prepare("UPDATE members SET phone=? WHERE id=?").run(p, a.memberId);
    return { ok: true, phone: maskPhone(p) };
  }
  myPhone(a: Auth): string | null {
    const r = this.db.prepare("SELECT phone FROM members WHERE id=?").get(a.memberId) as { phone: string | null } | undefined;
    return r?.phone ? maskPhone(r.phone) : null;
  }

  /** Where codes go. Replaced in tests; the default prints on the shop computer. */
  otpSink: (n: OtpNotice) => void = consoleOtpSink;
  /** Plain codes live only in memory, only until they expire or are used, so an owner's phone can show them. The database keeps a hash. */
  private live = new Map<string, { code: string; shopId: string; memberName: string; role: Role; phone: string; expiresAt: number }>();
  private otpAsks: number[] = [];

  /** Ask for a login code. The answer is the same whether or not the number is known, so it can not be used to find out who has an account. */
  requestOtp(raw: unknown) {
    const now = Date.now();
    const phone = normPhone(raw);
    if (!phone) throw new ApiError(400, "bad_phone", "enter a 10-digit mobile number");
    this.otpAsks = this.otpAsks.filter((t) => now - t < 60_000);
    if (this.otpAsks.length >= 30) throw new ApiError(429, "slow_down", "too many requests; wait a minute");
    this.otpAsks.push(now);
    const generic = { ok: true, expiresAt: now + OTP_TTL_MS, resendAfter: OTP_RESEND_MS, phone: maskPhone(phone) };
    const m = this.db.prepare(`SELECT m.id mid, m.name mname, m.role role, s.id sid, s.name sname FROM members m JOIN shops s ON s.id=m.shop_id
      WHERE m.phone=? AND m.revoked=0`).get(phone) as { mid: string; mname: string; role: Role; sid: string; sname: string } | undefined;
    if (!m) return generic;
    const last = this.db.prepare("SELECT created_at FROM otps WHERE member_id=? ORDER BY created_at DESC LIMIT 1").get(m.mid) as { created_at: number } | undefined;
    if (last && now - last.created_at < OTP_RESEND_MS) throw new ApiError(429, "wait_resend", "a code was just sent; wait a few seconds");
    const hourly = (this.db.prepare("SELECT COUNT(*) n FROM otps WHERE member_id=? AND created_at>?").get(m.mid, now - 3600_000) as { n: number }).n;
    if (hourly >= 6) throw new ApiError(429, "slow_down", "too many codes this hour; ask the owner");
    const id = "o_" + rid(), c = otpCode(), exp = now + OTP_TTL_MS;
    this.tx(() => {
      this.db.prepare("UPDATE otps SET used_at=? WHERE member_id=? AND used_at IS NULL").run(now, m.mid);   // only the newest code works
      this.db.prepare("INSERT INTO otps (id,shop_id,member_id,code_hash,expires_at,created_at) VALUES (?,?,?,?,?,?)").run(id, m.sid, m.mid, hash(id + ":" + c), exp, now);
    });
    for (const [k, v] of this.live) if (v.expiresAt < now || (v.shopId === m.sid && v.memberName === m.mname)) this.live.delete(k);
    this.live.set(id, { code: c, shopId: m.sid, memberName: m.mname, role: m.role, phone, expiresAt: exp });
    try { this.otpSink({ shopName: m.sname, memberName: m.mname, role: m.role, phone, code: c, expiresAt: exp }); } catch { /* showing the code must not break the request */ }
    return generic;
  }

  private otpFails: number[] = [];
  /** Check a code; on success this phone becomes a new device of that person, exactly as after joining with an invite. */
  verifyOtp(p: { phone: unknown; code: unknown; deviceName: unknown }) {
    const now = Date.now();
    this.otpFails = this.otpFails.filter((t) => now - t < 60_000);
    if (this.otpFails.length >= 30) throw new ApiError(429, "slow_down", "too many wrong codes; wait a minute");
    const phone = normPhone(p.phone), c = String(p.code ?? "").replace(/\D/g, ""), dev = String(p.deviceName ?? "").trim() || "Phone";
    if (!phone) throw new ApiError(400, "bad_phone", "enter a 10-digit mobile number");
    if (c.length !== 6) throw new ApiError(400, "bad_input", "the code has 6 digits");
    if (dev.length > 60) throw new ApiError(400, "bad_input");
    const o = this.db.prepare(`SELECT o.id, o.code_hash, o.expires_at, o.attempts, m.id mid, m.name mname, m.role role, s.id sid, s.name sname
      FROM otps o JOIN members m ON m.id=o.member_id JOIN shops s ON s.id=o.shop_id
      WHERE m.phone=? AND m.revoked=0 AND o.used_at IS NULL ORDER BY o.created_at DESC LIMIT 1`).get(phone) as
      { id: string; code_hash: string; expires_at: number; attempts: number; mid: string; mname: string; role: Role; sid: string; sname: string } | undefined;
    if (!o) { this.otpFails.push(now); throw new ApiError(401, "bad_otp", "wrong code"); }
    if (o.expires_at < now) { this.live.delete(o.id); throw new ApiError(410, "otp_expired", "this code has expired; ask for a new one"); }
    if (o.attempts >= OTP_MAX_TRIES) throw new ApiError(429, "otp_locked", "too many wrong tries; ask for a new code");
    if (hash(o.id + ":" + c) !== o.code_hash) {
      // counted outside any transaction, so the throw below can not undo it
      this.otpFails.push(now);
      this.db.prepare("UPDATE otps SET attempts=attempts+1 WHERE id=?").run(o.id);
      const left = OTP_MAX_TRIES - o.attempts - 1;
      if (left <= 0) { this.db.prepare("UPDATE otps SET used_at=? WHERE id=?").run(now, o.id); this.live.delete(o.id); }
      throw new ApiError(401, left <= 0 ? "otp_locked" : "bad_otp", left <= 0 ? "too many wrong tries; ask for a new code" : "wrong code", { left: Math.max(0, left) });
    }
    return this.tx(() => {
      const used = this.db.prepare("UPDATE otps SET used_at=? WHERE id=? AND used_at IS NULL").run(now, o.id);
      if (!used.changes) throw new ApiError(410, "otp_expired", "this code was already used");
      this.live.delete(o.id);
      const deviceId = "d_" + rid(), tok = token();
      this.db.prepare("INSERT INTO devices (id,shop_id,member_id,name,token_hash,created_at) VALUES (?,?,?,?,?,?)").run(deviceId, o.sid, o.mid, dev, hash(tok), now);
      return { shopId: o.sid, shopName: o.sname, memberId: o.mid, memberName: o.mname, role: o.role, deviceId, deviceName: dev, token: tok };
    });
  }

  /** Codes waiting right now in this shop, for the owner's phone to show. */
  pendingOtps(a: Auth) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    const now = Date.now();
    const out: { memberName: string; role: Role; phone: string; code: string; expiresAt: number }[] = [];
    for (const [k, v] of this.live) {
      if (v.expiresAt < now) { this.live.delete(k); continue; }
      if (v.shopId === a.shopId) out.push({ memberName: v.memberName, role: v.role, phone: maskPhone(v.phone), code: v.code, expiresAt: v.expiresAt });
    }
    return out.sort((x, y) => y.expiresAt - x.expiresAt);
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
