// SIMULATION, NOT SHOP PERFORMANCE. Replays real daily demand from the A1 fixture series (SmartMart practice data,
// real-world origin unverified) with SIMULATED supplier lead times, SIMULATED shelf life of each delivery and simulated prices.
// Four ways of running the same shop, same demand, same seeds:
//   unordered  - the customer picks any batch (random order each day), A2 ordering
//   fifo       - oldest delivery first, A2 ordering
//   fefo       - earliest expiry first, A2 ordering
//   fefo+aware - earliest expiry first, and each A2 order is cut to what is expected to sell before it expires (A3 advice)
// FEFO moves sales towards the batch that expires first; it does not prevent every expiry.
//   npx tsx Tarazu_ML/System_A/A3_Expiry_Risk/sim/simulate.ts
import fs from "node:fs";
import { createDefaultEngine } from "../../A2_Inventory_Optimization/src/a1-default";
import { optimizeProduct } from "../../A2_Inventory_Optimization/src/optimize";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import type { DayRecord } from "../../A2_Inventory_Optimization/src/types";
import { planWithExpiry } from "../src/a2-bridge";
import { BATCH_SCHEMA, type BatchRecordV1 } from "../src/contract";

const data = JSON.parse(fs.readFileSync(new URL("../../A2_Inventory_Optimization/examples/a1-fixture-series.json", import.meta.url), "utf8")) as { series: { category: number; start: string; units: number[] }[] };
const CATS = ["Groceries", "Household", "Personal Care"];
const engine = createDefaultEngine();
const WINDOW = 90, REVIEW = 7, PACK = 12, UNIT_COST_PAISE = 6000, STATED_LEAD = 3, STATED_MIN_LIFE = 10;
const LEADS = [1, 2, 3, 3, 3, 4, 5, 7];             // simulated actual delivery times, days (stated: 3)
const LIVES = [10, 14, 14, 21];                      // simulated selling days left when a delivery arrives (supplier minimum 10)
const SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];
const rng = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
type Policy = "unordered" | "fifo" | "fefo" | "fefo+aware";
interface B { id: string; qty: number; arrived: number; last: number }      // last = last selling day index
interface M { demand: number; served: number; lostUnits: number; stockoutDays: number; onHandSum: number; spendPaise: number; expired: number; ordered: number; orders: number; reduced: number; batchAwareCut: number }

function rec(b: B, s0: string, i0: number): BatchRecordV1 {
  const d = addDays(s0, i0 + b.last);
  return { schema: BATCH_SCHEMA, shopId: "sim", productId: "sim", batchId: b.id, receiptDate: addDays(s0, i0 + b.arrived), qtyReceived: b.qty, qtyRemaining: b.qty, qtyReserved: 0, costPaise: b.qty * UNIT_COST_PAISE, status: "available",
    expiry: { kind: "expiry", raw: d, precision: "day", verification: "verified", source: "manual", earliest: d, latest: d }, modified: { at: 0, byActorId: "sim", byRole: "owner", rev: 1 } };
}

function run(policy: Policy, s: typeof data.series[number], seed: number): M {
  const n = s.units.length, i0 = n - WINDOW;
  const d0 = s.units.slice(i0 - 28, i0).reduce((a, b) => a + b, 0) / 28;
  const r = rng(seed * 7919 + s.units[3] + n), pick = rng(seed * 104729 + n);       // pick: only the unordered policy uses it; ordering randomness is shared
  const hist: DayRecord[] = s.units.slice(0, i0).map((u, i) => ({ date: addDays(s.start, i), units: u }));
  const batches: B[] = [{ id: "start", qty: Math.round(7 * d0), arrived: -3, last: Math.floor(r() * 5) + 6 }];
  const pending: { id: string; qty: number; arrive: number; expected: string; life: number }[] = [];
  const m: M = { demand: 0, served: 0, lostUnits: 0, stockoutDays: 0, onHandSum: 0, spendPaise: 0, expired: 0, ordered: 0, orders: 0, reduced: 0, batchAwareCut: 0 };
  const total = () => batches.reduce((a, b) => a + b.qty, 0);
  for (let t = 0; t < WINDOW; t++) {
    const date = addDays(s.start, i0 + t);
    for (let k = pending.length - 1; k >= 0; k--) if (pending[k].arrive <= t) { const o = pending[k]; batches.push({ id: o.id, qty: o.qty, arrived: t, last: t + o.life - 1 }); pending.splice(k, 1); }
    for (const b of batches) if (b.qty > 0 && b.last < t) { m.expired += b.qty; b.qty = 0; }               // past its last selling day: removed from the shelf, counted as lost
    for (let k = batches.length - 1; k >= 0; k--) if (batches[k].qty === 0) batches.splice(k, 1);
    if (t % REVIEW === 0) {
      const inc = pending.map((o) => ({ id: o.id, qty: o.qty, expectedDate: o.expected, confirmed: true }));
      const sup = { leadTimeDays: STATED_LEAD, leadTimeSdDays: 1.5, reviewDays: REVIEW, packSizeBase: PACK, packCostPaise: PACK * UNIT_COST_PAISE };
      let q: number;
      if (policy === "fefo+aware") {
        const x = planWithExpiry({ shopId: "sim", productId: "sim", name: "sim", baseUnit: "pc", unitLabel: "pc", category: CATS[s.category], mlUnitBase: 1, history: hist, batches: batches.map((b) => rec(b, s.start, i0)), incoming: inc, supplier: sup, shelfLifeDays: STATED_MIN_LIFE, expiryRequired: true },
          { asOf: date, engine });
        q = x.advice.advisedQty; m.reduced += x.plan.recommendedQty - q;
        // what plain A2 (no batch information) would have ordered in this exact state, to separate the two effects
        const plain = optimizeProduct({ productId: "sim", baseUnit: "pc", category: CATS[s.category], mlUnitBase: 1, history: hist, batches: [], onHandBase: total(), incoming: inc, supplier: sup }, { asOf: date, engine }).recommendedQty;
        m.batchAwareCut += plain - x.plan.recommendedQty;
      } else {
        q = optimizeProduct({ productId: "sim", baseUnit: "pc", category: CATS[s.category], mlUnitBase: 1, history: hist, batches: [], onHandBase: total(), incoming: inc, supplier: sup }, { asOf: date, engine }).recommendedQty;
      }
      if (q > 0) { pending.push({ id: `o${t}`, qty: q, arrive: t + LEADS[Math.floor(r() * LEADS.length)], expected: addDays(date, STATED_LEAD), life: LIVES[Math.floor(r() * LIVES.length)] }); m.ordered += q; m.spendPaise += q * UNIT_COST_PAISE; m.orders++; }
    }
    const order = [...batches];
    if (policy === "fifo") order.sort((a, b) => a.arrived - b.arrived || (a.id < b.id ? -1 : 1));
    else if (policy === "fefo" || policy === "fefo+aware") order.sort((a, b) => a.last - b.last || a.arrived - b.arrived || (a.id < b.id ? -1 : 1));
    else for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(pick() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const dem = s.units[i0 + t]; let need = dem;
    for (const b of order) { const take = Math.min(b.qty, need); b.qty -= take; need -= take; if (need === 0) break; }
    const served = dem - need; m.demand += dem; m.served += served; m.lostUnits += need; if (need > 0) m.stockoutDays++; m.onHandSum += total();
    hist.push({ date, units: served, stockout: need > 0 || total() === 0 });
  }
  return m;
}

const policies: Policy[] = ["unordered", "fifo", "fefo", "fefo+aware"];
const acc: Record<string, M[]> = Object.fromEntries(policies.map((p) => [p, [] as M[]]));
const t0 = Date.now();
for (const seed of SEEDS) for (const s of data.series) for (const p of policies) acc[p].push(run(p, s, seed));
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
const sd = (a: number[]) => { const mu = mean(a); return Math.sqrt(mean(a.map((x) => (x - mu) ** 2))); };
const bySeed = (p: Policy, f: (m: M) => number) => SEEDS.map((_, i) => mean(acc[p].slice(i * data.series.length, (i + 1) * data.series.length).map(f)));
const summary = (p: Policy) => {
  const a = acc[p];
  const fill = a.map((m) => m.served / m.demand), expiredShare = a.map((m) => m.expired / Math.max(1, m.ordered));
  return {
    meanFillRate: +mean(fill).toFixed(4), fillRateAcrossSeedsSd: +sd(bySeed(p, (m) => m.served / m.demand)).toFixed(4),
    expiredUnitsPerRun: +mean(a.map((m) => m.expired)).toFixed(1), expiredShareOfOrdered: +mean(expiredShare).toFixed(4), expiredUnitsAcrossSeedsSd: +sd(bySeed(p, (m) => m.expired)).toFixed(2),
    expiredValueRupeesPerRun: Math.round(mean(a.map((m) => m.expired)) * UNIT_COST_PAISE / 100),
    avgInventoryUnits: +mean(a.map((m) => m.onHandSum / WINDOW)).toFixed(1),
    shortageUnitsPerRun: +mean(a.map((m) => m.lostUnits)).toFixed(1), stockoutDaysPerRun: +mean(a.map((m) => m.stockoutDays)).toFixed(2),
    spendRupeesPerRun: Math.round(mean(a.map((m) => m.spendPaise)) / 100), orderedUnitsPerRun: +mean(a.map((m) => m.ordered)).toFixed(1), unitsCutByA3AdviceStepPerRun: +mean(a.map((m) => m.reduced)).toFixed(1), unitsCutByBatchAwareA2PositionPerRun: +mean(a.map((m) => m.batchAwareCut)).toFixed(1),
  };
};
const results = Object.fromEntries(policies.map((p) => [p, summary(p)]));
const pairwise = (a: Policy, b: Policy) => { const x = acc[a], y = acc[b]; let better = 0, tie = 0, worse = 0; x.forEach((m, i) => { const d = m.expired - y[i].expired; if (d < 0) better++; else if (d === 0) tie++; else worse++; }); return { fewerExpiredRuns: better, equalRuns: tie, moreExpiredRuns: worse }; };
const out = {
  LABEL: "SIMULATED. Real daily demand from the A1 fixtures (SmartMart practice data, real-world origin unverified) with simulated lead times, simulated shelf life of every delivery and simulated prices. Not shop performance. FEFO reduces expiry but does not prevent all of it.",
  setup: { series: data.series.length, seeds: SEEDS.length, runsPerPolicy: SEEDS.length * data.series.length, windowDays: WINDOW, reviewEveryDays: REVIEW, packSize: PACK, unitCostPaise: UNIT_COST_PAISE, statedLeadDays: STATED_LEAD, actualLeadDays: LEADS,
    sellingDaysLeftOnArrival: LIVES, plannerKnowsMinimumLifeDays: STATED_MIN_LIFE, lostSales: true, expiredStockRemovedAtEndOfLastSellingDay: true, startStock: "7 days of pre-window average demand, 6-10 selling days left",
    ordering: "A2 in all four. The last one gives A2 the batch list (expired and held stock is not counted as usable, expected expiry loss is subtracted from the position) and then applies the A3 order advice (never raises an order). The two effects are reported separately. Sampled in the same state, in the same run.", unordered: "random batch order each day (seeded)", sameDemandSameSeedsAcrossPolicies: true },
  results, expiredComparedRunByRun: { "fefo vs unordered": pairwise("fefo", "unordered"), "fefo vs fifo": pairwise("fefo", "fifo"), "fefo+aware vs fefo": pairwise("fefo+aware", "fefo") },
  HOW_TO_READ: "fefo+aware holds much less stock (see avgInventoryUnits), so far fewer units expire and fill rate falls. Nearly all of that comes from A2's own CAPPED_BY_SHELF_LIFE ceiling (stock limited to about 8 days of demand when the supplier minimum is 10 days), not from the A3 advice step (unitsCutByA3AdviceStepPerRun is small). It is a trade of fill rate for less waste, not a free gain. Part of it is conservative because the planner is told 10 days while deliveries really carry 10 to 21. fefo vs unordered and fifo is a like-for-like comparison: same orders, only the picking differs.",
  runtimeSeconds: +((Date.now() - t0) / 1000).toFixed(1),
};
fs.writeFileSync(new URL("../bench/simulation-results.json", import.meta.url), JSON.stringify(out, null, 2));
console.log(JSON.stringify(out, null, 2));
