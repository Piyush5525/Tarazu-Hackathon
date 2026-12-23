import { describe, expect, it } from "vitest";
import { createDefaultEngine } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/calendar";
import { LiveSystemA } from "../../Tarazu_ML/System_A/live/live";
import { createLiveHandler, type FromWorker } from "../../Tarazu_ML/System_A/live/worker";
import { D, clock, makeShop, ok } from "./harness";

const T0 = Date.UTC(2024, 9, 1, 6, 30);
const dayClock = (i: number, hour = 0) => { clock.now = T0 + i * 86_400_000 + hour * 3_600_000; };
let n = 0; const id = () => D(++n + 3000);
async function shopWith(count: number, days: number) {
  const s = await makeShop(); dayClock(0); const ids: string[] = [], batch: string[] = [];
  for (let k = 0; k < count; k++) {
    const p = ok(await s.owner.cmd.setupProduct({ draftId: id(), name: "Item " + k, baseUnit: "pc", unitLabel: "pc", ratePaise: 1000 + k, rateBase: 1, category: "Groceries", expiryTracked: true }));
    const r = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 600, costPaise: 600 * 700, batch: { mode: "new", expiry: { raw: addDays("2024-10-01", 200 + k), verified: true } } }));
    ids.push(p.productId); batch.push(r.batchId!);
  }
  for (let i = 0; i < days; i++) { dayClock(i, 2); for (let k = 0; k < count; k++) ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: ids[k], qtyBase: 1 + ((i + k) % 3), alloc: [{ batchId: batch[k], qty: 1 + ((i + k) % 3) }] }] })); }
  return { ...s, ids, batch };
}
const asOf = (d: number) => addDays("2024-10-01", d);

describe("incremental live recalculation", () => {
  it("one accepted sale recomputes one product, and the result equals a full recomputation from scratch", async () => {
    const s = await shopWith(12, 40); dayClock(40, 3);
    const live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine() });
    const first = live.refresh(s.owner.book, asOf(40)); expect(first.pipeline.recomputed).toHaveLength(12);
    expect(live.refresh(s.owner.book, asOf(40)).pipeline.recomputed).toEqual([]);                                  // nothing changed: nothing recomputed
    const builds0 = live.stats.productInputsBuilt, f0 = live.stats.factBuilds;
    ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.ids[3], qtyBase: 2, alloc: [{ batchId: s.batch[3], qty: 2 }] }] }));
    const one = live.refresh(s.owner.book, asOf(40)); expect(one.changed).toEqual([s.ids[3]]); expect(one.pipeline.recomputed).toEqual([s.ids[3]]); expect(one.pipeline.reused).toHaveLength(11);
    expect(live.stats.productInputsBuilt - builds0).toBe(1); expect(live.stats.factBuilds - f0).toBe(1);
    const fresh = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine(undefined, { cache: false }) }).refresh(s.owner.book, asOf(40));
    expect(JSON.stringify(one.pipeline.catalogue)).toBe(JSON.stringify(fresh.pipeline.catalogue));
    // each kind of ledger change touches exactly its own product: receipt, return, count, date correction, batch status
    const touched = async (label: string, run: () => Promise<unknown>, who: string) => { await run(); const r = live.refresh(s.owner.book, asOf(40)); expect(r.changed, label).toEqual([who]); expect(r.pipeline.recomputed, label).toEqual([who]); };
    await touched("receipt", async () => ok(await s.owner.cmd.receive({ draftId: id(), productId: s.ids[4], qtyBase: 20, batch: { mode: "existing", batchId: s.batch[4] } })), s.ids[4]);
    await touched("return", async () => ok(await s.owner.cmd.returnToStock({ returnId: id(), productId: s.ids[5], qtyBase: 1, batchId: s.batch[5] })), s.ids[5]);
    await touched("count", async () => ok(await s.owner.cmd.recountProduct({ countId: id(), productId: s.ids[6], countedBase: 100 })), s.ids[6]);
    // a recount below what the batches add up to is flagged, not "fixed" by silently taking units from some batch
    const bq = live.refresh(s.owner.book, asOf(40)).products.get(s.ids[6])!.quality.map((q) => q.code); expect(bq).toContain("BATCHES_EXCEED_STOCK");
    await touched("date", async () => ok(await s.owner.cmd.correctDate({ opId: id(), productId: s.ids[7], batchId: s.batch[7], which: "expiry", date: { raw: addDays("2024-11-20", 0), verified: true } })), s.ids[7]);
    await touched("status", async () => ok(await s.owner.cmd.setBatchStatus({ opId: id(), productId: s.ids[8], batchId: s.batch[8], status: "quarantined" })), s.ids[8]);
    // money-only events change no product
    s.owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-x0000001", name: "X", isNew: true }); s.owner.make({ k: "PAYMENT", customerId: "cust-x0000001", amountPaise: 100 });
    const money = live.refresh(s.owner.book, asOf(40)); expect(money.changed).toEqual([]); expect(money.pipeline.recomputed).toEqual([]);
    // an event that arrives by sync from the other phone is treated the same way
    await s.owner.sync(); await s.helper.sync(); ok(await s.helper.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.ids[9], qtyBase: 1, alloc: [{ batchId: s.batch[9], qty: 1 }] }] })); await s.helper.sync(); await s.owner.sync();
    expect(live.refresh(s.owner.book, asOf(40)).changed).toEqual([s.ids[9]]);
  });
  it("a new day recomputes everything; a permission change drops the owner's results and a helper never gets costs", async () => {
    const s = await shopWith(5, 35); await s.owner.sync(); await s.helper.sync();
    const live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine() }); live.refresh(s.owner.book, asOf(35));
    expect(live.refresh(s.owner.book, asOf(36)).pipeline.recomputed).toHaveLength(5);
    const ownerJson = JSON.stringify(live.analytics(s.owner.book, asOf(36)).analysis); expect(ownerJson).toMatch(/"cogsPaise":\d+/);
    live.setViewer("helper"); const hr = live.refresh(s.helper.book, asOf(36)); expect(hr.viewer).toBe("helper"); expect(hr.pipeline.recomputed).toHaveLength(5);
    const hj = JSON.stringify([hr.pipeline.catalogue, live.analytics(s.helper.book, asOf(36)).analysis]);
    expect(hj).not.toMatch(/"cogsPaise":\d/); expect(hj).not.toMatch(/"grossProfitPaise":\d/); expect(hj).not.toContain("420000");              // 600 x 700 paise, the batch cost
    expect(hr.pipeline.catalogue.a2Plans!.every((p) => p.estimatedCostPaise === null)).toBe(true);
  });
  it("analytics is deferred and coalesced: ten sales schedule one rebuild, and it runs only when the host has time", async () => {
    const s = await shopWith(4, 35); const queue: (() => void)[] = []; const seen: number[] = [];
    const live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine(), defer: (f) => queue.push(f), onAnalytics: (a) => seen.push(a.products.length) });
    live.refresh(s.owner.book, asOf(35)); expect(queue).toHaveLength(1); expect(live.stats.analyticsRuns).toBe(0);
    for (let i = 0; i < 10; i++) { ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.ids[0], qtyBase: 1, alloc: [{ batchId: s.batch[0], qty: 1 }] }] })); live.refresh(s.owner.book, asOf(35)); }
    expect(queue).toHaveLength(1);                                                                              // still one pending request
    expect(live.isAnalyticsStale()).toBe(true); queue.shift()!(); expect(live.stats.analyticsRuns).toBe(1); expect(seen).toEqual([4]); expect(live.isAnalyticsStale()).toBe(false);
    live.analytics(s.owner.book, asOf(35)); expect(live.stats.analyticsRuns).toBe(1); expect(live.stats.analyticsServedFromCache).toBe(1);
  });
  it("honest data-quality notes: thin history, no category, no lead time, no batch data, disputed stock", async () => {
    const s = await makeShop(); dayClock(0);
    const a = ok(await s.owner.cmd.setupProduct({ draftId: id(), name: "Newcomer", baseUnit: "pc", unitLabel: "pc", ratePaise: 100, rateBase: 1 }));
    ok(await s.owner.cmd.receive({ draftId: id(), productId: a.productId, qtyBase: 10 }));
    const live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine() }), r = live.refresh(s.owner.book, asOf(3));
    expect(r.products.get(a.productId)!.quality.map((q) => q.code).sort()).toEqual(["COST_UNKNOWN", "INSUFFICIENT_HISTORY", "LEAD_TIME_ASSUMED", "NO_BATCH_DATA", "NO_FORECAST_CATEGORY"].sort());
  });
});

describe("background worker protocol", () => {
  it("init, events, refresh and analytics messages produce the same answers as the direct call", async () => {
    const s = await shopWith(6, 35), out: FromWorker[] = [], h = createLiveHandler((m) => out.push(m), () => createDefaultEngine());
    h({ type: "init", shopId: "s", viewer: "owner", events: [...s.owner.core.events.values()] }); expect(out.at(-1)).toMatchObject({ type: "ready" });
    h({ type: "refresh", asOf: asOf(35) }); const r1 = out.at(-1) as Extract<FromWorker, { type: "refreshed" }>; expect(r1.recomputed).toHaveLength(6);
    ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.ids[1], qtyBase: 1, alloc: [{ batchId: s.batch[1], qty: 1 }] }] }));
    h({ type: "events", events: [...s.owner.core.events.values()] }); h({ type: "refresh", asOf: asOf(35) }); const r2 = out.at(-1) as Extract<FromWorker, { type: "refreshed" }>; expect(r2.recomputed).toEqual([s.ids[1]]); expect(r2.stale).toBe(true);
    h({ type: "analytics", asOf: asOf(35) }); const a = out.at(-1) as Extract<FromWorker, { type: "analytics" }>; expect(a.cached).toBe(false); expect(a.analysis.products).toHaveLength(6);
    h({ type: "analytics", asOf: asOf(35) }); expect((out.at(-1) as Extract<FromWorker, { type: "analytics" }>).cached).toBe(true);
    const direct = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine() }); direct.refresh(s.owner.book, asOf(35)); expect(JSON.stringify(a.analysis)).toBe(JSON.stringify(direct.analytics(s.owner.book, asOf(35)).analysis));
    h({ type: "viewer", viewer: "helper" }); h({ type: "refresh", asOf: asOf(35) }); expect((out.at(-1) as Extract<FromWorker, { type: "refreshed" }>).recomputed).toHaveLength(6);
    const bad = createLiveHandler((m) => out.push(m), () => createDefaultEngine()); bad({ type: "refresh", asOf: asOf(1) }); expect(out.at(-1)).toMatchObject({ type: "error" });
  });
});
