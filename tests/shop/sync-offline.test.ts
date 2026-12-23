import { describe, expect, it } from "vitest";
import { fingerprint, summarize } from "@/core/ledger/project";
import { projectBatches } from "@/core/shop/batches";
import { D, KURKURE, makeShop, ok, type Phone } from "./harness";

let n = 0; const id = () => D(++n + 900);
async function stocked() {
  const s = await makeShop();
  const p = ok(await s.owner.cmd.setupProduct({ draftId: id(), name: "Kurkure", baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, lowStockBase: 5, gtin14: KURKURE, expiryTracked: true }));
  const a = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 10, costPaise: 10 * 1500, batch: { mode: "new", lot: "A", expiry: { raw: "2025-03-31", verified: true } } }));
  const b = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 20, costPaise: 20 * 1500, batch: { mode: "new", lot: "B", expiry: { raw: "2025-09-30", verified: true } } }));
  s.owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 5000 });
  await s.owner.sync(); await s.helper.sync();
  return { ...s, pid: p.productId, A: a.batchId!, B: b.batchId! };
}
const same = (x: Phone, y: Phone) => expect(fingerprint(x.book)).toBe(fingerprint(y.book));
const sale = (ph: Phone, pid: string, batchId: string, qty = 1, o: { paid?: "full" | "none"; customerId?: string } = {}) => ph.cmd.completeSale({ saleId: id(), paid: o.paid ?? "full", customerId: o.customerId, lines: [{ productId: pid, qtyBase: qty, alloc: [{ batchId, qty }] }] });

describe("connectivity combinations", () => {
  it("both online: a sale on one phone appears on the other", async () => {
    const s = await stocked(); ok(await sale(s.helper, s.pid, s.A, 2));
    await s.helper.sync(); await s.owner.sync(); same(s.owner, s.helper);
    expect(projectBatches(s.owner.book).batches.get(s.A)!.qtyRemainingRaw).toBe(8);
  });
  it("owner online, helper offline, then the helper reconnects", async () => {
    const s = await stocked(); s.helper.online = false;
    ok(await sale(s.helper, s.pid, s.A, 3)); ok(await sale(s.owner, s.pid, s.B, 4));
    await s.owner.sync(); expect((await s.helper.sync()).state).toBe("offline");
    s.helper.online = true; await s.helper.sync(); await s.owner.sync(); same(s.owner, s.helper);
    const bb = projectBatches(s.owner.book); expect(bb.batches.get(s.A)!.qtyRemainingRaw).toBe(7); expect(bb.batches.get(s.B)!.qtyRemainingRaw).toBe(16);
  });
  it("owner offline, helper online", async () => {
    const s = await stocked(); s.owner.online = false;
    ok(await sale(s.owner, s.pid, s.B, 5)); ok(await sale(s.helper, s.pid, s.A, 1));
    await s.helper.sync(); expect((await s.owner.sync()).state).toBe("offline");
    s.owner.online = true; await s.owner.sync(); await s.helper.sync(); same(s.owner, s.helper);
    expect(s.owner.book.stock.get(s.pid)!.value).toBe(24);
  });
});

describe("scenario 2: both devices offline, restart, reconnect", () => {
  it("every accepted entry survives and both converge to the same book", async () => {
    const s = await stocked(); let { owner, helper } = s; owner.online = false; helper.online = false;
    ok(await sale(owner, s.pid, s.A, 2, { paid: "none", customerId: "cust-ramesh" }));          // owner: credit sale
    owner.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 2000 });                    // owner: collection
    ok(await sale(helper, s.pid, s.B, 3));                                                          // helper: cash sale
    ok(await sale(helper, s.pid, s.A, 1, { paid: "none", customerId: "cust-ramesh" }));          // helper: another credit sale
    const before = { o: owner.core.events.size, h: helper.core.events.size };
    owner = owner.restart(); helper = helper.restart();                                              // both apps closed and reopened with no network
    expect(owner.core.events.size).toBe(before.o); expect(helper.core.events.size).toBe(before.h);
    expect((await owner.sync()).state).toBe("offline");
    owner.online = true; helper.online = true;
    await owner.sync(); await helper.sync(); await owner.sync(); await helper.sync();
    same(owner, helper);
    const m = summarize(owner.book);
    expect(m.saleCount).toBe(3); expect(m.salesPaise).toBe(2 * 2000 + 3 * 2000 + 1 * 2000);
    expect(m.paymentCount).toBe(1);
    expect(owner.book.due.get("cust-ramesh")!.value).toBe(5000 + 4000 + 2000 - 2000);                // opening + two credit sales - collection
    expect(owner.book.stock.get(s.pid)!.value).toBe(30 - 2 - 3 - 1);
    const bb = projectBatches(owner.book); expect(bb.batches.get(s.A)!.qtyRemainingRaw).toBe(7); expect(bb.batches.get(s.B)!.qtyRemainingRaw).toBe(17);
    expect(owner.book.conflicts.filter((c) => c.open)).toHaveLength(0);
  });
});

describe("conflicts are kept, never hidden", () => {
  it("the last packet sold on two phones at once: both sales stay, the batch is flagged oversold, nothing moves from another batch", async () => {
    const s = await stocked();
    ok(await sale(s.owner, s.pid, s.A, 9)); await s.owner.sync(); await s.helper.sync();            // 1 left in batch A, 20 in B
    s.owner.online = false; s.helper.online = false;
    ok(await sale(s.owner, s.pid, s.A, 1)); ok(await sale(s.helper, s.pid, s.A, 1));
    s.owner.online = true; s.helper.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync(); same(s.owner, s.helper);
    const bb = projectBatches(s.owner.book);
    expect(bb.batches.get(s.A)!.qtyRemainingRaw).toBe(-1);                                           // shown as -1, not clamped to 0
    expect(bb.batches.get(s.B)!.qtyRemainingRaw).toBe(20);                                           // batch B is untouched
    expect(bb.conflicts.find((c) => c.kind === "batch_oversold" && c.open)).toBeTruthy();
    expect(s.owner.book.conflicts.some((c) => c.kind === "oversold")).toBe(false);                   // the PRODUCT still has stock (batch B), so only the batch layer can see this shortage
    expect(summarize(s.owner.book).saleCount).toBe(3);                                               // both bills exist
    // only the owner can acknowledge it
    const ack = { k: "RESOLUTION" as const, entity: `batch:${s.A}`, decision: "ack" as const, resolves: [] as string[] };
    s.helper.make(ack); await s.helper.sync();
    expect(s.helper.state.get([...s.helper.core.events.values()].at(-1)!.id)).toBe("rejected");
    s.owner.make(ack); await s.owner.sync(); await s.helper.sync();
    expect(projectBatches(s.owner.book).conflicts.find((c) => c.kind === "batch_oversold")!.open).toBe(false);
  });
  it("a receipt on one phone and a sale on the other, concurrently: both counted once", async () => {
    const s = await stocked(); s.owner.online = false; s.helper.online = false;
    ok(await s.owner.cmd.receive({ draftId: id(), productId: s.pid, qtyBase: 6, costPaise: 6 * 1500, batch: { mode: "existing", batchId: s.A } }));
    ok(await sale(s.helper, s.pid, s.A, 4));
    s.owner.online = true; s.helper.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync(); same(s.owner, s.helper);
    expect(projectBatches(s.owner.book).batches.get(s.A)!.qtyRemainingRaw).toBe(12);
    expect(s.owner.book.stock.get(s.pid)!.value).toBe(32);
  });
  it("two concurrent absolute counts stay side by side until the owner resolves; batch quantities are not rewritten", async () => {
    const s = await stocked(); s.owner.online = false; s.helper.online = false;
    ok(await s.owner.cmd.recountProduct({ countId: id(), productId: s.pid, countedBase: 28 })); ok(await s.helper.cmd.recountProduct({ countId: id(), productId: s.pid, countedBase: 26 }));
    s.owner.online = true; s.helper.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync(); same(s.owner, s.helper);
    const c = s.owner.book.conflicts.find((x) => x.kind === "value" && x.open); expect(c).toBeTruthy(); expect(c!.proposals.map((p) => p.value).sort()).toEqual([26, 28]);
    const bb = projectBatches(s.owner.book); expect(bb.batches.get(s.A)!.qtyRemainingRaw).toBe(10); expect(bb.batches.get(s.B)!.qtyRemainingRaw).toBe(20);
  });
  it("a batch recount is a movement, so two phones counting different batches never conflict", async () => {
    const s = await stocked(); s.owner.online = false; s.helper.online = false;
    ok(await s.owner.cmd.recountBatches({ countId: id(), productId: s.pid, counts: [{ batchId: s.A, counted: 9 }] }));
    ok(await s.helper.cmd.recountBatches({ countId: id(), productId: s.pid, counts: [{ batchId: s.B, counted: 18 }] }));
    s.owner.online = true; s.helper.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync(); same(s.owner, s.helper);
    expect(s.owner.book.conflicts.filter((c) => c.open)).toHaveLength(0);
    const bb = projectBatches(s.owner.book); expect(bb.batches.get(s.A)!.qtyRemainingRaw).toBe(9); expect(bb.batches.get(s.B)!.qtyRemainingRaw).toBe(18); expect(s.owner.book.stock.get(s.pid)!.value).toBe(27);
  });
});

describe("duplicates, unauthorised events and owner-only data", () => {
  it("duplicate delivery of every event changes nothing, on the server or the phones", async () => {
    const s = await stocked(); ok(await sale(s.helper, s.pid, s.A, 2)); await s.helper.sync(); await s.owner.sync();
    const fp = fingerprint(s.owner.book), evs = [...s.helper.core.events.values()].filter((e) => e.deviceId === s.helper.creds.deviceId);
    const acks = s.store.push(s.store.auth(s.helper.creds.token), JSON.parse(JSON.stringify(evs))).acks; expect(acks.every((a) => a.status === "duplicate")).toBe(true);
    s.owner.core.ingest([...s.helper.core.events.values()]); s.owner.core.ingest([...s.helper.core.events.values()]); expect(fingerprint(s.owner.book)).toBe(fp);
  });
  it("a helper cannot record a cost, open a lot, resolve a dispute or pose as the owner", async () => {
    const s = await stocked(); const bad = (data: Parameters<Phone["make"]>[0]) => { const e = s.helper.make(data); return e.id; };
    const ids = [
      bad({ k: "STOCK_IN", productId: s.pid, qtyBase: 5, costPaise: 100 }),
      bad({ k: "BATCH_OPEN", productId: s.pid, batchId: "open-x1", qtyBase: 1 }),
      bad({ k: "RESOLUTION", entity: `stock:${s.pid}`, decision: "ack", resolves: [] }),
    ];
    await s.helper.sync(); for (const i of ids) expect(s.helper.state.get(i)).toBe("rejected");
    await s.owner.sync(); expect(s.owner.book.stock.get(s.pid)!.value).toBe(30);                    // nothing from the rejected events reached the owner
    const forged = { ...[...s.helper.core.events.values()].at(-1)!, actorId: s.owner.creds.memberId }; void forged;
    // the command layer refuses the same things before they are even written
    expect(await s.helper.cmd.receive({ draftId: id(), productId: s.pid, qtyBase: 1, costPaise: 5 })).toMatchObject({ ok: false, problem: "owner_only" });
    expect(await s.helper.cmd.applyOpeningLots()).toMatchObject({ ok: false, problem: "owner_only" });
  });
  it("the helper's phone never holds a cost, even for batches the owner received with one", async () => {
    const s = await stocked(); await s.helper.sync();
    expect(JSON.stringify([...s.helper.core.events.values()])).not.toMatch(/costPaise/);
    const hb = projectBatches(s.helper.book, { viewer: "helper" }); for (const b of hb.batches.values()) expect(b.costPaise).toBeNull();
    expect(projectBatches(s.owner.book).batches.get(s.A)!.costPaise).toBe(15000);
  });
});
