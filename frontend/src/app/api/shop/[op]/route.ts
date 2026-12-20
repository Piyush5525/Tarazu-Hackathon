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
      case "create": return s.createShop({ shopName: String(b.shopName ?? ""), ownerName: String(b.ownerName ?? ""), deviceName: String(b.deviceName ?? ""), phone: b.phone === undefined ? undefined : String(b.phone) });
      case "join": return s.join({ code: String(b.code ?? ""), name: String(b.name ?? ""), deviceName: String(b.deviceName ?? ""), phone: b.phone === undefined ? undefined : String(b.phone) });
      case "phone": return s.setPhone(authOf(req), b.phone);
      case "invite": return s.createInvite(authOf(req), b.role === "owner" ? "owner" : "helper");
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
    if (op === "me") return { shopId: a.shopId, shopName: a.shopName, role: a.role, memberName: a.memberName, deviceName: a.deviceName, phone: s.myPhone(a) };
    if (op === "otps") return { items: s.pendingOtps(a) };
    throw new ApiError(404, "unknown");
  });
}
