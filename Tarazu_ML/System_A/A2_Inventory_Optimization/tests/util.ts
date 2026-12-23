import { addDays } from "../src/calendar";
import { createDefaultEngine } from "../src/a1-default";
import { DEFAULT_CONFIG } from "../src/config";
import type { A2Config, DateKey, DayRecord, ProductInput } from "../src/types";

export const ASOF: DateKey = "2024-12-02";
export const engine = createDefaultEngine();
/** mechanics tests: forces the trained tier so horizon labelling can be checked (selection has its own tests) */
export const engineMech = createDefaultEngine({ ...DEFAULT_CONFIG, backtestSelection: false });
export const cfg = (o: Partial<A2Config> = {}): A2Config => ({ ...DEFAULT_CONFIG, ...o });
export const ctx = (o: { config?: A2Config; engine?: typeof engine; asOf?: DateKey } = {}) => ({ asOf: o.asOf ?? ASOF, engine: o.engine ?? engine, config: o.config });

/** deterministic noise in [0,1) */
export const rng = (seed: number) => () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
/** n days ending the day before asOf; fn(i, date) returns units */
export function hist(n: number, fn: (i: number, date: DateKey) => number | Partial<DayRecord>, asOf: DateKey = ASOF): DayRecord[] {
  const out: DayRecord[] = [];
  for (let i = 0; i < n; i++) {
    const date = addDays(asOf, -(n - i));
    const v = fn(i, date);
    out.push(typeof v === "number" ? { date, units: v } : { date, ...v });
  }
  return out;
}
/** a fast mover: ~30 a day, wobbling, Groceries */
export function fast(over: Partial<ProductInput> = {}, n = 120, mean = 30, seed = 7): ProductInput {
  const r = rng(seed);
  return { productId: "p-fast", name: "Maggi", baseUnit: "pc", unitLabel: "packet", category: "Groceries", history: hist(n, () => Math.round(mean * (0.7 + 0.6 * r()))), batches: [], onHandBase: 60, supplier: { leadTimeDays: 3, leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 12, packCostPaise: 14400 }, ...over };
}
export const isInt = (x: number | null) => x === null || Number.isInteger(x);
