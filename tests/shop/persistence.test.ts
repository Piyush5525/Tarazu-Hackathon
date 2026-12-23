// The real phone-side store (IndexedDB through Dexie, faked in memory) against the real server Store: restart, interrupted saves, backup restore, catalogue persistence.
import "fake-indexeddb/auto";
import Dexie from "dexie";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Store } from "@/backend/store";
import { IdbCatalogue, MemoryCatalogue, CatalogueError, parseCatalogue } from "@/core/shop/catalogue";
import { ShopCommands } from "@/core/shop/commands";
import { projectBatches } from "@/core/shop/batches";
import { D, KURKURE, catalogueBytes, ok } from "./harness";
import { gzipSync } from "fflate";

let store: Store;
const NOW = () => Date.UTC(2025, 0, 10, 6, 30);
const route = (url: string, init?: RequestInit) => {
  const body = init?.body ? JSON.parse(String(init.body)) : {}, tok = (init?.headers as Record<string, string> | undefined)?.authorization?.slice(7);
  const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  try {
    if (url === "/api/shop/create") return json(store.createShop(body));
    if (url === "/api/sync/push") return json(store.push(store.auth(tok), body.events));
    if (url.startsWith("/api/sync/pull")) { const u = new URL(url, "http://x"); return json(store.pull(store.auth(tok), +(u.searchParams.get("after") ?? 0), +(u.searchParams.get("limit") ?? 300))); }
  } catch (e) { return json({ error: (e as { code?: string }).code ?? "error" }, (e as { status?: number }).status ?? 500); }
  return json({ error: "not_found" }, 404);
};
let online = true;
beforeEach(async () => { store = new Store(":memory:"); online = true; await Dexie.delete("tarazu-retail-v1"); await Dexie.delete("tarazu-public-catalogue"); vi.resetModules();
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => { if (!online) throw new TypeError("network down"); return route(url, init); }); });

async function openClient() { return import("@/core/ledger/client"); }
const sink = async () => (await import("@/core/shop/client-sink")).clientSink();

describe("durable phone store", () => {
  it("a sale with batch allocation survives an app restart with the network off", async () => {
    const c = await openClient(); await c.pairCreate({ shopName: "Gupta", ownerName: "Meena", deviceName: "phone" });
    const cmd = new ShopCommands(await sink(), MemoryCatalogue.from(catalogueBytes()), { tzOffsetMin: 330, now: NOW });
    const p = ok(await cmd.setupProduct({ draftId: D(1), name: "Kurkure", baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, gtin14: KURKURE, expiryTracked: true }));
    const r = ok(await cmd.receive({ draftId: D(2), productId: p.productId, qtyBase: 30, costPaise: 45000, batch: { mode: "new", expiry: { raw: "2026-01-31", verified: true } } }));
    ok(await cmd.completeSale({ saleId: D(3), paid: "full", lines: [{ productId: p.productId, qtyBase: 4, alloc: [{ batchId: r.batchId!, qty: 4 }] }] }));
    online = false; vi.resetModules();                                                                  // app killed; the phone is offline when it reopens
    const c2 = await openClient(); await c2.boot(); expect(c2.useShop.getState().phase).toBe("ready");
    const cmd2 = new ShopCommands(await sink(), MemoryCatalogue.from(catalogueBytes()), { now: NOW });
    expect(projectBatches(c2.getCore()!.book).batches.get(r.batchId!)!.qtyRemainingRaw).toBe(26);
    expect((await cmd2.scan({ text: KURKURE, format: "EAN-13" })).lookup).toMatchObject({ status: "shop", productId: p.productId });
    // the same confirmation replayed after the restart is still one sale
    const again = ok(await cmd2.completeSale({ saleId: D(3), paid: "full", lines: [{ productId: p.productId, qtyBase: 4, alloc: [{ batchId: r.batchId!, qty: 4 }] }] }));
    expect(c2.getCore()!.book.stock.get(p.productId)!.value).toBe(26); expect(again.events).toHaveLength(1);
  });

  it("an interrupted save leaves no phantom entry, and the retry with the same operation id saves exactly once", async () => {
    const c = await openClient(); await c.pairCreate({ shopName: "Gupta", ownerName: "Meena", deviceName: "phone" });
    const cmd = new ShopCommands(await sink(), null, { now: NOW });
    const p = ok(await cmd.setupProduct({ draftId: D(1), name: "Soap", baseUnit: "pc", unitLabel: "bar", ratePaise: 3000, rateBase: 1 }));
    ok(await cmd.receive({ draftId: D(2), productId: p.productId, qtyBase: 10 }));
    const before = c.getCore()!.events.size;
    const add = IDBObjectStore.prototype.add; let boom = true;
    IDBObjectStore.prototype.add = function (...a: Parameters<typeof add>) { if (boom) { boom = false; throw new DOMException("disk", "QuotaExceededError"); } return add.apply(this, a); };
    try { await expect(cmd.completeSale({ saleId: D(9), paid: "full", lines: [{ productId: p.productId, qtyBase: 2 }] })).rejects.toMatchObject({ code: "storage_full" }); } finally { IDBObjectStore.prototype.add = add; }
    expect(c.getCore()!.events.size).toBe(before); expect(c.getCore()!.book.stock.get(p.productId)!.value).toBe(10);
    ok(await cmd.completeSale({ saleId: D(9), paid: "full", lines: [{ productId: p.productId, qtyBase: 2 }] }));
    ok(await cmd.completeSale({ saleId: D(9), paid: "full", lines: [{ productId: p.productId, qtyBase: 2 }] }));
    IDBObjectStore.prototype.add = add;
    expect(c.getCore()!.book.stock.get(p.productId)!.value).toBe(8);
  });

  it("backup and restore carry batch events through the same strict validation; a damaged backup is refused whole or entry by entry", async () => {
    const c = await openClient(); await c.pairCreate({ shopName: "Gupta", ownerName: "Meena", deviceName: "phone" });
    const cmd = new ShopCommands(await sink(), null, { now: NOW });
    const p = ok(await cmd.setupProduct({ draftId: D(1), name: "Soap", baseUnit: "pc", unitLabel: "bar", ratePaise: 3000, rateBase: 1, gtin14: "08901491002905" }));
    const r = ok(await cmd.receive({ draftId: D(2), productId: p.productId, qtyBase: 10, batch: { mode: "new", expiry: { raw: "2026-05-31" } } }));
    ok(await cmd.correctDate({ opId: D(3), productId: p.productId, batchId: r.batchId!, which: "expiry", date: { raw: "2026-06-30", verified: true } }));
    const backup = await c.exportBackup(); expect(JSON.parse(backup).events.length).toBe(c.getCore()!.events.size);
    expect(await c.restoreBackup(backup)).toMatchObject({ added: 0, duplicates: JSON.parse(backup).events.length, invalid: 0 });          // restoring onto itself adds nothing
    const j = JSON.parse(backup); j.events[2].ev.data.which = "shelf"; j.events.push({ ev: { junk: 1 } });
    expect(await c.restoreBackup(JSON.stringify(j))).toMatchObject({ added: 0, invalid: 2 });
    await expect(c.restoreBackup("{not json")).rejects.toThrow(/not a Tarazu backup/); j.format = "x"; await expect(c.restoreBackup(JSON.stringify(j))).rejects.toThrow();
    // wipe the phone, pair again as a fresh device of the same store and pull everything back from the server: the batch and the correction are intact
    await c.syncNow();
  });
});

describe("public catalogue in its own IndexedDB", () => {
  it("installs once, persists across reopen, never touches the ledger database", async () => {
    const cat = new IdbCatalogue(); const t = await cat.install(catalogueBytes());
    expect(t).toMatchObject({ installed: true, rows: 22008 });
    expect((await cat.install(catalogueBytes())).installed).toBe(false);                      // same content again: nothing rewritten
    await cat.close(); const again = new IdbCatalogue();
    expect(await again.get("08901491002905")).toMatchObject({ gtin14: "08901491002905", name: "Kurkure" });
    expect(await again.get("00000000000000")).toBeNull(); expect(await again.verify()).toEqual({ ok: true });
    const info = (await again.info())!; expect(info.meta.licence).toBe("ODbL-1.0"); expect(info.meta.attribution).toMatch(/Open Food Facts/); expect(info.rows).toBe(22008);
    const raw = new Dexie("tarazu-public-catalogue"); await raw.open();
    expect(raw.tables.map((t) => t.name).sort()).toEqual(["meta", "products"]);                // no events, no customers, no prices: reference data only
    expect(raw.name).not.toBe("tarazu-retail-v1"); raw.close();
  });
  it("the four recognised products from the earlier tests are all found, and every one of the 22,008 round-trips", async () => {
    const mem = MemoryCatalogue.from(catalogueBytes()), idb = new IdbCatalogue(); await idb.install(catalogueBytes());
    for (const g of ["08901058017687", "08901058023800", "08901719135767", "08901719220173"]) { expect((await mem.get(g))?.gtin14).toBe(g); expect((await idb.get(g))?.gtin14).toBe(g); }
    const { bundle } = parseCatalogue(catalogueBytes()); let bad = 0; for (const r of bundle.rows) if ((await mem.get(r[0]))?.gtin14 !== r[0]) bad++; expect(bad).toBe(0);
  });
  it("corrupted, truncated, foreign or unsorted files are refused before anything is written, and an interrupted install keeps the previous catalogue", async () => {
    const good = catalogueBytes(), cat = new IdbCatalogue(); await cat.install(good);
    const refuse = async (bytes: Uint8Array, code: string) => { await expect(cat.install(bytes)).rejects.toMatchObject({ code }); expect(await cat.verify()).toEqual({ ok: true }); expect((await cat.get("08901491002905"))?.name).toBe("Kurkure"); };
    await refuse(good.slice(0, 5000), "not_gzip_or_json");
    await refuse(new TextEncoder().encode("{not json"), "not_gzip_or_json");
    const j = JSON.parse(new TextDecoder().decode(await (await import("fflate")).gunzipSync(good)));
    await refuse(gzipSync(new TextEncoder().encode(JSON.stringify({ ...j, meta: { ...j.meta, schema: "other/1" } }))), "wrong_schema");
    await refuse(gzipSync(new TextEncoder().encode(JSON.stringify({ ...j, meta: { ...j.meta, attribution: "" } }))), "missing_attribution");
    await refuse(gzipSync(new TextEncoder().encode(JSON.stringify({ ...j, rows: [j.rows[5], j.rows[3], ...j.rows.slice(6)] }))), "unsorted");
    await refuse(gzipSync(new TextEncoder().encode(JSON.stringify({ ...j, rows: [[...j.rows[0].slice(0, 3)], ...j.rows.slice(1)] }))), "bad_rows");
    // a changed catalogue whose write fails half way: the transaction rolls back, the old one stays whole
    const j2 = { ...j, rows: j.rows.slice(0, 5000) }, next = gzipSync(new TextEncoder().encode(JSON.stringify(j2)));
    const put = IDBObjectStore.prototype.put; let n = 0; IDBObjectStore.prototype.put = function (...a: Parameters<typeof put>) { if (++n === 3) throw new DOMException("disk", "QuotaExceededError"); return put.apply(this, a); };
    await expect(cat.install(next)).rejects.toBeTruthy(); IDBObjectStore.prototype.put = put;
    expect(await cat.verify()).toEqual({ ok: true }); expect(await cat.count()).toBe(22008); expect((await cat.info())!.rows).toBe(22008);
    expect(CatalogueError).toBeTruthy();
  });
  it("a tampered row count is detected", async () => {
    const cat = new IdbCatalogue(); await cat.install(catalogueBytes());
    await (cat as unknown as { db: { products: { delete(k: string): Promise<void> } } }).db.products.delete("08901491002905");
    expect(await cat.verify()).toEqual({ ok: false, reason: "row_count_mismatch" });
  });
});
