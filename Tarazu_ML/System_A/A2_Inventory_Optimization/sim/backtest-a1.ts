// Chronological (rolling-origin) backtest on the real stitched A1 fixture series. At every origin only data BEFORE
// the origin is used. Compares the pretrained A1 path (annual/short, with A2's guards) with the local statistical forecast.
// BENCHMARK DATA (SmartMart practice set, origin unverified). Run: npx tsx .../sim/backtest-a1.ts
import fs from "node:fs";
import { createDefaultEngine } from "../src/a1-default";
import { createForecastEngine } from "../src/a1-adapter";
import { cleanHistory } from "../src/history";
import { addDays } from "../src/calendar";

const data = JSON.parse(fs.readFileSync(new URL("../examples/a1-fixture-series.json", import.meta.url), "utf8")) as { series: { category: number; start: string; units: number[] }[] };
const CATS = ["Groceries", "Household", "Personal Care"];
const mlEngine = createDefaultEngine(), statEngine = createForecastEngine({});
type Row = { oos: boolean; h: number; rel: number; m28: number; actual: number; ml: number; mlMethod: string; stat: number };
const OOS_FROM = "2024-07-01"; // A1 V2 test period starts here; earlier origins may lie inside A1's training data
const rows: Row[] = [];
for (const s of data.series) {
  const recs = s.units.map((u, i) => ({ date: addDays(s.start, i), units: u }));
  for (const h of [7, 15, 30]) for (let t = 100; t + h <= s.units.length; t += 7) {
    const asOf = addDays(s.start, t), clean = cleanHistory(recs.slice(0, t), asOf);
    const req = { asOf, horizonDays: h, clean, category: CATS[s.category], mlUnitBase: 1 };
    const a = mlEngine.forecast(req), b = statEngine.forecast(req);
    const actual = s.units.slice(t, t + h).reduce((x, y) => x + y, 0);
    const m28 = s.units.slice(t - 28, t).reduce((x, y) => x + y, 0) / 28;
    rows.push({ oos: asOf >= OOS_FROM, h, rel: (a.expected ?? NaN) / (m28 * h), m28, actual, ml: a.expected ?? NaN, mlMethod: a.method, stat: b.expected ?? NaN });
  }
}
const sum = (r: Row[], f: (x: Row) => number) => r.reduce((a, x) => a + f(x), 0);
const summarize = (r: Row[]) => { const A = sum(r, (x) => x.actual); return { n: r.length, mlRatio: +(sum(r, (x) => x.ml) / A).toFixed(3), statRatio: +(sum(r, (x) => x.stat) / A).toFixed(3), mlWAPE: +(sum(r, (x) => Math.abs(x.ml - x.actual)) / A * 100).toFixed(1), statWAPE: +(sum(r, (x) => Math.abs(x.stat - x.actual)) / A * 100).toFixed(1) }; };
const out: Record<string, unknown> = { LABEL: "Rolling-origin backtest on real fixture series (practice data). ratio = sum(forecast)/sum(actual); 1.0 is unbiased.", by: {} as Record<string, unknown> };
const by = out.by as Record<string, unknown>;
const all = rows.filter((r) => r.mlMethod.startsWith("a1-") && Number.isFinite(r.stat));
const ml = all.filter((r) => r.oos);
by.inSample_early_origins_may_be_in_training = summarize(all.filter((r) => !r.oos));
const q = (a: number[], p: number) => { const b = [...a].sort((x, y) => x - y); return +b[Math.min(b.length - 1, Math.floor(p * b.length))].toFixed(3); };
by.mlOverRecentRateRatio_outOfSample = { p01: q(ml.map((r) => r.rel), 0.01), p05: q(ml.map((r) => r.rel), 0.05), p50: q(ml.map((r) => r.rel), 0.5), p95: q(ml.map((r) => r.rel), 0.95), p99: q(ml.map((r) => r.rel), 0.99) };
by.outOfSampleFrom = OOS_FROM;
by.all = summarize(ml);
for (const h of [7, 15, 30]) by["h" + h] = summarize(ml.filter((r) => r.h === h));
for (const [lo, hi] of [[0, 14], [14, 25], [25, 36], [36, 100]]) by[`mean28_${lo}_${hi}`] = summarize(ml.filter((r) => r.m28 >= lo && r.m28 < hi));
by.methodsUsed = rows.reduce((a: Record<string, number>, r) => ((a[r.mlMethod] = (a[r.mlMethod] ?? 0) + 1), a), {});
const bad = ml.filter((r) => r.ml < 0.7 * r.actual);
by.mlUnder30pct = { n: bad.length, ofTotal: ml.length, share: +(bad.length / ml.length).toFixed(3) };
const bad2 = ml.filter((r) => r.stat < 0.7 * r.actual); by.statUnder30pct = { n: bad2.length, share: +(bad2.length / ml.length).toFixed(3) };
fs.writeFileSync(new URL("../bench/backtest-a1-results.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 1));
