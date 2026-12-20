// Deterministic text -> number/unit normalisation for Hindi, Roman Hindi and English. Integers in, integers out.
import { asciiDigits } from "@/core/ledger/money";

/** Devanagari/Bengali -> a rough Latin form so "मैगी" can match "maggi". Matching aid only, never shown or posted. */
const V: Record<string, string> = { "अ": "a", "आ": "a", "इ": "i", "ई": "i", "उ": "u", "ऊ": "u", "ए": "e", "ऐ": "ai", "ओ": "o", "औ": "au", "ा": "a", "ि": "i", "ी": "i", "ु": "u", "ू": "u", "े": "e", "ै": "ai", "ो": "o", "ौ": "au", "ं": "n", "ँ": "n", "ः": "h", "्": "" };
const C: Record<string, string> = { "क": "k", "ख": "kh", "ग": "g", "घ": "gh", "च": "ch", "छ": "chh", "ज": "j", "झ": "jh", "ट": "t", "ठ": "th", "ड": "d", "ढ": "dh", "त": "t", "थ": "th", "द": "d", "ध": "dh", "न": "n", "प": "p", "फ": "f", "ब": "b", "भ": "bh", "म": "m", "य": "y", "र": "r", "ल": "l", "व": "v", "श": "sh", "ष": "sh", "स": "s", "ह": "h", "ड़": "d", "ढ़": "dh", "ज़": "z", "फ़": "f", "क़": "k" };
export function roman(s: string): string {
  let out = "";
  const ch = [...s.normalize("NFC")];
  for (let i = 0; i < ch.length; i++) {
    const c = ch[i];
    if (C[c] !== undefined) {
      const next = ch[i + 1];
      out += C[c];
      if (next === "़") { i++; continue; }
      if (next && V[next] !== undefined && next !== "्") continue; // matra follows: it supplies the vowel
      if (next === "्") continue;
      if (!next || !/[ऀ-ॿ]/.test(next)) continue; // word-final inherent 'a' is silent in Hindi
      out += "a";
    } else if (V[c] !== undefined) out += V[c];
    else out += c;
  }
  return out;
}

/** Lower-case, strip vowels doubled/aspirates so "maggi" ~ "magi" ~ "मैगी". Used only to compare names. */
export function skeleton(s: string): string {
  return roman(asciiDigits(s).toLowerCase()).replace(/[^a-z0-9]/g, "").replace(/(.)\1+/g, "$1").replace(/h/g, "").replace(/[aeiou]+/g, (m, off) => (off === 0 ? m[0] : ""));
}

export function lev(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}

/** 0..1 similarity between a spoken name and a stored name/alias. */
export function similar(spoken: string, stored: string): number {
  const a = skeleton(spoken), b = skeleton(stored);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const d = lev(a, b);
  return Math.max(0, 1 - d / Math.max(a.length, b.length));
}

// ---- number words (value x 1000 so halves and quarters stay integers: 500 = half) ----
const W: Record<string, number> = {
  ek: 1, do: 2, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, chhah: 6, saat: 7, sat: 7, aath: 8, nau: 9, das: 10, gyarah: 11, barah: 12, terah: 13, chaudah: 14, pandrah: 15, solah: 16, satrah: 17, atharah: 18, unnis: 19, bees: 20, pachees: 25, tees: 30, chalis: 40, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twenty: 20, thirty: 30, fifty: 50, a: 1, an: 1,
  "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पाँच": 5, "पांच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8, "नौ": 9, "दस": 10, "बारह": 12, "पंद्रह": 15, "बीस": 20, "पच्चीस": 25, "तीस": 30, "चालीस": 40, "पचास": 50,
};
const FRAC: Record<string, number> = { aadha: 500, adha: 500, aadhi: 500, half: 500, "आधा": 500, "आधी": 500, "आधे": 500, paav: 250, pav: 250, "पाव": 250, dedh: 1500, "डेढ़": 1500, "डेढ": 1500, dhai: 2500, adhai: 2500, "ढाई": 2500, sawa: 1250, "सवा": 1250, quarter: 250 };
const MULT: Record<string, number> = { sau: 100, "सौ": 100, hundred: 100, hazaar: 1000, hazar: 1000, "हज़ार": 1000, "हजार": 1000, thousand: 1000 };

/** true for any word quantityMilli understands (number words, fractions, multipliers, digits) */
export const isQtyWord = (w: string) => /^\d+([.,]\d+)?$/.test(w) || W[w] !== undefined || FRAC[w] !== undefined || MULT[w] !== undefined;

/** "do" -> 2000, "aadha" -> 500, "1.5" -> 1500, "paanch sau" -> 500000 (thousandths). null if not a quantity. */
export function quantityMilli(text: string | null | undefined): number | null {
  if (!text) return null;
  const s = asciiDigits(text.trim().toLowerCase()).replace(/,/g, ".");
  const d = /^(\d+)(?:\.(\d{1,3}))?$/.exec(s);
  if (d) return Number(d[1]) * 1000 + (d[2] ? Number(d[2].padEnd(3, "0")) : 0);
  const parts = s.split(/\s+/).filter(Boolean);
  let total = 0, cur = 0, seen = false;
  for (const p of parts) {
    if (W[p] !== undefined) { cur += W[p] * 1000; seen = true; }
    else if (FRAC[p] !== undefined) { cur += FRAC[p]; seen = true; }
    else if (MULT[p] !== undefined) { cur = (cur || 1000) * MULT[p]; total += cur; cur = 0; seen = true; }
    else if (/^\d+$/.test(p)) { cur += Number(p) * 1000; seen = true; }
    else if (p === "aur" || p === "and" || p === "ka") continue;
    else return null;
  }
  return seen ? total + cur : null;
}

/** Spoken/typed amount of money -> paise. "500", "₹500", "paanch sau rupaye", "५०० रुपये". */
export function amountPaise(text: string | null | undefined): number | null {
  if (!text) return null;
  const s = asciiDigits(text.toLowerCase()).replace(/[₹,]|rs\.?|rupees?|rupaye|rupaya|rupay|रुपये|रुपया|रु|\/-/g, " ").trim();
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s.replace(/\s+/g, ""));
  if (m) return Number(m[1]) * 100 + (m[2] ? Number(m[2].padEnd(2, "0")) : 0);
  const q = quantityMilli(s);
  return q === null ? null : Math.round(q / 10);
}

export const UNIT_ALIASES: Record<string, string> = {
  packet: "packet", packets: "packet", pkt: "packet", paket: "packet", pack: "packet", "पैकेट": "packet", "पैकेट्स": "packet",
  kg: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", "किलो": "kg", "केजी": "kg", "किग्रा": "kg",
  g: "g", gm: "g", gram: "g", grams: "g", "ग्राम": "g",
  l: "l", ltr: "l", litre: "l", liter: "l", litres: "l", "लीटर": "l",
  ml: "ml", "मिली": "ml", piece: "pc", pieces: "pc", pcs: "pc", pc: "pc", dana: "pc", "दाना": "pc", "पीस": "pc", nag: "pc",
  dozen: "dozen", darjan: "dozen", "दर्जन": "dozen", bottle: "pc", botal: "pc", "बोतल": "pc", box: "pc", dabba: "pc", "डिब्बा": "pc", pouch: "pc",
};
