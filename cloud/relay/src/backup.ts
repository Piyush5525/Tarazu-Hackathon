// Locked backups of a shop, and moving a shop to a new phone. The Worker cannot open a backup: it only keeps it, and checks that it is complete.
import { LIMITS, type BackupVersion } from "../../../shared/core/sync/relay-api";
import { ownerOnly, sha, type Caller, type Member } from "./authentication";
import { Refuse, type D1, type Env } from "./env";
import { isHash, isHolder, isKey, isSealed, need } from "./validation";

const hexOf = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const vault = (env: Env): D1 => { if (!env.VAULT) throw new Refuse(503, "backup_off"); return env.VAULT; };
type Row = { version: number; claim: string; hash: string; parts: string; bytes: number; at: number };
const out = (r: Row): BackupVersion => ({ version: r.version, hash: r.hash, bytes: r.bytes, at: r.at });
const latest = (db: D1, room: string) => db.prepare("SELECT version, claim, hash, parts, bytes, at FROM versions WHERE room = ? ORDER BY version DESC LIMIT 1").bind(room).first<Row>();

/** The owner's phone names itself the main phone and says which recovery code may move the shop. `member()` already refused any other phone. */
export async function setup(env: Env, m: Member, b: Record<string, unknown>) {
  ownerOnly(m);
  const claim = need(isKey, b.claim), holder = need(isHolder, b.holder);
  if (claim === m.pub) throw new Refuse(400, "bad_input");
  const taken = await env.DB.prepare("SELECT id FROM rooms WHERE claim = ?").bind(claim).first<{ id: string }>();
  if (taken && taken.id !== m.room) throw new Refuse(409, "claim_taken");
  // one statement: a second phone with the same key that asks at the same moment finds the place taken
  const r = await env.DB.prepare("UPDATE rooms SET claim = ?, holder = ? WHERE id = ? AND (holder IS NULL OR holder = ?)").bind(claim, holder, m.room, holder).run();
  if (!r.meta.changes) throw new Refuse(409, "moved");
  const now = await env.DB.prepare("SELECT gen FROM rooms WHERE id = ?").bind(m.room).first<{ gen: number }>();
  return { gen: now?.gen ?? 1 };
}
export async function state(env: Env, m: Member) { ownerOnly(m); const v = await latest(vault(env), m.room); return { latest: v ? out(v) : null }; }

export async function putPart(env: Env, m: Member, b: Record<string, unknown>, now: number) {
  ownerOnly(m);
  const db = vault(env), id = need(isHash, b.id), body = need(isSealed, b.body);
  if (body.length > LIMITS.partBytes) throw new Refuse(413, "too_big");
  if (hexOf(await sha(body)) !== id) throw new Refuse(400, "damaged"); // changed on the way: the phone sends it again
  const used = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(bytes), 0) AS b FROM parts WHERE room = ?").bind(m.room).first<{ n: number; b: number }>();
  if (!used?.n) { const shops = await db.prepare("SELECT COUNT(*) AS n FROM (SELECT DISTINCT room FROM versions LIMIT ?)").bind(Number(env.MAX_VAULTS ?? 40)).first<{ n: number }>(); if ((shops?.n ?? 0) >= Number(env.MAX_VAULTS ?? 40)) throw new Refuse(503, "backup_full"); }
  if ((used?.b ?? 0) + body.length > Number(env.MAX_SHOP_BYTES ?? 10_000_000)) throw new Refuse(507, "backup_too_big");
  await db.prepare("INSERT OR IGNORE INTO parts (room, id, body, bytes, at) VALUES (?, ?, ?, ?, ?)").bind(m.room, id, body, body.length, now).run();
  return { stored: true };
}
/** A version counts only when every part it names is here and it follows the newest one. */
export async function commit(env: Env, m: Member, b: Record<string, unknown>, now: number) {
  ownerOnly(m);
  const db = vault(env), version = b.version as number, body = need(isSealed, b.body), hash = need(isHash, b.hash), list = b.parts as unknown[];
  if (!Number.isSafeInteger(version) || version < 1 || !Array.isArray(list) || list.length > LIMITS.parts || !list.every(isHash) || body.length > LIMITS.partBytes) throw new Refuse(400, "bad_input");
  if (hexOf(await sha(body)) !== hash) throw new Refuse(400, "damaged");
  const room = await env.DB.prepare("SELECT claim FROM rooms WHERE id = ?").bind(m.room).first<{ claim: string | null }>();
  if (!room?.claim) throw new Refuse(409, "backup_not_set_up");
  const last = await latest(db, m.room);
  if (last && last.version === version && last.hash === hash) return { latest: out(last) }; // the answer was lost the first time
  if (version !== (last?.version ?? 0) + 1) throw new Refuse(409, "version", { latest: last ? out(last) : null });
  const have = new Map((await db.prepare("SELECT id, bytes, at FROM parts WHERE room = ?").bind(m.room).all<{ id: string; bytes: number; at: number }>()).results.map((r) => [r.id, r]));
  const missing = (list as string[]).filter((id) => !have.has(id)); if (missing.length) throw new Refuse(409, "parts_missing", { missing: missing.slice(0, 50) });
  const bytes = (list as string[]).reduce((n, id) => n + have.get(id)!.bytes, body.length);
  const put = await db.prepare("INSERT OR IGNORE INTO versions (room, version, claim, hash, parts, body, bytes, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(m.room, version, room.claim, hash, JSON.stringify(list), body, bytes, now).run();
  if (!put.meta.changes) throw new Refuse(409, "version", { latest: out((await latest(db, m.room))!) });
  // keep the newest 10, and the last one of each day for 14 days; once a new recovery code has a complete backup, the old code's go
  const all = (await db.prepare("SELECT version, claim, parts, at FROM versions WHERE room = ? ORDER BY version DESC").bind(m.room).all<Row>()).results, keep = new Set<number>(), days = new Set<number>(), used = new Set<string>();
  all.forEach((v, i) => { const d = Math.floor(v.at / 86_400_000); if (v.claim !== room.claim) return; if (i < 10 || (!days.has(d) && now - v.at < 14 * 86_400_000)) { keep.add(v.version); for (const p of JSON.parse(v.parts) as string[]) used.add(p); } days.add(d); });
  const gone = all.filter((v) => !keep.has(v.version)), loose = [...have.values()].filter((p) => !used.has(p.id) && now - p.at > 3_600_000).slice(0, 40); // an hour: another upload may be under way
  if (gone.length || loose.length) await db.batch([...gone.slice(0, 40).map((v) => db.prepare("DELETE FROM versions WHERE room = ? AND version = ?").bind(m.room, v.version)), ...loose.map((p) => db.prepare("DELETE FROM parts WHERE room = ? AND id = ?").bind(m.room, p.id))]);
  return { latest: { version, hash, bytes, at: now } satisfies BackupVersion };
}
/** The owner switched backup off: delete every copy. */
export async function wipe(env: Env, m: Member) { ownerOnly(m); const db = vault(env); await db.batch(["parts", "versions"].map((t) => db.prepare(`DELETE FROM ${t} WHERE room = ?`).bind(m.room))); return { deleted: true }; }

// ---------- a new phone that knows only the recovery code: it signs with the key made from that code ----------
const claimed = async (env: Env, c: Caller) => { const r = await env.DB.prepare("SELECT id, holder, gen, base FROM rooms WHERE claim = ?").bind(c.pub).first<{ id: string; holder: string | null; gen: number; base: number | null }>(); if (!r) throw new Refuse(404, "no_backup"); return r; };
export async function versions(env: Env, c: Caller) {
  const r = await claimed(env, c), l = (await vault(env).prepare("SELECT version, claim, hash, parts, bytes, at FROM versions WHERE room = ? AND claim = ? ORDER BY version DESC LIMIT 30").bind(r.id, c.pub).all<Row>()).results;
  return { versions: l.map(out) };
}
export async function version(env: Env, c: Caller, q: URLSearchParams) {
  const r = await claimed(env, c), v = await vault(env).prepare("SELECT version, body, hash FROM versions WHERE room = ? AND claim = ? AND version = ?").bind(r.id, c.pub, Math.trunc(Number(q.get("version")) || 0)).first<{ version: number; body: string; hash: string }>();
  if (!v) throw new Refuse(404, "no_backup"); return v;
}
export async function part(env: Env, c: Caller, q: URLSearchParams) {
  const r = await claimed(env, c), id = need(isHash, q.get("id")), p = await vault(env).prepare("SELECT body FROM parts WHERE room = ? AND id = ?").bind(r.id, id).first<{ body: string }>();
  if (!p) throw new Refuse(404, "part_missing"); return { id, body: p.body };
}
/** From now on only this phone is the main phone. Asking again from the same phone changes nothing. */
export async function take(env: Env, c: Caller, b: Record<string, unknown>) {
  const holder = need(isHolder, b.holder), base = b.base as number; if (!Number.isSafeInteger(base) || base < 0) throw new Refuse(400, "bad_input");
  const r = await claimed(env, c), last = await latest(vault(env), r.id);
  // the old phone finished a newer backup while this one was being fetched: using the older one now would lose entries
  if (last && last.version > Number(b.seen)) throw new Refuse(409, "newer_backup", { latest: out(last) });
  // the smallest of all: a phone that was away during two moves must hand over everything since the first
  await env.DB.prepare("UPDATE rooms SET holder = ?, gen = gen + 1, base = MIN(COALESCE(base, ?), ?) WHERE claim = ? AND (holder IS NULL OR holder <> ?)").bind(holder, base, base, c.pub, holder).run();
  return { gen: (await claimed(env, c)).gen };
}
