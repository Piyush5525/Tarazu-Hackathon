// GS1 element strings and GS1 Digital Link interpretation. PARSING ONLY: a URL read from a code is never opened, fetched or followed.
// Every date read here is returned as UNVERIFIED with source "barcode". Nobody has checked it against the pack yet.
import { hasValidCheckDigit } from "./gtin";
import type { DateRec } from "../ledger/types";

export const GS = "\u001d";
type Spec = { len: number; fixed: boolean; name: string };
// the application identifiers a shop pack can reasonably carry. Anything else stops parsing and is reported, never guessed.
const AI: Record<string, Spec> = {
  "00": { len: 18, fixed: true, name: "sscc" }, "01": { len: 14, fixed: true, name: "gtin" }, "02": { len: 14, fixed: true, name: "contentGtin" },
  "10": { len: 20, fixed: false, name: "lot" }, "11": { len: 6, fixed: true, name: "produced" }, "13": { len: 6, fixed: true, name: "packed" },
  "15": { len: 6, fixed: true, name: "bestBefore" }, "16": { len: 6, fixed: true, name: "sellBy" }, "17": { len: 6, fixed: true, name: "expiry" },
  "20": { len: 2, fixed: true, name: "variant" }, "21": { len: 20, fixed: false, name: "serial" }, "30": { len: 8, fixed: false, name: "count" }, "37": { len: 8, fixed: false, name: "countContained" },
};

export type Gs1Date = { ai: string; yymmdd: string; /** DateRec.raw in a form the shop's date parser accepts, or null if impossible */ raw: string | null; problem?: string; dayZero?: boolean };
export type Gs1 = {
  origin: "element_string" | "digital_link";
  gtin14?: string; lot?: string; serial?: string; count?: string;
  expiry?: Gs1Date; bestBefore?: Gs1Date; sellBy?: Gs1Date; produced?: Gs1Date; packed?: Gs1Date;
  /** what was read but not understood, e.g. an unlisted AI */
  unparsed?: string; warnings: string[];
};

/** YYMMDD to a raw date text. DD=00 means "last day of the month" in GS1: we keep it as month precision, we do not invent the last day. */
export function gs1Date(ai: string, yymmdd: string): Gs1Date {
  if (!/^\d{6}$/.test(yymmdd)) return { ai, yymmdd, raw: null, problem: "NOT_SIX_DIGITS" };
  const yy = +yymmdd.slice(0, 2), mm = +yymmdd.slice(2, 4), dd = +yymmdd.slice(4, 6);
  if (mm < 1 || mm > 12) return { ai, yymmdd, raw: null, problem: "MONTH_OUT_OF_RANGE" };
  const year = 2000 + yy;
  if (dd === 0) return { ai, yymmdd, raw: `${String(mm).padStart(2, "0")}/${year}`, dayZero: true };
  return { ai, yymmdd, raw: `${year}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}` };
}
const DATE_KEY: Record<string, keyof Gs1> = { "11": "produced", "13": "packed", "15": "bestBefore", "16": "sellBy", "17": "expiry" };

function put(out: Gs1, ai: string, v: string) {
  if (ai === "01") { if (!hasValidCheckDigit(v)) out.warnings.push("GTIN_CHECK_DIGIT_BAD"); else out.gtin14 = v; }
  else if (ai === "10") out.lot = v; else if (ai === "21") out.serial = v; else if (ai === "30" || ai === "37") out.count = v;
  else if (DATE_KEY[ai]) { const d = gs1Date(ai, v); (out as unknown as Record<string, unknown>)[DATE_KEY[ai] as string] = d; if (d.problem) out.warnings.push(`DATE_${ai}_${d.problem}`); if (d.dayZero) out.warnings.push(`DATE_${ai}_DAY_ZERO_KEPT_AS_MONTH`); }
}

/** "(01)08901...(17)271231(10)LOT" or raw FNC1 data "01089...17271231 10LOT<GS>21..." . A leading symbology identifier (]d2, ]C1, ]Q3, ]E0) is ignored. */
export function parseElementString(text: string): Gs1 | null {
  let s = text.replace(/^\][A-Za-z][0-9A-Za-z]/, "");
  const out: Gs1 = { origin: "element_string", warnings: [] };
  if (/^\(\d{2,4}\)/.test(s)) {
    const parts = [...s.matchAll(/\((\d{2,4})\)([^(]*)/g)];
    if (!parts.length) return null;
    for (const [, ai, v] of parts) { const spec = AI[ai]; if (!spec) { out.unparsed = `(${ai})`; out.warnings.push(`UNKNOWN_AI_${ai}`); continue; } if (spec.fixed ? v.length !== spec.len : v.length < 1 || v.length > spec.len) { out.warnings.push(`AI_${ai}_BAD_LENGTH`); continue; } put(out, ai, v); }
    return out.gtin14 || out.lot || out.expiry || out.bestBefore ? out : null;
  }
  if (!/^(?:00|01|02|10|11|13|15|16|17|20|21|30|37)/.test(s)) return null;
  let i = 0;
  while (i < s.length) {
    if (s[i] === GS) { i++; continue; }
    const ai = s.slice(i, i + 2), spec = AI[ai];
    if (!spec) { out.unparsed = s.slice(i); out.warnings.push(`UNKNOWN_AI_${ai}`); break; }
    i += 2;
    if (spec.fixed) { const v = s.slice(i, i + spec.len); if (v.length !== spec.len) { out.warnings.push(`AI_${ai}_TRUNCATED`); break; } put(out, ai, v); i += spec.len; }
    else { let j = i; while (j < s.length && s[j] !== GS && j - i < spec.len) j++; const v = s.slice(i, j); if (j - i === spec.len && s[j] !== undefined && s[j] !== GS) out.warnings.push(`AI_${ai}_MAY_BE_LONGER_THAN_${spec.len}`); put(out, ai, v); i = j; }
  }
  return out.gtin14 || out.lot || out.expiry || out.bestBefore ? out : null;
}

/** https://host/01/{gtin}/10/{lot}/21/{serial}?17=YYMMDD . The host is ignored: only the path/query data is read. */
export function parseDigitalLink(text: string): Gs1 | null {
  let u: URL;
  try { u = new URL(text.trim()); } catch { return null; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const segs = u.pathname.split("/").filter(Boolean).map((x) => { try { return decodeURIComponent(x); } catch { return x; } });
  const k = segs.indexOf("01");
  if (k < 0 || !/^\d{14}$/.test(segs[k + 1] ?? "")) return null;
  const out: Gs1 = { origin: "digital_link", warnings: [] };
  put(out, "01", segs[k + 1]);
  for (let i = k + 2; i + 1 < segs.length; i += 2) { if (AI[segs[i]]) put(out, segs[i], segs[i + 1]); else out.warnings.push(`UNKNOWN_PATH_AI_${segs[i]}`); }
  for (const [key, v] of u.searchParams) { if (AI[key]) put(out, key, v); else out.warnings.push(`UNKNOWN_QUERY_${key.slice(0, 8)}`); }
  return out.gtin14 ? out : null;
}
export function interpretText(text: string): Gs1 | null { return /^https?:\/\//i.test(text.trim()) ? parseDigitalLink(text) : parseElementString(text); }

/** Dates become unverified, barcode-sourced DateRecs. Sell-by is kept as best-before's cousin, never as a safety expiry. */
export function toDateRecs(g: Gs1): { expiry?: DateRec; bestBefore?: DateRec; manufactured?: DateRec } {
  const rec = (d: Gs1Date | undefined, kind: DateRec["kind"]): DateRec | undefined => (d?.raw ? { kind, raw: d.raw, source: "barcode", verified: false } : undefined);
  return { expiry: rec(g.expiry, "expiry"), bestBefore: rec(g.bestBefore, "best_before") ?? rec(g.sellBy, "best_before"), manufactured: rec(g.produced, "manufacture") ?? rec(g.packed, "manufacture") };
}
