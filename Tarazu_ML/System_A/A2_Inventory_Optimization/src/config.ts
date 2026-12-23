import type { A2Config } from "./types";

export const MODEL_VERSION_A2 = "a2-1.0.0";
export const DEFAULT_CONFIG: A2Config = {
  serviceLevel: { essential: 0.98, normal: 0.95, low: 0.9 },
  defaultLeadTimeDays: 3,        // ASSUMPTION, labelled "assumed_default" in every plan that uses it
  defaultReviewDays: 7,
  conservativeBufferDays: 3,     // ASSUMPTION: used only when too little history for a statistical buffer
  minObservedDaysStat: 7,
  minObservedDaysSafety: 14,
  overstockCoverDays: 45,
  orderTrigger: "reorder_point",
  reservationsIncludedInForecast: false,
  overdueGraceDays: 3,
  shelfMargin: 0.2,
  // A1 V2 training windows: 28-day mean 3.6..44.8 units/day, zero sales days = 0%. Trees cannot extrapolate above the
  // largest leaf they saw, so the top of the range is NOT widened; the bottom has x0.7 slack.
  mlMeanMin: 2.5, mlMeanMax: 45, mlMaxZeroShare: 0.05, mlMaxImputedShare: 0.25,
  maxHorizonDaysTested: 30,
  /** a trained forecast outside [low, high] x (recent selling rate x horizon) is rejected as implausible */
  mlSanityLow: 0.33, mlSanityHigh: 3,
  backtestSelection: true, backtestMinOrigins: 4, backtestMaxOrigins: 8, backtestWinMargin: 0.9, backtestBiasLow: 0.8, backtestBiasHigh: 1.25,
  // Benchmark (out-of-sample, sim/backtest-a1.ts): trained forecast / recent rate had 1st-99th percentile 0.76-1.92; band widened to 0.6-2.5.
  limitedRatioLow: 0.6, limitedRatioHigh: 2.5,
  leadTimeCvAssumed: 0.2,        // ASSUMPTION: used only when the supplier's own lead-time spread is unknown
};

/** A1 benchmark WAPE (V2 test split). Source: Tarazu_ML A1 V2 test.csv. Benchmark data only, not shop performance. */
export const A1_WAPE = {
  short: { 7: 0.1741, 15: 0.165, 30: 0.1478 },
  annual: { 7: 0.1601, 15: 0.1252, 30: 0.0939 },
  /** reference_avg28 on the same split */
  avg28: 0.284,
} as const;
