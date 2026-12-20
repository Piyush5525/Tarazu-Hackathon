import { ApiError, getStore } from "@/backend/store";
import { json, run } from "@/backend/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ op: string }> };

/** Login for a person who already belongs to a shop: email or mobile number plus password. */
export async function POST(req: Request, { params }: Ctx) {
  const { op } = await params;
  return run(req, async () => {
    const s = getStore();
    const b = await json(req);
    if (op === "login") return s.login({ login: b.login, password: b.password, deviceName: b.deviceName });
    if (op === "reset-request") return s.requestReset(b.login);
    if (op === "reset-confirm") return s.confirmReset({ login: b.login, code: b.code, password: b.password });
    throw new ApiError(404, "unknown");
  });
}
