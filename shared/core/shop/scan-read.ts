// What one camera reading means, and when readings may be believed. Pure: no camera, no DOM, no ledger.
// A wrong product is worse than an unknown one, so a reading that cannot be checked is dropped, never "close enough".
import { BARCODE_RE, cleanBarcode } from "../ledger/barcode";
import type { DateRec } from "../ledger/types";
import { interpretText, toDateRecs } from "./gs1";
import { normaliseGtin, symbologyOf } from "./gtin";

export type RawRead = { text: string; format: string };
/** read in every picture */
export const LINE_FORMATS = ["EAN13", "EAN8", "UPCA", "UPCE", "Code128", "Code39", "ITF"] as const;
/** square codes cost several times more to look for, so they are tried now and then and once more after a line code was read (they may carry batch and dates) */
export const SQUARE_FORMATS = ["DataMatrix", "QRCode"] as const;
export type ScanRead = {
  /** the one spelling that is stored and looked up */
  code: string; gtin14?: string;
  /** in-store number: it means different things in different shops, so no public list may name it */
  restricted: boolean;
  /** true when the code itself has a check digit that was verified */
  checked: boolean;
  /** a UPC-E: the left half of an EAN-13 can look exactly like one, every time, with a correct check digit. A person must compare the number. */
  doubtful?: boolean;
  /** only when the code really carries them (GS1). Not looked at by a person yet. */
  lot?: string; expiry?: DateRec; bestBefore?: DateRec; manufactured?: DateRec;
};

/** EAN-8 keeps its 8 digits; UPC-A, UPC-E and EAN-13 are written as the 13-digit EAN; a real GTIN-14 (a carton) stays 14. */
export function storedForm(gtin14: string): string {
  return gtin14.startsWith("000000") ? gtin14.slice(6) : gtin14.startsWith("0") ? gtin14.slice(1) : gtin14;
}
const gtin = (text: string, format: string): ScanRead | null => {
  const g = normaliseGtin(text, symbologyOf(format));
  return g.ok ? { code: storedForm(g.gtin14), gtin14: g.gtin14, restricted: g.restricted, checked: true, ...(symbologyOf(format) === "UPCE" ? { doubtful: true } : {}) } : null;
};

/** null = not something a shop item can be found by: a web link, a UPI QR, a bad check digit, a half-read code. */
export function readScan({ text, format }: RawRead): ScanRead | null {
  const f = format.replace(/[^A-Za-z0-9]/g, "").toUpperCase(), s = text.trim();
  if (["EAN13", "EAN8", "UPCA", "UPCE"].includes(f)) return gtin(s, f);
  // ITF has no start or end mark strong enough to notice a half-read code: only the carton form with a valid check digit counts
  if (f === "ITF" || f === "ITF14") return /^\d{14}$/.test(s) ? gtin(s, "ITF") : null;
  const g = /^(?:\]|\(\d{2}\)|01\d{14}|https?:\/\/)/i.test(s) ? interpretText(s) : null;
  if (g?.gtin14) { const r = gtin(g.gtin14, ""); return r && { ...r, ...(g.lot ? { lot: g.lot } : {}), ...clean(toDateRecs(g)) }; }
  if (/^\d+$/.test(s) && [8, 12, 13, 14].includes(s.length)) { const r = gtin(s, ""); if (r) return r; }
  if (f === "QRCODE" || f === "MICROQRCODE" || f === "RMQRCODE" || f === "DATAMATRIX") return null;
  // a shop's own Code 128 or Code 39 label
  return (f === "CODE128" || f === "CODE39") && BARCODE_RE.test(s) ? { code: s, restricted: true, checked: false } : null;
}
/** A number a person typed. `checked` false = its last digit does not fit, or it is a shop's own number: ask before trusting it. */
export function readTyped(raw: string): ScanRead | null {
  const s = raw.replace(/[\s-]+/g, "");
  if (!/^\d{8,14}$/.test(s)) return null;
  const c = cleanBarcode(s); return gtin(s, "") ?? (c ? { code: c, restricted: true, checked: false } : null);
}
const clean = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;

export type GateOut = { read: ScanRead | null; seen: "nothing" | "steadying" | "several" };
/** How many separate pictures must agree. Chosen from tests/bench/bench-barcode.mts, not by feel. */
export const AGREE = { checked: 2, short: 3, label: 4 } as const;
/**
 * Believes a code only after several different pictures in a row say the same thing. Two different codes in view are never chosen between.
 * After a code is accepted it must leave the frame for `awayMs` before it counts again, so one packet is not added twice.
 */
export class ScanGate {
  private last = ""; private lastAt = -Infinity; private cand = ""; private n = 0; private candAt = -Infinity;
  constructor(private o: { windowMs: number; awayMs: number; agree: { checked: number; short: number; label: number } } = { windowMs: 1200, awayMs: 1100, agree: AGREE }) {}
  /** every code read in ONE picture */
  push(raw: RawRead[], now: number): GateOut {
    const by = new Map<string, ScanRead>();
    for (const r of raw) { const s = readScan(r); if (!s) continue; const had = by.get(s.code); by.set(s.code, had ? { ...had, ...s } : s); }
    if ([...by.values()].some((r) => !r.doubtful)) for (const [k, r] of by) if (r.doubtful) by.delete(k); // a full code explains the half
    if (!by.size) return { read: null, seen: "nothing" };
    if (by.size > 1) { this.cand = ""; this.n = 0; return { read: null, seen: "several" }; }
    const [read] = by.values();
    if (read.code === this.last && now - this.lastAt < this.o.awayMs) { this.lastAt = now; return { read: null, seen: "nothing" }; }
    if (read.code !== this.cand || now - this.candAt > this.o.windowMs) { this.cand = read.code; this.n = 0; }
    this.n++; this.candAt = now;
    if (this.n < (!read.checked ? this.o.agree.label : read.code.length === 8 || read.doubtful ? this.o.agree.short : this.o.agree.checked)) return { read: null, seen: "steadying" };
    this.last = read.code; this.lastAt = now; this.cand = ""; this.n = 0;
    return { read, seen: "nothing" };
  }
  /** nothing was being read (a question was on the screen): the packet may still be in front of the camera */
  hold(now: number) { if (this.last) this.lastAt = now; this.cand = ""; this.n = 0; }
}
