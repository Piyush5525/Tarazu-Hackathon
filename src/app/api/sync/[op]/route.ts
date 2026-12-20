import { ApiError, getStore } from "@/backend/store";
import { authOf, json, run } from "@/backend/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ op: string }> };

export async function POST(req: Request, { params }: Ctx) {
  const { op } = await params;
  return run(req, async () => {
    if (op !== "push") throw new ApiError(404, "unknown");
    const a = authOf(req), b = await json(req);
    return getStore().push(a, Array.isArray(b.events) ? b.events : []);
  });
}

export async function GET(req: Request, { params }: Ctx) {
  const { op } = await params;
  return run(req, () => {
    if (op !== "pull") throw new ApiError(404, "unknown");
    const a = authOf(req), u = new URL(req.url);
    return getStore().pull(a, Number(u.searchParams.get("after") ?? 0), Number(u.searchParams.get("limit") ?? 300));
  });
}
