// The post box: hold a sealed letter until the phone it is for says "I have stored it".
import { LIMITS, type Mail, type MailState, type Receipt, type StoredMail } from "../../../shared/core/sync/relay-api";
import type { Member } from "./authentication";
import { Refuse, type Env } from "./env";
import { ids, mail } from "./validation";

/** Durable once this returns. The same id again is answered "already": a phone that never heard the first answer can safely repeat. */
export async function store(env: Env, room: string, mails: Mail[], now: number): Promise<Receipt[]> {
  const put = await env.DB.batch(mails.map((m) => env.DB.prepare("INSERT OR IGNORE INTO mail (room, id, sender, recipient, body, sig, at) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(room, m.id, m.from, m.to, m.body, m.sig, now)));
  const out: Receipt[] = [];
  for (let i = 0; i < mails.length; i++) {
    const m = mails[i];
    if (put[i].meta.changes) { out.push({ id: m.id, status: "stored" }); continue; }
    const old = await env.DB.prepare("SELECT sig, sender FROM mail WHERE room = ? AND id = ?").bind(room, m.id).first<{ sig: string; sender: string }>();
    out.push(old && old.sig === m.sig && old.sender === m.from ? { id: m.id, status: "already" } : { id: m.id, status: "refused", reason: "id_reused" });
  }
  return out;
}

export async function send(env: Env, me: Member, b: Record<string, unknown>, now: number) {
  if (me.status !== "active") throw new Refuse(403, "not_approved");
  if (!Array.isArray(b.mails) || !b.mails.length || b.mails.length > LIMITS.batch) throw new Refuse(400, "bad_input");
  const mails = b.mails.map((x) => mail(x, me.pub)), to = [...new Set(mails.map((m) => m.to))];
  // a helper's phone can write to the owner's phone and to nobody else
  const rows = (await env.DB.prepare(`SELECT pub, role, status FROM devices WHERE room = ? AND pub IN (${to.map(() => "?").join(",")})`).bind(me.room, ...to).all<{ pub: string; role: string; status: string }>()).results;
  const okTo = new Set(rows.filter((r) => r.status !== "revoked" && (me.replaced ? r.pub === me.pub : r.role !== me.role)).map((r) => r.pub)), max = Number(env.MAX_WAITING ?? 2000), full = new Set<string>();
  for (const t of okTo) {
    // stops reading at the limit, so a full box costs no more to check than the limit itself
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM (SELECT 1 FROM mail WHERE room = ? AND recipient = ? AND taken_at IS NULL LIMIT ?)").bind(me.room, t, max).first<{ n: number }>();
    if ((n?.n ?? 0) + mails.length > max) full.add(t);
  }
  const good = mails.filter((m) => okTo.has(m.to) && !full.has(m.to)), done = new Map((good.length ? await store(env, me.room, good, now) : []).map((r) => [r.id, r]));
  return { receipts: mails.map((m): Receipt => done.get(m.id) ?? { id: m.id, status: "refused", reason: full.has(m.to) ? "box_full" : "not_allowed" }) };
}

/** Letters for me, oldest first, after `after`. They stay here until they are confirmed. */
export async function fetchMail(env: Env, me: Member, q: URLSearchParams) {
  const after = Math.max(0, Math.trunc(Number(q.get("after")) || 0)), limit = Math.min(LIMITS.page, Math.max(1, Math.trunc(Number(q.get("limit")) || LIMITS.page)));
  const r = await env.DB.prepare('SELECT seq, id, sender AS "from", recipient AS "to", body, sig, at FROM mail WHERE room = ? AND recipient = ? AND taken_at IS NULL AND seq > ? ORDER BY seq LIMIT ?').bind(me.room, me.pub, after, limit + 1).all<StoredMail>();
  const mails: StoredMail[] = []; let size = 0;
  for (const m of r.results.slice(0, limit)) { size += m.body.length; if (mails.length && size > LIMITS.requestBytes) break; mails.push(m); }
  return { mails, more: r.results.length > mails.length, next: mails.length ? mails[mails.length - 1].seq : after };
}

/** "I have stored these." The content is wiped; the empty row stays a while so a late repeat is still recognised. */
export async function confirm(env: Env, me: Member, b: Record<string, unknown>, now: number) {
  const list = ids(b.ids);
  const done = await env.DB.batch(list.map((id) => env.DB.prepare("UPDATE mail SET taken_at = ?, body = '' WHERE room = ? AND id = ? AND recipient = ? AND taken_at IS NULL").bind(now, me.room, id, me.pub)));
  return { confirmed: done.reduce((n, r) => n + r.meta.changes, 0) };
}
/** Where are the letters I sent? "unknown" tells the sender to send again. */
export async function status(env: Env, me: Member, b: Record<string, unknown>) {
  const list = ids(b.ids).slice(0, 90);
  const r = await env.DB.prepare(`SELECT id, taken_at FROM mail WHERE room = ? AND sender = ? AND id IN (${list.map(() => "?").join(",")})`).bind(me.room, me.pub, ...list).all<{ id: string; taken_at: number | null }>();
  const by = new Map(r.results.map((x) => [x.id, x.taken_at]));
  return { states: Object.fromEntries(list.map((id): [string, MailState] => [id, !by.has(id) ? "unknown" : by.get(id) ? "taken" : "waiting"])) };
}
