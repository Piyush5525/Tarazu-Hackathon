// Dates, expiry, batch identifiers and GS1 data in a sentence. "Today" and the timezone are always passed in; nothing reads a clock.
// Precision is kept as spoken (day / month / year); an expiry day is never invented. A batch id is kept whole, exactly as typed. Ordinary retail
// barcode digits are never a date: only the GS1 attributes 17 (expiry), 15 (best before) and 10 (lot), read by System C's parser, can say so.
import { addDays, isDateKey } from "../../../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/calendar";
import { parseBatchDate } from "../../../../Tarazu_ML/System_A/A3_Expiry_Risk/src/dates";
import { asciiDigits } from "@/core/ledger/money";
import { interpretText, type Gs1 } from "@/core/shop/gs1";
import type { BatchEntity, DateEntity, ExpiryEntity } from "./contract";

const MONTH_ALIASES: Record<string, string> = { janwari: "jan", january: "jan", farwari: "feb", pharvari: "feb", maarch: "mar", aprail: "apr", april: "apr", mai: "may", joon: "jun", june: "jun", julai: "jul", july: "jul", agast: "aug", august: "aug", sitambar: "sep", september: "sep", aktoobar: "oct", october: "oct", navambar: "nov", november: "nov", disambar: "dec", december: "dec",
  "जनवरी": "jan", "फ़रवरी": "feb", "फरवरी": "feb", "मार्च": "mar", "अप्रैल": "apr", "मई": "may", "जून": "jun", "जुलाई": "jul", "अगस्त": "aug", "सितंबर": "sep", "सितम्बर": "sep", "अक्टूबर": "oct", "नवंबर": "nov", "नवम्बर": "nov", "दिसंबर": "dec", "दिसम्बर": "dec" };
const PAST = /\b(diya|diye|becha|bechi|beche|liya|liye|aaya|aaye|tha|thi|the|hua|hui|gaya|gayi|paid|gave|sold|bought|received|did|was|last|pichhle|pichle|bheja|bheji|bheje|kiya|kiye|kharida|kharide|mila|mili|mile|chuka|chuke|aa gaya)\b|दिया|दिए|बेचा|बेची|लिया|आया|था|थी|हुआ|गया|गई|पिछले/iu;
const FUTURE = /\b(dunga|dungi|denge|dena|dunga|aayega|aayegi|karunga|karenge|milega|milenge|will|shall|going|next|agle|agla|aane wala|dalna|kal tak|tak|bhejna|bhejenge|bhejungi|karna|karni|lena|lungi|lunga|hoga|hogi)\b|दूँगा|दूंगा|देंगे|आएगा|करूंगा|मिलेगा|अगले|तक/iu;
export type Ctx = { today: string; tzOffsetMin?: number };
const dateOf = (iso: string, extra: Partial<DateEntity>, span: DateEntity["span"]): DateEntity => ({ type: "DATE", span, precision: "day", year: +iso.slice(0, 4), month: +iso.slice(5, 7), day: +iso.slice(8, 10), iso, reasons: [], resolution: "deterministic", ...extra });

/** Relative words ("aaj", "kal", "parso") and explicit dates. "kal" is yesterday or tomorrow: decided by the tense of the sentence, else it is left ambiguous and asked. */
export function findDates(text: string, ctx: Ctx): DateEntity[] {
  if (!isDateKey(ctx.today)) throw new Error("findDates needs today as YYYY-MM-DD");
  const src = [...asciiDigits(text).normalize("NFC")], s = src.join(""), lower = s.toLowerCase(), out: DateEntity[] = [];
  const cp = (u: number) => [...s.slice(0, u)].length;
  const spanAt = (u: number, len: number) => ({ start: cp(u), end: cp(u + len), text: s.slice(u, u + len) });
  const rel = /(?<![\p{L}\p{M}])(aaj|today|आज|kal|कल|yesterday|tomorrow|parso|parson|परसों|परसो|narso|day before yesterday|day after tomorrow)(?![\p{L}\p{M}])/giu; let m: RegExpExecArray | null;
  while ((m = rel.exec(lower))) {
    const w = m[1], sp = spanAt(m.index, w.length);
    if (["aaj", "today", "आज"].includes(w)) out.push(dateOf(ctx.today, { relative: "today" }, sp));
    else if (w === "yesterday") out.push(dateOf(addDays(ctx.today, -1), { relative: "yesterday" }, sp));
    else if (w === "tomorrow") out.push(dateOf(addDays(ctx.today, 1), { relative: "tomorrow" }, sp));
    else if (w === "day before yesterday") out.push(dateOf(addDays(ctx.today, -2), { relative: "day_before_yesterday" }, sp));
    else if (w === "day after tomorrow") out.push(dateOf(addDays(ctx.today, 2), { relative: "day_after_tomorrow" }, sp));
    else { // kal / parso: the same word looks both ways
      const past = PAST.test(s), future = FUTURE.test(s) || /\b[\p{L}]{2,}(?:unga|ungi|enge)\b/iu.test(s), isKal = w === "kal" || w === "कल";
      const back = isKal ? "yesterday" as const : "day_before_yesterday" as const, fwd = isKal ? "tomorrow" as const : "day_after_tomorrow" as const, n = isKal ? 1 : 2;
      if (past && !future) out.push(dateOf(addDays(ctx.today, -n), { relative: back }, sp));
      else if (future && !past) out.push(dateOf(addDays(ctx.today, n), { relative: fwd }, sp));
      else out.push({ type: "DATE", span: sp, precision: "unknown", ambiguous: true, reasons: ["KAL_YESTERDAY_OR_TOMORROW"], resolution: "ambiguous" });
    }
  }
  // explicit: 2026-01-31, 31/01/2026, 31 jan 2026, jan 2028, 01/2028
  const mon = Object.keys(MONTH_ALIASES).concat("jan feb mar apr may jun jul aug sep sept oct nov dec january february march april june july august september october november december".split(" ")).sort((a, b) => b.length - a.length).join("|");
  const rx = new RegExp(`(?<![\\p{L}\\p{N}/.-])(\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{4}|\\d{1,2}\\s+(?:${mon})\\.?,?\\s+\\d{4}|(?:${mon})\\.?[\\s,/-]*\\d{4}|\\d{1,2}[/.-]\\d{4}|\\d{1,2}[/.-]\\d{1,2}[/.-]\\d{2}|\\d{1,2}[/.-]\\d{2})(?![\\p{L}\\p{N}/.-])`, "giu");
  while ((m = rx.exec(lower))) {
    const raw = m[1], fixed = raw.replace(new RegExp(Object.keys(MONTH_ALIASES).sort((a, b) => b.length - a.length).join("|"), "gi"), (x) => MONTH_ALIASES[x.toLowerCase()] ?? x);
    const d = parseBatchDate(fixed, "expiry"); const sp = spanAt(m.index, raw.length);
    if (d.verification === "invalid") out.push({ type: "DATE", span: sp, precision: "unknown", ambiguous: d.problem === "TWO_DIGIT_YEAR_AMBIGUOUS", reasons: [d.problem ?? "INVALID"], resolution: d.problem === "TWO_DIGIT_YEAR_AMBIGUOUS" ? "ambiguous" : "unresolved" });
    else {
      const e: DateEntity = { type: "DATE", span: sp, precision: d.precision as DateEntity["precision"], reasons: d.assumptions ?? [], resolution: (d.assumptions ?? []).length ? "ambiguous" : "deterministic", ambiguous: (d.assumptions ?? []).length > 0 };
      const k = d.earliest!; e.year = +k.slice(0, 4); if (d.precision !== "year") e.month = +k.slice(5, 7); if (d.precision === "day") { e.day = +k.slice(8, 10); e.iso = k; }
      out.push(e);
    }
  }
  return out.sort((a, b) => a.span.start - b.span.start);
}

const EXP_CUE = /(?<![\p{L}\p{M}])(expiry(?: date)?|expires?|exp|best before|bb|use by|एक्सपायरी|expiry hai|खत्म|mfg|manufactured|made on|banaya)(?![\p{L}\p{M}])/giu;
/** An expiry/best-before/manufacture date is a date that follows (within 40 characters) a cue word. Two different dates after cues of one kind are CONFLICTING, never merged. */
export function findExpiry(text: string, ctx: Ctx): ExpiryEntity[] {
  const dates = findDates(text, ctx).filter((d) => !d.relative), s = text.normalize("NFC"), lower = s.toLowerCase(), out: ExpiryEntity[] = []; let m: RegExpExecArray | null;
  const cp = (u: number) => [...s.slice(0, u)].length;
  while ((m = EXP_CUE.exec(lower))) {
    const cue = cp(m.index + m[0].length), kind = /best|bb/.test(m[1]) ? "best_before" : /mfg|manufact|made|banaya/.test(m[1]) ? "manufactured" : "expiry";
    let d = dates.find((x) => x.span.start >= cue && x.span.start - cue <= 40);
    if (!d) { // a bare year ("expiry 2027") keeps year precision: no month or day is invented
      const y = /^[\s:\-]*(?:date\s*)?((?:19|20)\d{2})(?![\d/.\-])/.exec(lower.slice(m.index + m[0].length));
      if (y) { const st = cue + [...y[0]].length - [...y[1]].length; d = { type: "DATE", span: { start: st, end: st + 4, text: y[1] }, precision: "year", year: +y[1], reasons: [], resolution: "deterministic", ambiguous: false }; }
    }
    if (d) out.push({ type: "EXPIRY", span: { start: cp(m.index), end: d.span.end, text: [...s].slice(cp(m.index), d.span.end).join("") }, date: d, kind });
  }
  const ex = out.filter((x) => x.kind === "expiry");
  if (ex.length > 1 && new Set(ex.map((x) => `${x.date.precision}:${x.date.year}-${x.date.month}-${x.date.day}`)).size > 1) for (const x of ex) x.date = { ...x.date, precision: "conflicting", resolution: "ambiguous", reasons: [...x.date.reasons, "CONFLICTING_EXPIRY"] };
  return out;
}

/** "batch LOT-A12", "lot PQ-19", "b.no B27-01": the whole token after the cue, as typed. It is never split into a date or a quantity. */
export function findBatch(text: string): BatchEntity[] {
  const s = text.normalize("NFC"), out: BatchEntity[] = [], rx = /(?<![\p{L}\p{M}])(?:batch|lot|b\.?\s?no\.?|बैच|लॉट)\s*(?:no\.?|number|नंबर|#|:)?\s*([A-Za-z0-9][A-Za-z0-9\-_/]*[A-Za-z0-9]|[A-Za-z0-9])/giu; let m: RegExpExecArray | null;
  while ((m = rx.exec(s))) {
    const id = m[1]; if (/^(expiry|expires?|exp|date|no|number)$/i.test(id)) continue;
    const start = [...s.slice(0, m.index + m[0].length - id.length)].length; out.push({ type: "BATCH", span: { start, end: start + [...id].length, text: id }, id });
  }
  return out;
}

/** GS1 data inside the text: "(01)...(17)251231(10)LOT1" or a Digital Link. Read by System C's parser; the result is UNVERIFIED and the URL is never fetched. */
export function findGs1(text: string): { gs1: Gs1; batch?: string; expiry?: DateEntity; bestBefore?: DateEntity } | null {
  const m = /(\(\d{2,4}\)[^\s(]+(?:\(\d{2,4}\)[^\s(]*)*|https?:\/\/\S+)/.exec(text); if (!m) return null;
  const g = interpretText(m[0]); if (!g) return null;
  const toD = (raw: string | null | undefined): DateEntity | undefined => { if (!raw) return undefined; const d = parseBatchDate(raw, "expiry", "barcode"); if (d.verification === "invalid") return undefined; const k = d.earliest!; return { type: "DATE", span: { start: 0, end: 0, text: raw }, precision: d.precision as DateEntity["precision"], year: +k.slice(0, 4), ...(d.precision !== "year" ? { month: +k.slice(5, 7) } : {}), ...(d.precision === "day" ? { day: +k.slice(8, 10), iso: k } : {}), reasons: ["FROM_GS1_UNVERIFIED"], resolution: "deterministic" }; };
  return { gs1: g, batch: g.lot, expiry: toD(g.expiry?.raw), bestBefore: toD(g.bestBefore?.raw ?? g.sellBy?.raw) };
}
