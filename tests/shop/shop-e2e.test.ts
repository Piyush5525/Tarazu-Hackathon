import { describe, expect, it } from "vitest";
import { fingerprint, summarize } from "@/core/ledger/project";
import { checkDigit } from "@/core/shop/gtin";
import { barcodeIndex, projectBatches } from "@/core/shop/batches";
import { D, KURKURE, clock, makeShop, ok } from "./harness";

const JAN = "2026-01-31", AUG = "2026-08-31";

async function kurkureShop() {
  const s = await makeShop();
  // the owner scans the pack: the public list suggests it, the owner confirms name, price and unit
  const sc = await s.owner.cmd.scan({ text: KURKURE, format: "EAN-13" });
  expect(sc.lookup.status).toBe("public");
  const p = ok(await s.owner.cmd.setupProduct({ draftId: D(1), name: "Kurkure Masala Munch", baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, lowStockBase: 10, gtin14: KURKURE, origin: "catalogue", catalogueRef: "packsense-2026-12-03", expiryTracked: true }));
  const jan = ok(await s.owner.cmd.receive({ draftId: D(2), productId: p.productId, qtyBase: 30, costPaise: 30 * 1500, supplier: "Sharma Traders", batch: { mode: "new", lot: "K-JAN", expiry: { raw: JAN, verified: true } } }));
  const aug = ok(await s.owner.cmd.receive({ draftId: D(3), productId: p.productId, qtyBase: 50, costPaise: 50 * 1500, batch: { mode: "new", lot: "K-AUG", expiry: { raw: AUG, verified: true } } }));
  return { ...s, productId: p.productId, janBatch: jan.batchId!, augBatch: aug.batchId! };
}

describe("scenario 1: Kurkure January and August batches, four packets sold from January", () => {
  it("remaining 26 and 50, one bill, stock 76, FEFO suggested January", async () => {
    const s = await kurkureShop();
    const pre = s.owner.cmd.previewSale([{ productId: s.productId, qtyBase: 4 }]);
    if (!pre.ok) throw new Error("preview");
    expect(pre.lines[0].fefo.suggested).toEqual([{ batchId: s.janBatch, qty: 4, cutoff: JAN, dateKnown: true }]);
    const sale = ok(await s.owner.cmd.completeSale({ saleId: D(10), paid: "full", lines: [{ productId: s.productId, qtyBase: 4, alloc: pre.lines[0].fefo.suggested.map((x) => ({ batchId: x.batchId, qty: x.qty })) }] }));
    expect(sale.totalPaise).toBe(8000);
    const bb = projectBatches(s.owner.book);
    expect(bb.batches.get(s.janBatch)!.qtyRemainingRaw).toBe(26);
    expect(bb.batches.get(s.augBatch)!.qtyRemainingRaw).toBe(50);
    expect(s.owner.book.stock.get(s.productId)!.value).toBe(76);
    const m = summarize(s.owner.book);
    expect(m.saleCount).toBe(1); expect(m.salesPaise).toBe(8000);
    // after sync the helper phone sees the same thing
    await s.owner.sync(); await s.helper.sync();
    const hb = projectBatches(s.helper.book, { viewer: "helper" });
    expect(hb.batches.get(s.janBatch)!.qtyRemainingRaw).toBe(26);
    expect(fingerprint(s.owner.book)).toBe(fingerprint(s.helper.book));
  });
  it("a helper never receives the cost, and the batch record has none", async () => {
    const s = await kurkureShop(); await s.owner.sync(); await s.helper.sync();
    const owner = projectBatches(s.owner.book, { viewer: "owner" }).batches.get(s.janBatch)!, helper = projectBatches(s.helper.book, { viewer: "helper" }).batches.get(s.janBatch)!;
    expect(owner.costPaise).toBe(30 * 1500); expect(helper.costPaise).toBeNull();
    expect(JSON.stringify([...s.helper.core.events.values()])).not.toMatch(/"costPaise"/);
  });
});

describe("scenario 4: repeated frames and replayed confirmations apply once", () => {
  it("frames never post; the confirmed sale replayed twice is one sale; reversal-safe", async () => {
    const s = await kurkureShop();
    const before = s.owner.core.events.size;
    for (let i = 0; i < 50; i++) await s.owner.cmd.scan({ text: KURKURE, format: "EAN-13" }); // 50 camera frames of the same pack
    expect(s.owner.core.events.size).toBe(before);
    const line = { productId: s.productId, qtyBase: 1, alloc: [{ batchId: s.janBatch, qty: 1 }] };
    const a = ok(await s.owner.cmd.completeSale({ saleId: D(11), paid: "full", lines: [line] }));
    const b = ok(await s.owner.cmd.completeSale({ saleId: D(11), paid: "full", lines: [line] })); // double tap / replay
    expect(b.events[0].id).toBe(a.events[0].id);
    expect(s.owner.book.stock.get(s.productId)!.value).toBe(79);
    expect(summarize(s.owner.book).saleCount).toBe(1);
    // the same signed event delivered to the server twice, and replayed into both phones
    await s.owner.sync(); const ev = a.events[0];
    const dup = s.store.push(s.store.auth(s.owner.creds.token), [JSON.parse(JSON.stringify(ev))]);
    expect(dup.acks[0].status).toBe("duplicate");
    await s.helper.sync(); s.helper.core.ingest([ev]); s.helper.core.ingest([ev]);
    expect(s.helper.book.stock.get(s.productId)!.value).toBe(79);
    expect(summarize(s.helper.book).salesPaise).toBe(2000);
    expect(projectBatches(s.helper.book).batches.get(s.janBatch)!.qtyRemainingRaw).toBe(29);
  });
  it("a receipt retried with the same operation id adds stock once", async () => {
    const s = await kurkureShop(); const n = s.owner.book.stock.get(s.productId)!.value;
    ok(await s.owner.cmd.receive({ draftId: D(2), productId: s.productId, qtyBase: 30, batch: { mode: "existing", batchId: s.janBatch } }));
    expect(s.owner.book.stock.get(s.productId)!.value).toBe(n);
  });
});

describe("scenario 3: unknown barcode, verified manual product, restart with the network off", () => {
  it("is found locally after restart", async () => {
    const s = await makeShop(); s.owner.online = false;
    const body = "890600000001", code = body + checkDigit(body); // valid EAN-13, not in the catalogue
    const sc = await s.owner.cmd.scan({ text: code, format: "EAN-13" });
    expect(sc.lookup.status).toBe("unknown");
    const p = ok(await s.owner.cmd.setupProduct({ draftId: D(20), name: "Raju ki chikki", baseUnit: "pc", unitLabel: "piece", ratePaise: 1000, rateBase: 1, gtin14: code, origin: "manual" }));
    const restarted = s.owner.restart();
    const hit = await restarted.cmd.scan({ text: code, format: "EAN-13" });
    expect(hit.lookup).toMatchObject({ status: "shop", productId: p.productId, origin: "manual" });
    expect((await restarted.sync()).state).toBe("offline");
    expect(restarted.book.products.get(p.productId)!.name).toBe("Raju ki chikki");
  });
});

describe("shop-confirmed link beats the public list", () => {
  it("a shop alias is authoritative; a conflicting link is reported, never merged", async () => {
    const s = await kurkureShop();
    const idx = barcodeIndex(s.owner.book); expect(idx.byGtin.get("0" + KURKURE)!.productId).toBe(s.productId);
    const r = await s.owner.cmd.scan({ text: KURKURE, format: "EAN-13" });
    expect(r.lookup.status).toBe("shop");
    // two phones link the same barcode to different products while apart
    const other = ok(await s.owner.cmd.setupProduct({ draftId: D(30), name: "Other chips", baseUnit: "pc", unitLabel: "packet", ratePaise: 500, rateBase: 1 }));
    await s.owner.sync(); await s.helper.sync();
    s.helper.make({ k: "BARCODE_LINKED", gtin14: "0" + KURKURE, productId: s.productId, origin: "scan" });
    s.owner.make({ k: "BARCODE_LINKED", gtin14: "0" + KURKURE, productId: other.productId, origin: "manual" });
    await s.owner.sync(); await s.helper.sync(); await s.owner.sync();
    const lk = await s.owner.cmd.scan({ text: KURKURE, format: "EAN-13" });
    expect(lk.lookup.status).toBe("conflict");
    expect(barcodeIndex(s.owner.book).conflicts.find((c) => c.open)).toBeTruthy();
    expect(fingerprint(s.owner.book)).toBe(fingerprint(s.helper.book));
  });
});
void clock;
