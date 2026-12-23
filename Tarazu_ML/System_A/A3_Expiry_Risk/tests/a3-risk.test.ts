import { describe, expect, it } from "vitest";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import { mulDiv } from "../../../../shared/core/ledger/money";
import { analyzeProduct } from "../src/risk";
import { buildDemandPath } from "../src/demand-path";
import { cleanHistory } from "../../A2_Inventory_Optimization/src/history";
import { parseBatchDate } from "../src/dates";
import { ASOF, batch, constEngine, engine, fast, hist, product } from "./util";

const run = (bs: ReturnType<typeof batch>[], rate: number | null, o = {}) => analyzeProduct(product(bs, o), { asOf: ASOF, engine: constEngine(rate) });
const by = (r: ReturnType<typeof run>, id: string) => r.batches.find((b) => b.batchId === id)!;

describe("MANDATORY expiry cases", () => {
  it("case 1: 30 units / 5 selling days and 50 units / 12 selling days at 4 a day -> 10 and 22 at risk, 32 in total", () => {
    const r = run([batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12)], 4);
    expect([by(r, "A").expectedSold, by(r, "A").expectedUnsold]).toEqual([20, 10]);
    expect([by(r, "B").expectedSold, by(r, "B").expectedUnsold]).toEqual([28, 22]);
    expect(r.estimated.atRiskQty).toBe(32);
    // demand is shared, not given twice: the product sells 4 x 12 = 48 units by day 12, and 20 + 28 = 48
    expect([by(r, "A").demandBeforeCutoff, by(r, "B").demandBeforeCutoff]).toEqual([20, 48]);
    expect([by(r, "A").servedByEarlierBatches, by(r, "B").servedByEarlierBatches]).toEqual([0, 20]);
    expect(by(r, "A").expectedSold! + by(r, "B").expectedSold!).toBe(48);
    expect(r.sellFirstBatchId).toBe("A"); expect(by(r, "A").shelfAction).toBe("SELL_FIRST"); expect(by(r, "B").shelfAction).toBe("MOVE_BEHIND");
  });
  it("case 3: zero demand -> everything is at risk by its own cutoff, nothing divides by zero", () => {
    const r = run([batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12)], 0);
    expect([by(r, "A").expectedUnsold, by(r, "B").expectedUnsold]).toEqual([30, 50]); expect(r.estimated.atRiskQty).toBe(80);
    expect(JSON.stringify(r)).not.toMatch(/NaN|Infinity|null,"expectedSold":NaN/); expect(Number.isFinite(r.usable.expectedUsable!)).toBe(true);
    expect(by(r, "A").urgency).toBe("critical");       // <= 7 selling days left and nothing will sell
  });
  it("case 4: an already expired batch is excluded from future sellable quantities and flagged", () => {
    const r = run([batch(ASOF, "old", 40, 0), batch(ASOF, "ok", 50, 12)], 4);
    expect(by(r, "old")).toMatchObject({ state: "expired", sellableQty: 0, assessment: "unsellable", shelfAction: "REMOVE_FROM_SHELF", urgency: "expired", expectedSold: null, expectedUnsold: null });
    expect(by(r, "old").warnings.map((w) => w.code)).toContain("EXPIRED_ON_SHELF");
    expect(r.fefoOrder).toEqual(["ok"]); expect(r.breakdown).toMatchObject({ expired: 40, sellable: 50, physical: 90 });
    expect(r.observed.expiredQty).toBe(40); expect(r.estimated.atRiskQty).toBe(by(r, "ok").expectedUnsold);   // the expired units are a fact, not an estimate
    expect(by(r, "ok").demandBeforeCutoff).toBe(48);
  });
});

describe("single and multiple batches", () => {
  it("single batch", () => {
    const r = run([batch(ASOF, "A", 100, 10)], 4); expect([by(r, "A").expectedSold, by(r, "A").expectedUnsold, by(r, "A").sellableDays]).toEqual([40, 60, 10]);
  });
  it("identical expiry dates: the earlier-received batch sells first, then batch id; totals are the same either way", () => {
    const a = batch(ASOF, "x", 30, 10, { receiptDate: addDays(ASOF, -2) }), b = batch(ASOF, "y", 50, 10, { receiptDate: addDays(ASOF, -9) });
    const r = run([a, b], 4);
    expect(r.fefoOrder).toEqual(["y", "x"]); expect([by(r, "y").expectedSold, by(r, "x").expectedSold]).toEqual([40, 0]);
    expect(r.estimated.atRiskQty).toBe(40); expect(run([b, a], 4).fefoOrder).toEqual(["y", "x"]);
    const same = run([batch(ASOF, "b2", 10, 5), batch(ASOF, "b1", 10, 5)], 1); expect(same.fefoOrder).toEqual(["b1", "b2"]);
  });
  it("reserved units are promised to customers: not available for general demand", () => {
    const r = run([batch(ASOF, "A", 30, 5, { qtyReserved: 10 }), batch(ASOF, "B", 50, 12)], 4);
    expect(by(r, "A")).toMatchObject({ physical: 30, reserved: 10, sellableQty: 20, expectedSold: 20, expectedUnsold: 0 });
    expect(r.breakdown).toMatchObject({ physical: 80, sellable: 70, reserved: 10 });
  });
  it("damaged and quarantined stock never competes for demand", () => {
    const r = run([batch(ASOF, "d", 99, 2, { status: "damaged" }), batch(ASOF, "q", 99, 2, { status: "quarantined" }), batch(ASOF, "A", 30, 5)], 4);
    expect(r.fefoOrder).toEqual(["A"]); expect(by(r, "d").shelfAction).toBe("HOLD_APART"); expect(by(r, "A").expectedSold).toBe(20); expect(r.breakdown).toMatchObject({ damaged: 99, quarantined: 99 });
  });
  it("cost at risk is the share of the batch cost, in integer paise", () => {
    const r = run([batch(ASOF, "A", 30, 5, { costPaise: 9001 })], 4);
    expect(by(r, "A").costAtRiskPaise).toBe(mulDiv(10, 9001, 30)); expect(Number.isInteger(by(r, "A").costAtRiskPaise!)).toBe(true); expect(r.estimated.atRiskValuePaise).toBe(3000);
  });
  it("high demand clears everything", () => {
    const r = run([batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12)], 100); expect(r.estimated.atRiskQty).toBe(0); expect(by(r, "A").urgency).toBe("none");
  });
});

describe("uncertain dates", () => {
  it("unknown expiry: kept sellable, not assessed, flagged for review, last in FEFO", () => {
    const r = run([batch(ASOF, "u", 20, null), batch(ASOF, "A", 30, 5)], 4);
    expect(by(r, "u")).toMatchObject({ assessment: "no_date", needsReview: true, expectedUnsold: null, shelfAction: "REVIEW_DATE" }); expect(r.fefoOrder).toEqual(["A", "u"]);
    expect(by(r, "u").warnings.map((w) => w.code)).toContain("EXPIRY_UNKNOWN"); expect(r.estimated.atRiskQty).toBe(by(r, "A").expectedUnsold);
  });
  it("month-only: planned from the first of the month, low confidence, not presented as exact", () => {
    const r = run([batch(ASOF, "m", 50, null, { expiry: parseBatchDate("01/2025", "expiry") })], 4);
    expect(by(r, "m")).toMatchObject({ cutoff: "2025-01-01", cutoffBasis: "earliest_possible", confidence: "low", needsReview: true });
    expect(by(r, "m").warnings.map((w) => w.code)).toContain("CUTOFF_EARLIEST_POSSIBLE"); expect(r.estimated.confidence).toBe("low");
  });
  it("best-before ends selling before expiry when policy says so", () => {
    const bb = { kind: "best_before" as const, raw: "x", precision: "day" as const, verification: "verified" as const, source: "manual" as const, earliest: addDays(ASOF, 4), latest: addDays(ASOF, 4) };
    const r = run([batch(ASOF, "A", 100, 30, { bestBefore: bb })], 4);
    expect(by(r, "A")).toMatchObject({ cutoffKind: "best_before", sellableDays: 5, expectedUnsold: 80 });
  });
  it("the label date of an expiry-required product is optional when the shop says dates are not needed", () => {
    const r = run([batch(ASOF, "u", 20, null)], 4, { expiryRequired: false }); expect(by(r, "u").needsReview).toBe(false);
  });
});

describe("forecast availability and horizon", () => {
  it("missing forecast: calendar urgency only, clear warning, no invented loss", () => {
    const r = run([batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 40)], null);
    expect(r.forecast).toBeNull(); expect(by(r, "A")).toMatchObject({ assessment: "no_forecast", expectedUnsold: null, urgency: "high" }); expect(by(r, "B").urgency).toBe("low");
    expect(r.warnings.map((w) => w.code)).toContain("NO_FORECAST"); expect(r.estimated.atRiskQty).toBe(0); expect(r.estimated.confidence).toBe("low");
  });
  it("insufficient sales history (real adapter): treated as a missing forecast", () => {
    const r = analyzeProduct(product([batch(ASOF, "A", 30, 5)], { history: hist(3, () => 4) }), { asOf: ASOF, engine });
    expect(by(r, "A").assessment).toBe("no_forecast");
  });
  it("beyond 30 days is extrapolated and labelled low confidence; cumulative demand never decreases", () => {
    const r = analyzeProduct(product([batch(ASOF, "A", 500, 45)], { history: fast({}, 120).history }), { asOf: ASOF, engine });
    expect(r.forecast?.lowReasons).toContain("EXTRAPOLATED_BEYOND_30_DAYS"); expect(r.forecast?.confidence).toBe("low"); expect(by(r, "A").confidence).toBe("low");
    const p = buildDemandPath(engine, { asOf: ASOF, clean: cleanHistory(fast({}, 120).history, ASOF), category: "Groceries", mlUnitBase: 1 }, 45)!;
    expect(p.extrapolatedFromDay).toBe(30);
    for (let t = 1; t <= p.days; t++) { expect(p.cum[t]).toBeGreaterThanOrEqual(p.cum[t - 1]); expect(p.daily[t - 1]).toBeGreaterThanOrEqual(0); }
    expect(p.cum[0]).toBe(0);
  });
  it("a path within 30 days is normal confidence when dates are exact", () => {
    const r = run([batch(ASOF, "A", 30, 10)], 4); expect(by(r, "A").confidence).toBe("normal"); expect(r.forecast?.confidence).toBe("normal");
  });
  it("batches beyond the path cap are not assessed", () => {
    const r = run([batch(ASOF, "A", 30, 5), batch(ASOF, "far", 30, 400)], 4); expect(by(r, "far")).toMatchObject({ assessment: "beyond_horizon", expectedUnsold: null });
  });
  it("closed days sell nothing", () => {
    const open = run([batch(ASOF, "A", 100, 10)], 4), closed = run([batch(ASOF, "A", 100, 10)], 4, { futureClosedDates: [addDays(ASOF, 1), addDays(ASOF, 2)] });
    expect(by(closed, "A").expectedSold).toBe(by(open, "A").expectedSold! - 8);
  });
});

describe("incoming stock", () => {
  const A = () => batch(ASOF, "A", 30, 12);
  it("stock without a stated expiry sorts last and does not take demand from batches that expire first", () => {
    const without = run([A()], 4), withInc = run([A()], 4, { incoming: [{ id: "po", qty: 200, expectedDate: addDays(ASOF, 2), confirmed: true }] });
    expect(by(withInc, "A").expectedUnsold).toBe(by(without, "A").expectedUnsold); expect(withInc.incomingChecked).toBe(1);
  });
  it("incoming goods that expire sooner compete for the same demand", () => {
    const base = run([A()], 4);                                              // A sells 30 of 30 within 12 days at 4/day (48 demand)
    const inc = run([A()], 4, { incoming: [{ id: "po", qty: 40, expectedDate: addDays(ASOF, 1), confirmed: true, expiryDate: addDays(ASOF, 6) }] });
    // day 1: A sells 4. Days 2-7 the incoming goods (earlier expiry) take 24. Days 8-12 A sells 20. A: 24 sold, 6 left.
    expect(by(base, "A").expectedUnsold).toBe(0); expect(by(inc, "A").expectedUnsold).toBe(6);
    const tight = run([batch(ASOF, "A", 60, 12)], 4, { incoming: [{ id: "po", qty: 40, expectedDate: addDays(ASOF, 1), confirmed: true, expiryDate: addDays(ASOF, 6) }] });
    expect(by(tight, "A").expectedUnsold).toBeGreaterThan(by(run([batch(ASOF, "A", 60, 12)], 4), "A").expectedUnsold!);
  });
  it("incoming that arrives after a batch has expired changes nothing for it; unconfirmed or cancelled is ignored", () => {
    const base = run([batch(ASOF, "A", 30, 5)], 4);
    for (const inc of [{ id: "late", qty: 99, expectedDate: addDays(ASOF, 9), confirmed: true, expiryDate: addDays(ASOF, 20) }, { id: "u", qty: 99, expectedDate: ASOF, confirmed: false }, { id: "c", qty: 99, expectedDate: ASOF, confirmed: true, status: "cancelled" as const }])
      expect(by(run([batch(ASOF, "A", 30, 5)], 4, { incoming: [inc] }), "A").expectedUnsold).toBe(by(base, "A").expectedUnsold);
  });
});

describe("negative inventory conflict and usable stock explanation", () => {
  it("negative batch quantity is a visible conflict, counted as zero", () => {
    const r = run([batch(ASOF, "n", 10, 5, { qtyRemaining: -3 }), batch(ASOF, "A", 30, 5)], 4);
    expect(r.conflicts.join(" ")).toMatch(/below zero/); expect(by(r, "n").state).toBe("conflict"); expect(r.breakdown).toMatchObject({ physical: 30, conflictBatches: 1 });
  });
  it("explains why a product with plenty of stock has little usable stock", () => {
    const r = run([batch(ASOF, "e", 120, 0), batch(ASOF, "d", 60, 5, { status: "damaged" }), batch(ASOF, "q", 20, 5, { status: "quarantined" }), batch(ASOF, "A", 100, 20, { qtyReserved: 30 })], 1);
    expect(r.usable).toMatchObject({ physical: 300, sellableNow: 70, reservedOnSellable: 30, expiredOrHeld: 200, highPhysicalLowUsable: true });
    expect(r.usable.reasons).toEqual(expect.arrayContaining(["EXPIRED_STOCK", "DAMAGED_STOCK", "QUARANTINED_STOCK", "RESERVED_STOCK"]));
    expect(r.usable.expectedUsable!).toBeLessThanOrEqual(70);
  });
});
