import { describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { insights } from "@/core/ledger/insights";
import { project } from "@/core/ledger/project";
import { ident, maggi, sale, sugar } from "./helpers";

const DAY = 86_400_000;
const NOW = new Date(2026, 5, 20, 15, 0, 0).getTime();
/** a shop with 20 days of history; clock is controlled by the test */
function shop() {
  let t = NOW - 20 * DAY;
  const d = new DeviceCore(ident("owner", "owner", "Meena"), () => t);
  d.create({ k: "PRODUCT_SAVED", ...maggi, openingBase: 100 });
  d.create({ k: "PRODUCT_SAVED", ...sugar, productId: "prod-sugar", openingBase: 20000 });
  d.create({ k: "PRODUCT_SAVED", ...maggi, productId: "prod-biscuit", name: "Biscuit", aliases: [], openingBase: 50 });
  d.create({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 50000 });
  d.create({ k: "CUSTOMER_SAVED", customerId: "cust-sita", name: "Sita", isNew: true, openingDuePaise: 90000 });
  return { d, at: (n: number) => { t = n; } };
}

describe("insights", () => {
  it("says not enough history for a brand-new shop and never invents a forecast", () => {
    const { d } = shop();
    const i = insights(project(d.events.values()), NOW);
    expect(i.enough).toBe(false); expect(i.runout).toEqual([]); expect(i.slow).toEqual([]);
  });

  it("ranks best sellers by money, finds slow items and run-out risk, all from integers", () => {
    const { d, at } = shop();
    at(NOW - 19 * DAY); d.create({ k: "STOCK_ADJUST", productId: "prod-maggi", deltaBase: -55, why: "damaged" }); // stock will be 5 after 40 are sold
    // Maggi: 4 a day for the last 10 days. Sugar: sold once, 18 days ago. Biscuit: never sold.
    for (let k = 10; k >= 1; k--) { at(NOW - k * DAY); d.create(sale("prod-maggi", 4, "all")); }
    at(NOW - 18 * DAY); d.create(sale("prod-sugar", 1000, "all", undefined, 4400, 1000));
    at(NOW - 2 * DAY); d.create({ k: "PAYMENT", customerId: "cust-sita", amountPaise: 10000 });
    const i = insights(project(d.events.values()), NOW);
    expect(i.enough).toBe(true);
    expect(i.top.map((t) => [t.productId, t.paise])).toEqual([["prod-maggi", 40000], ["prod-sugar", 4400]]);
    expect(i.slow.map((s) => s.productId)).toEqual(["prod-sugar", "prod-biscuit"]);
    expect(i.runout).toEqual([{ productId: "prod-maggi", stockBase: 5, daysLeft: 1, suggestBase: 35 }]);
    expect(i.chase.map((c) => [c.customerId, c.duePaise])).toEqual([["cust-sita", 80000], ["cust-ramesh", 50000]]);
    expect(i.chase[0].lastPaidAt).toBe(NOW - 2 * DAY);
    expect(i.week).toEqual({ paise: 24000, bills: 6, prevPaise: 16000 });
    expect(i.today).toEqual({ paise: 0, bills: 0 });
    expect(i.daily).toHaveLength(7);
  });

  it("ignores reversed sales", () => {
    const { d, at } = shop();
    for (let k = 6; k >= 1; k--) { at(NOW - k * DAY); d.create(sale("prod-maggi", 4, "all")); }
    at(NOW - 1 * DAY + 1000); const last = [...d.events.values()].filter((e) => e.data.k === "SALE").pop()!;
    d.create({ k: "REVERSAL", targetId: last.id });
    const i = insights(project(d.events.values()), NOW);
    expect(i.saleCount).toBe(5); expect(i.top[0].qtyBase).toBe(20);
  });
});
