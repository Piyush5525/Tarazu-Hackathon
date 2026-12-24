// Tarazu relay (Cloudflare Worker + D1). A post box for sealed messages between the phones of one shop. See ../README.md.
import { RELAY_VERSION } from "../../../shared/core/sync/relay-api";
import { caller, limited, member } from "./authentication";
import * as backup from "./backup";
import { cleanup } from "./cleanup";
import { cancelInvite, closeRoom, findInvite, join, listDevices, newInvite, openRoom, setDevice } from "./devices";
import { Refuse, type D1, type Env } from "./env";
import { confirm, fetchMail, send, status } from "./mailbox";
import { json, readBody } from "./validation";

// Any page may call the relay: a request is worth nothing without a phone's signature, and no cookies are used.
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, x-tz-key, x-tz-room, x-tz-time, x-tz-sig, x-tz-holder", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-max-age": "86400" };
const reply = (status: number, body: unknown, more: Record<string, string> = {}) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff", ...CORS, ...more } });

async function route(req: Request, env: Env, now: number): Promise<unknown> {
  const url = new URL(req.url), path = url.pathname + url.search, key = `${req.method} ${url.pathname}`;
  if (key === "GET /health") { await env.DB.prepare("SELECT 1").first(); return { ok: true, service: "tarazu-sync-relay", version: RELAY_VERSION, now }; }
  const byCode = url.pathname.startsWith("/v1/restore/"), open = byCode || key === "POST /v1/rooms" || key === "POST /v1/invites/find" || key === "POST /v1/join";
  // a recovery code cannot be guessed (about 128 bits); this limit only keeps the cost down, and leaves room to fetch a large backup
  if (byCode) await limited(env.RL_PHONE, "code:" + (req.headers.get("cf-connecting-ip") ?? "local"), 120, now);
  else if (open) await limited(env.RL_OPEN, "open:" + (req.headers.get("cf-connecting-ip") ?? "local"), 30, now);
  const text = await readBody(req), c = await caller(req, path, text, now);
  if (!open) await limited(env.RL_PHONE, "phone:" + c.pub, 120, now);
  const b = json(text);
  if (key === "POST /v1/rooms") return openRoom(env, c, now);
  if (key === "POST /v1/invites/find") return findInvite(env, b, now);
  if (key === "POST /v1/join") return join(env, c, b, now);
  if (byCode) switch (key) {
    case "GET /v1/restore/versions": return backup.versions(env, c);
    case "GET /v1/restore/version": return backup.version(env, c, url.searchParams);
    case "GET /v1/restore/part": return backup.part(env, c, url.searchParams);
    case "POST /v1/restore/take": return backup.take(env, c, b);
    default: throw new Refuse(404, "not_found");
  }
  const me = await member(env, c, now);
  if (me.replaced && key !== "POST /v1/mail") throw new Refuse(409, "moved", { base: me.replaced.base });
  switch (key) {
    case "POST /v1/rooms/close": return closeRoom(env, me, b);
    case "POST /v1/invites": return newInvite(env, me, b, now);
    case "POST /v1/invites/cancel": return cancelInvite(env, me, b);
    case "GET /v1/devices": return listDevices(env, me);
    case "POST /v1/devices": return setDevice(env, me, b, now);
    case "POST /v1/backup/setup": return backup.setup(env, me, b);
    case "GET /v1/backup": return backup.state(env, me);
    case "POST /v1/backup/part": return backup.putPart(env, me, b, now);
    case "POST /v1/backup/commit": return backup.commit(env, me, b, now);
    case "POST /v1/backup/delete": return backup.wipe(env, me);
    case "GET /v1/mail": return fetchMail(env, me, url.searchParams);
    case "POST /v1/mail": return send(env, me, b, now);
    case "POST /v1/mail/confirm": return confirm(env, me, b, now);
    case "POST /v1/mail/status": return status(env, me, b);
    default: throw new Refuse(404, "not_found");
  }
}

/** Developer's computer only: adds up the rows D1 says it read and wrote, for the cost estimate. */
function counted(db: D1): { db: D1; cost: { read: number; written: number; queries: number } } {
  const cost = { read: 0, written: 0, queries: 0 }, add = <T extends { meta: { rows_read?: number; rows_written?: number } }>(r: T) => { cost.read += r.meta.rows_read ?? 0; cost.written += r.meta.rows_written ?? 0; cost.queries++; return r; };
  type S = ReturnType<D1["prepare"]>; const real = new WeakMap<S, S>();
  const wrap = (s: S): S => { const w: S = { bind: (...v) => wrap(s.bind(...v)), all: async <T,>() => add(await s.all<T>()), run: async () => add(await s.run()), first: async <T,>() => add(await s.all<T>()).results[0] ?? null }; real.set(w, s); return w; };
  return { cost, db: { prepare: (q) => wrap(db.prepare(q)), batch: async <T,>(l: S[]) => (await db.batch<T>(l.map((x) => real.get(x) ?? x))).map(add) } };
}

const worker = {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const m = env.SHOW_COST === "1" ? counted(env.DB) : null, v = m && env.VAULT ? counted(env.VAULT) : null, more = (): Record<string, string> => (m ? { "x-tz-cost": JSON.stringify({ ...m.cost, vault: v?.cost }), "access-control-expose-headers": "x-tz-cost" } : {});
    try { return reply(200, await route(req, m ? { ...env, DB: m.db, ...(v ? { VAULT: v.db } : {}) } : env, Date.now()), more()); }
    catch (e) {
      if (e instanceof Refuse) return reply(e.status, { error: e.code, ...e.extra }, { ...more(), ...(e.status === 429 ? { "retry-after": "60" } : {}) });
      // the kind of failure only: never a key, a body or an address
      console.error("relay failure", new URL(req.url).pathname, e instanceof Error ? e.message.slice(0, 160) : "unknown");
      return reply(503, { error: "try_later" }, { "retry-after": "120" });
    }
  },
  async scheduled(_event: unknown, env: Env): Promise<void> { await cleanup(env, Date.now()); },
};
export default worker;
