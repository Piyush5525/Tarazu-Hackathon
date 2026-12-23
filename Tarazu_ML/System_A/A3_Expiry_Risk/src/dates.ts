// Calendar maths and tolerant date entry for batch dates. Nothing here guesses a day that the pack does not give.
import { asciiDigits } from "../../../../shared/core/ledger/money";
import { addDays, fromUtc, isDateKey, toUtc } from "../../A2_Inventory_Optimization/src/calendar";
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";
import type { BatchDate, DateKind, DateSource } from "./contract";

export const isLeap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
export const daysInMonth = (y: number, m: number) => [31, isLeap(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
const key = (y: number, m: number, d: number): DateKey => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
export const MIN_YEAR = 2000, MAX_YEAR = 2100;

/** calendar months added, day clamped to the month's end (31 Aug - 6 months = 29 Feb in a leap year, 28 Feb otherwise) */
export function addMonths(k: DateKey, n: number): DateKey {
  const y = +k.slice(0, 4), m = +k.slice(5, 7), d = +k.slice(8, 10);
  const t = y * 12 + (m - 1) + n, ny = Math.floor(t / 12), nm = (t % 12 + 12) % 12 + 1;
  return key(ny, nm, Math.min(d, daysInMonth(ny, nm)));
}

const MONTHS: Record<string, number> = { jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12 };

interface Parsed { precision: "day" | "month" | "year"; y: number; m?: number; d?: number; assumptions: string[] }
function parse(s0: string): Parsed | { problem: string } {
  const s = asciiDigits(s0).trim().replace(/\s+/g, " ");
  if (!s) return { problem: "EMPTY" };
  let m: RegExpExecArray | null;
  if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s))) return full(+m[1], +m[2], +m[3], []);
  if ((m = /^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/.exec(s))) return full(+m[3], +m[2], +m[1], +m[1] <= 12 && +m[2] <= 12 && +m[1] !== +m[2] ? ["DAY_FIRST_ASSUMED"] : []);
  if ((m = /^(\d{1,2}) ([A-Za-z]{3,9})\.?,? (\d{4})$/.exec(s))) { const mo = MONTHS[m[2].toLowerCase()]; return mo ? full(+m[3], mo, +m[1], []) : { problem: "UNKNOWN_MONTH_NAME" }; }
  if ((m = /^(\d{4})-(\d{1,2})$/.exec(s))) return mon(+m[1], +m[2]);
  if ((m = /^(\d{1,2})[\/\-.](\d{4})$/.exec(s))) return mon(+m[2], +m[1]);
  if ((m = /^([A-Za-z]{3,9})\.?[ ,\-\/]*(\d{4})$/.exec(s))) { const mo = MONTHS[m[1].toLowerCase()]; return mo ? mon(+m[2], mo) : { problem: "UNKNOWN_MONTH_NAME" }; }
  if ((m = /^(\d{4})$/.exec(s))) return +m[1] < MIN_YEAR || +m[1] > MAX_YEAR ? { problem: "YEAR_OUT_OF_RANGE" } : { precision: "year", y: +m[1], assumptions: [] };
  if (/^\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{2}$/.test(s) || /^\d{1,2}[\/.\-]\d{2}$/.test(s)) return { problem: "TWO_DIGIT_YEAR_AMBIGUOUS" };
  return { problem: "UNRECOGNISED_FORMAT" };
}
function full(y: number, mo: number, d: number, assumptions: string[]): Parsed | { problem: string } {
  if (y < MIN_YEAR || y > MAX_YEAR) return { problem: "YEAR_OUT_OF_RANGE" };
  if (mo < 1 || mo > 12) return { problem: "MONTH_OUT_OF_RANGE" };
  if (d < 1 || d > daysInMonth(y, mo)) return { problem: "DAY_NOT_IN_MONTH" };
  return { precision: "day", y, m: mo, d, assumptions };
}
function mon(y: number, mo: number): Parsed | { problem: string } {
  if (y < MIN_YEAR || y > MAX_YEAR) return { problem: "YEAR_OUT_OF_RANGE" };
  if (mo < 1 || mo > 12) return { problem: "MONTH_OUT_OF_RANGE" };
  return { precision: "month", y, m: mo, assumptions: [] };
}

/** Turn what a person typed into a BatchDate. Month-only stays month-only (range, not a made-up day). Bad input is kept as "invalid". */
export function parseBatchDate(input: string, kind: DateKind, source: DateSource = "manual", verified = false): BatchDate {
  const r = parse(input);
  if ("problem" in r) return { kind, raw: input, precision: "unknown", verification: "invalid", source, problem: r.problem };
  const earliest = r.precision === "day" ? key(r.y, r.m!, r.d!) : r.precision === "month" ? key(r.y, r.m!, 1) : key(r.y, 1, 1);
  const latest = r.precision === "day" ? earliest : r.precision === "month" ? key(r.y, r.m!, daysInMonth(r.y, r.m!)) : key(r.y, 12, 31);
  return { kind, raw: input, precision: r.precision, verification: verified && r.precision === "day" ? "verified" : "unverified", source, earliest, latest, ...(r.assumptions.length ? { assumptions: r.assumptions } : {}) };
}

/** two readings of one date: if they differ, mark a conflict and keep both. Never picks one. */
export function mergeReadings(a: BatchDate, b: BatchDate): BatchDate {
  if (a.verification === "invalid") return b; if (b.verification === "invalid") return a;
  if (a.earliest === b.earliest && a.latest === b.latest) return { ...a, verification: a.verification === "verified" || b.verification === "verified" ? "verified" : a.verification };
  return { kind: a.kind, raw: a.raw, precision: a.precision, verification: "conflict", source: a.source,
    earliest: a.earliest! < b.earliest! ? a.earliest : b.earliest, latest: a.latest! > b.latest! ? a.latest : b.latest, alternates: [a.raw ?? "", b.raw ?? ""], problem: "DATES_DISAGREE" };
}

export { addDays, isDateKey, toUtc, fromUtc };
