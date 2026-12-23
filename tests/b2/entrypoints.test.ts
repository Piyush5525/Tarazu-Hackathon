// B2.5 audit: only known modules may build the command layer; every text-to-action path must go through the safety layer.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { textVerdict } from "@/ai/tara/guarded";
import { assessCommand } from "@/ai/tara/safety";
import { project } from "@/core/ledger/project";

const ROOT = path.resolve(import.meta.dirname, "../..");
const walk = (d: string, out: string[] = []) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { if (["node_modules", ".next", "dist", ".git", "Tarazu_ML"].includes(f.name)) continue; const p = path.join(d, f.name); if (f.isDirectory()) walk(p, out); else if (/\.(ts|tsx)$/.test(f.name)) out.push(p); } return out; };
const src = ["shared", "frontend/src", "backend/src"].flatMap((d) => walk(path.join(ROOT, d)));
const rel = (p: string) => path.relative(ROOT, p).replace(/\\/g, "/");

describe("entry-point audit (static)", () => {
  it("TaraIntents is constructed only by the gateway", () => { const hits = src.filter((f) => /new TaraIntents\(/.test(fs.readFileSync(f, "utf8"))).map(rel); expect(hits).toEqual(["shared/ai/tara/b2/gateway.ts"]); });
  it("TaraCommands is constructed only by TaraIntents' module and the gateway-less deterministic tests", () => { const hits = src.filter((f) => /new TaraCommands\(/.test(fs.readFileSync(f, "utf8"))).map(rel); expect(hits.sort()).toEqual(["shared/core/shop/tara-intents.ts"]); });
  it("the legacy bridge and the server route both consult the independent safety layer", () => {
    expect(fs.readFileSync(path.join(ROOT, "shared/ai/tara/bridge.ts"), "utf8")).toMatch(/assessCommand\(/);
    expect(fs.readFileSync(path.join(ROOT, "frontend/src/app/api/tara/route.ts"), "utf8")).toMatch(/textVerdict\(/);
  });
  it("no source file outside the safety module issues a safety proof except the gateway, guarded and bridge", () => { const hits = src.filter((f) => /issueSafetyProof\(/.test(fs.readFileSync(f, "utf8"))).map(rel).sort(); expect(hits).toEqual(["shared/ai/tara/b2/gateway.ts", "shared/ai/tara/bridge.ts", "shared/ai/tara/guarded.ts", "shared/core/shop/tara-intents.ts"]); });
  it("the B2 modules use no network primitive", () => { for (const f of src.filter((x) => rel(x).startsWith("shared/ai/tara/"))) expect(fs.readFileSync(f, "utf8"), rel(f)).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|navigator\.sendBeacon|https?:\/\/(?!tarazu)/); });
});

describe("the route-level verdict (no book) can only make a parse safer", () => {
  it("refusals and unsupported payment modes are blocked; a plain enquiry is not", () => {
    for (const t of ["register mein nayi bikri kabhi mat dalna", "sell 1 kilo rice by card", "sell 1 kilo rice UPI link bhej diya", "ek kaam karo, sell rice and add stock and pay suresh"]) expect(textVerdict(t).blocked, t).toBe(true);
    expect(textVerdict("today's sales").blocked).toBe(false); expect(textVerdict("Suresh ka baaki kitna hai").blocked).toBe(false);
  });
});

describe("property: nothing is prepared for a write without a verified customer for udhaar, a quantity or a payment mode", () => {
  const words = ["sell", "becho", "udhaar", "cash", "UPI", "paid", "2", "5", "kilo", "packet", "rice", "Ram", "ko", "ne", "₹100", "de", "do", "mat", "not", "received", "50", "rupaye", "stock", "add", "haan"];
  it("random word salads never prepare a write on an empty book", () => {
    const book = project([]);
    fc.assert(fc.property(fc.array(fc.constantFrom(...words), { minLength: 1, maxLength: 9 }), (ws) => { const v = assessCommand({ text: ws.join(" "), book }); expect(v.action === "prepare").toBe(false); }), { numRuns: 800 });
  });
});
