// FICTIONAL, isolated shop for the B3.4 speech-to-command evaluation. Built in memory through the real commands (tests/shop/harness). It touches no database, file or network.
// Every value below is invented for this evaluation and is NOT real shop data. Nothing was added, aliased or tuned to make any evaluation case succeed: product and
// customer names are only what a shopkeeper would type; no spelling variants ("britania", "maggie", …) and no Hinglish aliases were registered.
import { D, clock, makeShop, ok } from "../../tests/shop/harness";

export const FIXTURE_DOC = {
  clock: "2025-01-10T06:30:00Z (fixed)",
  products: [
    { name: "Britannia Biscuit", unit: "packet (piece)", pricePaise: 1000, stockBase: 50, aliases: ["britannia biscuit"] },
    { name: "Maggi", unit: "packet (piece)", pricePaise: 1400, stockBase: 100, aliases: ["maggi"] },
  ],
  customers: [{ id: "cust-raju", name: "Raju", openingDuePaise: 0, aliases: [] }],
  roles: "owner phone and helper phone, both in memory; the gateway runs as the OWNER (the more permissive role)",
  notes: "Prices and stock are invented. No sales, payments or receipts exist before the run.",
};
export async function b34Shop() {
  clock.now = Date.UTC(2025, 0, 10, 6, 30);
  const s = await makeShop(), o = s.owner, names: Record<string, string> = {};
  const mk = async (i: number, name: string, rate: number, stock: number) => { const r = ok(await o.cmd.setupProduct({ draftId: D(i), name, aliases: [name.toLowerCase()], baseUnit: "pc", unitLabel: "packet", ratePaise: rate, rateBase: 1 })); names[r.productId] = name; ok(await o.cmd.receive({ draftId: D(30 + i), productId: r.productId, qtyBase: stock })); };
  await mk(1, "Britannia Biscuit", 1000, 50); await mk(2, "Maggi", 1400, 100);
  o.make({ k: "CUSTOMER_SAVED", customerId: "cust-raju", name: "Raju", isNew: true, openingDuePaise: 0 } as never); names["cust-raju"] = "Raju";
  await o.sync(); await s.helper.sync();
  return { ...s, names };
}
