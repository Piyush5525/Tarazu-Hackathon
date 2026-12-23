// Reusable adapter around the exported A1 forecasting engines (V2 trees + annual, V1 forest) with a statistical fallback.
// Never silently reinterprets a horizon: the result says which trained horizons were used and how they were combined.
import { addDays, diffDays, toUtc, weekday } from "./calendar";
import { A1_WAPE, DEFAULT_CONFIG, MODEL_VERSION_A2 } from "./config";
import { validateV1Bundle, validateV2Bundle, type PredictFn, type V1ForecastFn } from "./bundle";
import { mean, sd } from "./stats";
import { ForecastCache, fingerprintSeries, hash32 } from "../../shared/forecast-cache";
import type { A2Config, EngineStats, CleanHistory, SelectionInfo, ForecastEngine, ForecastMethod, ForecastRequest, ForecastResult, HorizonMethod, Warning } from "./types";

export interface EngineOptions {
  v2?: { bundle: unknown; predict: PredictFn } | null;
  v1?: { bundle: unknown; forecast: V1ForecastFn } | null;
  config?: A2Config;
  /** the cache this engine owns. Default: a private one. `false` switches memoisation off (used to measure the cost without it). */
  cache?: ForecastCache | false;
}

const CATEGORY_ALIASES: Record<string, string> = { grocery: "groceries", groceries: "groceries", household: "household", "home care": "household", "personal care": "personal care", personalcare: "personal care" };
const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** same calendar day one year earlier, exactly as the A1 V2 inference module computes it */
export function yearAgo(day: string): string {
  const d = new Date(toUtc(day)); const last = new Date(+d); last.setUTCFullYear(d.getUTCFullYear() - 1);
  if (last.getUTCMonth() !== d.getUTCMonth()) last.setUTCDate(0);
  return last.toISOString().slice(0, 10);
}
const interp = (pts: [number, number][], x: number) => {
  for (let i = 1; i < pts.length; i++) if (x <= pts[i][0]) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; return y0 + ((x - x0) / (x1 - x0)) * (y1 - y0); }
  return pts[pts.length - 1][1];
};
const wapeAt = (tbl: Record<number, number>, h: number) => interp([[0, tbl[7]], [7, tbl[7]], [15, tbl[15]], [30, tbl[30]]], Math.min(30, h));

function truncate(c: CleanHistory, n: number): CleanHistory {
  const status = c.status.slice(0, n), counts = { sold: 0, zero_demand: 0, stockout: 0, closed: 0, missing: 0, invalid: 0, total: n, observed: 0 };
  for (const s of status) counts[s]++;
  counts.observed = counts.sold + counts.zero_demand;
  return { ...c, dates: c.dates.slice(0, n), status, demand: c.demand.slice(0, n), price: c.price.slice(0, n), imputed: c.imputed.slice(0, n), lastDate: c.dates[n - 1], counts, warnings: [] };
}
function openDemand(c: CleanHistory, days: number): number[] {
  const out: number[] = [];
  for (let i = Math.max(0, c.dates.length - days); i < c.dates.length; i++) if (c.status[i] !== "closed" && c.status[i] !== "missing") out.push(c.demand[i]);
  return out;
}

export function createForecastEngine(opts: EngineOptions = {}): ForecastEngine {
  const cfg = opts.config ?? DEFAULT_CONFIG;
  const cache = opts.cache === false ? null : opts.cache ?? new ForecastCache();
  const work: EngineStats = { forecastCalls: 0, forecastComputed: 0, backtestRuns: 0, mlPredictions: 0 };
  let v2Reason: string | undefined, v2Version = "a1-v2:off", categories: string[] = [];
  const v2v = opts.v2 ? validateV2Bundle(opts.v2.bundle) : null;
  const v2 = opts.v2 && v2v?.ok ? opts.v2 : null;
  if (v2v?.ok) { v2Version = v2v.version; categories = v2v.categories; } else v2Reason = opts.v2 ? (v2v as { reason: string }).reason : "no A1 V2 bundle supplied";
  const v1 = opts.v1 && validateV1Bundle(opts.v1.bundle) ? opts.v1 : null;
  if (opts.v1 && !v1) v2Reason = (v2Reason ? v2Reason + "; " : "") + "A1 V1 bundle invalid";
  const modelVersion = `${MODEL_VERSION_A2}+${v2Version}${v1 ? "+a1-v1" : ""}`;
  const cfgKey = hash32(modelVersion + JSON.stringify(cfg));   // any setting or model change gives a new key
  const catIndex = (cat?: string | null) => {
    if (!cat || !categories.length) return -1;
    const want = CATEGORY_ALIASES[norm(cat)] ?? norm(cat);
    return categories.findIndex((c) => norm(c) === want);
  };

  /** forecasts of the trained horizons that bracket H, or null + reason */
  function mlTier(kind: "annual" | "short", req: ForecastRequest, why: string[]): { F: Map<number, number>; need: number[] } | null {
    const c = req.clean, n = c.demand.length, H = req.horizonDays;
    if (!v2) { why.push(`trained model unavailable (${v2Reason})`); return null; }
    const ci = catIndex(req.category);
    if (ci < 0) { why.push(req.category ? `category "${req.category}" has no trained model` : "no product category"); return null; }
    const unit = req.mlUnitBase;
    if (!unit || !Number.isInteger(unit) || unit < 1) { why.push("quantity is not in whole trained units (set mlUnitBase)"); return null; }
    if (n < 90) { why.push(`only ${n} days of history, need 90`); return null; }
    const last90 = { from: n - 90 };
    let imp = 0, zero = 0; for (let i = last90.from; i < n; i++) { if (c.imputed[i] || c.status[i] === "closed" || c.status[i] === "missing") imp++; if (c.status[i] === "zero_demand") zero++; }
    if (imp / 90 > cfg.mlMaxImputedShare) { why.push(`${imp} of the last 90 days are missing/closed/stockout`); return null; }
    if (zero / 90 > cfg.mlMaxZeroShare) { why.push("many zero-sales days; model was trained on items that sell every day"); return null; }
    const m28 = mean(c.demand.slice(-28)) / unit;
    if (m28 < cfg.mlMeanMin || m28 > cfg.mlMeanMax) { why.push(`selling rate ${m28.toFixed(1)}/day is outside the range the model was trained on`); return null; }
    const need = H <= 7 ? [7] : H <= 15 ? [7, 15] : H <= 30 ? [15, 30] : [30];
    const u = c.demand.slice(-400).map((x) => x / unit);
    const pr = c.price.slice(-28);
    let p: number[];
    if (pr.length === 28 && pr.every((x) => x !== null)) p = pr as number[];
    else if (pr.length === 28 && pr.some((x) => x !== null)) { const f = pr.find((x) => x !== null) as number; p = pr.map((x) => x ?? f); }
    else p = new Array(28).fill(1);
    if (kind === "annual") {
      const back = diffDays(req.asOf, yearAgo(req.asOf)), start = n - back;
      if (start < 0) { why.push("less than a year of history for the annual model"); return null; }
      const hmax = Math.max(...need);
      let imp2 = 0; for (let i = start; i < Math.min(n, start + hmax); i++) if (c.imputed[i] || c.status[i] === "closed" || c.status[i] === "missing") imp2++;
      if (imp2 / Math.min(hmax, n - start) > 0.35) { why.push("last year's same period is mostly missing"); return null; }
    }
    const F = new Map<number, number>();
    for (const h of need) {
      let v: number | null = null;
      const run = () => { work.mlPredictions++; try { return v2.predict(v2.bundle, `${kind}_${h}`, u, p, ci, req.asOf); } catch { return null; } };
      // the model's answer depends only on the series, the date, the head and the category, never on the planning horizon
      v = cache ? cache.memo(`pr|${fingerprintSeries(c)}|${req.asOf}|${kind}_${h}|${ci}|${cfgKey}`, run) : run();
      if (v === null || !Number.isFinite(v) || v < 0) { why.push(`${kind} model returned no forecast for ${h} days`); return null; }
      F.set(h, v * unit);
    }
    return { F, need };
  }

  function combine(F: Map<number, number>, H: number): { value: number; hm: HorizonMethod; used: number[] } {
    const g = (h: number) => F.get(h)!;
    if (H === 7 || H === 15 || H === 30) return { value: g(H), hm: "exact", used: [H] };
    if (H < 7) return { value: (g(7) * H) / 7, hm: "scaled_from_7d", used: [7] };
    if (H < 15) return { value: interp([[0, 0], [7, g(7)], [15, g(15)]], H), hm: "interpolated", used: [7, 15] };
    if (H < 30) return { value: interp([[0, 0], [15, g(15)], [30, g(30)]], H), hm: "interpolated", used: [15, 30] };
    return { value: (g(30) * H) / 30, hm: "extrapolated_from_30d", used: [30] };
  }

  function sigmaFor(c: CleanHistory, H: number, expected: number, benchWape: number | null): { sigma: number | null; src: ForecastResult["sigmaSource"] } {
    if (c.counts.observed < cfg.minObservedDaysSafety) return { sigma: null, src: "none" };
    const cand: [number, ForecastResult["sigmaSource"]][] = [[Math.sqrt(Math.max(0, expected)), "poisson_floor"]];
    const o = openDemand(c, 56);
    if (o.length >= cfg.minObservedDaysSafety) cand.push([sd(o) * Math.sqrt(H), "history_variability"]);
    if (benchWape !== null) cand.push([1.25 * benchWape * expected, "forecast_error_benchmark"]);
    cand.sort((a, b) => b[0] - a[0]);
    return { sigma: cand[0][0], src: cand[0][1] };
  }

  function statistical(req: ForecastRequest, why: string[]): { expected: number; method: ForecastMethod } | null {
    const c = req.clean, H = req.horizonDays;
    const l28 = openDemand(c, 28);
    if (c.counts.observed < cfg.minObservedDaysStat || !l28.length) return null;
    const l7 = openDemand(c, 7);
    const level = l28.length >= 21 && l7.length >= 4 ? 0.4 * mean(l7) + 0.6 * mean(l28) : mean(l28);
    // weekday profile only with 8+ weeks and 6+ observations per weekday; shrunk halfway to flat
    let f: number[] | null = null;
    const n = c.dates.length;
    if (n >= 56) {
      const by: number[][] = [[], [], [], [], [], [], []];
      for (let i = Math.max(0, n - 112); i < n; i++) if (c.status[i] === "sold" || c.status[i] === "zero_demand" || c.status[i] === "stockout") by[weekday(c.dates[i])].push(c.demand[i]);
      if (by.every((a) => a.length >= 6)) {
        const all = mean(by.flat()) || 0;
        if (all > 0) { const raw = by.map((a) => 1 + 0.5 * (mean(a) / all - 1)); const m = mean(raw); f = raw.map((x) => x / m); }
      }
    }
    const closed = new Set(req.futureClosedDates ?? []);
    let total = 0;
    for (let t = 0; t < Math.ceil(H); t++) {
      const day = addDays(req.asOf, t), w = Math.min(1, H - t);
      if (closed.has(day)) continue;
      total += level * (f ? f[weekday(day)] : 1) * w;
    }
    return { expected: total, method: f ? "stat-weekday" : "stat-recent-mean" };
  }

  type Cand = { kind: "annual" | "short"; value: number; hm: HorizonMethod; used: number[] };
  const bucketOf = (H: number) => (H <= 7 ? 7 : H <= 15 ? 15 : 30);

  /** first accepted trained forecast (annual preferred), before closed-day scaling */
  function mlCandidate(req: ForecastRequest, why: string[], only?: "annual" | "short"): Cand | null {
    const recent = mean(openDemand(req.clean, 28)) * req.horizonDays;
    for (const kind of ["annual", "short"] as const) {
      if (only && only !== kind) continue;
      const r = mlTier(kind, req, why);
      if (!r) continue;
      const k = combine(r.F, req.horizonDays);
      if (recent > 0 && (k.value < cfg.mlSanityLow * recent || k.value > cfg.mlSanityHigh * recent)) { why.push(`${kind} forecast (${Math.round(k.value)}) disagrees strongly with recent sales (${Math.round(recent)})`); continue; }
      return { kind, value: k.value, hm: k.hm, used: k.used };
    }
    return null;
  }

  const btCache = new WeakMap<CleanHistory, Map<string, BT>>();
  interface BT { origins: number; wapeM: number; wapeS: number; ratioM: number; ratioS: number }
  /** Rolling-origin backtest on THIS product's own history. Every origin sees only days before it. */
  function backtest(req: ForecastRequest, kind: "annual" | "short"): BT {
    const c = req.clean, h = bucketOf(req.horizonDays), key = `${h}|${kind}`;
    if (cache) return cache.memo(`bt|${fingerprintSeries(c)}|${key}|${cfgKey}`, () => runBacktest(req, kind, c, h));
    let m = btCache.get(c); if (!m) btCache.set(c, (m = new Map()));
    const hit = m.get(key); if (hit) return hit;
    const r = runBacktest(req, kind, c, h); m.set(key, r); return r;
  }
  function runBacktest(req: ForecastRequest, kind: "annual" | "short", c: CleanHistory, h: number): BT {
    work.backtestRuns++;
    const n = c.dates.length; let o = 0, sM = 0, sS = 0, eM = 0, eS = 0, act = 0;
    for (let i = 0; i < cfg.backtestMaxOrigins; i++) {
      const t = n - h - 7 * i; if (t < 28) break;
      let obs = 0, actual = 0; for (let j = t; j < t + h; j++) { if (c.status[j] === "sold" || c.status[j] === "zero_demand") obs++; actual += c.demand[j]; }
      if (obs < 0.8 * h || actual <= 0) continue;
      const sub = truncate(c, t), r: ForecastRequest = { ...req, asOf: addDays(c.firstDate, t), horizonDays: h, clean: sub, futureClosedDates: undefined };
      const ml = mlCandidate(r, [], kind), st = statistical(r, []);
      if (!ml || !st) continue;
      o++; act += actual; sM += ml.value; sS += st.expected; eM += Math.abs(ml.value - actual); eS += Math.abs(st.expected - actual);
    }
    const res: BT = { origins: o, wapeM: o ? eM / act : NaN, wapeS: o ? eS / act : NaN, ratioM: o ? sM / act : NaN, ratioS: o ? sS / act : NaN };
    return res;
  }

  function select(req: ForecastRequest, cand: Cand, stat: { expected: number } | null): SelectionInfo {
    const empty = { origins: 0, wapeModel: null, wapeStat: null, ratioModel: null, ratioStat: null };
    if (!cfg.backtestSelection) return { ...empty, basis: "no_alternative", confidence: "limited", choice: "model", note: "Backtest selection is switched off." };
    if (!stat) return { ...empty, basis: "no_alternative", confidence: "limited", choice: "model", note: "Too little history for a statistical alternative; the trained model is used with limited confidence." };
    const bt = backtest(req, cand.kind);
    if (bt.origins >= cfg.backtestMinOrigins) {
      const modelWins = bt.wapeM <= cfg.backtestWinMargin * bt.wapeS && bt.ratioM >= cfg.backtestBiasLow && bt.ratioM <= cfg.backtestBiasHigh;
      const pct = (x: number) => Math.round(x * 100);
      return { basis: "backtest", confidence: "backtested", choice: modelWins ? "model" : "statistics", origins: bt.origins, wapeModel: bt.wapeM, wapeStat: bt.wapeS, ratioModel: bt.ratioM, ratioStat: bt.ratioS,
        note: modelWins ? `Trained model chosen: on this product's own past ${bt.origins} forecasts its error was ${pct(bt.wapeM)}% against ${pct(bt.wapeS)}% for recent-sales statistics.`
          : `Statistics chosen: on this product's own past ${bt.origins} forecasts the trained model was not clearly better (error ${pct(bt.wapeM)}% vs ${pct(bt.wapeS)}%, forecast/actual ${bt.ratioM.toFixed(2)}).` };
    }
    const recent = mean(openDemand(req.clean, 28)) * req.horizonDays;
    const ok = recent > 0 && cand.value >= cfg.limitedRatioLow * recent && cand.value <= cfg.limitedRatioHigh * recent;
    return { basis: "limited_evidence", confidence: "limited", choice: ok ? "model" : "statistics", origins: bt.origins, wapeModel: null, wapeStat: null, ratioModel: null, ratioStat: null,
      note: ok ? `Only ${bt.origins} past forecast(s) could be checked on this product (need ${cfg.backtestMinOrigins}); the trained model is used because it is close to recent sales. Confidence is limited.`
        : `Only ${bt.origins} past forecast(s) could be checked on this product (need ${cfg.backtestMinOrigins}) and the trained model (${Math.round(cand.value)}) is far from recent sales (${Math.round(recent)}), so statistics are used. Confidence is limited.` };
  }

  function forecast(req: ForecastRequest): ForecastResult {
    work.forecastCalls++;
    if (!cache) return compute(req);
    const key = `fc|${fingerprintSeries(req.clean)}|${req.asOf}|${req.horizonDays}|${req.category ?? ""}|${req.mlUnitBase ?? "none"}|${(req.futureClosedDates ?? []).join(",")}|${cfgKey}`;
    return cache.memo(key, () => compute(req));
  }
  function compute(req: ForecastRequest): ForecastResult {
    work.forecastComputed++;
    const H = req.horizonDays, warnings: Warning[] = [];
    const base = { horizonDays: H, modelHorizons: [] as number[], warnings, modelVersion };
    if (!Number.isFinite(H) || H <= 0) return { ...base, method: "none", horizonMethod: "statistical", expected: null, sigma: null, sigmaSource: "none", warnings: [{ code: "BAD_HORIZON", severity: "error", message: "Horizon must be a positive number of days." }] };
    const c = req.clean;
    if (H > cfg.maxHorizonDaysTested) warnings.push({ code: "HORIZON_BEYOND_TESTED", severity: "warn", message: `Planning window of ${H} days is longer than the 30 days A1 was tested on; demand beyond day 30 is extrapolated.` });
    const closedIn = (req.futureClosedDates ?? []).filter((d) => { const k = diffDays(d, req.asOf); return k >= 0 && k < Math.ceil(H); }).length;
    const closedScale = closedIn ? Math.max(0, (Math.ceil(H) - closedIn) / Math.ceil(H)) : 1;
    const why: string[] = [];
    const cand = mlCandidate(req, why);
    if (cand) {
      const stat = statistical(req, []);
      const sel = select(req, cand, stat);
      if (sel.choice === "model") {
        const expected = cand.value * closedScale;
        const tbl = cand.kind === "annual" ? A1_WAPE.annual : A1_WAPE.short;
        const s = sigmaFor(c, H, expected, wapeAt(tbl, H));
        if (cand.hm !== "exact") warnings.push({ code: "HORIZON_NOT_TRAINED", severity: "info", message: `A1 was trained for 7, 15 and 30 days; ${H} days was ${cand.hm.replace(/_/g, " ")} from the ${cand.used.join(" and ")}-day forecast${cand.used.length > 1 ? "s" : ""}.` });
        if (req.clean.price.slice(-28).some((x) => x === null)) warnings.push({ code: "PRICE_HISTORY_MISSING", severity: "info", message: "No selling-price history; the model was given a flat price (no price change)." });
        if (why.length) warnings.push({ code: "ANNUAL_NOT_USED", severity: "info", message: "Annual model not used: " + why.join("; ") + "." });
        warnings.push({ code: "BENCHMARK_ONLY", severity: "info", message: "A1 was tested on a practice dataset whose real-world origin is unverified; treat this as an estimate." });
        if (sel.confidence === "limited") warnings.push({ code: "LIMITED_FORECAST_CONFIDENCE", severity: "warn", message: sel.note });
        return { ...base, method: cand.kind === "annual" ? "a1-v2-annual" : "a1-v2-short", selection: sel, horizonMethod: cand.hm, modelHorizons: cand.used, expected, sigma: s.sigma, sigmaSource: s.src };
      }
      why.push(sel.note);
      if (stat) {
        const expected = stat.expected, s = sigmaFor(c, H, expected, A1_WAPE.avg28);
        warnings.push({ code: "MODEL_NOT_SELECTED", severity: sel.confidence === "limited" ? "warn" : "info", message: sel.note });
        return { ...base, method: stat.method, selection: sel, horizonMethod: "statistical", expected, sigma: s.sigma, sigmaSource: s.src };
      }
    }
    // V1 forest: only trained for 30 days, needs 28 clean days
    if (v1 && H === 30 && c.counts.observed >= 28) {
      const days = c.dates.slice(-30).map((_, j) => { const i = c.dates.length - Math.min(30, c.dates.length) + j; return { units: c.demand[i], fullStock: c.status[i] === "sold" || c.status[i] === "zero_demand" }; });
      try {
        const r = v1.forecast(days, 30, v1.bundle);
        if (r.method === "forest" && r.units !== null && Number.isFinite(r.units) && r.units >= 0) {
          const expected = r.units * closedScale, s = sigmaFor(c, H, expected, A1_WAPE.avg28);
          warnings.push({ code: "BENCHMARK_ONLY", severity: "info", message: "A1 V1 was tested on a practice dataset whose real-world origin is unverified; treat this as an estimate." });
          return { ...base, method: "a1-v1-forest", horizonMethod: "exact", modelHorizons: [30], expected, sigma: s.sigma, sigmaSource: s.src };
        }
      } catch { /* fall through to statistics */ }
    }
    const st = statistical(req, why);
    if (!st) {
      warnings.push({ code: "INSUFFICIENT_HISTORY", severity: "warn", message: `Only ${c.counts.observed} day(s) of real sales are known (need ${cfg.minObservedDaysStat}); no demand forecast was made.` });
      return { ...base, method: "none", horizonMethod: "statistical", expected: null, sigma: null, sigmaSource: "none" };
    }
    const s = sigmaFor(c, H, st.expected, A1_WAPE.avg28);
    warnings.push({ code: "STATISTICAL_FALLBACK", severity: "info", message: "Trained model not used (" + (why.slice(0, 2).join("; ") || "not applicable") + "). Estimate is from this shop's recent sales." });
    return { ...base, method: st.method, horizonMethod: "statistical", expected: st.expected, sigma: s.sigma, sigmaSource: s.src };
  }

  return {
    status: { v2: v2 ? "ready" : "unavailable", v1: v1 ? "ready" : "unavailable", reason: v2Reason },
    modelVersion, forecast, stats: () => ({ ...work }), cache: cache ?? undefined,
  };
}
