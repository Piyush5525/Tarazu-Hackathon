import { ApiError, getStore } from "@/backend/store";
import { json, run } from "@/backend/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ op: string }> };

/** OTP login for a person who already belongs to a shop: a 6-digit code shown on the shop computer and the owner's phone. No SMS, no internet. */
export async function POST(req: Request, { params }: Ctx) {
  const { op } = await params;
  return run(req, async () => {
    const s = getStore();
    const b = await json(req);
    if (op === "otp-request") return s.requestOtp(b.phone);
    if (op === "otp-verify") return s.verifyOtp({ phone: b.phone, code: b.code, deviceName: b.deviceName });
    throw new ApiError(404, "unknown");
  });
}
