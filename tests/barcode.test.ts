import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { describe, expect, it } from "vitest";
import { Store } from "../backend/src/store";
import { DeviceCore } from "@/core/ledger/device";
import { barcodesOf, cleanBarcode, findByBarcode } from "@/core/ledger/barcode";
import { describe as say } from "@/core/ledger/describe";
import { project } from "@/core/ledger/project";
import { allowed, parseEv } from "@/core/ledger/schema";
import { ident, maggi, twoPhones } from "./helpers";

const EAN = "8901058000290";
const tea = { ...maggi, productId: "prod-tea", name: "Tea", aliases: [] };

describe("barcodes", () => {
  it("one spelling per code; nonsense is refused", () => {
    expect(cleanBarcode(" 8901058 000290 ")).toBe(EAN);
    expect(cleanBarcode("012345678905")).toBe("0012345678905"); // UPC-A is an EAN-13 with a zero in front
    for (const bad of ["", "12", "<script>", "a".repeat(60)]) expect(cleanBarcode(bad)).toBeNull();
  });
  it("a linked code opens its item, can be moved, and can be taken off", () => {
    const { owner } = twoPhones(); owner.create({ k: "PRODUCT_SAVED", ...tea });
    const book = () => project(owner.events.values());
    expect(findByBarcode(book(), EAN)).toBeUndefined();
    owner.create({ k: "BARCODE_SET", productId: "prod-maggi", code: EAN });
    expect(findByBarcode(book(), EAN)).toBe("prod-maggi"); expect(barcodesOf(book(), "prod-maggi")).toEqual([EAN]);
    owner.create({ k: "BARCODE_SET", productId: "prod-tea", code: EAN });
    expect(findByBarcode(book(), EAN)).toBe("prod-tea"); expect(barcodesOf(book(), "prod-maggi")).toEqual([]);
    owner.create({ k: "BARCODE_SET", productId: "prod-maggi", code: EAN, off: true }); // not Maggi's code any more: nothing happens
    expect(findByBarcode(book(), EAN)).toBe("prod-tea");
    owner.create({ k: "BARCODE_SET", productId: "prod-tea", code: EAN, off: true });
    expect(findByBarcode(book(), EAN)).toBeUndefined();
  });
  it("two phones offline: a linked barcode never undoes a price change, and both phones agree on the item", () => {
    const { owner, helper, sync } = twoPhones();
    owner.create({ k: "PRODUCT_SAVED", ...maggi, ratePaise: 1400, isNew: undefined, openingBase: undefined });
    helper.create({ k: "BARCODE_SET", productId: "prod-maggi", code: EAN });
    owner.create({ k: "PRODUCT_SAVED", ...tea }); owner.create({ k: "BARCODE_SET", productId: "prod-tea", code: EAN });
    sync(owner, helper);
    const a = project(owner.events.values()), b = project(helper.events.values());
    expect(a.products.get("prod-maggi")!.ratePaise).toBe(1400);
    expect(findByBarcode(a, EAN)).toBeDefined(); expect(findByBarcode(a, EAN)).toBe(findByBarcode(b, EAN));
    expect(a.stock.get("prod-maggi")).toEqual(b.stock.get("prod-maggi")); expect(a.stock.get("prod-maggi")!.value).toBe(100);
  });
  it("the code column of an Excel sheet works until two items share it", () => {
    const d = new DeviceCore(ident("owner", "owner", "Meena"));
    d.create({ k: "PRODUCT_SAVED", ...maggi, sku: EAN }); expect(findByBarcode(project(d.events.values()), EAN)).toBe("prod-maggi");
    d.create({ k: "PRODUCT_SAVED", ...tea, sku: EAN }); expect(findByBarcode(project(d.events.values()), EAN)).toBeUndefined();
  });
  it("the server's checks: strict shape, and the owner's switch for editing items covers barcodes", () => {
    const h = new DeviceCore(ident("helper", "helper", "Raju"));
    const ev = h.create({ k: "BARCODE_SET", productId: "prod-maggi", code: EAN });
    expect(parseEv(ev).ok).toBe(true); expect(allowed("helper", ev)).toBeNull(); expect(allowed("helper", ev, ["edit_product"])).toMatch(/switched off/);
    expect(parseEv({ ...ev, data: { ...ev.data, code: "1 2 3 4" } }).ok).toBe(false);
    expect(parseEv({ ...ev, data: { ...ev.data, price: 5 } }).ok).toBe(false);
    for (const l of ["en", "hi", "bn"] as const) expect(say(ev, project([ev]), l, (s) => s).title).toContain("Raju");
  });
  it("the shop computer stores it and lists it with the item", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-bar-"));
    const store = new Store(path.join(dir, "t.sqlite"));
    try {
      const c = store.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" }), a = store.auth(c.token);
      const d = new DeviceCore({ deviceId: c.deviceId, deviceName: "Owner phone", actorId: c.memberId, actorName: "Meena", role: "owner" });
      const evs = [d.create({ k: "PRODUCT_SAVED", ...maggi }), d.create({ k: "BARCODE_SET", productId: "prod-maggi", code: EAN })];
      expect(store.push(a, evs).acks.map((x) => x.status)).toEqual(["accepted", "accepted"]);
      expect(store.inventory(a).products[0]).toMatchObject({ name: "Maggi", barcodes: [EAN], stockBase: 100 });
    } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
