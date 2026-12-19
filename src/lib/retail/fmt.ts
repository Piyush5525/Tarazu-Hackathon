"use client";
import { useCallback } from "react";
import { useStore, type Lang } from "@/lib/store";
import { localDigits } from "@/lib/i18n";
import { inr, qty as qtyText } from "./money";
import type { BaseUnit, ProductData } from "./types";

const UNIT_WORDS: Record<string, { en: string; hi: string; bn: string }> = {
  packet: { en: "packet", hi: "पैकेट", bn: "প্যাকেট" }, piece: { en: "piece", hi: "पीस", bn: "পিস" }, pc: { en: "piece", hi: "पीस", bn: "পিস" },
  kg: { en: "kg", hi: "किलो", bn: "কেজি" }, g: { en: "g", hi: "ग्राम", bn: "গ্রাম" }, L: { en: "L", hi: "लीटर", bn: "লিটার" }, ml: { en: "ml", hi: "मिली", bn: "মিলি" },
  bottle: { en: "bottle", hi: "बोतल", bn: "বোতল" }, box: { en: "box", hi: "डिब्बा", bn: "বাক্স" }, pouch: { en: "pouch", hi: "पाउच", bn: "পাউচ" }, dozen: { en: "dozen", hi: "दर्जन", bn: "ডজন" },
};
export const unitWord = (u: string, lang: Lang) => (UNIT_WORDS[u] ?? { en: u, hi: u, bn: u })[lang] ?? u;

export const productName = (p: Pick<ProductData, "name" | "nameHi"> | undefined, lang: Lang) => (!p ? "?" : lang === "hi" && p.nameHi ? p.nameHi : p.name);

/** Money and quantities in the reader's own words and (optionally) numerals. Integer maths happens elsewhere; this only formats. */
export function useFmt() {
  const lang = useStore((s) => s.lang), digits = useStore((s) => s.digits);
  const nd = useCallback((s: string) => (digits === "native" ? localDigits(s, lang) : s), [digits, lang]);
  const money = useCallback((p: number, signed = false) => nd(inr(p, signed)), [nd]);
  const qty = useCallback((base: number, p?: { baseUnit: BaseUnit; unitLabel: string }) => {
    if (!p) return nd(String(base));
    const raw = qtyText(p.baseUnit, base, p.unitLabel);
    const m = /^(-?[\d.]+)\s*(.*)$/.exec(raw);
    return m ? nd(m[1]) + " " + unitWord(m[2], lang) : nd(raw);
  }, [nd, lang]);
  return { money, qty, nd, lang };
}
