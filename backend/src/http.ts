import { NextResponse } from "next/server";
import { ApiError, getStore, type Auth } from "./store";

/** Bearer token only (no cookies, so no CSRF). A browser Origin that is not this host is refused as a second guard. */
export function guard(req: Request) {
  const o = req.headers.get("origin"), host = req.headers.get("host");
  if (o && host) { try { if (new URL(o).host !== host) throw new ApiError(403, "bad_origin"); } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(403, "bad_origin"); } }
}
export const authOf = (req: Request): Auth => {
  const h = req.headers.get("authorization") ?? "";
  return getStore().auth(h.startsWith("Bearer ") ? h.slice(7) : null);
};
export async function json(req: Request): Promise<Record<string, unknown>> {
  try { const t = await req.text(); if (t.length > 4_000_000) throw new ApiError(413, "too_large"); return JSON.parse(t || "{}"); } catch (e) { if (e instanceof ApiError) throw e; throw new ApiError(400, "bad_json"); }
}
/** Per-caller request budget: 600 requests a minute per token (or per address when there is no token). Stops a stuck or hostile client from starving the shop. */
const buckets = new Map<string, { n: number; reset: number }>();
export function rateLimit(req: Request, limit = Number(process.env.TARAZU_RATE_LIMIT || 600), now = Date.now()) {
  const h = req.headers.get("authorization") ?? "";
  const key = h.startsWith("Bearer ") ? "t:" + h.slice(7, 23) : "ip:" + (req.headers.get("x-forwarded-for") ?? req.headers.get("host") ?? "?");
  const b = buckets.get(key);
  if (!b || now >= b.reset) { if (buckets.size > 5000) for (const [k, v] of buckets) if (now >= v.reset) buckets.delete(k); buckets.set(key, { n: 1, reset: now + 60_000 }); return; }
  if (++b.n > limit) throw new ApiError(429, "rate_limited", "too many requests; try again in a minute");
}
export async function run(req: Request, fn: () => unknown | Promise<unknown>) {
  try {
    rateLimit(req);
    guard(req);
    return NextResponse.json(await fn(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ApiError) return NextResponse.json({ ...(e.extra ?? {}), error: e.code, message: e.message }, { status: e.status, headers: { "cache-control": "no-store" } });
    console.error("[api]", e);
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
