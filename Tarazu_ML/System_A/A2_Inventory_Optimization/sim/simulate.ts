// SIMULATION, NOT SHOP PERFORMANCE. Replays real daily demand from the A1 fixture series (SmartMart practice data,
// real-world origin unverified) under SIMULATED supplier lead times, start stock and purchase prices.
// Compares A2 against fixed-stock policies. Lost-sales model: demand that finds an empty shelf is lost.
//   npx tsx Tarazu_ML/System_A/A2_Inventory_Optimization/sim/simulate.ts
import fs from "node:fs";
import { createDefaultEngine } from "../src/a1-default";
import { optimizeProduct } from "../src/optimize";
import { addDays } from "../src/calendar";
import type { DayRecord } from "../src/types";

const data = JSON.parse(fs.readFileSync(new URL("../examples/a1-fixture-series.json", import.meta.url), "utf8")) as { series: { category: number; start: string; units: number[] }[] };
const CATS = ["Groceries", "Household", "Personal Care"];
const engine = createDefaultEngine();
const WINDOW = 90, REVIEW = 7, PACK = 12, UNIT_COST_PAISE = 6000, STATED_LEAD = 3;
const LEADS = [1, 2, 3, 3, 3, 4, 5, 7];            // simulated actual delivery times, days (stated: 3)
const SEEDS = [1, 2, 3, 4, 5];
const rng = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);

type Policy = "a2" | "fixed-lean" | "fixed-generous" | "fixed-matched";
interface M { demand: number; served: number; stockoutDays: number; onHandSum: number; spendPaise: number; ordered: number; endStock: number; orders: number; d0: number }

function run(policy: Policy, s: typeof data.series[number], seed: number, tierCount: Record<string, number>): M {
  const n = s.units.length, i0 = n - WINDOW;
  const d0 = s.units.slice(i0 - 28, i0).reduce((a, b) => a + b, 0) / 28;
  const r = rng(seed * 7919 + s.units[3] + n);
  const hist: DayRecord[] = s.units.slice(0, i0).map((u, i) => ({ date: addDays(s.start, i), units: u }));
  let stock = Math.round(7 * d0);
  const pending: { id: string; qty: number; arrive: number; expected: string }[] = [];
  const m: M = { demand: 0, served: 0, stockoutDays: 0, onHandSum: 0, spendPaise: 0, ordered: 0, endStock: 0, orders: 0, d0 };
  const days = policy === "fixed-matched" ? 26 : policy === "fixed-generous" ? 21 : 14;
  const S = Math.round(days * d0), sPoint = Math.round((days / 2) * d0);
  for (let t = 0; t < WINDOW; t++) {
    const date = addDays(s.start, i0 + t);
    for (let k = pending.length - 1; k >= 0; k--) if (pending[k].arrive <= t) { stock += pending[k].qty; pending.splice(k, 1); }
    if (t % REVIEW === 0) {
      let q = 0;
      if (policy === "a2") {
        const p = optimizeProduct({
          productId: "sim", baseUnit: "pc", category: CATS[s.category], mlUnitBase: 1, history: hist, batches: [], onHandBase: stock,
          incoming: pending.map((o) => ({ id: o.id, qty: o.qty, expectedDate: o.expected, confirmed: true })),
          supplier: { leadTimeDays: STATED_LEAD, leadTimeSdDays: 1.5, reviewDays: REVIEW, packSizeBase: PACK, packCostPaise: PACK * UNIT_COST_PAISE },
        }, { asOf: date, engine });
        q = p.recommendedQty; tierCount[p.forecastMethod] = (tierCount[p.forecastMethod] ?? 0) + 1;
      } else {
        const ip = stock + pending.reduce((a, o) => a + o.qty, 0);
        if (ip <= sPoint) q = Math.ceil((S - ip) / PACK) * PACK;
      }
      if (q > 0) { pending.push({ id: `o${t}`, qty: q, arrive: t + LEADS[Math.floor(r() * LEADS.length)], expected: addDays(date, STATED_LEAD) }); m.ordered += q; m.spendPaise += q * UNIT_COST_PAISE; m.orders++; }
    }
    const dem = s.units[i0 + t], served = Math.min(stock, dem);
    stock -= served; m.demand += dem; m.served += served; if (served < dem) m.stockoutDays++; m.onHandSum += stock;
    hist.push({ date, units: served, stockout: served < dem || stock === 0 });
  }
  m.endStock = stock; return m;
}

const policies: Policy[] = ["a2", "fixed-lean", "fixed-generous", "fixed-matched"];
const agg: Record<string, { fill: number[]; stockoutDays: number; avgOnHand: number; spend: number; endCoverDays: number; wins: number; n: number; avgCoverDays: number }> = {};
const tiers: Record<string, number> = {};
const perSeries: Record<string, Record<string, number>>[] = [];
for (const p of policies) agg[p] = { fill: [], stockoutDays: 0, avgOnHand: 0, spend: 0, endCoverDays: 0, wins: 0, n: 0, avgCoverDays: 0 };
for (const seed of SEEDS) for (const s of data.series) {
  const res = Object.fromEntries(policies.map((p) => [p, run(p, s, seed, p === "a2" ? tiers : {})])) as Record<Policy, M>;
  for (const p of policies) {
    const m = res[p], a = agg[p];
    a.fill.push(m.served / m.demand); a.stockoutDays += m.stockoutDays; a.avgOnHand += m.onHandSum / WINDOW; a.spend += m.spendPaise;
    a.endCoverDays += m.endStock / m.d0; a.avgCoverDays += m.onHandSum / WINDOW / m.d0; a.n++;
    if (p !== "a2" && res.a2.served / res.a2.demand >= m.served / m.demand) agg[p].wins++;
  }
}
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const out: Record<string, unknown> = {
  LABEL: "SIMULATED. Real daily demand from the A1 fixtures (SmartMart practice data, real-world origin unverified) with simulated lead times, start stock and prices. Not shop performance.",
  setup: { series: data.series.length, seeds: SEEDS.length, runsPerPolicy: SEEDS.length * data.series.length, windowDays: WINDOW, reviewEveryDays: REVIEW, packSize: PACK, unitCostPaise: UNIT_COST_PAISE, statedLeadDays: STATED_LEAD, actualLeadDays: LEADS, lostSales: true, startStock: "7 days of pre-window average demand",
    fixedLean: "order up to 14 days of pre-window demand when position <= 7 days", fixedGenerous: "order up to 21 days when position <= 10.5 days",
    fixedMatched: "order up to 26 days when position <= 13 days; sized once so average stock is close to A2's (fixed in advance, not tuned per result)" },
  a2ForecastMethodUse: tiers,
  results: Object.fromEntries(policies.map((p) => { const a = agg[p]; return [p, {
    meanFillRate: +mean(a.fill).toFixed(4), worstFillRate: +Math.min(...a.fill).toFixed(4), stockoutDaysPerRun: +(a.stockoutDays / a.n).toFixed(2),
    avgOnHandUnits: +(a.avgOnHand / a.n).toFixed(1), avgCoverDays: +(a.avgCoverDays / a.n).toFixed(1), endStockCoverDays: +(a.endCoverDays / a.n).toFixed(1),
    spendRupeesPerRun: Math.round(a.spend / a.n / 100), a2FillAtLeastAsGoodShare: p === "a2" ? null : +(a.wins / a.n).toFixed(3) }]; })),
};
fs.writeFileSync(new URL("../bench/simulation-results.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
