import { ApiError, getStore } from "@/backend/store";
import { authOf, json, run } from "@/backend/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ op: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { op } = await params;
  return run(req, async () => {
    const s = getStore();
    const b = await json(req);
    switch (op) {
      case "create": return s.createShop({ shopName: String(b.shopName ?? ""), ownerName: String(b.ownerName ?? ""), deviceName: String(b.deviceName ?? ""), login: b.login === undefined ? undefined : String(b.login), password: b.password === undefined ? undefined : String(b.password) });
      case "credentials": return s.setCredentials(authOf(req), b.login, b.password);
      case "helper": return s.addHelper(authOf(req), { name: b.name, login: b.login, password: b.password });
      case "revoke": return s.revoke(authOf(req), String(b.deviceId ?? ""));
      default: throw new ApiError(404, "unknown");
    }
  });
}

export async function GET(req: Request, { params }: Ctx) {
  const { op } = await params;
  return run(req, () => {
    const s = getStore(), a = authOf(req);
    if (op === "devices") return { devices: s.devices(a) };
    if (op === "quarantine") return { items: s.quarantined(a) };
    if (op === "me") return { shopId: a.shopId, shopName: a.shopName, role: a.role, memberName: a.memberName, deviceName: a.deviceName, login: s.myLogin(a) };
    throw new ApiError(404, "unknown");
  });
}
