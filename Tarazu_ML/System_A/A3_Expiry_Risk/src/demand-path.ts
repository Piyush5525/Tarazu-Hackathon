// One cumulative demand path per product, built from the SAME forecast adapter A2 uses (A1 models, backtest-chosen,
// statistical fallback). Cumulative demand is forced non-negative and non-decreasing; per-day demand is its difference,
// so no unit of demand can be handed to two batches.
import { addDays, diffDays } from "../../A2_Inventory_Optimization/src/calendar";
import type { CleanHistory, DateKey, ForecastEngine, ForecastMethod, SelectionInfo, Warning } from "../../A2_Inventory_Optimization/src/types";

export interface DemandPath {
  days: number;
  /** cum[t] = expected units demanded in the first t days; cum[0] = 0 */
  cum: number[]; daily: number[];
  method: ForecastMethod; modelVersion: string; selection?: SelectionInfo;
  checkpoints: { day: number; expected: number; method: ForecastMethod; horizonMethod: string }[];
  /** beyond day 30 the forecast is a straight-line extension of the 30-day figure */
  confidence: "normal" | "low"; lowReasons: string[]; extrapolatedFromDay: number | null;
  /** some checkpoint came out lower than an earlier one (different method chosen) and was raised to keep the path non-decreasing */
  monotoneFixed: boolean;
  warnings: Warning[];
}
export interface PathRequest { asOf: DateKey; clean: CleanHistory; category?: string | null; mlUnitBase?: number; futureClosedDates?: DateKey[] }

export function buildDemandPath(engine: ForecastEngine, r: PathRequest, days: number): DemandPath | null {
  if (!Number.isSafeInteger(days) || days <= 0) return null;
  const marks = [...new Set([...[7, 15, 30].filter((d) => d < days), days])].sort((a, b) => a - b);
  const pts: [number, number][] = [[0, 0]]; const checkpoints: DemandPath["checkpoints"] = []; const warnings: Warning[] = [];
  let method: ForecastMethod = "none", selection: SelectionInfo | undefined, fixed = false;
  const lowReasons: string[] = [];
  for (const d of marks) {
    const f = engine.forecast({ asOf: r.asOf, horizonDays: d, clean: r.clean, category: r.category, mlUnitBase: r.mlUnitBase });   // closed days are applied below, once
    if (f.expected === null || !Number.isFinite(f.expected) || f.expected < 0) return null;
    let v = f.expected; const prev = pts[pts.length - 1][1];
    if (v < prev) { v = prev; fixed = true; }
    pts.push([d, v]); checkpoints.push({ day: d, expected: f.expected, method: f.method, horizonMethod: f.horizonMethod });
    if (d === marks[0] || d <= 30) { method = f.method; selection = f.selection ?? selection; }
    if (f.selection?.confidence === "limited" && !lowReasons.includes("LIMITED_FORECAST_CONFIDENCE")) lowReasons.push("LIMITED_FORECAST_CONFIDENCE");
    for (const w of f.warnings) if (!warnings.some((x) => x.code === w.code)) warnings.push(w);
  }
  if (days > 30) lowReasons.push("EXTRAPOLATED_BEYOND_30_DAYS");
  // linear in cumulative demand between checkpoints (the adapter's own interpolation rule)
  const cum = new Array<number>(days + 1).fill(0); let k = 1;
  for (let t = 1; t <= days; t++) { while (pts[k][0] < t) k++; const [x0, y0] = pts[k - 1], [x1, y1] = pts[k]; cum[t] = y0 + ((t - x0) / (x1 - x0)) * (y1 - y0); }
  const daily: number[] = []; for (let t = 1; t <= days; t++) daily.push(Math.max(0, cum[t] - cum[t - 1]));
  // closed days sell nothing; their demand is not moved to other days (same as the forecast adapter's open-day scaling)
  const closed = new Set(r.futureClosedDates ?? []);
  if (closed.size) { for (const c of closed) { const i = diffDays(c, r.asOf); if (i >= 0 && i < days) daily[i] = 0; } for (let t = 1; t <= days; t++) cum[t] = cum[t - 1] + daily[t - 1]; }
  void addDays;
  return { days, cum, daily, method, modelVersion: engine.modelVersion, selection, checkpoints, confidence: lowReasons.length ? "low" : "normal", lowReasons, extrapolatedFromDay: days > 30 ? 30 : null, monotoneFixed: fixed, warnings };
}
