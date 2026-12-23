import { describe, expect, it } from "vitest";
import { createDefaultEngine } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/calendar";
import { LiveSystemA } from "../../Tarazu_ML/System_A/live/live";
import { D, clock, makeShop, ok } from "./harness";

const T0 = Date.UTC(2024, 9, 1, 6, 30);
const dayClock = (i: number, hour = 0) => { clock.now = T0 + i * 86_400_000 + hour * 3_600_000; };
let n = 0; const id = () => D(++n + 500);

describe("scenario 5: correcting a batch expiry date updates A3, A2 and A4 on both phones", () => {
  it("a mistyped soon-to-expire date raises alerts; the correction, once synced, removes them", async () => {
    const s = await makeShop(); const asOf = addDays("2024-10-01", 45);
    dayClock(0);
    const p = ok(await s.owner.cmd.setupProduct({ draftId: id(), name: "Biscuit", baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 5, category: "Groceries", expiryTracked: true }));
    // 300 packets arrive; the owner mistypes the expiry as 10 days from "today" (should have been 120)
    dayClock(0, 1);
    const b = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 300, costPaise: 300 * 600, batch: { mode: "new", lot: "B7", expiry: { raw: addDays(asOf, 10), verified: true } } }));
    for (let i = 1; i < 45; i++) { dayClock(i, 2); ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: p.productId, qtyBase: 1 + (i % 2), alloc: [{ batchId: b.batchId!, qty: 1 + (i % 2) }] }] })); }
    await s.owner.sync(); await s.helper.sync();
    dayClock(45, 3);
    const live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine() }), liveH = new LiveSystemA({ shopId: "s", viewer: "helper", engine: createDefaultEngine() });
    const before = live.refresh(s.owner.book, asOf, clock.now), beforeA4 = live.analytics(s.owner.book, asOf, clock.now);
    const rep0 = before.pipeline.catalogue.reports[0], alerts0 = before.pipeline.catalogue.alerts.length;
    void alerts0;
    expect(rep0.estimated.atRiskQty).toBeGreaterThan(0);
    expect(alerts0).toBeGreaterThan(0);
    const act0 = beforeA4.analysis.products.find((x) => x.productId === p.productId)!.recommendation.actions.map((a) => a.code);
    expect(act0).toContain("REVIEW_EXPIRY_LOSS");
    // the helper phone, after sync, sees the same alert
    const hb = liveH.refresh(s.helper.book, asOf, clock.now); expect(hb.pipeline.catalogue.reports[0].estimated.atRiskQty).toBe(rep0.estimated.atRiskQty);

    // the HELPER reads the pack, finds the real date and corrects it (unverified); the owner then confirms it
    dayClock(45, 4);
    ok(await s.helper.cmd.correctDate({ opId: id(), productId: p.productId, batchId: b.batchId!, which: "expiry", date: { raw: addDays(asOf, 120) } }));
    await s.helper.sync(); await s.owner.sync();
    dayClock(45, 5);
    const fix = ok(await s.owner.cmd.correctDate({ opId: id(), productId: p.productId, batchId: b.batchId!, which: "expiry", date: { raw: addDays(asOf, 120), verified: true } }));
    expect(fix.needsVerification).toBe(false);
    await s.owner.sync(); await s.helper.sync();

    const t0 = performance.now();
    const after = live.refresh(s.owner.book, asOf, clock.now);
    const ms = performance.now() - t0;
    expect(after.pipeline.recomputed).toEqual([p.productId]);                 // only the corrected product was recomputed
    const rep1 = after.pipeline.catalogue.reports[0];
    expect(rep1.estimated.atRiskQty).toBeLessThan(rep0.estimated.atRiskQty);
    expect(rep1.estimated.atRiskQty).toBe(0);
    expect(before.pipeline.catalogue.alerts[0]).toMatchObject({ reasonCode: "EXPIRY_15D", severity: "warning", daysLeft: 10 });
    expect(after.pipeline.catalogue.alerts.map((x) => x.reasonCode)).toEqual(["EXPIRY_6M"]);   // 120 days left: only an information notice remains
    expect(after.pipeline.catalogue.alerts.every((x) => x.severity === "info")).toBe(true);
    // A2: the order plan changes because the stock is now usable for longer
    const plan0 = before.pipeline.catalogue.a2Plans!.find((x) => x.productId === p.productId)!, plan1 = after.pipeline.catalogue.a2Plans!.find((x) => x.productId === p.productId)!;
    expect(JSON.stringify(plan1)).not.toBe(JSON.stringify(plan0));
    expect(plan1.usableStock).toBeGreaterThanOrEqual(plan0.usableStock);
    // A4: deferred analytics is stale after the change, and its recommendation no longer asks for an expiry-loss review
    expect(live.isAnalyticsStale()).toBe(true);
    const a4 = live.analytics(s.owner.book, asOf, clock.now);
    expect(a4.analysis.products.find((x) => x.productId === p.productId)!.recommendation.actions.map((a) => a.code)).not.toContain("REVIEW_EXPIRY_LOSS");
    // the helper's phone converges to the same answer
    const ha = liveH.refresh(s.helper.book, asOf, clock.now); expect(ha.pipeline.catalogue.reports[0].estimated.atRiskQty).toBe(0);
    expect(ms).toBeLessThan(2000);
  });

  it("competing corrections stay side by side until the owner decides; no date is invented", async () => {
    const s = await makeShop(); dayClock(0);
    const p = ok(await s.owner.cmd.setupProduct({ draftId: id(), name: "Jam", baseUnit: "pc", unitLabel: "bottle", ratePaise: 9000, rateBase: 1, expiryTracked: true }));
    const b = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 20, batch: { mode: "new", expiry: { raw: "2025-06-30" } } }));
    await s.owner.sync(); await s.helper.sync();
    ok(await s.owner.cmd.correctDate({ opId: id(), productId: p.productId, batchId: b.batchId!, which: "expiry", date: { raw: "2025-07-31", verified: true } }));
    ok(await s.helper.cmd.correctDate({ opId: id(), productId: p.productId, batchId: b.batchId!, which: "expiry", date: { raw: "2025-05-31" } }));
    await s.owner.sync(); await s.helper.sync(); await s.owner.sync();
    const { projectBatches } = await import("@/core/shop/batches");
    for (const ph of [s.owner, s.helper]) {
      const bb = projectBatches(ph.book), v = bb.batches.get(b.batchId!)!;
      expect(v.expiry!.verification).toBe("conflict"); expect(v.expiry!.alternates!.length).toBe(2);
      expect(bb.conflicts.filter((c) => c.kind === "batch_date" && c.open)).toHaveLength(1);
    }
    // a helper acting after seeing the dispute only adds a proposal; the OWNER's later event closes it
    ok(await s.helper.cmd.correctDate({ opId: id(), productId: p.productId, batchId: b.batchId!, which: "expiry", date: { raw: "2025-05-31" } }));
    await s.helper.sync(); await s.owner.sync();
    expect(projectBatches(s.owner.book).conflicts.some((c) => c.kind === "batch_date" && c.open)).toBe(true);
    ok(await s.owner.cmd.correctDate({ opId: id(), productId: p.productId, batchId: b.batchId!, which: "expiry", date: { raw: "2025-05-31", verified: true } }));
    await s.owner.sync(); await s.helper.sync();
    for (const ph of [s.owner, s.helper]) { const bb = projectBatches(ph.book); expect(bb.conflicts.some((c) => c.kind === "batch_date" && c.open)).toBe(false); expect(bb.batches.get(b.batchId!)!.expiry!.earliest).toBe("2025-05-31"); expect(bb.batches.get(b.batchId!)!.expiry!.verification).toBe("verified"); }
  });
});
