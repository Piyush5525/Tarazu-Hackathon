import { describe, expect, it } from "vitest";
import { fingerprint, summarize } from "@/core/ledger/project";
import { projectBatches, toBatchRecord } from "@/core/shop/batches";
import { suggestAllocation } from "@/core/shop/fefo";
import { buildFacts } from "../../Tarazu_ML/System_A/A4_Product_Performance/src/facts";
import { D, KURKURE, makeShop, ok, type Phone } from "./harness";

let n = 0; const id = () => D(++n + 2000);
const mk = async (ph: Phone, name = "Snack") => ok(await ph.cmd.setupProduct({ draftId: id(), name, baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, expiryTracked: true }));

describe("migration from unbatched inventory (opening lots)", () => {
  it("claims existing stock as dated-unknown lots without moving a single total; original events are untouched; applying twice is harmless", async () => {
    const s = await makeShop();
    // an existing, unbatched shop: opening stock, sales, credit, payments
    s.owner.make({ k: "PRODUCT_SAVED", productId: "prod-maggi", name: "Maggi", aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 5, isNew: true, openingBase: 100 });
    s.owner.make({ k: "PRODUCT_SAVED", productId: "prod-oil0001", name: "Oil", aliases: [], baseUnit: "pc", unitLabel: "bottle", ratePaise: 15000, rateBase: 1, lowStockBase: 2, isNew: true, openingBase: 20 });
    s.owner.make({ k: "PRODUCT_SAVED", productId: "prod-empty01", name: "Empty", aliases: [], baseUnit: "pc", unitLabel: "x", ratePaise: 100, rateBase: 1, lowStockBase: 0, isNew: true, openingBase: 0 });
    s.owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
    ok(await s.owner.cmd.completeSale({ saleId: id(), paid: 500, customerId: "cust-ramesh", lines: [{ productId: "prod-maggi", qtyBase: 7 }] }));
    s.owner.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 20000 });
    await s.owner.sync(); await s.helper.sync();
    const book0 = s.owner.book, ids0 = new Set(book0.events.map((e) => e.id)), stock0 = [...book0.stock].map(([k, v]) => [k, v.value]), due0 = [...book0.due].map(([k, v]) => [k, v.value]), sum0 = summarize(book0);
    const before = projectBatches(book0); expect(before.batches.get("unbatched:prod-maggi")!.qtyRemainingRaw).toBe(93);                        // already visible as an explicit undated lot
    const plan = s.owner.cmd.planOpeningLots(); expect(plan.lots.map((l) => [l.productId, l.qtyBase])).toEqual([["prod-maggi", 93], ["prod-oil0001", 20]]); expect(plan.skipped).toContainEqual({ productId: "prod-empty01", reason: "no_stock" });
    const r = ok(await s.owner.cmd.applyOpeningLots()); expect(r.opened).toBe(2);
    const book1 = s.owner.book;
    expect([...book1.stock].map(([k, v]) => [k, v.value])).toEqual(stock0); expect([...book1.due].map(([k, v]) => [k, v.value])).toEqual(due0); expect(summarize(book1)).toEqual(sum0);
    for (const i of ids0) expect(book1.byId.has(i)).toBe(true);                                       // every original event is still there, unmodified
    expect(book1.events.length).toBe(book0.events.length + 2);
    const after = projectBatches(book1), lot = after.batches.get("open-prod-maggi")!;
    expect(lot).toMatchObject({ qtyRemainingRaw: 93, fromOpeningLot: true, noDate: true, unbatched: false }); expect(lot.expiry).toBeUndefined(); expect(after.batches.has("unbatched:prod-maggi")).toBe(false);
    expect(toBatchRecord(lot, "s", "owner").expiry).toBeUndefined();                                   // no date is invented
    // running it again, even replaying the same operation ids, changes nothing
    expect(await s.owner.cmd.applyOpeningLots()).toMatchObject({ ok: false, problem: "nothing_to_open" });
    s.owner.make({ k: "BATCH_OPEN", productId: "prod-maggi", batchId: "open-prod-maggi", qtyBase: 93, meta: { noDate: true } }, { opId: "opening_prod-maggi" });
    expect(s.owner.book.events.length).toBe(book0.events.length + 2);
    // the helper phone gets the same book after sync, and a helper cannot run it
    await s.owner.sync(); await s.helper.sync(); expect(fingerprint(s.helper.book)).toBe(fingerprint(s.owner.book)); expect(await s.helper.cmd.applyOpeningLots()).toMatchObject({ problem: "owner_only" });
    // the owner later learns the real date of the old stock: it becomes a normal dated, still-unverified-until-checked batch
    ok(await s.owner.cmd.correctDate({ opId: id(), productId: "prod-maggi", batchId: "open-prod-maggi", which: "expiry", date: { raw: "2025-09-30", source: "manual" } }));
    expect(projectBatches(s.owner.book).batches.get("open-prod-maggi")!.expiry).toMatchObject({ earliest: "2025-09-30", verification: "unverified", source: "manual" });
  });
  it("a product whose stock is in dispute is not migrated", async () => {
    const s = await makeShop(); const p = await mk(s.owner); ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 10 })); await s.owner.sync(); await s.helper.sync();
    s.owner.online = false; s.helper.online = false; ok(await s.owner.cmd.recountProduct({ countId: id(), productId: p.productId, countedBase: 9 })); ok(await s.helper.cmd.recountProduct({ countId: id(), productId: p.productId, countedBase: 7 }));
    s.owner.online = true; s.helper.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync();
    expect(s.owner.cmd.planOpeningLots().skipped).toContainEqual({ productId: p.productId, reason: "stock_disputed" });
  });
});

describe("dates: never invented, never silently repaired", () => {
  it("invalid dates are refused; month-only stays month-only; a new batch must say it has no date rather than leave it blank", async () => {
    const s = await makeShop(); const p = await mk(s.owner); const base = { draftId: id(), productId: p.productId, qtyBase: 5 };
    for (const raw of ["2025-02-30", "13/2025", "soon", "31/12/25", "1999-01-01", ""]) expect(await s.owner.cmd.receive({ ...base, draftId: id(), batch: { mode: "new", expiry: { raw } } }), raw).toMatchObject({ ok: false, problem: "invalid_date" });
    expect(await s.owner.cmd.receive({ ...base, draftId: id(), batch: { mode: "new" } })).toMatchObject({ ok: false, problem: "new_batch_needs_choice" });
    const m = ok(await s.owner.cmd.receive({ ...base, draftId: id(), batch: { mode: "new", expiry: { raw: "08/2026" } } }));
    const v = projectBatches(s.owner.book).batches.get(m.batchId!)!; expect(v.expiry).toMatchObject({ precision: "month", earliest: "2026-08-01", latest: "2026-08-31", verification: "unverified" }); expect(m.needsVerification).toEqual(["expiry"]);
    const nd = ok(await s.owner.cmd.receive({ ...base, draftId: id(), batch: { mode: "new", noDate: true } }));
    const u = projectBatches(s.owner.book).batches.get(nd.batchId!)!; expect(u.noDate).toBe(true); expect(u.expiry).toBeUndefined();
    expect(await s.owner.cmd.correctDate({ opId: id(), productId: p.productId, batchId: nd.batchId!, which: "expiry", date: { raw: "2025-02-30" } })).toMatchObject({ problem: "invalid_date" });
  });
  it("dates read from a GS1 code are kept with barcode provenance and flagged for checking; best-before and expiry stay distinct", async () => {
    const s = await makeShop(); const sc = await s.owner.cmd.scan({ text: "(01)08901491002905(10)LOT9(17)270131(15)261130", format: "DataMatrix", symbologyId: "]d2" });
    expect(sc.dates).toMatchObject({ expiry: { raw: "2027-01-31", source: "barcode", verified: false }, bestBefore: { raw: "2026-11-30", source: "barcode", verified: false } });
    const p = ok(await s.owner.cmd.setupProduct({ draftId: id(), name: "Kurkure", baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, gtin14: KURKURE, origin: "scan" }));
    const r = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 12, batch: { mode: "new", lot: sc.lot, expiry: sc.dates!.expiry && { raw: sc.dates!.expiry.raw, source: "barcode" }, bestBefore: sc.dates!.bestBefore && { raw: sc.dates!.bestBefore.raw, source: "barcode" } } }));
    expect(r.needsVerification).toEqual(["expiry", "best_before"]);
    const v = projectBatches(s.owner.book).batches.get(r.batchId!)!;
    expect(v.lot).toBe("LOT9"); expect(v.expiry).toMatchObject({ kind: "expiry", source: "barcode", verification: "unverified" }); expect(v.bestBefore).toMatchObject({ kind: "best_before", source: "barcode" });
  });
});

describe("selling: expired, held and reserved stock, and what FEFO suggests", () => {
  async function two() {
    const s = await makeShop(); const p = await mk(s.owner);
    const old = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 10, batch: { mode: "new", lot: "OLD", expiry: { raw: "2024-12-31", verified: true } } }));   // expired on 2025-01-10
    const soon = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 10, batch: { mode: "new", lot: "SOON", expiry: { raw: "2025-02-15", verified: true } } }));
    const late = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 10, batch: { mode: "new", lot: "LATE", expiry: { raw: "2025-12-31", verified: true } } }));
    const nodate = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 10, batch: { mode: "new", lot: "ND", noDate: true } }));
    return { ...s, pid: p.productId, old: old.batchId!, soon: soon.batchId!, late: late.batchId!, nodate: nodate.batchId! };
  }
  it("FEFO skips the expired batch, goes soonest-first, and puts undated stock last with a warning", async () => {
    const s = await two(), pre = s.owner.cmd.previewSale([{ productId: s.pid, qtyBase: 25 }]); if (!pre.ok) throw new Error();
    const f = pre.lines[0].fefo; expect(f.suggested.map((x) => [x.batchId, x.qty])).toEqual([[s.soon, 10], [s.late, 10], [s.nodate, 5]]); expect(f.excluded).toContainEqual({ batchId: s.old, qty: 10, reason: "EXPIRED" }); expect(f.warnings).toContain("SUGGESTION_INCLUDES_UNDATED_STOCK"); expect(f.uncovered).toBe(0);
    expect(suggestAllocation([...projectBatches(s.owner.book).batches.values()], 100, "2025-01-10").uncovered).toBe(100 - 30);
  });
  it("an expired batch cannot be sold unless the person overrides it AND gives a reason; the override is on the record", async () => {
    const s = await two(); const line = { productId: s.pid, qtyBase: 1, alloc: [{ batchId: s.old, qty: 1 }] };
    expect(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [line] })).toMatchObject({ ok: false, problem: "batch_not_sellable" });
    expect(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [line], overrideBatchIds: [s.old] })).toMatchObject({ ok: false, problem: "batch_not_sellable" });
    const r = ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [line], overrideBatchIds: [s.old], reason: "customer asked; checked pack, date misprinted" })); expect(r.events[0].reason).toMatch(/misprinted/);
  });
  it("held, damaged, written-off and reserved units are never suggested; allocation beyond what is available is refused", async () => {
    const s = await two(); ok(await s.owner.cmd.setBatchStatus({ opId: id(), productId: s.pid, batchId: s.soon, status: "quarantined" })); ok(await s.owner.cmd.reserve({ opId: id(), productId: s.pid, batchId: s.late, qty: 8 }));
    const pre = s.owner.cmd.previewSale([{ productId: s.pid, qtyBase: 5 }]); if (!pre.ok) throw new Error();
    expect(pre.lines[0].fefo.suggested.map((x) => [x.batchId, x.qty])).toEqual([[s.late, 2], [s.nodate, 3]]);
    expect(pre.lines[0].fefo.excluded.map((e) => e.reason).sort()).toEqual(["EXPIRED", "ON_HOLD", "RESERVED"]);
    expect(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.pid, qtyBase: 3, alloc: [{ batchId: s.late, qty: 3 }] }] })).toMatchObject({ problem: "batch_not_enough" });
    expect(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.pid, qtyBase: 1, alloc: [{ batchId: s.soon, qty: 1 }] }] })).toMatchObject({ problem: "batch_not_sellable" });
    expect(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.pid, qtyBase: 3 }] })).toMatchObject({ problem: "allocation_incomplete" });         // tracked stock must say which batch
    expect(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.pid, qtyBase: 3, alloc: [{ batchId: s.nodate, qty: 2 }] }], allowUnbatched: true })).toMatchObject({ problem: "batch_not_enough" });   // there is no unbatched stock to cover the 1 left over
    ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: s.pid, qtyBase: 3, alloc: [{ batchId: s.nodate, qty: 3 }] }] }));
  });
  it("write-offs and expired disposals reduce the batch and reach A4 as losses; damaged stays damaged", async () => {
    const s = await two();
    ok(await s.owner.cmd.writeOff({ opId: id(), productId: s.pid, batchId: s.old, qtyBase: 10, why: "expired", reason: "thrown away" }));
    ok(await s.owner.cmd.writeOff({ opId: id(), productId: s.pid, batchId: s.late, qtyBase: 2, why: "damaged" }));
    ok(await s.owner.cmd.writeOff({ opId: id(), productId: s.pid, batchId: s.soon, qtyBase: 1, why: "write_off" }));
    expect(await s.owner.cmd.writeOff({ opId: id(), productId: s.pid, batchId: s.soon, qtyBase: 99, why: "write_off" })).toMatchObject({ problem: "bad_qty" });
    const bb = projectBatches(s.owner.book); expect(bb.batches.get(s.old)!.qtyRemainingRaw).toBe(0); expect(bb.batches.get(s.late)!.qtyRemainingRaw).toBe(8); expect(toBatchRecord(bb.batches.get(s.old)!, "s", "owner").status).toBe("consumed");
    const f = buildFacts(s.owner.book, { shopId: "s", from: "2025-01-01", to: "2025-01-10", viewer: "owner" }), ps = f.products.get(s.pid)!, at = 9;
    expect(ps.expiryLoss[at]).toBe(10); expect(ps.damaged[at]).toBe(2); expect(ps.writeOff[at]).toBe(1); expect(s.owner.book.stock.get(s.pid)!.value).toBe(40 - 13);
  });
});

describe("returns and refunds keep the audit trail", () => {
  it("a partial return reverses the sale and re-records what stayed sold at the ORIGINAL price; batch quantity comes back; the money ties out", async () => {
    const s = await makeShop(); const p = await mk(s.owner); const r = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 20, batch: { mode: "new", expiry: { raw: "2026-06-30", verified: true } } }));
    s.owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 0 });
    const sale = ok(await s.owner.cmd.completeSale({ saleId: id(), paid: 3000, customerId: "cust-ramesh", lines: [{ productId: p.productId, qtyBase: 5, alloc: [{ batchId: r.batchId!, qty: 5 }] }] }));
    s.owner.make({ k: "PRODUCT_SAVED", ...s.owner.book.products.get(p.productId)!, ratePaise: 1500, isNew: false } as never);   // price changes tomorrow: history must not follow it
    const rf = ok(await s.owner.cmd.refundSale({ returnId: id(), saleEventId: sale.events[0].id, returns: [{ productId: p.productId, qtyBase: 2 }] }));
    expect(rf.refundPaise).toBe(0); expect(rf.dueChangePaise).toBe(-2000);                                       // paid 3000 of 5000; now owes 3000 of 3000: no cash back, 2000 less on the book
    const book = s.owner.book; expect(book.reversedBy.has(sale.events[0].id)).toBe(true);
    const kept = book.byId.get(rf.keptSaleId!)!.data as { totalPaise: number; paidPaise: number; lines: { ratePaise: number; qtyBase: number; alloc?: { qty: number }[] }[] };
    expect(kept).toMatchObject({ totalPaise: 3000, paidPaise: 3000 }); expect(kept.lines[0]).toMatchObject({ ratePaise: 1000, qtyBase: 3 }); expect(kept.lines[0].alloc![0].qty).toBe(3);
    expect(book.due.get("cust-ramesh")!.value).toBe(0); expect(book.stock.get(p.productId)!.value).toBe(17); expect(projectBatches(book).batches.get(r.batchId!)!.qtyRemainingRaw).toBe(17);
    expect(summarize(book).salesPaise).toBe(3000); expect(summarize(book).saleCount).toBe(1);
    expect(await s.owner.cmd.refundSale({ returnId: id(), saleEventId: sale.events[0].id, returns: [{ productId: p.productId, qtyBase: 1 }] })).toMatchObject({ problem: "sale_already_reversed" });
  });
  it("a full cash return refunds everything paid; returning more than was sold is refused; stock-only returns go to the chosen batch", async () => {
    const s = await makeShop(); const p = await mk(s.owner); const r = ok(await s.owner.cmd.receive({ draftId: id(), productId: p.productId, qtyBase: 10, batch: { mode: "new", noDate: true } }));
    const sale = ok(await s.owner.cmd.completeSale({ saleId: id(), paid: "full", lines: [{ productId: p.productId, qtyBase: 2, alloc: [{ batchId: r.batchId!, qty: 2 }] }] }));
    expect(await s.owner.cmd.refundSale({ returnId: id(), saleEventId: sale.events[0].id, returns: [{ productId: p.productId, qtyBase: 3 }] })).toMatchObject({ problem: "return_too_big" });
    const rf = ok(await s.owner.cmd.refundSale({ returnId: id(), saleEventId: sale.events[0].id, returns: [{ productId: p.productId, qtyBase: 2 }] })); expect(rf.refundPaise).toBe(2000); expect(rf.keptSaleId).toBeUndefined();
    expect(summarize(s.owner.book).saleCount).toBe(0); expect(projectBatches(s.owner.book).batches.get(r.batchId!)!.qtyRemainingRaw).toBe(10);
    ok(await s.owner.cmd.returnToStock({ returnId: id(), productId: p.productId, qtyBase: 1, batchId: r.batchId! })); expect(projectBatches(s.owner.book).batches.get(r.batchId!)!.qtyRemainingRaw).toBe(11);
  });
});

describe("product and barcode setup", () => {
  it("manual products need a valid barcode or none; the same barcode cannot name two products; unknown input is refused with a reason", async () => {
    const s = await makeShop();
    expect(await s.owner.cmd.setupProduct({ draftId: id(), name: "X", baseUnit: "pc", unitLabel: "p", ratePaise: 100, rateBase: 1, gtin14: "8901491002906" })).toMatchObject({ problem: "barcode_invalid" });
    expect(await s.owner.cmd.setupProduct({ draftId: id(), name: " ", baseUnit: "pc", unitLabel: "p", ratePaise: 100, rateBase: 1 })).toMatchObject({ problem: "name_needed" });
    expect(await s.owner.cmd.setupProduct({ draftId: id(), name: "X", baseUnit: "pc", unitLabel: "p", ratePaise: -1, rateBase: 1 })).toMatchObject({ problem: "bad_rate" });
    expect(await s.owner.cmd.setupProduct({ draftId: "x", name: "X", baseUnit: "pc", unitLabel: "p", ratePaise: 1, rateBase: 1 })).toMatchObject({ problem: "draft_needed" });
    ok(await s.owner.cmd.setupProduct({ draftId: id(), name: "A", baseUnit: "pc", unitLabel: "p", ratePaise: 100, rateBase: 1, gtin14: KURKURE }));
    expect(await s.owner.cmd.setupProduct({ draftId: id(), name: "B", baseUnit: "pc", unitLabel: "p", ratePaise: 100, rateBase: 1, gtin14: KURKURE })).toMatchObject({ problem: "barcode_taken" });
    expect((await s.owner.cmd.scan({ text: "2000000000008", format: "EAN-13" })).lookup.status).toBe("restricted");
    expect((await s.owner.cmd.scan({ text: "8901491002906", format: "EAN-13" })).lookup).toMatchObject({ status: "invalid", reason: "bad_check_digit" });
  });
  it("the catalogue suggestion is not trusted: no price, no stock, no expiry and no category is copied from it", async () => {
    const s = await makeShop(); const sc = await s.owner.cmd.scan({ text: KURKURE, format: "EAN-13" });
    expect(sc.lookup).toMatchObject({ status: "public", needsConfirmation: true });
    const suggestion = (sc.lookup as { suggestion: Record<string, string> }).suggestion; expect(Object.keys(suggestion)).not.toEqual(expect.arrayContaining(["price", "pricePaise", "mrp", "stock", "expiry"]));
    const p = ok(await s.owner.cmd.setupProduct({ draftId: id(), name: suggestion.name, baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, gtin14: KURKURE, origin: "catalogue", catalogueRef: "packsense-2026-12-03" }));
    const prod = s.owner.book.products.get(p.productId)!; expect(prod.category).toBeUndefined(); expect(prod.shelfLifeDays).toBeUndefined(); expect(prod.openingBase).toBe(0);
  });
});
