// Once a day. A letter that nobody has confirmed is NEVER deleted here, however old it is: the limit on waiting letters stops new ones instead,
// and the sender keeps its entries and is told. Removed: empty rows of confirmed letters, old invitations, phones that asked to join and were never answered.
import type { Env } from "./env";
export const KEEP = { confirmedMs: 30 * 86_400_000, inviteMs: 86_400_000, pendingMs: 7 * 86_400_000 };
export async function cleanup(env: Env, now: number) {
  const r = await env.DB.batch([
    env.DB.prepare("DELETE FROM mail WHERE seq IN (SELECT seq FROM mail WHERE taken_at IS NOT NULL AND taken_at < ? LIMIT 5000)").bind(now - KEEP.confirmedMs),
    env.DB.prepare("DELETE FROM invites WHERE expires_at < ?").bind(now - KEEP.inviteMs),
    env.DB.prepare("DELETE FROM mail WHERE (room, sender) IN (SELECT room, pub FROM devices WHERE status = 'pending' AND created_at < ?)").bind(now - KEEP.pendingMs),
    env.DB.prepare("DELETE FROM devices WHERE status = 'pending' AND created_at < ?").bind(now - KEEP.pendingMs),
  ]);
  return r.map((x) => x.meta.changes);
}
