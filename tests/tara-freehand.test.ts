// Regression: the offline rules must keep parsing every hand-written phrasing (Hindi, Roman Hindi, English, Devanagari digits and number words).
// These sets are written by the developer, not real shop speech, and the rules were tuned on them: this guards regressions, it is not an accuracy claim.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRules } from "@/lib/tara/rules";
import { amountPaise, quantityMilli } from "@/lib/tara/normalize";

const n = (s?: string | null) => (s ?? "").toLowerCase().trim();
for (const set of ["freehand", "freehand2"]) {
  const rows = fs.readFileSync(`ml/tara/data/${set}.jsonl`, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
  describe(`rules on ${set} (${rows.length} phrasings)`, () => {
    it.each(rows.map((r) => [r.text, r] as const))("%s", (_t, r) => {
      const p = parseRules(r.text).parsed, g = r.gold;
      expect(p.intent).toBe(g.intent);
      expect(n(p.customerText)).toBe(n(g.customerText));
      expect(p.amountText ? amountPaise(p.amountText) : null).toBe(g.amountText ? amountPaise(g.amountText) : null);
      expect(p.items.map((i) => [n(i.productText), quantityMilli(i.quantityText), n(i.unit)])).toEqual(g.items.map((i: { productText: string; quantityText: string | null; unit: string | null }) => [n(i.productText), quantityMilli(i.quantityText), n(i.unit)]));
    });
  });
}
