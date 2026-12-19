// Turns text read from a photo of a paper list ("Maggi 3", "2 kg चीनी", "Ramesh ka hisab") into draft lines.
// OCR is imperfect, so this never decides alone: every line is shown to the shopkeeper, who can fix, skip or confirm it.
// Pure and deterministic; no model, no network, integer maths only.
import { asciiDigits } from "@/lib/retail/money";
import type { Projection } from "@/lib/retail/project";
import { quantityMilli, UNIT_ALIASES } from "@/lib/tara/normalize";
import { findCustomer, findProduct, toBaseQty } from "@/lib/tara/resolve";

export type ScanProblem = "no_match" | "ambiguous" | "no_qty" | "no_unit" | "fraction" | "wrong_unit";
export type ScanLine = {
  /** stable within one parse */
  key: string;
  raw: string;
  /** the words taken as the item name */
  nameText: string;
  productId?: string;
  /** shown quantity text as read ("3", "2 kg") */
  qtyText: string;
  qtyBase?: number;
  problem?: ScanProblem;
  /** product ids to offer when ambiguous */
  options?: string[];
};
export type ScanResult = { customerId?: string; customerText?: string; lines: ScanLine[]; skipped: string[] };

/** OCR confuses O/l/I with 0/1 inside numbers: "l0" -> "10". Only touches tokens that already contain a digit. */
const fixDigits = (tok: string) => (/\d/.test(tok) && /^[\dOolIS.,]+$/.test(tok) ? tok.replace(/[Oo]/g, "0").replace(/[lI]/g, "1").replace(/S/g, "5") : tok);
const CUR = /^(?:₹|rs\.?|inr|rupees?|rupaye|rupaya|रुपये|रुपया|रु\.?|\/-)$/i;
const NOISE = /[|_~`^{}<>\\[\]=*•·●○■□►»«“”"'()]/g;
const FILLER = new Set(["ka", "ke", "ki", "ko", "for", "to", "name", "naam", "customer", "grahak", "ग्राहक", "का", "के", "की", "को", "नाम", "hisab", "hisaab", "khata", "khaata", "हिसाब", "खाता", "bill", "list", "date", "total", "tot", "sum", "कुल", "टोटल", "মোট", "নাম", "হিসাব"]);
const HEADER_WORDS = new Set(["date", "total", "tot", "sum", "कुल", "टोटल", "মোট", "bill", "list", "item", "items", "qty", "quantity", "rate", "amount", "sr", "no", "सामान", "माल"]);

type Tok = { t: string; num?: string; unit?: string };
function tokens(line: string): Tok[] {
  // a lone stroke at the end of a line is almost always a handwritten "1"
  const cleaned = asciiDigits(line).replace(/\s[|Il!]\s*$/, " 1").replace(NOISE, " ").replace(/\s+/g, " ").trim();
  const out: Tok[] = [];
  for (const rawIn of cleaned.split(" ")) {
    if (!rawIn) continue;
    const raw = fixDigits(rawIn);
    // "3x", "x3", "3pkt", "2kg": split a glued number and word
    const glued = /^(\d+(?:[.,]\d+)?)([A-Za-z\u0900-\u097F\u0980-\u09FF]+)$/.exec(raw) ?? null;
    const gluedRev = /^([A-Za-z]+)(\d+(?:[.,]\d+)?)$/.exec(raw);
    const parts = glued ? [glued[1], glued[2]] : gluedRev && gluedRev[1].toLowerCase() === "x" ? [gluedRev[2]] : [raw.replace(/^[-–—:.,]+|[-–—:.,]+$/g, "")];
    for (let p of parts) {
      if (!p) continue;
      if (/^x$/i.test(p) || /^[-–—:]+$/.test(p)) continue;
      p = fixDigits(p);
      if (/^\d+(?:[.,]\d+)?$/.test(p)) { out.push({ t: p, num: p.replace(",", ".") }); continue; }
      const u = UNIT_ALIASES[p.toLowerCase()];
      out.push(u ? { t: p, unit: u } : { t: p });
    }
  }
  return out;
}

export function parseSheet(book: Projection, text: string): ScanResult {
  const res: ScanResult = { lines: [], skipped: [] };
  let n = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!/[\p{L}]/u.test(line)) { if (/\d/.test(line) && line.length > 2) res.skipped.push(line); continue; }
    let toks = tokens(line);
    // drop a leading serial number like "1." / "2)"
    if (/^\s*\d{1,2}\s*[.)\]:-]\s*\S/.test(asciiDigits(line)) && toks[0]?.num && toks.length > 2) toks = toks.slice(1);
    toks = toks.filter((k) => !CUR.test(k.t));
    const words = toks.filter((k) => k.num === undefined && k.unit === undefined && /\p{L}/u.test(k.t));
    const nums = toks.filter((k) => k.num !== undefined);
    const wordText = words.map((w) => w.t).join(" ");

    // header line: names a customer and has no quantity
    if (nums.length === 0 && !res.customerId) {
      const cand = words.filter((w) => !FILLER.has(w.t.toLowerCase())).map((w) => w.t).join(" ");
      if (cand) { const c = findCustomer(book, cand); if (c.exact) { res.customerId = c.hits[0].id; res.customerText = cand; continue; } }
    }
    if (words.every((w) => HEADER_WORDS.has(w.t.toLowerCase()) || FILLER.has(w.t.toLowerCase()))) { res.skipped.push(line); continue; }

    const nameText = words.filter((w) => !FILLER.has(w.t.toLowerCase())).map((w) => w.t).join(" ").trim();
    // quantity: the number next to a unit word, else the first number (written before or after the name). Later numbers are prices.
    let qi = -1;
    const ui = toks.findIndex((k) => k.unit !== undefined);
    if (ui > 0 && toks[ui - 1].num !== undefined) qi = ui - 1;
    else if (ui >= 0 && ui + 1 < toks.length && toks[ui + 1].num !== undefined) qi = ui + 1;
    else qi = toks.findIndex((k) => k.num !== undefined);
    const qTok = qi >= 0 ? toks[qi] : undefined;
    const unit = ui >= 0 ? toks[ui].unit! : null;
    const qtyText = qTok ? qTok.t + (unit ? " " + unit : "") : "";
    const base: ScanLine = { key: "L" + ++n, raw: line, nameText: nameText || wordText, qtyText };
    if (!nameText) { res.skipped.push(line); n--; continue; }

    const hit = findProduct(book, nameText);
    if (hit.hits.length === 0) { res.lines.push({ ...base, problem: "no_match" }); continue; }
    if (!hit.exact) { res.lines.push({ ...base, problem: "ambiguous", options: hit.hits.map((h) => h.id) }); continue; }
    const p = hit.hits[0].v;
    const milli = quantityMilli(qTok?.num ?? null);
    const q = toBaseQty(p.baseUnit, milli, unit);
    res.lines.push("base" in q ? { ...base, productId: p.productId, qtyBase: q.base } : { ...base, productId: p.productId, problem: q.why });
  }
  return res;
}
