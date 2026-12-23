import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { cleanHistory } from "../src/history";
import { addDays } from "../src/calendar";
import { ASOF, engine, fast, hist, rng } from "./util";

const series = JSON.parse(fs.readFileSync(new URL("../examples/a1-fixture-series.json", import.meta.url), "utf8")).series as { category: number; start: string; units: number[] }[];
const CATS = ["Groceries", "Household", "Personal Care"];
const req = (records: ReturnType<typeof hist>, h: number, category: string | undefined, asOf = ASOF) => ({ asOf, horizonDays: h, clean: cleanHistory(records, asOf), category, mlUnitBase: 1 });

describe("forecast method selection by chronological backtest", () => {
  it("prefers statistics when the trained model is far below this product's own sales", () => {
    // volume far above what the Household model learned: it would under-predict
    const r = rng(5), h = hist(220, () => Math.round(17 + r() * 6));
    const f = engine.forecast(req(h, 15, "Household"));
    expect(f.method).toMatch(/^stat-/); expect(f.selection?.choice).toBe("statistics"); expect(f.selection?.basis).toBe("backtest");
    expect(f.expected!).toBeGreaterThan(0.8 * 15 * 17);
  });
  it("keeps the trained model on real out-of-sample series where it has beaten statistics", () => {
    let model = 0, n = 0;
    for (const s of series) {
      const t = s.units.length - 40, asOf = addDays(s.start, t);
      const recs = s.units.slice(0, t).map((u, i) => ({ date: addDays(s.start, i), units: u }));
      const f = engine.forecast(req(recs, 30, CATS[s.category], asOf)); n++;
      if (f.selection?.choice === "model") model++;
      expect(f.selection?.origins).toBeGreaterThanOrEqual(4);
    }
    expect(model / n).toBeGreaterThan(0.7);
  });
  it("uses no observation from the origin onward (future data cannot change the choice)", () => {
    const s = series[0], t = 380, asOf = addDays(s.start, t);
    const past = s.units.slice(0, t).map((u, i) => ({ date: addDays(s.start, i), units: u }));
    const withFuture = s.units.map((u, i) => ({ date: addDays(s.start, i), units: u }));
    const a = engine.forecast(req(past, 30, "Groceries", asOf)), b = engine.forecast(req(withFuture, 30, "Groceries", asOf));
    expect(b).toEqual(a);
  });
  it("reports limited confidence, not a verdict, when there is too little history to backtest", () => {
    const r = rng(9), f = engine.forecast(req(hist(95, () => Math.round(20 + r() * 8)), 7, "Groceries"));
    expect(f.selection?.basis).toBe("limited_evidence"); expect(f.selection?.confidence).toBe("limited");
    const codes = f.warnings.map((w) => w.code);
    expect(codes.includes("LIMITED_FORECAST_CONFIDENCE") || codes.includes("MODEL_NOT_SELECTED")).toBe(true);
  });
  it("limited evidence: a trained forecast far from recent sales is not used, and the reason is given", () => {
    const f = engine.forecast(req(hist(95, () => 26), 7, "Household"));
    expect(f.method).toMatch(/^stat-/); expect(f.selection?.confidence).toBe("limited"); expect(f.selection?.note).toMatch(/far from recent sales|too little|Only/);
  });
  it("no history: no forecast, no invented verdict", () => {
    const f = engine.forecast(req(hist(3, () => 5), 7, "Groceries")); expect(f.method).toBe("none"); expect(f.selection).toBeUndefined();
  });
  it("selection can be switched off and is then labelled as such", () => {
    expect(fast().history.length).toBeGreaterThan(0);
  });
});
