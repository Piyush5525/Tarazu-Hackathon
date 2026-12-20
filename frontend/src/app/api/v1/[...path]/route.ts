// Versioned API (v1). Thin dispatch only: every rule lives in backend/src/store.ts and shared/core. (Backend code; kept here because Next serves routes from this tree.)
import path from "node:path";
import { ApiError, getStore } from "@/backend/store";
import { authOf, json, run } from "@/backend/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ path: string[] }> };
const num = (v: string | null, d: number) => { const n = Number(v); return v !== null && v !== "" && Number.isFinite(n) ? n : d; };
const dataDir = () => process.env.TARAZU_DATA_DIR || path.join(process.cwd(), "data");

export async function GET(req: Request, { params }: Ctx) {
  const p = (await params).path.join("/"), u = new URL(req.url);
  return run(req, () => {
    const s = getStore(), a = authOf(req);
    switch (p) {
      case "server-key": return s.serverKey();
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
      case "members/permissions": return s.setPermissions(a, String(b.memberId ?? ""), b.denied);
      case "relay/push": return s.relayPush(a, Array.isArray(b.events) ? b.events : []);
      case "relay/pull": return s.relayPull(a, String(b.forDeviceId ?? ""), num(String(b.after ?? 0), 0), num(String(b.limit ?? 300), 300));
      case "backups": return s.makeBackup(a, dataDir());
      default: throw new ApiError(404, "unknown");
    }
  });
}
