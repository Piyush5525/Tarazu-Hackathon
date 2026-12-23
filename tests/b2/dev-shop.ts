// Development fixture for B1.2: an isolated in-memory shop built through the REAL commands. Names, products and sentences here are authored for development
// and are independent of the consumed V4.1 holdout. Substitutions: customers and products are fictional; receipts get ledger ids (DEV-1.. map to them).
import { TaraGateway, type GatewayEnv } from "@/ai/tara/b2/gateway";
import { DraftStore } from "@/ai/tara/b2/session";
import { D, clock, makeShop, ok, type Phone } from "../shop/harness";

export async function devShop() {
  clock.now = Date.UTC(2025, 0, 10, 6, 30);
  const s = await makeShop(), o = s.owner, ids: Record<string, string> = {};
  const mk = async (i: number, name: string, al: string[], unit: "g" | "pc", label: string) => { const r = ok(await o.cmd.setupProduct({ draftId: D(i), name, aliases: al, baseUnit: unit, unitLabel: label, ratePaise: unit === "pc" ? 1400 : 5000, rateBase: unit === "pc" ? 1 : 1000 })); ids[name] = r.productId; ok(await o.cmd.receive({ draftId: D(30 + i), productId: r.productId, qtyBase: unit === "pc" ? 100 : 100_000 })); };
  await mk(1, "Rice", ["rice", "chawal", "चावल"], "g", "kg"); await mk(2, "Sugar", ["sugar", "cheeni", "चीनी"], "g", "kg"); await mk(3, "Maggi", ["maggi", "मैगी"], "pc", "packet"); await mk(4, "Handwash", ["handwash", "हैंडवॉश"], "pc", "bottle");
  const cust: Record<string, string> = { Meera: "cust-meera", Aarav: "cust-aarav", Ram: "cust-ram", Rama: "cust-rama", "Rahul Sharma": "cust-rs", "Rahul Verma": "cust-rv", Dev: "cust-dev", Devi: "cust-devi" };
  for (const [n, id] of Object.entries(cust)) o.make({ k: "CUSTOMER_SAVED", customerId: id, name: n, isNew: true, openingDuePaise: n === "Meera" || n === "Aarav" ? 50_000 : 0 } as never);
  let a = 0; const alias = async (cid: string, al: string) => ok(await o.cmd.setCustomerAlias({ opId: D(70 + a++), customerId: cid, alias: al }));
  await alias("cust-meera", "मीरा"); await alias("cust-meera", "meera ji"); await alias("cust-aarav", "आरव"); await alias("cust-ram", "राम"); await alias("cust-rama", "रामा"); await alias("cust-dev", "देव"); await alias("cust-devi", "देव"); // देव is a deliberate collision
  const sale = async (i: number, product: string, qty: number, pay: "cash" | "upi", cid?: string) => (ok(await o.cmd.completeSale({ saleId: D(60 + i), customerId: cid, paid: "full", lines: [{ productId: ids[product], qtyBase: qty }], pay: pay === "cash" ? { method: "cash" } : { method: "upi", source: "shopkeeper_attested" }, allowUnbatched: true } as never)) as unknown as { events: { id: string }[] }).events[0].id;
  const receiptRefs = { "DEV-1": await sale(1, "Maggi", 2, "cash"), "DEV-2": await sale(2, "Handwash", 1, "upi") };
  await o.sync(); await s.helper.sync();
  return { ...s, ids, cust, receiptRefs };
}
export type Dev = Awaited<ReturnType<typeof devShop>>;
export const gateway = (s: Dev, ph: Phone = s.owner, extra: Partial<GatewayEnv> = {}) => new TaraGateway({ sink: ph.sink, shopId: s.shopId, deviceId: ph.creds.deviceId, actorId: ph.creds.memberId, now: () => clock.now, tzOffsetMin: 330, receiptRefs: s.receiptRefs, ...extra });
export const withDraft = (s: Dev, ph: Phone = s.owner) => { const drafts = new DraftStore(); drafts.put({ shopId: s.shopId, deviceId: ph.creds.deviceId, actorId: ph.creds.memberId }, clock.now, { intent: "CREATE_SALE" }, "quantity", "pending"); return drafts; };
export const count = (p: Phone) => p.book.events.length;
