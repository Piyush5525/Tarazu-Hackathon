// Durable shop server: SQLite (Node's built-in driver, no native build), one process, one data directory.
// Server-only. Never import from client code.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { allowed, parseEv, redactFor } from "@/core/ledger/schema";
import { isPermission, PERMISSIONS } from "@/core/ledger/permissions";
import { buildReport } from "@/core/ledger/reports";
import { project } from "@/core/ledger/project";
import { ackText, isPub, newIdentity, open as openSealed, seal, sealedText, signText, verifyEvent, type Identity, type Sealed } from "@/core/sync/crypto";
import type { Ev, Role } from "@/core/ledger/types";

type Db = import("node:sqlite").DatabaseSync;
const sqlite = (process as unknown as { getBuiltinModule(n: string): typeof import("node:sqlite") }).getBuiltinModule("node:sqlite");

const hash = (s: string) => bytesToHex(sha256(utf8ToBytes(s)));
const token = () => randomBytes(32).toString("base64url");
const rid = () => randomBytes(9).toString("base64url");

export const MIN_PASSWORD = 6;
export const RESET_TTL_MS = 10 * 60_000;
export const RESET_MAX_TRIES = 5;
const RESET_RESEND_MS = 30_000;
const resetCode = () => String(100000 + (randomBytes(4).readUInt32BE(0) % 900000));

/** Where a password-reset code goes. By default an email through the SMTP account set in the environment (SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM);
 *  with no SMTP set it is printed on the shop computer's console so the owner can still help. */
export type ResetNotice = { email: string; memberName: string; shopName: string; code: string; expiresAt: number };
export const defaultResetSink = (n: ResetNotice) => {
  const host = process.env.SMTP_HOST;
  if (!host) {
    const line = "=".repeat(46);
    console.log(`\n${line}\n  TARAZU PASSWORD RESET CODE   ${n.code.slice(0, 3)} ${n.code.slice(3)}\n  for ${n.memberName} · ${n.email} · ${n.shopName}\n  (no SMTP_HOST set, so no email was sent)\n${line}\n`);
    return;
  }
  void (async () => {
    try {
      const nm = await import("nodemailer");
      const port = Number(process.env.SMTP_PORT || 587);
      const tr = nm.createTransport({ host, port, secure: port === 465, auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined });
      await tr.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to: n.email, subject: `Tarazu password reset code: ${n.code}`,
        text: `Hello ${n.memberName},\n\nYour Tarazu password reset code for ${n.shopName} is ${n.code}.\nIt works once and expires in 10 minutes. If you did not ask for it, ignore this email.\n` });
    } catch (e) { console.error("[reset email failed]", (e as Error).message); }
  })();
};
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

export type Auth = { shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string; /** abilities the owner switched off for this person (helpers only) */ denied: string[] };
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
const SCHEMA_V2 = `
ALTER TABLE devices ADD COLUMN pubkey TEXT;
ALTER TABLE members ADD COLUMN denied TEXT NOT NULL DEFAULT '[]';
ALTER TABLE events ADD COLUMN via TEXT;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id TEXT NOT NULL, member_id TEXT, device_id TEXT, action TEXT NOT NULL, detail TEXT, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS audit_shop ON audit (shop_id, id);
CREATE TABLE IF NOT EXISTS backups (id INTEGER PRIMARY KEY AUTOINCREMENT, shop_id TEXT NOT NULL, file TEXT NOT NULL, bytes INTEGER NOT NULL, events INTEGER NOT NULL, by_member TEXT, at INTEGER NOT NULL);
`;
/** Upstream version 2 stays at index 1 so databases made by it keep upgrading; ours is version 3. */
/** Version 3: email-or-phone + password login. Additive: members made earlier have no password until they set one while signed in. A phone saved by version 2 becomes the login name. */
const V3_PASSWORD = (db: Db) => {
  const cols = (db.prepare("PRAGMA table_info(members)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("login")) db.exec("ALTER TABLE members ADD COLUMN login TEXT");
  if (!cols.includes("pass_salt")) db.exec("ALTER TABLE members ADD COLUMN pass_salt TEXT");
  if (!cols.includes("pass_hash")) db.exec("ALTER TABLE members ADD COLUMN pass_hash TEXT");
  if (!cols.includes("fails")) db.exec("ALTER TABLE members ADD COLUMN fails INTEGER NOT NULL DEFAULT 0");
  if (!cols.includes("locked_until")) db.exec("ALTER TABLE members ADD COLUMN locked_until INTEGER");
  if (cols.includes("phone")) db.exec("UPDATE members SET login=phone WHERE login IS NULL AND phone IS NOT NULL");   // databases made by the earlier OTP build
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS members_login ON members (login) WHERE login IS NOT NULL AND revoked = 0");
};
/** Version 4: password-reset codes sent by email. Only a hash of the code is kept. */
const V4_RESET = `
CREATE TABLE IF NOT EXISTS resets (id TEXT PRIMARY KEY, member_id TEXT NOT NULL REFERENCES members(id), code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, used_at INTEGER, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS resets_member ON resets (member_id, created_at);
`;
export const MIGRATIONS: (string | ((db: Db) => void))[] = [SCHEMA, SCHEMA_V2, V3_PASSWORD, V4_RESET];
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
      this.audit({ shopId, memberId, deviceId }, "shop_created");
      return { shopId, shopName: names[0], memberId, memberName: names[1], role: "owner" as Role, deviceId, deviceName: names[2], token: tok };
    });
  }

  auth(tok: string | null | undefined): Auth {
    if (!tok) throw new ApiError(401, "no_token");
    const r = this.db.prepare(`SELECT d.id did, d.name dname, d.revoked drev, m.id mid, m.name mname, m.role role, m.revoked mrev, m.denied denied, s.id sid, s.name sname
      FROM devices d JOIN members m ON m.id=d.member_id JOIN shops s ON s.id=d.shop_id WHERE d.token_hash=?`).get(hash(tok)) as Record<string, string | number> | undefined;
    if (!r) throw new ApiError(401, "bad_token");
    if (r.drev || r.mrev) throw new ApiError(403, "revoked", "this phone was removed by the owner");
    return { shopId: String(r.sid), shopName: String(r.sname), memberId: String(r.mid), memberName: String(r.mname), role: r.role as Role, deviceId: String(r.did), deviceName: String(r.dname), denied: JSON.parse(String(r.denied ?? "[]")) as string[] };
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
    this.audit(a, "helper_added", { name });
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

  resetSink: (n: ResetNotice) => void = defaultResetSink;
  private resetAsks: number[] = [];
  /** "Forgot password": email a 6-digit code to a member whose login is an email address. The answer is the same whether or not the address is known. */
  requestReset(rawLogin: unknown) {
    const now = Date.now(), login = normLogin(rawLogin);
    if (!login || !login.includes("@")) throw new ApiError(400, "bad_email", "enter the email address you log in with");
    this.resetAsks = this.resetAsks.filter((t) => now - t < 60_000);
    if (this.resetAsks.length >= 20) throw new ApiError(429, "slow_down", "too many requests; wait a minute");
    this.resetAsks.push(now);
    const generic = { ok: true, resendAfter: RESET_RESEND_MS, expiresAt: now + RESET_TTL_MS, email: maskLogin(login) };
    const m = this.db.prepare("SELECT m.id mid, m.name mname, s.name sname FROM members m JOIN shops s ON s.id=m.shop_id WHERE m.login=? AND m.revoked=0 AND m.pass_hash IS NOT NULL").get(login) as { mid: string; mname: string; sname: string } | undefined;
    if (!m) return generic;
    const last = this.db.prepare("SELECT created_at FROM resets WHERE member_id=? ORDER BY created_at DESC LIMIT 1").get(m.mid) as { created_at: number } | undefined;
    if (last && now - last.created_at < RESET_RESEND_MS) throw new ApiError(429, "wait_resend", "a code was just sent; wait a few seconds");
    if ((this.db.prepare("SELECT COUNT(*) n FROM resets WHERE member_id=? AND created_at>?").get(m.mid, now - 3600_000) as { n: number }).n >= 6) throw new ApiError(429, "slow_down", "too many codes this hour; try later");
    const id = "r_" + rid(), c = resetCode(), exp = now + RESET_TTL_MS;
    this.tx(() => {
      this.db.prepare("UPDATE resets SET used_at=? WHERE member_id=? AND used_at IS NULL").run(now, m.mid);   // only the newest code works
      this.db.prepare("INSERT INTO resets (id,member_id,code_hash,expires_at,created_at) VALUES (?,?,?,?,?)").run(id, m.mid, hash(id + ":" + c), exp, now);
    });
    try { this.resetSink({ email: login, memberName: m.mname, shopName: m.sname, code: c, expiresAt: exp }); } catch { /* sending must not break the request */ }
    return generic;
  }

  private resetFails: number[] = [];
  /** Check the emailed code and set the new password. Does not log in: the person then logs in normally. */
  confirmReset(p: { login: unknown; code: unknown; password: unknown }) {
    const now = Date.now(), login = normLogin(p.login), c = String(p.code ?? "").replace(/\D/g, "");
    this.resetFails = this.resetFails.filter((t) => now - t < 60_000);
    if (this.resetFails.length >= 30) throw new ApiError(429, "slow_down", "too many wrong codes; wait a minute");
    if (!login || !login.includes("@")) throw new ApiError(400, "bad_email", "enter the email address you log in with");
    if (c.length !== 6) throw new ApiError(400, "bad_input", "the code has 6 digits");
    const pw = pwArg(p.password);
    const o = this.db.prepare(`SELECT r.id, r.code_hash, r.expires_at, r.attempts, m.id mid FROM resets r JOIN members m ON m.id=r.member_id
      WHERE m.login=? AND m.revoked=0 AND r.used_at IS NULL ORDER BY r.created_at DESC LIMIT 1`).get(login) as { id: string; code_hash: string; expires_at: number; attempts: number; mid: string } | undefined;
    if (!o) { this.resetFails.push(now); throw new ApiError(401, "bad_reset", "wrong code"); }
    if (o.expires_at < now) throw new ApiError(410, "reset_expired", "this code has expired; ask for a new one");
    if (o.attempts >= RESET_MAX_TRIES) throw new ApiError(429, "reset_locked", "too many wrong tries; ask for a new code");
    if (hash(o.id + ":" + c) !== o.code_hash) {
      this.resetFails.push(now);
      this.db.prepare("UPDATE resets SET attempts=attempts+1 WHERE id=?").run(o.id);
      const left = RESET_MAX_TRIES - o.attempts - 1;
      if (left <= 0) this.db.prepare("UPDATE resets SET used_at=? WHERE id=?").run(now, o.id);
      throw new ApiError(401, left <= 0 ? "reset_locked" : "bad_reset", left <= 0 ? "too many wrong tries; ask for a new code" : "wrong code", { left: Math.max(0, left) });
    }
    const salt = randomBytes(16).toString("hex");
    this.tx(() => {
      const used = this.db.prepare("UPDATE resets SET used_at=? WHERE id=? AND used_at IS NULL").run(now, o.id);
      if (!used.changes) throw new ApiError(410, "reset_expired", "this code was already used");
      this.db.prepare("UPDATE members SET pass_salt=?, pass_hash=?, fails=0, locked_until=NULL WHERE id=?").run(salt, pwHash(pw, salt), o.mid);
    });
    return { ok: true };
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
      this.audit({ shopId: m.sid, memberId: m.mid, deviceId }, "login", { device: dev });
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
    this.audit(a, "device_revoked", { deviceId });
    return { ok: true };
  }

  // ---------- sync ----------
  /** Validate and store. Each event is acknowledged on its own; the batch is one transaction so cursors are assigned atomically. */
  push(a: Auth, raw: unknown[]): { acks: Ack[]; cursor: number } {
    if (!Array.isArray(raw) || raw.length > 500) throw new ApiError(400, "bad_batch");
    return this.tx(() => {
      const acks = this.ingest(a.shopId, a.deviceId, raw, () => a, false, null);
      this.db.prepare("UPDATE devices SET last_sync_at=? WHERE id=?").run(Date.now(), a.deviceId);
      return { acks, cursor: this.latest(a.shopId) };
    });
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
        if (Number.isInteger(seq) && seq === lastSeq(a.deviceId) + 1 && (item as { deviceId?: string }).deviceId === a.deviceId) setSeq(a.deviceId, seq);
        acks.push({ id: idOf, status: "rejected", reason: p.error });
        continue;
      }
      const ev = p.ev;
      const key = (this.db.prepare("SELECT pubkey FROM devices WHERE id=?").get(a.deviceId) as { pubkey: string | null }).pubkey;
      const sigBad = requireSig && !key ? "the origin phone has no registered key, so its entries cannot be relayed"
        : key && (requireSig || ev.sig) && !verifyEvent(ev, key) ? "signature does not match the origin phone (the entry was altered or forged)" : null;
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
    const rows = this.db.prepare(`SELECT d.id deviceId, d.name deviceName, d.pubkey, d.revoked drev, m.id memberId, m.name memberName, m.role, m.revoked mrev, m.denied
      FROM devices d JOIN members m ON m.id=d.member_id WHERE d.shop_id=? ORDER BY d.created_at`).all(a.shopId) as Record<string, string | number | null>[];
    return { serverKey: this.serverKey().publicKey, devices: rows.map((r) => ({ deviceId: r.deviceId, deviceName: r.deviceName, memberId: r.memberId, memberName: r.memberName, role: r.role, pubkey: r.pubkey, revoked: !!(r.drev || r.mrev), denied: JSON.parse(String(r.denied)) })) };
  }
  private originAuth(shopId: string, deviceId: string): Auth | string {
    const r = this.db.prepare(`SELECT d.id did, d.name dname, d.revoked drev, m.id mid, m.name mname, m.role role, m.revoked mrev, m.denied denied, s.id sid, s.name sname
      FROM devices d JOIN members m ON m.id=d.member_id JOIN shops s ON s.id=d.shop_id WHERE d.id=? AND d.shop_id=?`).get(deviceId, shopId) as Record<string, string | number> | undefined;
    if (!r) return "unknown origin phone for this shop";
    if (r.drev || r.mrev) return "the origin phone was removed by the owner";
    return { shopId: String(r.sid), shopName: String(r.sname), memberId: String(r.mid), memberName: String(r.mname), role: r.role as Role, deviceId: String(r.did), deviceName: String(r.dname), denied: JSON.parse(String(r.denied)) };
  }

  /** A nearby phone forwards entries written by ANOTHER phone. Trust comes from the signature of the origin phone, never from the relay. */
  relayPush(relay: Auth, items: unknown[]) {
    if (!Array.isArray(items) || items.length > 500) throw new ApiError(400, "bad_batch");
    const seed = this.serverIdentity().seed;
    return this.tx(() => {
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
    const plain = JSON.stringify({ shopId: relay.shopId, forDeviceId, events: page.map((r) => ({ cursor: r.cursor, ev: redactFor(t.role, JSON.parse(r.body) as Ev) })), nextCursor, serverCursor: this.latest(relay.shopId) });
    const sealed = seal(plain, key);
    this.audit(relay, "relay_pull", { forDeviceId, events: page.length });
    return { forDeviceId, sealed, serverSig: signText("page", sealedText(sealed, forDeviceId), this.serverIdentity().seed), nextCursor, hasMore: rows.length > lim, serverKey: this.serverKey().publicKey };
  }

  setPermissions(a: Auth, memberId: string, denied: unknown) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    if (!Array.isArray(denied) || !denied.every(isPermission)) throw new ApiError(400, "bad_input", `denied must be a list of: ${PERMISSIONS.join(", ")}`);
    const m = this.db.prepare("SELECT role FROM members WHERE id=? AND shop_id=?").get(memberId, a.shopId) as { role: Role } | undefined;
    if (!m) throw new ApiError(404, "no_such_member");
    if (m.role === "owner") throw new ApiError(400, "owner_unrestricted", "the owner cannot be restricted");
    const list = [...new Set(denied)].sort();
    this.db.prepare("UPDATE members SET denied=? WHERE id=?").run(JSON.stringify(list), memberId);
    this.audit(a, "permissions_changed", { memberId, denied: list });
    return { memberId, denied: list };
  }
  members(a: Auth): { id: string; name: string; role: Role; revoked: boolean; denied: string[]; createdAt: number }[] {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    return (this.db.prepare("SELECT id, name, role, revoked, denied, created_at createdAt FROM members WHERE shop_id=? ORDER BY created_at").all(a.shopId) as { id: string; name: string; role: Role; revoked: number; denied: string; createdAt: number }[])
      .map((m) => ({ ...m, revoked: !!m.revoked, denied: JSON.parse(m.denied) as string[] }));
  }
  activity(a: Auth, limit = 100, before = 0) {
    if (a.role !== "owner") throw new ApiError(403, "owner_only");
    const lim = Math.max(1, Math.min(500, limit | 0));
    return (before ? this.db.prepare("SELECT id, member_id memberId, device_id deviceId, action, detail, at FROM audit WHERE shop_id=? AND id<? ORDER BY id DESC LIMIT ?").all(a.shopId, before, lim)
      : this.db.prepare("SELECT id, member_id memberId, device_id deviceId, action, detail, at FROM audit WHERE shop_id=? ORDER BY id DESC LIMIT ?").all(a.shopId, lim)) as Record<string, unknown>[];
  }

  private shopEvents(shopId: string): Ev[] {
    return (this.db.prepare("SELECT body FROM events WHERE shop_id=? ORDER BY cursor").all(shopId) as { body: string }[]).map((r) => JSON.parse(r.body) as Ev);
  }
  /** Business reports from the shop's full event set. Cost, valuation and profit are owner-only. */
  report(a: Auth, from?: number, to?: number) {
    return buildReport(this.shopEvents(a.shopId), { from, to, withCost: a.role === "owner" });
  }
  /** Open and settled conflicts exactly as the phones compute them (same project()). Helpers see them; only the owner can resolve (a RESOLUTION event). */
  conflicts(a: Auth) {
    const book = project(this.shopEvents(a.shopId).map((e) => redactFor(a.role, e)));
    return { conflicts: book.conflicts, openCount: book.conflicts.filter((c) => c.open).length };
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
