// Local calendar dates as plain "YYYY-MM-DD" keys. All day arithmetic goes through UTC midnight of the key,
// so there is no DST or timezone drift, and a Hindi/Bengali device and an English one agree on the same day.
import type { DateKey } from "./types";

const DAY = 86_400_000;
const RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const isDateKey = (s: unknown): s is DateKey => {
  if (typeof s !== "string") return false;
  const m = RE.exec(s); if (!m) return false;
  const t = Date.UTC(+m[1], +m[2] - 1, +m[3]);
  return new Date(t).toISOString().slice(0, 10) === s;
};
export const toUtc = (k: DateKey) => { const m = RE.exec(k)!; return Date.UTC(+m[1], +m[2] - 1, +m[3]); };
export const fromUtc = (t: number): DateKey => new Date(t).toISOString().slice(0, 10);
export const addDays = (k: DateKey, n: number): DateKey => fromUtc(toUtc(k) + n * DAY);
export const diffDays = (a: DateKey, b: DateKey) => Math.round((toUtc(a) - toUtc(b)) / DAY);
/** 0 = Sunday ... 6 = Saturday */
export const weekday = (k: DateKey) => new Date(toUtc(k)).getUTCDay();
/** Local calendar date of a timestamp. With tzOffsetMin the zone is explicit (India = 330); without it the device zone is used. */
export function dateKey(ms: number, tzOffsetMin?: number): DateKey {
  if (tzOffsetMin !== undefined) return fromUtc(ms + tzOffsetMin * 60_000);
  const d = new Date(ms);
  return `${String(d.getFullYear()).padStart(4, "0")}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
