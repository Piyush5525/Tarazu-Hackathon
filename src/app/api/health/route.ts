import { NextResponse } from "next/server";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// Reachability of the SHOP SERVER (not of the internet). The phone uses this to tell "no internet" from "laptop unreachable".
export function GET() { return NextResponse.json({ ok: true, app: "tarazu" }, { headers: { "cache-control": "no-store" } }); }
