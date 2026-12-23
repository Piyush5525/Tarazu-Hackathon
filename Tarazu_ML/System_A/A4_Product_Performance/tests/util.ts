import { DeviceCore } from "../../../../shared/core/ledger/device";
import { lineTotal } from "../../../../shared/core/ledger/money";
import type { Ev, EventData, ProductData } from "../../../../shared/core/ledger/types";
import { addDays, toUtc } from "../../A2_Inventory_Optimization/src/calendar";
import { buildFacts, type FactOptions } from "../src/facts";

export const TZ = 330;
export const atLocal = (date: string, hour = 12) => toUtc(date) + hour * 3_600_000 - TZ * 60_000;
export { addDays };

/** A small shop whose clock the test controls. Every method takes the local date and hour the thing happened. */
export class Shop {
  core: DeviceCore;
  private n = 0;
  constructor(role: "owner" | "helper" = "owner", readonly shopId = "shop-1") { this.core = new DeviceCore({ deviceId: "d1", deviceName: "d1", actorId: "u1", actorName: "Meena", role }, () => 0); }
  private add(data: EventData, date: string, hour: number, opId?: string): Ev { return this.core.create(data, { at: atLocal(date, hour) + this.n++, opId }); }
  product(id: string, date: string, o: Partial<ProductData> & { opening?: number } = {}, hour = 8) {
    const { opening, ...rest } = o;
    return this.add({ k: "PRODUCT_SAVED", productId: id, name: id, aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000, rateBase: 1, lowStockBase: 0, isNew: true, openingBase: opening ?? 0, ...rest }, date, hour);
  }
  customer(id: string, date: string, openingDue = 0) { return this.add({ k: "CUSTOMER_SAVED", customerId: id, name: id, isNew: true, openingDuePaise: openingDue }, date, 8); }
  sale(date: string, lines: { id: string; qty: number; rate?: number; rateBase?: number }[], o: { hour?: number; paid?: number | "all"; cust?: string; opId?: string } = {}) {
    const ls = lines.map((l) => { const rate = l.rate ?? 1000, rb = l.rateBase ?? 1; return { productId: l.id, qtyBase: l.qty, ratePaise: rate, rateBase: rb, linePaise: lineTotal(l.qty, rate, rb) }; });
    const total = ls.reduce((a, l) => a + l.linePaise, 0), paid = o.paid === undefined || o.paid === "all" ? total : o.paid;
    return this.add({ k: "SALE", customerId: o.cust, lines: ls, totalPaise: total, paidPaise: paid }, date, o.hour ?? 12, o.opId);
  }
  stockIn(id: string, date: string, qty: number, cost?: number, hour = 9) { return this.add({ k: "STOCK_IN", productId: id, qtyBase: qty, costPaise: cost }, date, hour); }
  adjust(id: string, date: string, delta: number, why: "return" | "damaged" | "other", hour = 15) { return this.add({ k: "STOCK_ADJUST", productId: id, deltaBase: delta, why }, date, hour); }
  count(id: string, date: string, counted: number, hour = 18) { return this.add({ k: "STOCK_COUNT", productId: id, countedBase: counted }, date, hour); }
  pay(cust: string, date: string, amount: number, hour = 17) { return this.add({ k: "PAYMENT", customerId: cust, amountPaise: amount }, date, hour); }
  reverse(target: Ev, date: string, hour = 19) { return this.add({ k: "REVERSAL", targetId: target.id }, date, hour); }
  get book() { return this.core.book; }
  facts(from: string, to: string, o: Partial<FactOptions> = {}) { return buildFacts(this.book, { shopId: this.shopId, from, to, viewer: this.core.ident.role, ...o }); }
}

/** a shop with `days` days of steady daily sales of `perDay` for product `id`, shop active every day */
export function steady(shop: Shop, id: string, start: string, days: number, perDay: (i: number) => number, restockEvery = 0, restockQty = 0) {
  for (let i = 0; i < days; i++) {
    const d = addDays(start, i), q = perDay(i);
    if (restockEvery && i > 0 && i % restockEvery === 0) shop.stockIn(id, d, restockQty, undefined, 7);
    if (q > 0) shop.sale(d, [{ id, qty: q }]);
  }
}

/** a deterministic mini-catalogue over [start, start+days): velocities in units/day, always restocked unless told otherwise */
export function catalogue(shop: Shop, start: string, days: number, spec: { id: string; per: (i: number) => number; open?: number; from?: number; restock?: boolean; category?: string }[]) {
  for (const sp of spec) shop.product(sp.id, addDays(start, sp.from ?? 0), { opening: sp.open ?? 5000 });
  for (let i = 0; i < days; i++) for (const sp of spec) {
    if (i < (sp.from ?? 0)) continue;
    const q = sp.per(i); if (q > 0) shop.sale(addDays(start, i), [{ id: sp.id, qty: q }], { hour: 11 + (spec.indexOf(sp) % 5) });
  }
}
export const cat = (m: Record<string, string>) => (p: { productId: string }) => m[p.productId] ?? "Groceries";
