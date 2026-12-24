// Rooms (one per shop), invitations and which phones may use the room. Only the owner's phone can change any of it.
import { LIMITS } from "../../../shared/core/sync/relay-api";
import { ownerOnly, roomOf, type Caller, type Member } from "./authentication";
import { Refuse, type Env } from "./env";
import { store } from "./mailbox";
import { isKey, isLookup, mail, need } from "./validation";

/** Open a room. Its name comes from the caller's own key, so a phone can only ever open its own room and be its owner. */
export async function openRoom(env: Env, c: Caller, now: number) {
  if (c.room !== (await roomOf(c.pub))) throw new Refuse(403, "not_your_room");
  const have = await env.DB.prepare("SELECT owner FROM rooms WHERE id = ?").bind(c.room).first();
  if (!have) {
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM rooms").first<{ n: number }>();
    if ((n?.n ?? 0) >= Number(env.MAX_ROOMS ?? 200)) throw new Refuse(503, "relay_full");
    await env.DB.batch([
      env.DB.prepare("INSERT OR IGNORE INTO rooms (id, owner, created_at) VALUES (?, ?, ?)").bind(c.room, c.pub, now),
      env.DB.prepare("INSERT OR IGNORE INTO devices (room, pub, role, status, created_at, seen_at) VALUES (?, ?, 'owner', 'active', ?, ?)").bind(c.room, c.pub, now, now),
    ]);
  }
  return { room: c.room };
}
/** The owner switched the internet connection off: forget everything about this shop. */
export async function closeRoom(env: Env, m: Member, b: Record<string, unknown> = {}) {
  ownerOnly(m);
  // with a backup the room itself stays (its name, the main phone, the recovery key), but no helper, letter or invitation does
  if (b.keepBackup === true) { await env.DB.batch([env.DB.prepare("DELETE FROM mail WHERE room = ?").bind(m.room), env.DB.prepare("DELETE FROM invites WHERE room = ?").bind(m.room), env.DB.prepare("DELETE FROM devices WHERE room = ? AND role <> 'owner'").bind(m.room)]); return { closed: true }; }
  if (env.VAULT) await env.VAULT.batch(["parts", "versions"].map((t) => env.VAULT!.prepare(`DELETE FROM ${t} WHERE room = ?`).bind(m.room)));
  await env.DB.batch(["mail WHERE room", "invites WHERE room", "devices WHERE room", "rooms WHERE id"].map((w) => env.DB.prepare(`DELETE FROM ${w} = ?`).bind(m.room)));
  return { closed: true };
}

export async function newInvite(env: Env, m: Member, b: Record<string, unknown>, now: number) {
  ownerOnly(m);
  const lookup = need(isLookup, b.lookup), expiresAt = now + LIMITS.inviteMs;
  const live = await env.DB.prepare("SELECT room, expires_at FROM invites WHERE lookup = ?").bind(lookup).first<{ room: string; expires_at: number }>();
  if (live && live.expires_at > now) throw new Refuse(409, "lookup_taken");
  await env.DB.prepare("INSERT OR REPLACE INTO invites (lookup, room, expires_at, uses) VALUES (?, ?, ?, 0)").bind(lookup, m.room, expiresAt).run();
  return { expiresAt };
}
export async function cancelInvite(env: Env, m: Member, b: Record<string, unknown>) {
  ownerOnly(m);
  await env.DB.prepare("DELETE FROM invites WHERE lookup = ? AND room = ?").bind(need(isLookup, b.lookup), m.room).run();
  return { ok: true };
}
/** For a typed code: which room and which owner key does it point to? The typed code also holds a fingerprint of that key, so a wrong answer is noticed. */
export async function findInvite(env: Env, b: Record<string, unknown>, now: number) {
  const r = await env.DB.prepare("SELECT i.room, i.expires_at, r.owner FROM invites i JOIN rooms r ON r.id = i.room WHERE i.lookup = ?").bind(need(isLookup, b.lookup)).first<{ room: string; expires_at: number; owner: string }>();
  if (!r) throw new Refuse(404, "bad_code");
  if (r.expires_at <= now) throw new Refuse(410, "code_expired");
  return { room: r.room, owner: r.owner };
}
/** A new phone asks to join: it becomes "pending" and may leave exactly this one sealed request for the owner. */
export async function join(env: Env, c: Caller, b: Record<string, unknown>, now: number) {
  const lookup = need(isLookup, b.lookup), m = mail(b.mail, c.pub);
  const room = await env.DB.prepare("SELECT owner FROM rooms WHERE id = ?").bind(c.room).first<{ owner: string }>();
  if (!room || m.to !== room.owner) throw new Refuse(404, "bad_code");
  const known = await env.DB.prepare("SELECT status FROM devices WHERE room = ? AND pub = ?").bind(c.room, c.pub).first<{ status: string }>();
  if (known?.status === "revoked") throw new Refuse(403, "revoked");
  if (!known) {
    // one statement decides and counts, so two phones cannot both take the last place
    const took = await env.DB.prepare("UPDATE invites SET uses = uses + 1 WHERE lookup = ? AND room = ? AND expires_at > ? AND uses < ?").bind(lookup, c.room, now, LIMITS.inviteUses).run();
    if (!took.meta.changes) {
      const i = await env.DB.prepare("SELECT expires_at FROM invites WHERE lookup = ? AND room = ?").bind(lookup, c.room).first<{ expires_at: number }>();
      throw i ? new Refuse(410, i.expires_at <= now ? "code_expired" : "code_used") : new Refuse(404, "bad_code");
    }
    await env.DB.prepare("INSERT OR IGNORE INTO devices (room, pub, role, status, created_at, seen_at) VALUES (?, ?, 'helper', 'pending', ?, ?)").bind(c.room, c.pub, now, now).run();
  }
  return { receipts: await store(env, c.room, [m], now) };
}

/** The owner allows a phone, or removes it. What was waiting for a removed phone is deleted at once. */
export async function setDevice(env: Env, m: Member, b: Record<string, unknown>, now: number) {
  ownerOnly(m);
  const pub = need(isKey, b.pub), status = b.status;
  if (pub === m.pub || (status !== "active" && status !== "revoked")) throw new Refuse(400, "bad_input");
  const s = [env.DB.prepare("INSERT INTO devices (room, pub, role, status, created_at, seen_at) VALUES (?, ?, 'helper', ?, ?, ?) ON CONFLICT (room, pub) DO UPDATE SET status = excluded.status").bind(m.room, pub, status, now, now)];
  if (status === "revoked") s.push(env.DB.prepare("DELETE FROM mail WHERE room = ? AND recipient = ?").bind(m.room, pub));
  await env.DB.batch(s);
  return { ok: true };
}
export async function listDevices(env: Env, m: Member) {
  ownerOnly(m);
  const r = await env.DB.prepare("SELECT pub, role, status, seen_at AS seenAt FROM devices WHERE room = ?").bind(m.room).all();
  return { devices: r.results };
}
