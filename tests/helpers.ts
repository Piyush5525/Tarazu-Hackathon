import { DeviceCore, type Ident } from "@/core/ledger/device";
import type { Ev, EventData, ProductData } from "@/core/ledger/types";
import { lineTotal } from "@/core/ledger/money";

export const ident = (deviceId: string, role: "owner" | "helper", name: string): Ident => ({ deviceId, deviceName: deviceId, actorId: "u-" + deviceId, actorName: name, role });
export const maggi: ProductData = { productId: "prod-maggi", name: "Maggi", aliases: ["maggi", "मैगी"], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 10, isNew: true, openingBase: 100 };
export const sugar: ProductData = { productId: "prod-sugar", name: "Sugar", aliases: ["cheeni", "चीनी"], baseUnit: "g", unitLabel: "g", ratePaise: 4400, rateBase: 1000, lowStockBase: 5000, isNew: true, openingBase: 20000 };

export const sale = (productId: string, qtyBase: number, paid: number | "all", customerId?: string, rate = 1000, rateBase = 1): EventData => {
  const linePaise = lineTotal(qtyBase, rate, rateBase);
  return { k: "SALE", customerId, lines: [{ productId, qtyBase, ratePaise: rate, rateBase, linePaise }], totalPaise: linePaise, paidPaise: paid === "all" ? linePaise : paid };
};

/** Two phones, one shop, with the brief's starting book already synced to both. Ordering across devices is by explicit sync() calls. */
export function twoPhones() {
  const owner = new DeviceCore(ident("owner", "owner", "Meena"), () => 1_000);
  const helper = new DeviceCore(ident("helper", "helper", "Raju"), () => 2_000);
  owner.create({ k: "PRODUCT_SAVED", ...maggi });
  owner.create({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  const sync = (a: DeviceCore, b: DeviceCore) => { const x = [...a.events.values()], y = [...b.events.values()]; b.ingest(x); a.ingest(y); };
  sync(owner, helper);
  return { owner, helper, sync };
}
export type { Ev };
