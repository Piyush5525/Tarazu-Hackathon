import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import { applyConfirmedSale, breakdownOf, correctDate, receiveBatch, reserve, suggestAllocation, writeOff } from "../src/batchbook";
import { classifyBatch, fefoCompare, validateBatch } from "../src/classify";
import { BATCH_SCHEMA } from "../src/contract";
import { addMonths, daysInMonth, isLeap, mergeReadings, parseBatchDate } from "../src/dates";
import { projectBatches, dailyFromCumulative } from "../../shared/batch-projection";
import { ACTOR, ASOF, batch, deepFreeze } from "./util";

describe("date entry", () => {
  it("keeps what the pack says: full, month-only, year-only, never an invented day", () => {
    const d = parseBatchDate("14/03/2025", "expiry"); expect([d.precision, d.earliest, d.latest, d.verification]).toEqual(["day", "2025-03-14", "2025-03-14", "unverified"]);
    const m = parseBatchDate("03/2025", "expiry"); expect([m.precision, m.earliest, m.latest]).toEqual(["month", "2025-03-01", "2025-03-31"]);
    expect(parseBatchDate("Feb 2024", "best_before").latest).toBe("2024-02-29");
    const y = parseBatchDate("2026", "expiry"); expect([y.precision, y.earliest, y.latest]).toEqual(["year", "2026-01-01", "2026-12-31"]);
    expect(parseBatchDate("२०२५-०३-१४", "expiry").earliest).toBe("2025-03-14");           // Hindi digits
    expect(parseBatchDate("14 Mar 2025", "expiry").earliest).toBe("2025-03-14");
    expect(parseBatchDate("2025-03-14", "expiry", "scan", true).verification).toBe("verified");
  });
  it("rejects impossible, ambiguous and unreadable dates and says why", () => {
    for (const [s, why] of [["30/02/2025", "DAY_NOT_IN_MONTH"], ["29/02/2025", "DAY_NOT_IN_MONTH"], ["13/13/2025", "MONTH_OUT_OF_RANGE"], ["03/25", "TWO_DIGIT_YEAR_AMBIGUOUS"], ["14/03/25", "TWO_DIGIT_YEAR_AMBIGUOUS"], ["soon", "UNRECOGNISED_FORMAT"], ["", "EMPTY"], ["1999", "YEAR_OUT_OF_RANGE"]] as const) {
      const d = parseBatchDate(s, "expiry"); expect(d.verification, s).toBe("invalid"); expect(d.problem, s).toBe(why); expect(d.earliest).toBeUndefined();
    }
    expect(parseBatchDate("29/02/2024", "expiry").earliest).toBe("2024-02-29");                 // 2024 is a leap year
    expect(parseBatchDate("03/04/2025", "expiry").assumptions).toEqual(["DAY_FIRST_ASSUMED"]);   // day-first is stated, not hidden
  });
  it("two readings that disagree become a conflict that keeps both", () => {
    const a = parseBatchDate("14/03/2025", "expiry"), b = parseBatchDate("14/04/2025", "expiry"), c = mergeReadings(a, b);
    expect(c.verification).toBe("conflict"); expect(c.alternates).toEqual(["14/03/2025", "14/04/2025"]); expect([c.earliest, c.latest]).toEqual(["2025-03-14", "2025-04-14"]);
    expect(mergeReadings(a, parseBatchDate("2025-03-14", "expiry")).verification).toBe("unverified");
  });
  it("calendar months: leap years and month ends", () => {
    expect([isLeap(2024), isLeap(2100), isLeap(2000), isLeap(2025)]).toEqual([true, false, true, false]);
    expect(daysInMonth(2024, 2)).toBe(29); expect(daysInMonth(2025, 2)).toBe(28);
    expect(addMonths("2024-08-31", -6)).toBe("2024-02-29"); expect(addMonths("2025-08-31", -6)).toBe("2025-02-28");
    expect(addMonths("2024-03-31", -3)).toBe("2023-12-31"); expect(addMonths("2024-05-31", -3)).toBe("2024-02-29"); expect(addMonths("2025-01-31", 1)).toBe("2025-02-28");
    expect(addMonths("2025-03-15", -6)).toBe("2024-09-15"); expect(addMonths("2025-01-15", -3)).toBe("2024-10-15");
  });
});

describe("batch contract", () => {
  it("validates quantities, versions and dates", () => {
    expect(validateBatch(batch(ASOF, "ok", 10, 5))).toEqual([]);
    expect(validateBatch({ ...batch(ASOF, "x", 10, 5), schema: "tarazu.batch/9" as never }).map((i) => i.code)).toContain("SCHEMA_VERSION");
    expect(validateBatch(batch(ASOF, "x", 10, 5, { qtyRemaining: -2 })).map((i) => i.code)).toContain("NEGATIVE_REMAINING");
    expect(validateBatch(batch(ASOF, "x", 10, 5, { qtyReserved: 11 })).map((i) => i.code)).toContain("RESERVED_EXCEEDS_REMAINING");
    expect(validateBatch(batch(ASOF, "x", 10, 5, { costPaise: 1.5 })).map((i) => i.code)).toContain("NOT_INTEGER");
    expect(validateBatch(batch(ASOF, "x", 10, 5, { manufacturedOn: parseBatchDate("2030-01-01", "manufacture") })).map((i) => i.code)).toContain("EXPIRY_BEFORE_MANUFACTURE");
    expect(validateBatch(batch(ASOF, "x", 10, 5, { expiry: parseBatchDate("30/02/2025", "expiry") })).map((i) => i.code)).toContain("DATE_INVALID");
    expect(BATCH_SCHEMA).toBe("tarazu.batch/1");
  });
  it("one product and barcode can hold several batches", () => {
    const bs = [batch(ASOF, "a", 10, 5), batch(ASOF, "b", 10, 9), batch(ASOF, "c", 10, 9)];
    expect(new Set(bs.map((b) => b.barcode)).size).toBe(1); expect(new Set(bs.map((b) => b.batchId)).size).toBe(3);
    const r = receiveBatch(bs.slice(0, 1), bs[1], ACTOR); expect(r.ok && r.batches.length).toBe(2);
    expect(receiveBatch(bs, bs[0], ACTOR)).toMatchObject({ ok: false, error: "DUPLICATE_BATCH_ID" });
  });
});

describe("classification", () => {
  const c = (b: ReturnType<typeof batch>, asOf = ASOF, cfg?: Parameters<typeof classifyBatch>[2]) => classifyBatch(b, asOf, cfg);
  it("last day is still sellable; the next day is expired", () => {
    expect(c(batch(ASOF, "a", 10, 1)).state).toBe("available");
    expect(c(batch(ASOF, "a", 10, 1), addDays(ASOF, 1)).state).toBe("expired");
  });
  it("month-only: planned on the first of the month, today inside the month is held for a look at the pack, after it is expired", () => {
    const m = batch(ASOF, "m", 10, null, { expiry: parseBatchDate("12/2024", "expiry") });          // ASOF is 2024-12-02
    expect(c(m, "2024-11-30")).toMatchObject({ state: "available", cutoff: "2024-12-01", cutoffBasis: "earliest_possible", needsReview: true });
    expect(c(m, ASOF)).toMatchObject({ state: "date_uncertain_window", sellable: 0, held: 10 });
    expect(c(m, "2025-01-01").state).toBe("expired");
  });
  it("unknown date: sellable, last in FEFO, flagged; only an info note when dates are not required", () => {
    const u = batch(ASOF, "u", 10, null);
    expect(c(u)).toMatchObject({ state: "available", sellable: 10, needsReview: true, cutoffBasis: "none" }); expect(c(u).reviewReasons).toContain("NO_EXPIRY_DATE");
    expect(classifyBatch(u, ASOF, undefined, false).needsReview).toBe(false);
  });
  it("invalid and conflicting dates are never silently used", () => {
    expect(c(batch(ASOF, "i", 10, null, { expiry: parseBatchDate("31/02/2025", "expiry") }))).toMatchObject({ cutoff: undefined, needsReview: true });
    const conf = batch(ASOF, "c", 10, null, { expiry: mergeReadings(parseBatchDate("14/12/2024", "expiry"), parseBatchDate("20/12/2024", "expiry")) });
    expect(c(conf)).toMatchObject({ cutoff: "2024-12-14", needsReview: true }); expect(c(conf).reviewReasons).toContain("EXPIRY_DATES_CONFLICT");
  });
  it("best-before is a policy question, expiry is a safety stop", () => {
    const bb = batch(ASOF, "b", 10, null, { bestBefore: { kind: "best_before", raw: "2024-12-01", precision: "day", verification: "verified", source: "manual", earliest: "2024-12-01", latest: "2024-12-01" } });
    expect(c(bb, ASOF, { ...DEF, afterBestBefore: "review" })).toMatchObject({ state: "past_best_before", sellable: 0 });
    expect(c(bb, ASOF, { ...DEF, afterBestBefore: "block" }).state).toBe("past_best_before");
    expect(c(bb, ASOF, { ...DEF, afterBestBefore: "allow" })).toMatchObject({ state: "available", sellable: 10 });
    const both = { ...bb, expiry: batch(ASOF, "x", 1, 30).expiry };
    expect(c(both, "2024-11-20", { ...DEF, afterBestBefore: "review" })).toMatchObject({ cutoff: "2024-12-01", cutoffKind: "best_before" });
    expect(c(both, "2024-11-20", { ...DEF, afterBestBefore: "allow" }).cutoffKind).toBe("expiry");
  });
  it("damaged, quarantined, reserved, consumed, expired are all told apart", () => {
    const bs = [batch(ASOF, "ok", 50, 10, { qtyReserved: 12 }), batch(ASOF, "dam", 5, 10, { status: "damaged" }), batch(ASOF, "q", 6, 10, { status: "quarantined" }), batch(ASOF, "exp", 7, 0), batch(ASOF, "gone", 8, 5, { qtyRemaining: 0, status: "consumed" })];
    expect(breakdownOf(bs.map((b) => c(b)))).toMatchObject({ physical: 68, sellable: 38, reserved: 12, damaged: 5, quarantined: 6, expired: 7, consumedBatches: 1 });
  });
  it("negative stock is a conflict: counted as zero, never hidden", () => {
    const v = c(batch(ASOF, "n", 10, 5, { qtyRemaining: -3 })); expect(v).toMatchObject({ state: "conflict", physical: 0, sellable: 0, needsReview: true });
    expect(v.issues.map((i) => i.code)).toContain("NEGATIVE_REMAINING");
  });
  it("FEFO order: earliest expiry, then receipt date, then batch id; unknown dates last", () => {
    const bs = [batch(ASOF, "z", 1, 9, { receiptDate: "2024-11-01" }), batch(ASOF, "b", 1, 9, { receiptDate: "2024-11-05" }), batch(ASOF, "a", 1, 9, { receiptDate: "2024-11-05" }), batch(ASOF, "u", 1, null), batch(ASOF, "e", 1, 3)];
    expect(bs.map((b) => c(b)).sort(fefoCompare).map((v) => v.batchId)).toEqual(["e", "z", "a", "b", "u"]);
  });
});
const DEF = { thresholds: [], afterBestBefore: "review" as const, maxPathDays: 90, expiryRequired: true, orderUnsoldTolerance: 0.1, shelfMargin: 0.2, promotionReviewDays: 15 };

describe("sales and auditability", () => {
  const two = () => deepFreeze([batch(ASOF, "first", 30, 5), batch(ASOF, "second", 50, 12)]);
  it("MANDATORY case 2: a confirmed sale of 4 from the first batch leaves 26 and 50", () => {
    const bs = two(), r = applyConfirmedSale(bs, [{ batchId: "first", qty: 4 }], ASOF, ACTOR);
    expect(r.ok && r.batches.map((b) => b.qtyRemaining)).toEqual([26, 50]);
    expect(r.ok && r.audit).toEqual([expect.objectContaining({ type: "SALE_ALLOCATION", batchId: "first", qty: 4 })]);
    expect(bs.map((b) => b.qtyRemaining)).toEqual([30, 50]);                 // input untouched (it was deep-frozen)
    expect(r.ok && r.batches[0].modified.rev).toBe(2);
  });
  it("suggests FEFO across batches but changes nothing", () => {
    const s = suggestAllocation(two(), 35, ASOF);
    expect(s.picks).toEqual([{ batchId: "first", qty: 30 }, { batchId: "second", qty: 5 }]); expect(s).toMatchObject({ spansBatches: true, shortfall: 0, allocated: 35 });
  });
  it("a sale can span batches; what was physically sold is what is recorded, and a different choice is audited", () => {
    const bs = two(), sug = suggestAllocation(bs, 10, ASOF).picks;
    const r = applyConfirmedSale(bs, [{ batchId: "second", qty: 10 }], ASOF, ACTOR, undefined, sug);
    expect(r.ok && r.batches.map((b) => b.qtyRemaining)).toEqual([30, 40]); expect(r.ok && r.audit.map((a) => a.type)).toEqual(["SALE_ALLOCATION", "FEFO_DEVIATION"]);
    const multi = applyConfirmedSale(bs, [{ batchId: "first", qty: 30 }, { batchId: "second", qty: 5 }], ASOF, ACTOR);
    expect(multi.ok && multi.batches.map((b) => [b.qtyRemaining, b.status])).toEqual([[0, "consumed"], [45, "available"]]);
  });
  it("never substitutes another batch silently; all-or-nothing", () => {
    const bs = two();
    expect(applyConfirmedSale(bs, [{ batchId: "first", qty: 31 }], ASOF, ACTOR)).toMatchObject({ ok: false, error: "INSUFFICIENT_IN_BATCH", batchId: "first" });
    expect(applyConfirmedSale(bs, [{ batchId: "second", qty: 5 }, { batchId: "first", qty: 99 }], ASOF, ACTOR).ok).toBe(false);
    const s = suggestAllocation(bs, 100, ASOF); expect(s).toMatchObject({ allocated: 80, shortfall: 20 });
  });
  it("unsellable and reserved stock cannot be sold or suggested", () => {
    const bs = [batch(ASOF, "old", 10, 0), batch(ASOF, "dam", 10, 9, { status: "damaged" }), batch(ASOF, "res", 10, 9, { qtyReserved: 10 }), batch(ASOF, "ok", 10, 9, { qtyReserved: 4 })];
    expect(suggestAllocation(bs, 100, ASOF).picks).toEqual([{ batchId: "ok", qty: 6 }]);
    expect(applyConfirmedSale(bs, [{ batchId: "dam", qty: 1 }], ASOF, ACTOR)).toMatchObject({ ok: false, error: "BATCH_NOT_SELLABLE" });
    expect(applyConfirmedSale(bs, [{ batchId: "res", qty: 1 }], ASOF, ACTOR)).toMatchObject({ ok: false, error: "INSUFFICIENT_IN_BATCH" });
    const f = applyConfirmedSale(bs, [{ batchId: "res", qty: 3, fromReservation: true }], ASOF, ACTOR);
    expect(f.ok && [f.batches[2].qtyRemaining, f.batches[2].qtyReserved]).toEqual([7, 7]);
  });
  it("reserve, write off and correct a date, each audited", () => {
    const bs = two();
    expect(reserve(bs, "first", 31, ASOF, ACTOR).ok).toBe(false);
    const w = writeOff([batch(ASOF, "old", 10, 0)], "old", 10, ASOF, ACTOR); expect(w.ok && [w.batches[0].qtyRemaining, w.batches[0].status]).toEqual([0, "written_off"]);
    expect(writeOff(bs, "first", 31, ASOF, ACTOR).ok).toBe(false);
    const cd = correctDate(bs, "first", "expiry", parseBatchDate("2025-01-01", "expiry"), ACTOR); expect(cd.ok && cd.audit[0].detail).toMatchObject({ field: "expiry" });
  });
  it("a prediction never changes inventory (analysis takes frozen input and returns without touching it)", async () => {
    const { analyzeProduct } = await import("../src/risk"); const { constEngine, product } = await import("./util");
    const input = deepFreeze(product([batch(ASOF, "a", 30, 5)])); expect(() => analyzeProduct(input, { asOf: ASOF, engine: constEngine(4) })).not.toThrow();
  });
});

describe("property tests", () => {
  const bArb = fc.record({ qty: fc.integer({ min: 0, max: 200 }), days: fc.option(fc.integer({ min: 0, max: 40 }), { nil: null }), reserved: fc.integer({ min: 0, max: 50 }), receipt: fc.integer({ min: 1, max: 30 }), status: fc.constantFrom("available", "available", "available", "damaged", "quarantined") });
  const mk = (xs: fc.Arbitrary<unknown> extends never ? never : { qty: number; days: number | null; reserved: number; receipt: number; status: string }[]) => xs.map((x, i) => batch(ASOF, "b" + i, x.qty, x.days, { qtyReserved: Math.min(x.reserved, x.qty), receiptDate: addDays(ASOF, -x.receipt), status: x.status as never }));
  it("allocation conserves quantity, is non-negative, never exceeds sellable stock, and ignores unsellable batches", () => {
    fc.assert(fc.property(fc.array(bArb, { maxLength: 8 }), fc.integer({ min: 0, max: 400 }), (xs, want) => {
      const bs = mk(xs), s = suggestAllocation(bs, want, ASOF), views = new Map(bs.map((b) => [b.batchId, classifyBatch(b, ASOF)]));
      expect(s.allocated + s.shortfall).toBe(want); expect(s.picks.reduce((a, p) => a + p.qty, 0)).toBe(s.allocated);
      for (const p of s.picks) { expect(p.qty).toBeGreaterThan(0); expect(p.qty).toBeLessThanOrEqual(views.get(p.batchId)!.sellable); expect(views.get(p.batchId)!.state).toBe("available"); }
      expect(new Set(s.picks.map((p) => p.batchId)).size).toBe(s.picks.length);   // no batch counted twice
      const total = [...views.values()].reduce((a, v) => a + v.sellable, 0); expect(s.allocated).toBe(Math.min(want, total));
      if (s.picks.length) { const r = applyConfirmedSale(bs, s.picks, ASOF, ACTOR); expect(r.ok).toBe(true); if (r.ok) { expect(r.batches.reduce((a, b) => a + b.qtyRemaining, 0)).toBe(bs.reduce((a, b) => a + b.qtyRemaining, 0) - s.allocated); for (const b of r.batches) { expect(b.qtyRemaining).toBeGreaterThanOrEqual(0); expect(b.qtyReserved).toBeLessThanOrEqual(b.qtyRemaining); } } }
    }), { numRuns: 300 });
  });
  it("FEFO order is deterministic: any input order gives the same picks", () => {
    fc.assert(fc.property(fc.array(bArb, { minLength: 2, maxLength: 8 }), fc.integer({ min: 1, max: 300 }), fc.integer(), (xs, want, seed) => {
      const bs = mk(xs), shuffled = [...bs].sort((a, b) => ((a.batchId.charCodeAt(1) * 7919 + seed) % 13) - ((b.batchId.charCodeAt(1) * 7919 + seed) % 13));
      expect(suggestAllocation(shuffled, want, ASOF).picks).toEqual(suggestAllocation(bs, want, ASOF).picks);
    }), { numRuns: 200 });
  });
  it("shared projection: demand is never counted twice and every batch's units are accounted for", () => {
    fc.assert(fc.property(fc.array(fc.record({ qty: fc.integer({ min: 0, max: 100 }), start: fc.integer({ min: 1, max: 10 }), len: fc.integer({ min: 0, max: 30 }) }), { minLength: 1, maxLength: 6 }), fc.array(fc.double({ min: 0, max: 20, noNaN: true }), { minLength: 1, maxLength: 40 }), (xs, daily) => {
      const bs = xs.map((x, i) => ({ id: "b" + i, qty: x.qty, start: x.start, end: x.start + x.len })), r = projectBatches(bs, daily);
      let soldTotal = 0;
      for (const x of r) { expect(x.sold).toBeGreaterThanOrEqual(0); expect(x.unsold).toBeGreaterThanOrEqual(0); expect(x.soldExact).toBeLessThanOrEqual(x.qty + 1e-9); if (x.assessed) expect(x.sold + x.unsold).toBe(x.qty); soldTotal += x.soldExact; }
      expect(soldTotal).toBeLessThanOrEqual(daily.reduce((a, d) => a + d, 0) + 1e-6);
      expect(projectBatches(bs, daily)).toEqual(r);
    }), { numRuns: 300 });
  });
  it("cumulative demand converts to non-negative daily demand even if the input dips", () => {
    expect(dailyFromCumulative([0, 5, 4, 9, 9, 12])).toEqual([5, 0, 4, 0, 3]);
  });
});
