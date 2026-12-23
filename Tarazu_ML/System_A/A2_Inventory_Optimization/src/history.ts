// Turns raw day records into one clean, dated demand series and says exactly what each day is:
// sold, a genuine zero-demand day, a stockout (censored), a closed day, or missing. Only "sold" and "zero_demand"
// are observations of demand; the rest are filled from comparable days and marked as imputed.
import { addDays, diffDays, isDateKey, weekday } from "./calendar";
import { isNonNeg, mean } from "./stats";
import type { CleanHistory, DateKey, DayRecord, DayStatus, Warning } from "./types";

const MAX_DAYS = 480;

export function cleanHistory(records: DayRecord[], asOf: DateKey): CleanHistory {
  const warnings: Warning[] = [];
  const last = addDays(asOf, -1);
  type Slot = { units: number | null; closed: boolean; stockout: boolean; price: number | null; bad: boolean };
  const byDate = new Map<DateKey, Slot>();
  let invalid = 0, future = 0, dup = 0;
  for (const r of records ?? []) {
    if (!r || !isDateKey(r.date)) { invalid++; continue; }
    if (r.date > last) { future++; continue; }
    const units = r.units === null || r.units === undefined ? null : r.units;
    const bad = units !== null && !isNonNeg(units);
    if (bad) invalid++;
    const slot: Slot = { units: bad ? null : units, closed: !!r.closed, stockout: !!r.stockout, price: isNonNeg(r.pricePaise) && r.pricePaise! > 0 ? r.pricePaise! : null, bad };
    const prev = byDate.get(r.date);
    if (prev) {
      dup++;
      // two records for one day: keep the larger count, either flag wins, never add (could double count)
      slot.units = prev.units === null ? slot.units : slot.units === null ? prev.units : Math.max(prev.units, slot.units);
      slot.closed ||= prev.closed; slot.stockout ||= prev.stockout; slot.price ??= prev.price; slot.bad ||= prev.bad;
    }
    byDate.set(r.date, slot);
  }
  if (invalid) warnings.push({ code: "INVALID_RECORDS", severity: "warn", message: `${invalid} history record(s) had an invalid date or number and were treated as missing.` });
  if (future) warnings.push({ code: "FUTURE_RECORDS_IGNORED", severity: "info", message: `${future} record(s) dated today or later were ignored.` });
  if (dup) warnings.push({ code: "DUPLICATE_DAYS", severity: "warn", message: `${dup} day(s) had more than one record; the larger count was kept.` });

  const empty = (): CleanHistory => ({ firstDate: asOf, lastDate: last, dates: [], status: [], demand: [], price: [], imputed: [], counts: { sold: 0, zero_demand: 0, stockout: 0, closed: 0, missing: 0, invalid, total: 0, observed: 0 }, warnings });
  if (!byDate.size) return empty();
  let first = [...byDate.keys()].reduce((a, b) => (a < b ? a : b));
  if (diffDays(last, first) + 1 > MAX_DAYS) first = addDays(last, -(MAX_DAYS - 1));
  const n = diffDays(last, first) + 1;
  if (n <= 0) return empty();

  const dates: DateKey[] = new Array(n), status: DayStatus[] = new Array(n), raw: number[] = new Array(n), price: (number | null)[] = new Array(n), imputed: boolean[] = new Array(n).fill(false);
  const counts = { sold: 0, zero_demand: 0, stockout: 0, closed: 0, missing: 0, invalid, total: n, observed: 0 };
  let lastPrice: number | null = null;
  for (let i = 0; i < n; i++) {
    const d = addDays(first, i); dates[i] = d;
    const s = byDate.get(d);
    if (!s) { status[i] = "missing"; raw[i] = 0; }
    else if (s.closed) { status[i] = "closed"; raw[i] = 0; }
    else if (s.stockout) { status[i] = "stockout"; raw[i] = s.units ?? 0; }
    else if (s.units === null) { status[i] = "missing"; raw[i] = 0; }
    else { status[i] = s.units > 0 ? "sold" : "zero_demand"; raw[i] = s.units; }
    if (s?.price != null) lastPrice = s.price;
    price[i] = lastPrice;
    counts[status[i]]++;
  }
  counts.observed = counts.sold + counts.zero_demand;

  // price: only forward-carried from a real snapshot; leading days stay null (never invented)
  const demand = raw.slice();
  const obs = (j: number) => status[j] === "sold" || status[j] === "zero_demand";
  let runSum = 0, runN = 0; // mean of observed days so far
  const globalMean = counts.observed ? mean(raw.filter((_, j) => obs(j))) : 0;
  for (let i = 0; i < n; i++) {
    if (obs(i)) { runSum += raw[i]; runN++; continue; }
    // estimate from the same weekday in the last 8 weeks, else the last 28 days, else everything seen so far, else the global mean
    const same: number[] = [];
    for (let k = 1; k <= 8 && i - 7 * k >= 0; k++) if (obs(i - 7 * k)) same.push(raw[i - 7 * k]);
    let est: number;
    if (same.length >= 2) est = mean(same);
    else {
      const win: number[] = []; for (let j = Math.max(0, i - 28); j < i; j++) if (obs(j)) win.push(raw[j]);
      est = win.length >= 3 ? mean(win) : runN ? runSum / runN : globalMean;
    }
    if (status[i] === "stockout") { demand[i] = Math.max(raw[i], est); imputed[i] = demand[i] > raw[i]; }
    else { demand[i] = est; imputed[i] = true; }
  }

  if (counts.missing) warnings.push({ code: "MISSING_DAYS", severity: counts.missing / n > 0.3 ? "warn" : "info", message: `${counts.missing} of ${n} days have no sales record. They are treated as unknown, not as zero sales.` });
  if (counts.stockout) warnings.push({ code: "STOCKOUT_CENSORED", severity: counts.stockout / n > 0.3 ? "warn" : "info", message: `${counts.stockout} day(s) ran out of stock; sales on those days were lifted to a typical day because they under-state demand.` });
  if (counts.closed) warnings.push({ code: "CLOSED_DAYS", severity: "info", message: `${counts.closed} closed day(s) are excluded from the selling rate.` });
  return { firstDate: first, lastDate: last, dates, status, demand, price, imputed, counts, warnings };
}

/** Recent open-day mean and spread of uncensored demand. Closed days are skipped; missing days are skipped (not zero). */
export function recentStats(c: CleanHistory, days: number) {
  const out: number[] = [];
  for (let i = Math.max(0, c.dates.length - days); i < c.dates.length; i++) if (c.status[i] !== "closed" && c.status[i] !== "missing") out.push(c.demand[i]);
  return out;
}
export const weekdayOf = (c: CleanHistory, i: number) => weekday(c.dates[i]);
