// Versioned API (v1). Thin dispatch only: every rule lives in backend/src/store.ts and shared/core. (Backend code; kept here because Next serves routes from this tree.)
import path from "node:path";
import { ApiError, getStore } from "@/backend/store";
import { authOf, guard, json, rateLimit, run } from "@/backend/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };
const num = (v: string | null, d: number) => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) ? n : d; };
const dataDir = () => process.env.TARAZU_DATA_DIR || path.join(process.cwd(), "data");

export async function GET(req: Request, { params }: Ctx) {
  const p = (await params).path.join("/"), u = new URL(req.url);
  if (p === "health") return health();
  if (p === "stream") return stream(req, u);
  if (p === "wait") return run(req, async () => { const a = authOf(req); return getStore().wait(a, num(u.searchParams.get("after"), 0), num(u.searchParams.get("timeout"), 25) * 1000, req.signal); });
  return run(req, () => {
    const s = getStore(), a = authOf(req);
    switch (p) {
      case "server-key": return s.serverKey();
      case "me": return s.me(a);
      case "summary": return s.summary(a, u.searchParams.get("from") ?? undefined, u.searchParams.get("to") ?? undefined);
      case "customers": return s.customers(a);
      case "inventory": return s.inventory(a);
      case "catalog": return s.catalog(a);
      case "export": return s.exportRecords(a);
      case "directory": return s.directory(a);
      case "members": return { members: s.members(a) };
      case "activity": return { items: s.activity(a, num(u.searchParams.get("limit"), 100), num(u.searchParams.get("before"), 0)) };
      case "reports": { const f = u.searchParams.get("from"), t = u.searchParams.get("to"); return s.report(a, f === null ? undefined : num(f, 0), t === null ? undefined : num(t, 0)); }
      case "conflicts": return s.conflicts(a);
      case "backups": return { items: s.backups(a) };
      default: throw new ApiError(404, "unknown");
    }
  });
}

export async function POST(req: Request, { params }: Ctx) {
  const p = (await params).path.join("/");
  return run(req, async () => {
    const s = getStore(), a = authOf(req), b = await json(req);
    switch (p) {
      case "devices/key": return s.registerKey(a, b.publicKey);
      case "members/permissions": return s.setPermissions(a, String(b.memberId ?? ""), b.denied, b.granted ?? []);
      case "relay/push": return s.relayPush(a, Array.isArray(b.events) ? b.events : []);
      case "relay/pull": return s.relayPull(a, String(b.forDeviceId ?? ""), num(String(b.after ?? 0), 0), num(String(b.limit ?? 300), 300));
      case "backups": return s.makeBackup(a, dataDir());
      default: throw new ApiError(404, "unknown");
    }
  });
}

/** Server-Sent Events: a tiny "cursor N" notice whenever the shop has something new. No entry content travels here; the phone then pulls incrementally with its own cursor.
 *  Sent with a heartbeat so idle proxies keep the connection; the phone falls back to GET /wait or to plain polling if this stream is unavailable. */
function stream(req: Request, u: URL) {
  try { rateLimit(req); guard(req); } catch (e) { return new Response(JSON.stringify({ error: e instanceof ApiError ? e.code : "server_error" }), { status: e instanceof ApiError ? e.status : 500, headers: { "content-type": "application/json" } }); }
  let a; try { a = authOf(req); } catch (e) { return new Response(JSON.stringify({ error: e instanceof ApiError ? e.code : "bad_token" }), { status: e instanceof ApiError ? e.status : 401, headers: { "content-type": "application/json" } }); }
  const s = getStore(), after = num(u.searchParams.get("after"), 0), enc = new TextEncoder();
  let off = () => {}, hb: ReturnType<typeof setInterval> | undefined;
  const body = new ReadableStream({
    start(c) {
      const send = (t: string) => { try { c.enqueue(enc.encode(t)); } catch { /* closed */ } };
      send(`retry: 3000\nevent: hello\ndata: ${JSON.stringify({ cursor: s.latest(a.shopId), changed: s.latest(a.shopId) > after })}\n\n`);
      off = s.subscribe(a, (cursor) => send(`event: cursor\ndata: ${JSON.stringify({ cursor })}\n\n`));
      // a phone removed by the owner is cut off at the next heartbeat, not at its next request
      hb = setInterval(() => { try { authOf(req); send(`: ping\n\n`); } catch { off(); clearInterval(hb); send(`event: revoked\ndata: {}\n\n`); try { c.close(); } catch { /* closed */ } } }, Number(process.env.TARAZU_SSE_HEARTBEAT_MS || 20_000));
      req.signal.addEventListener("abort", () => { off(); clearInterval(hb); try { c.close(); } catch { /* closed */ } });
    },
    cancel() { off(); if (hb) clearInterval(hb); },
  });
  return new Response(body, { headers: { "content-type": "text/event-stream", "cache-control": "no-store, no-transform", connection: "keep-alive", "x-accel-buffering": "no" } });
}

const startedAt = Date.now();
/** Liveness + readiness for a host's health check (no secrets, no auth): the database answers and is at the schema this build expects. */
function health() {
  try {
    const s = getStore(), v = s.schemaVersion();
    s.db.prepare("SELECT 1").get();
    return Response.json({ ok: true, schemaVersion: v, uptimeSec: Math.round((Date.now() - startedAt) / 1000), node: process.version }, { headers: { "cache-control": "no-store" } });
  } catch (e) { return Response.json({ ok: false, error: e instanceof Error ? e.message.slice(0, 120) : "db_unavailable" }, { status: 503, headers: { "cache-control": "no-store" } }); }
}
