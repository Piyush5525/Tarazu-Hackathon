// GTIN handling. Identifiers are STRINGS everywhere: a number would lose leading zeroes.
// Every supported form (EAN-8, UPC-A, EAN-13, GTIN-14, UPC-E) maps to one canonical 14-digit key.

export type Symbology = "EAN8" | "EAN13" | "UPCA" | "UPCE" | "GTIN14" | "QR" | "DATAMATRIX" | "UNKNOWN";
export type GtinProblem = "not_digits" | "bad_length" | "bad_check_digit" | "all_zero" | "upce_needs_symbology";
export type GtinResult =
  | { ok: true; gtin14: string; /** the form the shop would print / the scanner read */ digits: string; symbology: Symbology
      /** GS1 prefixes 02, 04 and 20-29 are for in-store or restricted use: the same number can mean different things in different shops */
      restricted: boolean; expandedFromUpcE?: string }
  | { ok: false; problem: GtinProblem; raw: string };

/** GS1 mod-10 check digit of the digits before the check digit. */
export function checkDigit(body: string): number {
  let s = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) s += (body.charCodeAt(i) - 48) * w;
  return (10 - (s % 10)) % 10;
}
export const hasValidCheckDigit = (digits: string) => /^\d+$/.test(digits) && digits.length >= 2 && checkDigit(digits.slice(0, -1)) === digits.charCodeAt(digits.length - 1) - 48;

/** UPC-E (8 digits n d1..d6 c, or 7 / 6 digits without the number system or check digit) to the 12-digit UPC-A it stands for. */
export function expandUpcE(raw: string): string | null {
  if (!/^\d{6,8}$/.test(raw)) return null;
  let n = "0", d = raw, c: string | null = null;
  if (raw.length === 8) { n = raw[0]; d = raw.slice(1, 7); c = raw[7]; } else if (raw.length === 7) { n = raw[0]; d = raw.slice(1); }
  if (n !== "0" && n !== "1") return null;
  const [d1, d2, d3, d4, d5, d6] = d;
  const body = n + (d6 <= "2" ? d1 + d2 + d6 + "0000" + d3 + d4 + d5 : d6 === "3" ? d1 + d2 + d3 + "00000" + d4 + d5 : d6 === "4" ? d1 + d2 + d3 + d4 + "00000" + d5 : d1 + d2 + d3 + d4 + d5 + "0000" + d6);
  const check = String(checkDigit(body));
  if (c !== null && c !== check) return null;
  return body + check;
}

const ASCII_DIGIT: Record<string, string> = { "०": "0", "१": "1", "२": "2", "३": "3", "४": "4", "५": "5", "६": "6", "७": "7", "८": "8", "९": "9", "০": "0", "১": "1", "২": "2", "৩": "3", "৪": "4", "৫": "5", "৬": "6", "৭": "7", "৮": "8", "৯": "9" };
const clean = (raw: string) => raw.replace(/[०-९০-৯]/g, (c) => ASCII_DIGIT[c]).replace(/[\s-]/g, "");

/**
 * Normalise what a scanner (or a person typing) produced.
 * `symbology` is what the decoder said. An 8-digit value is EAN-8 unless the decoder said UPC-E: we never guess, because
 * the same 8 digits can be a valid EAN-8 and a valid UPC-E meaning two different products.
 */
export function normaliseGtin(raw: string, symbology: Symbology = "UNKNOWN"): GtinResult {
  const s = clean(String(raw ?? ""));
  if (!/^\d+$/.test(s)) return { ok: false, problem: "not_digits", raw };
  let digits = s, sym: Symbology = symbology, expanded: string | undefined;
  if (symbology === "UPCE") {
    if (s.length === 12 || s.length === 13) digits = s; // some decoders already return the expanded UPC-A / EAN-13 form
    else { const e = expandUpcE(s); if (!e) return { ok: false, problem: s.length >= 6 && s.length <= 8 ? "bad_check_digit" : "bad_length", raw }; expanded = s; digits = e; }
  } else if (![8, 12, 13, 14].includes(s.length)) return { ok: false, problem: "bad_length", raw };
  if (!hasValidCheckDigit(digits)) return { ok: false, problem: "bad_check_digit", raw };
  if (/^0+$/.test(digits)) return { ok: false, problem: "all_zero", raw };
  if (sym === "UNKNOWN") sym = digits.length === 8 ? "EAN8" : digits.length === 12 ? "UPCA" : digits.length === 13 ? "EAN13" : "GTIN14";
  const gtin14 = digits.padStart(14, "0"), restricted = digits.length !== 14 && /^(?:02|04|2\d)/.test(digits.padStart(13, "0"));
  return { ok: true, gtin14, digits, symbology: sym, restricted, ...(expanded ? { expandedFromUpcE: expanded } : {}) };
}

/** zxing-style format names to ours. */
export function symbologyOf(format: string): Symbology {
  const f = format.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (f === "EAN13") return "EAN13"; if (f === "EAN8") return "EAN8"; if (f === "UPCA") return "UPCA"; if (f === "UPCE") return "UPCE";
  if (f === "QRCODE" || f === "MICROQRCODE" || f === "RMQRCODE") return "QR"; if (f === "DATAMATRIX") return "DATAMATRIX";
  return "UNKNOWN";
}
