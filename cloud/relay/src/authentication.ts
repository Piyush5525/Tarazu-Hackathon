// Who is asking? Every request is signed with the phone's own Ed25519 key. There is no password, token or shared secret to leak.
import { digestText, HEAD, LIMITS, requestText, roomText } from "../../../shared/core/sync/relay-api";
import { Refuse, type Env, type RateLimit } from "./env";
import { isHolder, isKey, isRoom } from "./validation";

const te = new TextEncoder();
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");
const bytes = (h: string) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
export const sha = async (s: string) => crypto.subtle.digest("SHA-256", te.encode(s));
export const roomOf = async (ownerPub: string) => "r_" + hex(await sha(roomText(ownerPub))).slice(0, 32);

export type Caller = { pub: string; room: string; holder?: string };
/** Checks the signature and the time. It says which KEY is calling, not yet what that key may do. */
export async function caller(req: Request, path: string, body: string, now: number): Promise<Caller> {
  const pub = req.headers.get(HEAD.key), room = req.headers.get(HEAD.room), time = Number(req.headers.get(HEAD.time)), sig = req.headers.get(HEAD.sig) ?? "", holder = req.headers.get(HEAD.holder) ?? undefined;
  if (!isKey(pub) || !isRoom(room) || !Number.isSafeInteger(time) || !/^[0-9a-f]{128}$/.test(sig) || (holder !== undefined && !isHolder(holder))) throw new Refuse(401, "not_signed");
  if (Math.abs(now - time) > LIMITS.clockMs) throw new Refuse(401, "clock", { now });
  const text = digestText("relay", requestText(req.method, path, room, time, hex(await sha(body)), holder));
  let ok = false;
  try { ok = await crypto.subtle.verify("Ed25519", await crypto.subtle.importKey("raw", bytes(pub), "Ed25519", false, ["verify"]), bytes(sig), await sha(text)); } catch { /* not a valid key */ }
  if (!ok) throw new Refuse(401, "bad_signature");
  return { pub, room, holder };
}

export type Member = Caller & { role: "owner" | "helper"; status: "pending" | "active"; /** an owner's phone that was replaced: it may only hand over what it still has */ replaced?: { base: number } };
/** The key must belong to this room and must not have been removed. */
export async function member(env: Env, c: Caller, now: number): Promise<Member> {
  const d = await env.DB.prepare("SELECT d.role, d.status, d.seen_at, r.holder, r.base FROM devices d JOIN rooms r ON r.id = d.room WHERE d.room = ? AND d.pub = ?").bind(c.room, c.pub).first<{ role: Member["role"]; status: string; seen_at: number; holder: string | null; base: number | null }>();
  if (!d) throw new Refuse(403, "unknown_phone");
  if (d.status === "revoked") throw new Refuse(403, "revoked");
  // the owner's key alone is not enough once the shop has a named main phone: the phone that was replaced holds the same key
  if (d.role === "owner" && d.holder && d.holder !== c.holder) return { ...c, role: "owner", status: "active", replaced: { base: d.base ?? 0 } };
  if (now - d.seen_at > 3_600_000) await env.DB.prepare("UPDATE devices SET seen_at = ? WHERE room = ? AND pub = ?").bind(now, c.room, c.pub).run();
  return { ...c, role: d.role, status: d.status as Member["status"] };
}
export const ownerOnly = (m: Member) => { if (m.role !== "owner") throw new Refuse(403, "owner_only"); };

// Cloudflare's limiter counts per location and is approximate. Where it is missing, a simple count inside this instance is used instead.
const counts = new Map<string, { n: number; until: number }>();
export async function limited(rl: RateLimit | undefined, key: string, max: number, now: number) {
  let ok: boolean;
  if (rl) ok = (await rl.limit({ key })).success;
  else {
    if (counts.size > 5000) counts.clear();
    const c = counts.get(key); if (!c || c.until < now) { counts.set(key, { n: 1, until: now + 60_000 }); ok = true; } else ok = ++c.n <= max;
  }
  if (!ok) throw new Refuse(429, "slow_down", { retryAfter: 60 });
}
