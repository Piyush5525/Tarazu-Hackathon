// B3.4.4 development fixture: a FICTIONAL general store, built in memory through the real commands. Every name, price and quantity is invented.
// It was authored independently of the consumed B3.4 pilot sentences (different products, customers and wording). Owner aliases below are the
// kind a shopkeeper registers (a local name, a Devanagari spelling); no spelling-error variants are registered to make any case pass.
import { TaraGateway, type GatewayEnv } from "@/ai/tara/b2/gateway";
import { D, clock, makeShop, ok, type Phone } from "../shop/harness";

export const PRODUCTS = [
  { key: "parleg", name: "Parle-G", nameHi: "पारले जी", aliases: ["parle g", "parleg"], unit: "pc" as const, label: "packet", rate: 1000, stock: 200 },
  { key: "monaco", name: "Parle Monaco", aliases: ["monaco"], unit: "pc" as const, label: "packet", rate: 2000, stock: 80 },
  { key: "salt", name: "Tata Salt", nameHi: "टाटा नमक", aliases: ["tata namak", "namak", "नमक"], unit: "pc" as const, label: "packet", rate: 2800, stock: 120 },
  { key: "atta5", name: "Aashirvaad Atta 5kg", aliases: [], unit: "pc" as const, label: "bag", rate: 29000, stock: 30 },
  { key: "atta10", name: "Aashirvaad Atta 10kg", aliases: [], unit: "pc" as const, label: "bag", rate: 56000, stock: 20 },
  { key: "butter100", name: "Amul Butter 100g", aliases: [], unit: "pc" as const, label: "packet", rate: 5800, stock: 40 },
  { key: "butter500", name: "Amul Butter 500g", aliases: [], unit: "pc" as const, label: "packet", rate: 27500, stock: 15 },
  { key: "sugar", name: "Sugar", nameHi: "चीनी", aliases: ["cheeni", "shakkar"], unit: "g" as const, label: "kg", rate: 4600, stock: 200_000 },
  { key: "rice", name: "Rice", nameHi: "चावल", aliases: ["chawal"], unit: "g" as const, label: "kg", rate: 6000, stock: 300_000 },
  { key: "lux", name: "Lux Soap", aliases: ["lux", "saabun"], unit: "pc" as const, label: "piece", rate: 3500, stock: 60 },
];
export const CUSTOMERS = [
  { key: "sunita", id: "cust-sunita", name: "Sunita Devi", due: 35_000, aliases: ["sunita didi", "सुनीता देवी"] },
  { key: "sunil", id: "cust-sunil", name: "Sunil Kumar", due: 0, aliases: [] },
  { key: "mohanlal", id: "cust-mohanlal", name: "Mohan Lal", due: 60_000, aliases: [] },
  { key: "mohansingh", id: "cust-mohansingh", name: "Mohan Singh", due: 0, aliases: [] },
  { key: "ramesh", id: "cust-ramesh", name: "Ramesh", due: 150_000, aliases: [] },
  { key: "rakesh", id: "cust-rakesh", name: "Rakesh", due: 0, aliases: [] },
];
export async function retailShop() {
  clock.now = Date.UTC(2025, 2, 3, 6, 30);
  const s = await makeShop(), o = s.owner, ids: Record<string, string> = {}, names: Record<string, string> = {};
  let i = 1;
  for (const p of PRODUCTS) { const r = ok(await o.cmd.setupProduct({ draftId: D(i), name: p.name, nameHi: p.nameHi, aliases: p.aliases, baseUnit: p.unit, unitLabel: p.label, ratePaise: p.rate, rateBase: p.unit === "pc" ? 1 : 1000 } as never)); ids[p.key] = r.productId; names[r.productId] = p.name; ok(await o.cmd.receive({ draftId: D(40 + i), productId: r.productId, qtyBase: p.stock })); i++; }
  for (const c of CUSTOMERS) { o.make({ k: "CUSTOMER_SAVED", customerId: c.id, name: c.name, isNew: true, openingDuePaise: c.due } as never); names[c.id] = c.name; }
  let a = 0; for (const c of CUSTOMERS) for (const al of c.aliases) ok(await o.cmd.setCustomerAlias({ opId: D(90 + a++), customerId: c.id, alias: al }));
  await o.sync(); await s.helper.sync();
  return { ...s, ids, names };
}
export type Retail = Awaited<ReturnType<typeof retailShop>>;
export const rgateway = (s: Retail, ph: Phone = s.owner, extra: Partial<GatewayEnv> = {}) => new TaraGateway({ sink: ph.sink, shopId: s.shopId, deviceId: ph.creds.deviceId, actorId: ph.creds.memberId, now: () => clock.now, tzOffsetMin: 330, ...extra });
export const rcount = (s: Retail) => s.owner.book.events.length + s.helper.book.events.length;
export { clock };
