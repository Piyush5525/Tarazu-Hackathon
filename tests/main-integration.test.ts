// The joins added when System A/B/C were brought onto the redesigned main: the worker's "insights" message (what the Report page and
// Tara read), barcode lookup across both link kinds, and the payment-mode shapes the manual sale and payment sheets write.
import { describe, expect, it } from "vitest";
import { createDefaultEngine } from "../Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";
import { createLiveHandler, type FromWorker } from "../Tarazu_ML/System_A/live/worker";
import { DeviceCore } from "@/core/ledger/device";
import { findByBarcode } from "@/core/ledger/barcode";
import { DataSchema } from "@/core/ledger/schema";
import { paymentSummary } from "@/core/shop/payments";
import type { Ev, EventData } from "@/core/ledger/types";
import { maggi, sale } from "./helpers";

const T0 = Date.UTC(2025, 0, 1, 6, 30);
function ownerBook(days: number) {
  let now = T0;
  const core = new DeviceCore({ deviceId: "dev-owner", deviceName: "Owner phone", actorId: "m-owner", actorName: "Meena", role: "owner" }, () => now);
  core.create({ k: "PRODUCT_SAVED", ...maggi, costPaise: 800, openingBase: 260 });
  for (let i = 0; i < days; i++) { now = T0 + i * 86_400_000; core.create({ ...sale("prod-maggi", 6 + (i % 3), "all"), pay: { method: "cash" } } as EventData); }
  return { core, now };
}

describe("System A worker: insights message", () => {
  it("answers with plain data the page can render: reorder rows, expiry rows and data quality; a helper never gets cost", () => {
    const { core, now } = ownerBook(30), out: FromWorker[] = [];
    const h = createLiveHandler((m) => out.push(m), () => createDefaultEngine(), () => 0);
    h({ type: "init", shopId: "shop-1", viewer: "owner", tzOffsetMin: 330, events: [...core.events.values()] });
    h({ type: "insights", id: 1, viewer: "owner", asOf: "2025-01-30", nowTs: now });
    h({ type: "insights", id: 2, viewer: "helper", asOf: "2025-01-30", nowTs: now });
    const [own, help] = out.filter((m): m is Extract<FromWorker, { type: "insights" }> => m.type === "insights");
    expect(out.find((m) => m.type === "error")).toBeUndefined();
    expect(own.id).toBe(1); expect(help.id).toBe(2);
    expect(Array.isArray(own.reorder) && Array.isArray(own.expiry)).toBe(true);
    expect(own.quality.some((q) => q.productId === "prod-maggi")).toBe(true);
    // 260 opening, about 210 sold in 30 days: about a week of stock left, so Maggi must be suggested (a disputed or negative stock would rightly give no plan)
    const row = own.reorder.find((r) => r.productId === "prod-maggi");
    expect(row && row.recommendedQty > 0).toBe(true);
    for (const r of help.reorder) expect(r.estimatedCostPaise).toBeNull();
    expect(() => structuredClone(own)).not.toThrow(); // crosses the worker boundary
  });
  it("is refused before init instead of answering with empty (unavailable is not zero)", () => {
    const out: FromWorker[] = [];
    createLiveHandler((m) => out.push(m), () => createDefaultEngine())({ type: "insights", id: 9, viewer: "owner", asOf: "2025-01-30" });
    expect(out).toEqual([{ type: "error", message: "init first" }]);
  });
});

describe("barcode lookup across BARCODE_SET and BARCODE_LINKED", () => {
  const core = () => { const c = new DeviceCore({ deviceId: "dev-o", deviceName: "O", actorId: "m-o", actorName: "Meena", role: "owner" }); c.create({ k: "PRODUCT_SAVED", ...maggi }); c.create({ k: "PRODUCT_SAVED", ...maggi, productId: "prod-other", name: "Other" }); return c; };
  it("a System C link opens the item; an explicit BARCODE_SET wins; an unlinked code opens nothing", () => {
    const c = core();
    c.create({ k: "BARCODE_LINKED", gtin14: "08901058000290", productId: "prod-maggi", symbology: "EAN_13", origin: "manual" } as EventData);
    expect(findByBarcode(c.book, "8901058000290")).toBe("prod-maggi");
    c.create({ k: "BARCODE_SET", code: "8901058000290", productId: "prod-other" } as EventData);
    expect(findByBarcode(c.book, "8901058000290")).toBe("prod-other");
    expect(findByBarcode(c.book, "8901491002905")).toBeUndefined();
  });
  it("two phones linking one code to different items is an open conflict: nothing is guessed", () => {
    const a = core(), b = new DeviceCore({ deviceId: "dev-h", deviceName: "H", actorId: "m-h", actorName: "Raju", role: "helper" });
    b.ingest([...a.events.values()]);
    const x = a.create({ k: "BARCODE_LINKED", gtin14: "08901058000290", productId: "prod-maggi", symbology: "EAN_13", origin: "manual" } as EventData);
    const y = b.create({ k: "BARCODE_LINKED", gtin14: "08901058000290", productId: "prod-other", symbology: "EAN_13", origin: "manual" } as EventData);
    a.ingest([y as Ev]); void x;
    expect(findByBarcode(a.book, "8901058000290")).toBeUndefined();
  });
});

describe("payment modes written by the manual sheets", () => {

  const okData = (d: EventData) => DataSchema.safeParse(d).success;
  const s = sale("prod-maggi", 2, "all") as Extract<EventData, { k: "SALE" }>;
  it("cash and UPI (attested) sales are valid; UPI without who confirmed it is not", () => {
    expect(okData({ ...s, pay: { method: "cash" } })).toBe(true);
    expect(okData({ ...s, pay: { method: "upi", source: "shopkeeper_attested" } })).toBe(true);
    expect(okData({ ...s, pay: { method: "upi" } })).toBe(false);
  });
  it("udhaar means nothing paid and needs a customer; a repayment is never udhaar", () => {
    expect(okData({ ...s, paidPaise: 0, customerId: "cust-ramesh", pay: { method: "udhaar" } })).toBe(true);
    expect(okData({ ...s, paidPaise: 0, pay: { method: "udhaar" } })).toBe(false);
    expect(okData({ ...s, pay: { method: "udhaar" } })).toBe(false);
    expect(okData({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 500, pay: { method: "udhaar" } } as EventData)).toBe(false);
    expect(okData({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 500, pay: { method: "upi", source: "shopkeeper_attested" } })).toBe(true);
  });
  it("the Report page's money-by-mode never guesses an old unlabelled entry into cash or UPI", () => {
    const c = new DeviceCore({ deviceId: "d1", deviceName: "O", actorId: "m", actorName: "M", role: "owner" }, () => T0);
    c.create({ k: "PRODUCT_SAVED", ...maggi });
    c.create({ ...s, pay: { method: "cash" } });
    c.create({ ...s, pay: { method: "upi", source: "shopkeeper_attested" } });
    c.create(s); // written before modes existed
    const m = paymentSummary(c.book);
    expect([m.cashPaise, m.upiPaise, m.unlabelledPaidPaise]).toEqual([2000, 2000, 2000]);
  });
});
