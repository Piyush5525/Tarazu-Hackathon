import { describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import { generateAlerts, reconcileAlerts, type AlertState } from "../src/alerts";
import { applyConfirmedSale, correctDate, writeOff } from "../src/batchbook";
import { parseBatchDate } from "../src/dates";
import { recommend } from "../src/shelf";
import { analyzeProduct } from "../src/risk";
import { analyzeCatalogue } from "../src/catalogue";
import { expiringWithin, purchasesToReduce, sellFirst, shelfRearrangement, stockAtRisk } from "../src/tara";
import { planWithExpiry, adviseOrder, toA2Product } from "../src/a2-bridge";
import { migrateUnbatched, parseBatchRecord, reconcileWithLedgerStock, legacyBatch } from "../src/legacy-adapter";
import { ACTOR, ASOF, SHOP, batch, constEngine, deepFreeze, engine, fast, hist, product } from "./util";
import { project } from "../../../../shared/core/ledger/project";
import { DeviceCore } from "../../../../shared/core/ledger/device";
import { ident, maggi } from "../../../../tests/helpers";
import type { BatchRecordV1 } from "../src/contract";

const withExpiry = (id: string, expiry: string, o: Partial<BatchRecordV1> = {}) => batch(ASOF, id, 10, null, { expiry: parseBatchDate(expiry, "expiry", "manual", true), ...o });
const thr = (cutoff: string, asOf: string) => generateAlerts(SHOP, [withExpiry("b", cutoff)], asOf).find((a) => a.kind === "expiry")?.threshold;

describe("alert thresholds use calendar months and days", () => {
  it("each level starts on the right date (cutoff 2025-03-15)", () => {
    const c = "2025-03-15";
    expect([["2024-09-14", undefined], ["2024-09-15", "6m"], ["2024-12-14", "6m"], ["2024-12-15", "3m"], ["2025-02-12", "3m"], ["2025-02-13", "30d"], ["2025-02-27", "30d"], ["2025-02-28", "15d"], ["2025-03-07", "15d"], ["2025-03-08", "7d"], ["2025-03-13", "7d"], ["2025-03-14", "1d"], ["2025-03-15", "1d"], ["2025-03-16", "expired"]]
      .map(([d, e]) => [d, thr(c, d!), e])).toEqual([["2024-09-14", undefined, undefined], ["2024-09-15", "6m", "6m"], ["2024-12-14", "6m", "6m"], ["2024-12-15", "3m", "3m"], ["2025-02-12", "3m", "3m"], ["2025-02-13", "30d", "30d"], ["2025-02-27", "30d", "30d"], ["2025-02-28", "15d", "15d"], ["2025-03-07", "15d", "15d"], ["2025-03-08", "7d", "7d"], ["2025-03-13", "7d", "7d"], ["2025-03-14", "1d", "1d"], ["2025-03-15", "1d", "1d"], ["2025-03-16", "expired", "expired"]]);
  });
  it("leap years and month ends", () => {
    expect(thr("2024-08-31", "2024-02-28")).toBeUndefined(); expect(thr("2024-08-31", "2024-02-29")).toBe("6m");      // 6 months before 31 Aug 2024 is 29 Feb 2024
    expect(thr("2025-08-31", "2025-02-27")).toBeUndefined(); expect(thr("2025-08-31", "2025-02-28")).toBe("6m");
    expect(thr("2024-05-31", "2024-02-28")).toBe("6m"); expect(thr("2024-05-31", "2024-02-29")).toBe("3m");   // 3 months before 31 May is 29 Feb, so the 3m level starts there
    expect(thr("2024-03-01", "2024-02-29")).toBe("1d");                                                               // leap day is one day before 1 March
    expect(thr("2025-03-01", "2025-02-28")).toBe("1d");
  });
  it("best-before and expiry are different alerts with different reason codes", () => {
    const b = batch(ASOF, "x", 10, 40, { bestBefore: { kind: "best_before", raw: "", precision: "day", verification: "verified", source: "manual", earliest: addDays(ASOF, 5), latest: addDays(ASOF, 5) } });
    const a = generateAlerts(SHOP, [b], ASOF); expect(a.map((x) => x.kind).sort()).toEqual(["best_before", "expiry"]);
    expect(a.find((x) => x.kind === "best_before")!.reasonCode).toBe("BEST_BEFORE_7D"); expect(a.find((x) => x.kind === "expiry")!.reasonCode).toBe("EXPIRY_3M");   // 40 days out is inside 3 months, outside 30 days
    expect(new Set(a.map((x) => x.id)).size).toBe(2);
  });
  it("uncertain dates raise a review alert; damaged and consumed stock raise none", () => {
    const m = batch(ASOF, "m", 10, null, { expiry: parseBatchDate("03/2025", "expiry") }), u = batch(ASOF, "u", 10, null);
    const a = generateAlerts(SHOP, [m, u, batch(ASOF, "d", 10, 3, { status: "damaged" }), batch(ASOF, "g", 10, 3, { qtyRemaining: 0, status: "consumed" })], ASOF);
    expect(a.filter((x) => x.kind === "review").map((x) => x.batchId).sort()).toEqual(["m", "u"]); expect(a.some((x) => ["d", "g"].includes(x.batchId))).toBe(false);
    expect(a.find((x) => x.batchId === "m" && x.kind === "expiry")).toMatchObject({ exactDate: false, needsReview: true });
  });
});

describe("alert lifecycle: no duplicates, obsolete alerts close", () => {
  const day = (b: BatchRecordV1[], asOf: string, prev: AlertState[], shop = SHOP) => reconcileAlerts(prev, generateAlerts(shop, b, asOf), b, asOf);
  it("ids are stable across devices and runs, whatever the input order", () => {
    const bs = [withExpiry("b1", "2025-03-15"), withExpiry("b2", "2025-03-20"), withExpiry("b3", "2025-04-01")];
    const a = generateAlerts(SHOP, bs, "2025-03-10").map((x) => x.id), b = generateAlerts(SHOP, [...bs].reverse(), "2025-03-10").map((x) => x.id);
    expect(a).toEqual(b); expect(generateAlerts("other-shop", bs, "2025-03-10").map((x) => x.id)).not.toEqual(a);
  });
  it("a notification is produced once per level, however often the check runs", () => {
    const bs = [withExpiry("b", "2025-03-15")]; let st: AlertState[] = [];
    const d1 = day(bs, "2025-03-01", st); st = d1.state; expect(d1.notify.map((a) => a.threshold)).toEqual(["15d"]);
    for (const d of ["2025-03-01", "2025-03-02", "2025-03-03"]) { const r = day(bs, d, st); expect(r.notify).toEqual([]); st = r.state; }
    expect(st.filter((a) => a.state === "open")).toHaveLength(1);
  });
  it("moving to a tighter level notifies once and closes the older level as superseded", () => {
    const bs = [withExpiry("b", "2025-03-15")]; let st = day(bs, "2025-03-07", []).state;
    const r = day(bs, "2025-03-08", st); expect(r.notify.map((a) => a.threshold)).toEqual(["7d"]); expect(r.resolved.map((a) => [a.threshold, a.resolution!.reason])).toEqual([["15d", "superseded"]]);
  });
  it("selling the last unit, writing off and correcting a date all resolve the old alert", () => {
    const b0 = [withExpiry("b", "2025-03-15", { qtyRemaining: 10, qtyReceived: 10 })], asOf = "2025-03-10", st = day(b0, asOf, []).state;
    const sold = applyConfirmedSale(b0, [{ batchId: "b", qty: 10 }], asOf, ACTOR); expect(sold.ok).toBe(true);
    expect(day(sold.ok ? sold.batches : [], asOf, st).resolved.map((a) => a.resolution!.reason)).toContain("depleted");
    const w = writeOff(b0, "b", 10, asOf, ACTOR); expect(day(w.ok ? w.batches : [], asOf, st).resolved.map((a) => a.resolution!.reason)).toContain("written_off");
    const c = correctDate(b0, "b", "expiry", parseBatchDate("2025-06-30", "expiry"), ACTOR); const r = day(c.ok ? c.batches : [], asOf, st);
    expect(r.resolved.map((a) => a.resolution!.reason)).toContain("date_corrected"); expect(r.notify.map((a) => a.threshold)).toEqual(["6m"]);   // the corrected date starts at its own level (3.7 months away), once
  });
  it("a review alert closes when the exact date is entered", () => {
    const u = [batch(ASOF, "u", 10, null)], st = day(u, ASOF, []).state; expect(st.some((a) => a.kind === "review")).toBe(true);
    const fixed = [batch(ASOF, "u", 10, 60)], r = day(fixed, ASOF, st); expect(r.resolved.filter((a) => a.kind === "review").map((a) => a.resolution!.reason)).toEqual(["date_corrected"]);
  });
  it("an alert that comes back (date reverted) is reopened without a second notification", () => {
    const bs = [withExpiry("b", "2025-03-15")]; let st = day(bs, "2025-03-10", []).state;
    st = day([withExpiry("b", "2025-09-15")], "2025-03-10", st).state;
    const r = day(bs, "2025-03-10", st); expect(r.notify).toEqual([]); expect(r.reopened).toHaveLength(1);
  });
  it("expired stock still on the shelf stays an open alert until it is written off", () => {
    const bs = [withExpiry("b", "2025-03-15")]; let st = day(bs, "2025-03-17", []).state;
    expect(st.find((a) => a.threshold === "expired")).toMatchObject({ state: "open", severity: "expired", reasonCode: "EXPIRY_PASSED" });
    const w = writeOff(bs, "b", 10, "2025-03-17", ACTOR); expect(day(w.ok ? w.batches : [], "2025-03-17", st).state.every((a) => a.state === "resolved")).toBe(true);
  });
});

describe("shelf recommendations", () => {
  const rep = (bs: BatchRecordV1[], rate = 4) => analyzeProduct(product(bs), { asOf: ASOF, engine: constEngine(rate) });
  it("move the earliest forward and later ones behind; expected loss is prioritised, with reasons and numbers", () => {
    const recs = recommend([rep([batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12)])]);
    const code = (c: string) => recs.find((r) => r.code === c)!;
    expect(code("MOVE_EARLIEST_FORWARD")).toMatchObject({ batchIds: ["A"], params: { daysLeft: 5, qty: 30 } }); expect(code("MOVE_LATER_BEHIND").batchIds).toEqual(["B"]);
    expect(code("PRIORITISE_SALE").params).toMatchObject({ atRiskQty: 32 }); expect(code("REDUCE_PURCHASE")).toMatchObject({ ownerDecision: true });
    expect(code("REVIEW_PROMOTION")).toMatchObject({ ownerDecision: true, autoApply: false });
  });
  it("never suggests selling or moving forward anything that cannot be sold; unsellable stock is separated", () => {
    const bs = [batch(ASOF, "old", 40, 0), batch(ASOF, "dam", 9, 9, { status: "damaged" }), batch(ASOF, "q", 9, 9, { status: "quarantined" }), batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12), batch(ASOF, "m", 10, null, { expiry: parseBatchDate("12/2024", "expiry") })];
    const recs = recommend([rep(bs)]), unsellable = new Set(["old", "dam", "q", "m"]);
    for (const r of recs.filter((x) => ["MOVE_EARLIEST_FORWARD", "MOVE_LATER_BEHIND", "PRIORITISE_SALE", "REVIEW_PROMOTION"].includes(x.code))) for (const id of r.batchIds) expect(unsellable.has(id), `${r.code} ${id}`).toBe(false);
    expect(recs.find((r) => r.code === "SEPARATE_UNSELLABLE")!.batchIds.sort()).toEqual(["dam", "m", "old", "q"]);
    expect(recs.every((r) => r.autoApply === false)).toBe(true);
  });
  it("nothing is recommended for a healthy single batch", () => { expect(recommend([rep([batch(ASOF, "A", 20, 30)], 4)])).toEqual([]); });
  it("unclear dates produce a review recommendation, not a guess", () => {
    expect(recommend([rep([batch(ASOF, "u", 10, null)])]).map((r) => r.code)).toContain("REVIEW_DATE");
  });
});

describe("A2 integration", () => {
  const perishable = (bs: BatchRecordV1[], o = {}) => product(bs, { history: fast({}, 120, 10).history, supplier: { leadTimeDays: 3, leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 10, packCostPaise: 2000 }, shelfLifeDays: 6, ...o });
  it("expired and held stock is excluded exactly once and reservations are subtracted exactly once", () => {
    const bs = [batch(ASOF, "ok", 100, null, { qtyReserved: 20 }), batch(ASOF, "e", 30, 0), batch(ASOF, "d", 10, 5, { status: "damaged" })];
    const { report, plan } = planWithExpiry(perishable(bs, { expiryRequired: false }), { asOf: ASOF, engine: constEngine(10) });
    expect(plan.usableStock).toBe(100); expect(plan.position).toMatchObject({ expiredQty: 30, heldQty: 10, reserved: 20, reservedInPosition: 20, sellable: 100 });
    expect(plan.inventoryPosition).toBe(100 - 20); expect(plan.inventoryPosition).toBe(report.breakdown.sellable);            // A2 and A3 agree on usable stock
    expect(plan.currentStock).toBe(report.breakdown.physical);
  });
  it("a reservation on a batch that cannot be sold is not subtracted a second time", () => {
    const bs = [batch(ASOF, "ok", 100, null), batch(ASOF, "e", 30, 0, { qtyReserved: 15 })];
    const a2 = toA2Product(perishable(bs, { expiryRequired: false }), { asOf: ASOF, engine: constEngine(10) });
    expect(a2.reservations).toEqual([]); expect(a2.batches?.find((b) => b.batchId === "e")?.status).toBe("expired");
    const rep = analyzeProduct(perishable(bs, { expiryRequired: false }), { asOf: ASOF, engine: constEngine(10) });
    expect(rep.batches.find((b) => b.batchId === "e")!.warnings.length).toBeGreaterThan(0);
  });
  it("A2 and A3 expiry numbers agree when demand is the same", () => {
    const bs = [batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12)], eng = constEngine(4);
    const { report, plan } = planWithExpiry(perishable(bs, { shelfLifeDays: undefined }), { asOf: ASOF, engine: eng });
    expect(plan.position.expiryAtRisk).toBe(report.estimated.atRiskQty);                       // 32 on both sides
  });
  it("negative batch stock becomes an A2 conflict: no order, nothing hidden", () => {
    const { plan } = planWithExpiry(perishable([batch(ASOF, "n", 10, 5, { qtyRemaining: -4 })]), { asOf: ASOF, engine: constEngine(10) });
    expect(plan.stockStatus).toBe("conflict"); expect(plan.recommendedQty).toBe(0);
  });
  it("expiry-aware purchase advice shrinks an order that would not sell before it expires, and never raises it", () => {
    const base = perishable([batch(ASOF, "A", 10, 30)]);
    const { plan, advice } = planWithExpiry(base, { asOf: ASOF, engine: constEngine(10) });
    expect(plan.recommendedQty).toBeGreaterThan(0);
    const wide = adviseOrder({ ...plan, recommendedQty: 300, packs: 30 }, base, { asOf: ASOF, engine: constEngine(10) });
    expect(wide).toMatchObject({ applicable: true, code: "REDUCE_PURCHASE_EXPIRY", autoApply: false }); expect(wide.advisedQty).toBeLessThan(300); expect(wide.advisedQty % 10).toBe(0);
    expect(wide.expectedUnsoldAdvised!).toBeLessThanOrEqual(0.1 * wide.advisedQty + 1e-9); expect(wide.expectedUnsoldIfFull!).toBeGreaterThan(wide.expectedUnsoldAdvised!);
    expect(advice.advisedQty).toBeLessThanOrEqual(plan.recommendedQty); expect(advice.reductionQty).toBe(plan.recommendedQty - advice.advisedQty);
    expect(adviseOrder(plan, product([batch(ASOF, "A", 10, 30)]), { asOf: ASOF, engine: constEngine(10) }).code).toBe("NO_SHELF_LIFE");
    expect(adviseOrder({ ...plan, recommendedQty: 0, packs: 0 }, base, { asOf: ASOF, engine: constEngine(10) }).applicable).toBe(false);
    expect(adviseOrder(plan, base, { asOf: ASOF, engine: constEngine(null) }).code).toBe("NO_FORECAST");
  });
  it("confirmed incoming stock is counted by both modules", () => {
    const inc = [{ id: "po", qty: 100, expectedDate: addDays(ASOF, 1), confirmed: true }];
    const a = planWithExpiry(perishable([batch(ASOF, "A", 20, 30)]), { asOf: ASOF, engine: constEngine(10) }), b = planWithExpiry(perishable([batch(ASOF, "A", 20, 30)], { incoming: inc }), { asOf: ASOF, engine: constEngine(10) });
    expect(b.plan.confirmedIncoming).toBe(100); expect(b.plan.recommendedQty).toBeLessThan(a.plan.recommendedQty); expect(b.report.incomingChecked).toBe(1);
  });
  it("A2 and the shared module do not import A3 (no dependency cycle)", () => {
    for (const dir of ["../../A2_Inventory_Optimization/src", "../../shared"]) for (const f of fs.readdirSync(path.resolve(import.meta.dirname, dir))) {
      const code = fs.readFileSync(path.resolve(import.meta.dirname, dir, f), "utf8"); expect(/A3_Expiry_Risk|from "\.\.\/\.\.\/A3/.test(code), `${dir}/${f}`).toBe(false);
    }
  });
});

describe("Tara contract and permissions", () => {
  const cat = (viewer: "owner" | "helper") => analyzeCatalogue([
    product([batch(ASOF, "A", 30, 5, { costPaise: 9000 }), batch(ASOF, "B", 50, 12, { costPaise: 15000 })], { productId: "p1", name: "Biscuit", shelfLifeDays: 6, supplier: { leadTimeDays: 2, packSizeBase: 10, packCostPaise: 800 } }),
    product([batch(ASOF, "C", 10, 40)], { productId: "p2", name: "Salt" }),
  ].map((p) => ({ ...p, batches: p.batches.map((b) => ({ ...b, productId: p.productId })) })), { asOf: ASOF, engine: constEngine(4) }, { viewer, withA2: true });
  it("answers the five questions read-only, with codes and numbers", () => {
    const c = cat("owner"), v = { role: "owner" as const };
    const exp = expiringWithin(c.reports, 15, v); expect(exp).toMatchObject({ answerCode: "EXPIRING_WITHIN", readOnly: true, params: { days: 15, count: 2 } }); expect(exp.items[0]).toMatchObject({ productId: "p1", batchId: "A", daysLeft: 4, qty: 30, expectedUnsold: 10 });
    expect(sellFirst(c.reports[0], v).items[0]).toMatchObject({ batchId: "A", thenBatchIds: ["B"] });
    expect(stockAtRisk(c.reports, v)).toMatchObject({ answerCode: "STOCK_AT_RISK", params: { totalAtRiskQty: 32, isEstimate: "true" } });
    expect(shelfRearrangement(c.recommendations, v).items.map((i) => i.code)).toContain("MOVE_EARLIEST_FORWARD");
    expect(purchasesToReduce(c.advice, v).answerCode).toBe("PURCHASES_TO_REDUCE");
    expect(sellFirst({ ...c.reports[0], sellFirstBatchId: null }, v).answerCode).toBe("NOTHING_SELLABLE");
  });
  it("owner gets values; a helper gets none, not even a null key", () => {
    const o = cat("owner"), h = cat("helper");
    expect(stockAtRisk(o.reports, { role: "owner" }).params.totalAtRiskValuePaise).toBe(3000 + 6600); expect(stockAtRisk(o.reports, { role: "owner" }).items[0].valueAtRiskPaise).toBe(9600);
    const hv = { role: "helper" as const };
    const out = JSON.stringify([expiringWithin(h.reports, 15, hv), stockAtRisk(h.reports, hv), sellFirst(h.reports[0], hv), purchasesToReduce(h.advice, hv), shelfRearrangement(h.recommendations, hv)]);
    expect(out.replace(/"withheld":\[[^\]]*\]/g, "")).not.toMatch(/Paise|cost|value/i);   // the withheld label itself names what was left out expect(stockAtRisk(h.reports, hv).withheld).toEqual(["costs", "values"]);
    expect(JSON.stringify(h.reports)).not.toMatch(/"(costAtRiskPaise|atRiskValuePaise|expiredValuePaise)":\d/);
    expect(h.a2Plans!.every((p) => p.estimatedCostPaise === null && p.packCostPaise === null)).toBe(true); expect(h.advice.every((a) => a.advisedCostPaise === null)).toBe(true); expect(h.totals.atRiskValuePaise).toBeNull();
    expect(h.a2Plans!.map((p) => p.explanation).join(" ")).not.toContain("₹");
  });
  it("answers carry reason codes for translation, never prose", () => {
    const c = cat("owner"); for (const r of c.recommendations) { expect(r.code).toMatch(/^[A-Z_]+$/); expect(typeof r.params).toBe("object"); }
    for (const b of c.reports[0].batches) expect(b.shelfAction).toMatch(/^[A-Z_]+$/);
  });
});

describe("migration of unbatched stock (current ledger)", () => {
  const DAY = 86_400_000, NOW = new Date(2026, 5, 20, 15, 0, 0).getTime();
  function book() {
    let t = NOW - 5 * DAY; const d = new DeviceCore(ident("owner", "owner", "Meena"), () => t);
    d.create({ k: "PRODUCT_SAVED", ...maggi, openingBase: 60, costPaise: 800 });
    d.create({ k: "PRODUCT_SAVED", ...maggi, productId: "empty", name: "Empty", openingBase: 0 });
    d.create({ k: "PRODUCT_SAVED", ...maggi, productId: "over", name: "Over", openingBase: 2 }); t += 1000;
    d.create({ k: "SALE", lines: [{ productId: "over", qtyBase: 5, ratePaise: 1000, rateBase: 1, linePaise: 5000 }], totalPaise: 5000, paidPaise: 5000 });
    return { d, book: project(d.events.values()) };
  }
  it("creates one flagged legacy batch per product with stock; reads only; cost is owner-only", () => {
    const { d, book: b } = book(), n = d.events.size, asOf = "2026-06-20";
    const o = migrateUnbatched(b, SHOP, asOf, { id: "o", role: "owner", at: 1 }), h = migrateUnbatched(b, SHOP, asOf, { id: "h", role: "helper", at: 1 });
    expect(o.batches.map((x) => [x.productId, x.qtyRemaining, x.costPaise])).toEqual([["over", -3, 0], ["prod-maggi", 60, 60 * 800]]); expect(h.batches.find((x) => x.productId === "prod-maggi")!.costPaise).toBe(0);
    expect(o.negative).toEqual([{ productId: "over", stock: -3 }]); expect(d.events.size).toBe(n);
    const rep = analyzeProduct(product(o.batches.filter((x) => x.productId === "prod-maggi"), { productId: "prod-maggi" }), { asOf, engine: constEngine(3) });
    expect(rep.batches[0]).toMatchObject({ state: "available", sellableQty: 60, assessment: "no_date", needsReview: true });
  });
  it("batches must add up to the ledger: a difference is reported, not absorbed", () => {
    expect(reconcileWithLedgerStock([batch(ASOF, "a", 30, 5), batch(ASOF, "b", 30, 5)], 60)).toMatchObject({ match: true });
    expect(reconcileWithLedgerStock([batch(ASOF, "a", 30, 5)], 60)).toMatchObject({ match: false, difference: -30, issue: { code: "BATCHES_DISAGREE_WITH_LEDGER" } });
  });
  it("the versioned reader rejects unknown versions and malformed records", () => {
    expect(parseBatchRecord(legacyBatch(SHOP, "p", 5, ASOF, { id: "o", role: "owner", at: 1 })).ok).toBe(true);
    expect(parseBatchRecord({ ...legacyBatch(SHOP, "p", 5, ASOF, { id: "o", role: "owner", at: 1 }), schema: "tarazu.batch/2" })).toMatchObject({ ok: false });
    expect(parseBatchRecord(null).ok).toBe(false); expect(parseBatchRecord({ schema: "tarazu.batch/1", qtyRemaining: "x" }).ok).toBe(false);
  });
});

describe("offline", () => {
  it("source uses no network, timer, randomness, storage or clock", () => {
    const banned = /\b(fetch|XMLHttpRequest|WebSocket|EventSource|navigator|sendBeacon|process\.env|require\(|child_process|node:http|node:https|node:net|import\(|localStorage|indexedDB|setTimeout|setInterval|Math\.random|Date\.now|new Date\(\)|eval\()/;
    for (const dir of ["../src", "../../shared"]) for (const f of fs.readdirSync(path.resolve(import.meta.dirname, dir))) {
      const code = fs.readFileSync(path.resolve(import.meta.dirname, dir, f), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
      expect(banned.exec(code)?.[0], f).toBeUndefined();
    }
  });
  it("the whole pipeline runs with every network primitive disabled and none is touched", () => {
    const hit = vi.fn(() => { throw new Error("network used"); }), g = globalThis as Record<string, unknown>, saved = { fetch: g.fetch, XMLHttpRequest: g.XMLHttpRequest, WebSocket: g.WebSocket };
    g.fetch = hit; g.XMLHttpRequest = hit; g.WebSocket = hit;
    try {
      const inp = deepFreeze([product([batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12)], { history: fast({}, 120, 10).history, shelfLifeDays: 6, supplier: { leadTimeDays: 2, packSizeBase: 10, packCostPaise: 500 } })]);
      const c = analyzeCatalogue(inp as never, { asOf: ASOF, engine }, { withA2: true }); expect(c.reports).toHaveLength(1); expect(hit).not.toHaveBeenCalled();
    } finally { Object.assign(g, saved); }
  });
  it("is deterministic", () => {
    const mk = () => analyzeCatalogue([product([batch(ASOF, "A", 30, 5), batch(ASOF, "B", 50, 12)], { history: fast({}, 120, 10).history })], { asOf: ASOF, engine }, { withA2: true });
    expect(mk()).toEqual(mk());
  });
  void hist;
});
