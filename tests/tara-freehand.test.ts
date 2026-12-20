// Regression: the offline rules must keep parsing every hand-written phrasing (Hindi, Roman Hindi, English, Devanagari digits and number words).
// These sets are written by the developer, not real shop speech, and the rules were tuned on them: this guards regressions, it is not an accuracy claim.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { parseRules } from "@/ai/tara/rules";
import { amountPaise, quantityMilli } from "@/ai/tara/normalize";

const n = (s?: string | null) => (s ?? "").toLowerCase().trim();
// The gold sets live in ml/tara/data/ (not in Git: they were lost with a deleted working folder on 2026-12-20, see docs/lite-progress.md).
// Without them this suite is SKIPPED, visibly, instead of failing or pretending to pass. Restore the two files to re-enable it.
for (const set of ["freehand", "freehand2"]) {
  const file = `ml/tara/data/${set}.jsonl`;
  const have = fs.existsSync(file);
  if (!have) console.warn(`[tara-freehand] ${file} is missing: suite "${set}" is SKIPPED, not passed`);
  const rows = have ? fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : [];
  describe.skipIf(!have)(`rules on ${set} (${rows.length} phrasings)`, () => {
    it.each(rows.map((r) => [r.text, r] as const))("%s", (_t, r) => {
      const p = parseRules(r.text).parsed, g = r.gold;
      expect(p.intent).toBe(g.intent);
      expect(n(p.customerText)).toBe(n(g.customerText));
      expect(p.amountText ? amountPaise(p.amountText) : null).toBe(g.amountText ? amountPaise(g.amountText) : null);
      expect(p.items.map((i) => [n(i.productText), quantityMilli(i.quantityText), n(i.unit)])).toEqual(g.items.map((i: { productText: string; quantityText: string | null; unit: string | null }) => [n(i.productText), quantityMilli(i.quantityText), n(i.unit)]));
    });
  });
}
