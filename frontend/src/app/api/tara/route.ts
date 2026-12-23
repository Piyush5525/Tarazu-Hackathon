import { NextResponse } from "next/server";
import { verifyAgainstUtterance } from "@/ai/tara/guard";
import { textVerdict } from "@/ai/tara/guarded";
import { parseRules, settled } from "@/ai/tara/rules";
import type { Parsed } from "@/ai/tara/schema";
import { extract, status } from "@/backend/tara-model";
import { authOf, guard, json } from "@/backend/http";
import { ApiError } from "@/backend/store";

// Tara Local: language understanding on this computer. Loopback Ollama only; no cloud AI exists in this route.
// It returns a PARSE, never an action. The phone resolves names against its own book, previews, and asks a person to confirm.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const H = { "cache-control": "no-store" };

export async function GET() { return NextResponse.json(await status(), { headers: H }); }

export async function POST(req: Request) {
  try {
    guard(req); authOf(req);
    const b = await json(req);
    const text = String(b.text ?? "").slice(0, 400).trim();
    if (!text) throw new ApiError(400, "empty");
    const mode = b.mode === "model" || b.mode === "rules" ? b.mode : "hybrid";
    const names = b.names && typeof b.names === "object" ? (b.names as { products?: string[]; customers?: string[] }) : undefined;
    // The independent safety verdict runs first, on the server, for every mode. A refused or blocked sentence is never handed on as an action: the parse is replaced by "unknown".
    const safety = textVerdict(text);
    if (safety.blocked) { const unknown: Parsed = { intent: "unknown", customerText: null, items: [], amountText: null, needsClarification: true }; return NextResponse.json({ source: "safety", parsed: unknown, confident: false, safety }, { headers: H }); }
    const rules = parseRules(text);
    if (mode === "rules" || (mode === "hybrid" && settled(rules))) return NextResponse.json({ source: "rules", parsed: rules.parsed, confident: rules.confident }, { headers: H });
    const st = await status();
    if (!st.available) return NextResponse.json({ source: "unavailable", reason: st.reason, parsed: rules.parsed, confident: rules.confident }, { headers: H });
    try {
      const { parsed, meta } = await extract(text, names);
      const v = verifyAgainstUtterance(parsed, text);
      if (!v.ok) return NextResponse.json({ source: "model-rejected", problems: v.problems, parsed: rules.parsed, confident: rules.confident, meta }, { headers: H });
      return NextResponse.json({ source: "model", parsed, meta }, { headers: H });
    } catch (e) {
      return NextResponse.json({ source: "unavailable", reason: e instanceof Error ? e.message : "model error", parsed: rules.parsed, confident: rules.confident }, { headers: H });
    }
  } catch (e) {
    if (e instanceof ApiError) return NextResponse.json({ error: e.code }, { status: e.status, headers: H });
    return NextResponse.json({ error: "server_error" }, { status: 500, headers: H });
  }
}
