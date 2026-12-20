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
export async function run(req: Request, fn: () => unknown | Promise<unknown>) {
  try {
    guard(req);
    return NextResponse.json(await fn(), { headers: { "cache-control": "no-store" } });
  } catch (e) {
    if (e instanceof ApiError) return NextResponse.json({ ...(e.extra ?? {}), error: e.code, message: e.message }, { status: e.status, headers: { "cache-control": "no-store" } });
    console.error("[api]", e);
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
