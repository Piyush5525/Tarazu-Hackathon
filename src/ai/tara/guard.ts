// Anything a model extracted must be traceable to what the person actually said. Otherwise it is dropped and we ask.
import { roman, skeleton } from "./normalize";
import type { Parsed } from "./schema";
import { asciiDigits } from "@/core/ledger/money";

const norm = (s: string) => roman(asciiDigits(s.toLowerCase())).replace(/[^a-z0-9\u0900-\u097f ]/g, " ").replace(/\s+/g, " ").trim();

/** True when every slot's text appears in the utterance (allowing script/spelling drift for names). */
export function verifyAgainstUtterance(p: Parsed, utterance: string): { ok: boolean; problems: string[] } {
  const u = norm(utterance), us = skeleton(utterance), problems: string[] = [];
  const seen = (x: string | null | undefined) => {
    if (!x) return true;
    const n = norm(x);
    return !n || u.includes(n) || us.includes(skeleton(x)) || n.split(" ").every((w) => u.includes(w));
  };
  if (!seen(p.customerText)) problems.push("customer not in what was said");
  for (const it of p.items) {
    if (!seen(it.productText)) problems.push(`item "${it.productText}" not in what was said`);
    if (it.quantityText && !seen(it.quantityText)) problems.push(`quantity "${it.quantityText}" not in what was said`);
  }
  if (p.amountText) { const digits = asciiDigits(p.amountText).replace(/[^\d.]/g, ""); if (digits && !asciiDigits(utterance).replace(/,/g, "").includes(digits) && !seen(p.amountText)) problems.push("amount not in what was said"); }
  return { ok: problems.length === 0, problems };
}

/** Answers are built from templates + book facts. This guard checks that every digit group in a sentence is an allowed fact. */
export function groundedNumbers(text: string, allowed: Iterable<string | number>): boolean {
  const ok = new Set([...allowed].map((x) => String(x).replace(/[,₹\s]/g, "")));
  const found = asciiDigits(text).match(/\d[\d,]*(?:\.\d+)?/g) ?? [];
  return found.every((f) => ok.has(f.replace(/,/g, "")));
}
