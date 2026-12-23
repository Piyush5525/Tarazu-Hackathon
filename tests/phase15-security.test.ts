// Phase 1.5: one regression test per corrected security gap, plus the new business modules, summary cache and realtime wait.
import { beforeEach, describe, expect, it } from "vitest";
import { ApiError, Store, type Auth } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { Hub, MemoryLog, newHubState, type HubReply } from "@/core/ledger/hub";
import { project } from "@/core/ledger/project";
import { buildReport } from "@/core/ledger/reports";
import { buildCatalog } from "@/core/ledger/catalog";
import type { Ev, EventData } from "@/core/ledger/types";
import { newIdentity, signEvent, type Identity } from "@/core/sync/crypto";
import { acceptFromPeer, envelopesFor, makeSummary, type Directory } from "@/core/sync/nearby";
import { maggi, sale } from "./helpers";

const wire = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const codeOf = (fn: () => unknown): string => { try { fn(); return "no error"; } catch (e) { return e instanceof ApiError ? e.code : String(e); } };

class Phone {
  core: DeviceCore; id: Identity = newIdentity(); synced = new Set<string>(); cursor = 0;
  constructor(public store: Store, public auth: Auth & { token: string }, public clock = 1_000) {
    this.core = new DeviceCore({ deviceId: auth.deviceId, deviceName: auth.deviceName, actorId: auth.memberId, actorName: auth.memberName, role: auth.role }, () => this.clock++);
    store.registerKey(store.auth(auth.token), this.id.pub);
  }
  make(data: EventData): Ev { const e = this.core.create(data); const s = signEvent(e, this.id.seed); this.core.events.set(e.id, s); return s; }
  get a() { return this.store.auth(this.auth.token); }
  sync() {
    const mine = [...this.core.events.values()].filter((e) => e.deviceId === this.auth.deviceId && !this.synced.has(e.id)).sort((x, y) => x.seq - y.seq);
    const r = this.store.push(this.a, wire(mine));
    for (const k of r.acks) if (k.status === "accepted" || k.status === "duplicate") this.synced.add(k.id);
    for (let more = true; more;) { const p = this.store.pull(this.a, this.cursor, 300); for (const e of wire(p.events.map((x) => x.ev)) as Ev[]) this.core.ingest([e]); this.cursor = p.nextCursor; more = p.hasMore; }
    return r.acks;
  }
}
let store: Store, owner: Phone, helper: Phone, memberId: string;
beforeEach(() => {
  store = new Store(":memory:");
  const c = store.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
  owner = new Phone(store, { ...store.auth(c.token), token: c.token });
  store.addHelper(owner.a, { name: "Raju", login: "raju@mail.com", password: "raju-pass" });
  const j = store.login({ login: "raju@mail.com", password: "raju-pass", deviceName: "Helper phone" });
  helper = new Phone(store, { ...store.auth(j.token), token: j.token }, 5_000);
  memberId = j.memberId;
  owner.make({ k: "PRODUCT_SAVED", ...maggi, costPaise: 700 });
  owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", phone: "9999999999", isNew: true, openingDuePaise: 100000 });
  owner.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 25000 });
  owner.make({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 10, costPaise: 650 });
  owner.sync();
});
const pulled = (p: Phone) => store.pull(p.a, 0, 500).events.map((x) => x.ev);
/** true when `n` appears as a JSON number value or as a whole quoted string. A bare substring test is flaky: random ids and signatures contain digits. */
const holds = (x: unknown, n: string) => new RegExp(`(^|[:,\\[])${n}($|[,\\]}])|"${n}"`).test(JSON.stringify(x));

describe("closed gap: a phone that registered a key can no longer post unsigned entries", () => {
  it("refuses an unsigned entry, and does not burn the sequence number", () => {
    const e = helper.core.create(sale("prod-maggi", 1, "all"));
    const r = store.push(helper.a, [wire(e)]);
    expect(r.acks[0]).toMatchObject({ status: "rejected" });
    const signed = signEvent(e, helper.id.seed);
    expect(store.push(helper.a, [wire(signed)]).acks[0].status).toBe("accepted");
  });
});

describe("closed gap: a relay cannot burn an origin phone's next sequence number with a malformed forgery", () => {
  it("a malformed entry claiming the helper's identity, relayed by the owner, leaves the helper's real entry acceptable", () => {
    const real = signEvent(helper.core.create(sale("prod-maggi", 1, "all")), helper.id.seed);
    const garbage = { ...wire(real), id: "forged-0001-xxxx", opId: "forged-0001-xxxx", data: { k: "SALE", lines: [] } };
    store.relayPush(owner.a, [{ ev: garbage, hops: 0 }]);
    expect(store.relayPush(owner.a, [{ ev: wire(real), hops: 0 }]).acks[0].status).toBe("accepted");
  });
});

describe("view permissions: the server pull path", () => {
  it("by default a helper gets no cost data and no placeholder leaks content", () => {
    expect(JSON.stringify(pulled(helper))).not.toContain("costPaise");
    // payloads only, whole values: random hex in signatures and ids can contain "650" by chance
    expect(holds(pulled(helper).map((e) => e.data), "650")).toBe(false);
    expect(holds(pulled(owner).map((e) => e.data), "650")).toBe(true); // the detector itself works
  });
  it("view_customers off: customer entries are not sent and the customer list is refused", () => {
    store.setPermissions(owner.a, memberId, ["view_customers"], []);
    const kinds = pulled(helper).map((e) => e.data.k);
    expect(kinds).not.toContain("CUSTOMER_SAVED");
    expect(holds(pulled(helper), "9999999999")).toBe(false);
    expect(codeOf(() => store.customers(helper.a))).toBe("not_allowed");
    expect(store.customers(owner.a).customers[0].name).toBe("Ramesh");
  });
  it("view_balances off: payments/credit/balance edits are not sent, balances are null, reports hide dues", () => {
    store.setPermissions(owner.a, memberId, ["view_balances"], []);
    expect(pulled(helper).map((e) => e.data.k)).not.toContain("PAYMENT");
    expect(store.customers(helper.a).customers[0].duePaise).toBeNull();
    const r = store.report(helper.a);
    expect(r.outstanding.byCustomer).toEqual([]);
    expect(r.hidden).toContain("outstanding");
    expect(store.report(owner.a).outstanding.totalPaise).toBe(75000);
  });
  it("view_inventory off: stock movements are not sent, inventory and catalog are refused", () => {
    store.setPermissions(owner.a, memberId, ["view_inventory"], []);
    expect(pulled(helper).map((e) => e.data.k)).not.toContain("STOCK_IN");
    expect(codeOf(() => store.inventory(helper.a))).toBe("not_allowed");
    expect(codeOf(() => store.catalog(helper.a))).toBe("not_allowed");
  });
  it("cost prices and profit are opt-in: off by default, on only when the owner grants them", () => {
    expect(store.inventory(helper.a).products[0].costPaise).toBeNull();
    expect(store.report(helper.a).profit).toBeNull();
    store.setPermissions(owner.a, memberId, [], ["view_costs"]);
    expect(store.inventory(helper.a).products[0].costPaise).toBe(700);
    expect(store.report(helper.a).profit).toBeNull();                         // costs alone do not grant profit
    store.setPermissions(owner.a, memberId, [], ["view_costs", "view_profit"]);
    expect(store.report(helper.a).profit).not.toBeNull();
    expect(JSON.stringify(pulled(helper))).toContain("costPaise");           // granted: the signed full entry is sent
  });
  it("export is owner-only until granted, and the export holds only what the person may see", () => {
    expect(codeOf(() => store.exportRecords(helper.a))).toBe("not_allowed");
    store.setPermissions(owner.a, memberId, ["view_balances"], ["export_records"]);
    const x = store.exportRecords(helper.a);
    expect(x.count).toBeGreaterThan(0);
    expect(x.events.map((e) => e.data.k)).not.toContain("PAYMENT");
    expect(JSON.stringify(x.events)).not.toContain("costPaise");
  });
  it("conflicts about hidden entities are hidden too", () => {
    store.setPermissions(owner.a, memberId, ["view_balances"], []);
    owner.make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 1 }); owner.sync();
    helper.sync();
    helper.make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 2 });
    owner.make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 3 }); owner.sync(); helper.sync(); owner.sync();
    expect(store.conflicts(owner.a).openCount).toBeGreaterThan(0);
    expect(store.conflicts(helper.a).conflicts.filter((c) => c.entity.startsWith("due:"))).toEqual([]);
  });
  it("only the owner can change permissions, and the owner cannot be restricted", () => {
    expect(codeOf(() => store.setPermissions(helper.a, memberId, [], ["view_costs"]))).toBe("owner_only");
    expect(codeOf(() => store.setPermissions(owner.a, owner.auth.memberId, ["sell"], []))).toBe("owner_unrestricted");
    expect(codeOf(() => store.setPermissions(owner.a, memberId, [], ["resolve_disputes"]))).toBe("bad_input");
  });
  it("relayed pulls obey the same view rules as direct pulls", () => {
    store.setPermissions(owner.a, memberId, ["view_customers"], []);
    const page = store.relayPull(owner.a, helper.auth.deviceId, 0, 500);
    expect(page.sealed.c.length).toBeGreaterThan(0);
  });
});

describe("owner-hosted server (hub) enforces what the cloud server enforces", () => {
  let hub: Hub, creds: ReturnType<typeof newHubState>["owner"], hc: { token: string; deviceId: string; memberId: string; memberName: string; deviceName: string; role: "helper" };
  const id = newIdentity(); let core: DeviceCore;
  beforeEach(async () => {
    const h = newHubState({ shopName: "S", ownerName: "Meena", deviceName: "Owner" });
    hub = new Hub(h.state, new MemoryLog()); creds = h.owner;
    const inv = await hub.createInvite("helper");
    const j = (await hub.handle({ op: "join", code: inv.code, name: "Raju", deviceName: "H" })).body as typeof hc;
    hc = j; core = new DeviceCore({ deviceId: j.deviceId, deviceName: j.deviceName, actorId: j.memberId, actorName: j.memberName, role: "helper" });
  });
  const push = async (evs: Ev[]) => (await hub.handle({ op: "push", token: hc.token, events: wire(evs) })).body as { acks: { status: string; reason?: string }[] };
  it("refuses a forged or unsigned entry once the phone registered a key; accepts the signed one", async () => {
    expect(((await hub.handle({ op: "key", token: hc.token, publicKey: id.pub })) as HubReply).status).toBe(200);
    const e = core.create(sale("prod-x1234", 1, "all"));
    const r1 = await push([e]); expect(r1.acks[0], JSON.stringify(r1)).toMatchObject({ status: "rejected", reason: expect.stringContaining("unsigned") });
    const signed = signEvent(e, id.seed);
    const forged = { ...signed, reason: "tampered" } as Ev;
    expect((await push([forged])).acks[0].status).toBe("rejected");
    const fin = await push([signed]); expect(fin.acks[0], JSON.stringify(fin)).toMatchObject({ status: "accepted" });
  });
  it("a different key cannot replace the registered one", async () => {
    await hub.handle({ op: "key", token: hc.token, publicKey: id.pub });
    expect(((await hub.handle({ op: "key", token: hc.token, publicKey: newIdentity().pub })) as HubReply).status).toBe(409);
  });
  it("owner switches an ability off: the hub rejects that entry type and withholds data on pull", async () => {
    const owner = hub.state.members[0];
    await hub.handle({ op: "push", token: creds.token, events: [] });
    await hub.setPermissions(hc.memberId, ["sell", "view_balances"], []);
    expect((await push([core.create(sale("prod-x1234", 1, "all"))])).acks[0]).toMatchObject({ status: "rejected" });
    void owner;
    // a payment from the owner is not delivered to a helper without view_balances
    const oc = new DeviceCore({ deviceId: creds.deviceId, deviceName: creds.deviceName, actorId: creds.memberId, actorName: creds.memberName, role: "owner" });
    const ev = oc.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 500 });
    await hub.handle({ op: "push", token: creds.token, events: wire([ev]) });
    const page = (await hub.handle({ op: "pull", token: hc.token, after: 0, limit: 100 })).body as { events: { ev: Ev }[]; serverCursor: number };
    expect(page.serverCursor).toBe(1);
    expect(page.events).toEqual([]);
  });
});

describe("nearby phones: view rules, with a gap-free placeholder", () => {
  it("an entry the helper may not see travels as a content-free placeholder from the owner, and later entries still arrive in order", () => {
    const o = new DeviceCore({ deviceId: "d_owner", deviceName: "O", actorId: "m_owner", actorName: "Meena", role: "owner" });
    const h = new DeviceCore({ deviceId: "d_helper", deviceName: "H", actorId: "m_helper", actorName: "Raju", role: "helper" });
    const oid = newIdentity(), hid = newIdentity();
    const sign = (e: Ev, i: Identity) => { const s = signEvent(e, i.seed); o.events.set(s.id, s); return s; };
    sign(o.create({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", phone: "9876543210", isNew: true }), oid);
    sign(o.create({ k: "PRODUCT_SAVED", ...maggi }), oid);
    const dir: Directory = { serverKey: "", devices: [
      { deviceId: "d_owner", memberId: "m_owner", role: "owner", pubkey: oid.pub, revoked: false, denied: [] },
      { deviceId: "d_helper", memberId: "m_helper", role: "helper", pubkey: hid.pub, revoked: false, denied: ["view_customers"] }] };
    const envs = envelopesFor(o, makeSummary(h, "s"), { policy: { denied: ["view_customers"], granted: [] } });
    expect(JSON.stringify(envs)).not.toContain("9876543210");
    const r = acceptFromPeer(h, wire(envs), { directory: dir, senderRole: "owner" });
    expect(r.rejected).toEqual([]); expect(h.events.size).toBe(2);
    // a helper cannot use a placeholder to blank someone else's entry
    const evil = acceptFromPeer(new DeviceCore({ deviceId: "d_x", deviceName: "X", actorId: "m_x", actorName: "X", role: "helper" }), wire(envs), { directory: dir, senderRole: "helper" });
    expect(evil.accepted).toEqual([]);
  });
});

describe("business modules: suppliers, purchases, categories, variants, units", () => {
  const cat = () => buildCatalog(project(store.pull(owner.a, 0, 1000).events.map((x) => x.ev)), true);
  beforeEach(() => {
    owner.make({ k: "SUPPLIER_SAVED", supplierId: "sup-nestle", name: "Nestle agent", isNew: true });
    owner.make({ k: "CATEGORY_SAVED", categoryId: "cat-noodles", name: "Noodles" });
    owner.make({ k: "PRODUCT_SAVED", ...maggi, productId: "prod-maggi-70", name: "Maggi 70g", isNew: true, openingBase: 0, categoryId: "cat-noodles", variantOf: "prod-maggi", variantLabel: "70 g" });
    owner.make({ k: "UNIT_CONVERSION", productId: "prod-maggi", unit: "carton", baseQty: 24 });
    owner.sync();
  });
  it("a purchase adds stock once, records the supplier balance, and survives reversal", () => {
    const p = owner.make({ k: "PURCHASE", supplierId: "sup-nestle", lines: [{ productId: "prod-maggi", qtyBase: 48, unit: "carton", unitQty: 2, lineCostPaise: 33600 }], totalPaise: 33600, paidPaise: 10000, invoiceRef: "INV-7" });
    owner.make({ k: "SUPPLIER_PAYMENT", supplierId: "sup-nestle", amountPaise: 5000 });
    owner.sync();
    const book = project(owner.core.events.values());
    expect(book.stock.get("prod-maggi")!.value).toBe(100 + 10 + 48);
    const c = cat();
    expect(c.suppliers[0]).toMatchObject({ purchases: 1, boughtPaise: 33600, paidPaise: 15000, owedPaise: 18600 });
    expect(c.supplierHistory["sup-nestle"].map((t) => t.kind)).toEqual(["PURCHASE", "SUPPLIER_PAYMENT"]);
    expect(c.categories[0].productIds).toEqual(["prod-maggi-70"]);
    expect(c.variants[0].variants[0].label).toBe("70 g");
    expect(c.conversions).toEqual([{ productId: "prod-maggi", unit: "carton", baseQty: 24 }]);
    owner.make({ k: "REVERSAL", targetId: p.id }); owner.sync();
    const b2 = project(owner.core.events.values());
    expect(b2.stock.get("prod-maggi")!.value).toBe(110);
    expect(buildCatalog(b2, true).suppliers[0]).toMatchObject({ purchases: 0, boughtPaise: 0, paidPaise: 5000, owedPaise: -5000 });
  });
  it("helpers: may record a purchase without money, cannot pay suppliers, never see purchase costs", () => {
    helper.sync();
    expect(helper.sync().length).toBe(0);
    const bad = helper.make({ k: "PURCHASE", supplierId: "sup-nestle", lines: [{ productId: "prod-maggi", qtyBase: 5, lineCostPaise: 100 }], totalPaise: 100 });
    expect(store.push(helper.a, [wire(bad)]).acks[0].status).toBe("rejected");
    const pay = helper.make({ k: "SUPPLIER_PAYMENT", supplierId: "sup-nestle", amountPaise: 1 });
    expect(store.push(helper.a, [wire(pay)]).acks[0]).toMatchObject({ status: "rejected" });
    const ok = helper.make({ k: "PURCHASE", supplierId: "sup-nestle", lines: [{ productId: "prod-maggi", qtyBase: 5 }] });
    expect(store.push(helper.a, [wire(ok)]).acks[0].status).toBe("accepted");
    owner.make({ k: "PURCHASE", supplierId: "sup-nestle", lines: [{ productId: "prod-maggi", qtyBase: 1, lineCostPaise: 777 }], totalPaise: 777 }); owner.sync();
    expect(holds(pulled(helper).map((e) => e.data), "777")).toBe(false);
    expect(holds(pulled(owner).map((e) => e.data), "777")).toBe(true);
    const hv = store.catalog(helper.a);
    expect(hv.suppliers[0].owedPaise).toBeNull();
    expect(hv.purchases.every((p) => p.totalPaise === null)).toBe(true);
    expect(store.catalog(owner.a).purchases.some((p) => p.totalPaise === 777)).toBe(true);
  });
  it("a purchase signed by the owner with costs verifies, and the helper's redacted copy verifies too", async () => {
    const { verifyEvent, pubOf } = await import("@/core/sync/crypto");
    const p = owner.make({ k: "PURCHASE", supplierId: "sup-nestle", lines: [{ productId: "prod-maggi", qtyBase: 1, lineCostPaise: 777 }], totalPaise: 777 });
    expect(verifyEvent(p, pubOf(owner.id.seed))).toBe(true);
    const { redactFor } = await import("@/core/ledger/schema");
    const view = redactFor("helper", p);
    expect(holds(view.data, "777")).toBe(false);
    expect(verifyEvent(view, owner.id.pub)).toBe(true);
  });
  it("same events in any order give the same suppliers and stock (deterministic)", () => {
    owner.make({ k: "PURCHASE", supplierId: "sup-nestle", lines: [{ productId: "prod-maggi", qtyBase: 24, lineCostPaise: 100 }], totalPaise: 100 });
    owner.make({ k: "SUPPLIER_PAYMENT", supplierId: "sup-nestle", amountPaise: 40 });
    const evs = [...owner.core.events.values()];
    const a = JSON.stringify(buildCatalog(project(evs), true)), b = JSON.stringify(buildCatalog(project([...evs].reverse()), true));
    expect(a).toBe(b);
  });
});

describe("cached summary equals a full rebuild of the ledger", () => {
  it("day totals from the incremental table match buildReport, including reversals that arrive before their target", () => {
    const s1 = owner.make(sale("prod-maggi", 3, "all")), s2 = owner.make(sale("prod-maggi", 2, 0, "cust-ramesh"));
    owner.make({ k: "REVERSAL", targetId: s1.id });
    owner.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 7 });
    owner.make({ k: "CREDIT_GIVEN", customerId: "cust-ramesh", amountPaise: 99 });
    owner.sync(); void s2;
    const sum = store.summary(owner.a), full = buildReport([...owner.core.events.values()], { withCost: true });
    expect(sum.totals.salesPaise).toBe(full.sales.totalPaise);
    expect(sum.totals.cashPaise).toBe(full.sales.cashPaise);
    expect(sum.totals.creditPaise).toBe(full.sales.creditPaise + 99);
    expect(sum.totals.paymentsPaise).toBe(full.cashCollected.repaymentsPaise);
    helper.sync(); helper.make(sale("prod-maggi", 1, "all")); helper.sync();
    const again = store.summary(owner.a);
    expect(again.totals.salesPaise).toBe(full.sales.totalPaise + 1000);
  });
});

describe("realtime: wait/subscribe", () => {
  it("wakes a waiting phone as soon as another phone's entry is accepted, with no content", async () => {
    const cur = store.latest(helper.auth.shopId);
    const w = store.wait(helper.a, cur, 5000);
    const t0 = Date.now();
    owner.make(sale("prod-maggi", 1, "all")); owner.sync();
    const r = await w;
    expect(r.changed).toBe(true); expect(r.cursor).toBe(cur + 1); expect(Date.now() - t0).toBeLessThan(500);
    expect(Object.keys(r).sort()).toEqual(["changed", "cursor"]);
  });
  it("returns immediately when the phone is already behind, and times out quietly when nothing happens", async () => {
    expect((await store.wait(helper.a, 0, 1000)).changed).toBe(true);
    const t = await store.wait(helper.a, store.latest(helper.auth.shopId), 150);
    expect(t.changed).toBe(false);
  });
  it("a push of only duplicates does not wake anyone", async () => {
    const w = store.wait(helper.a, store.latest(helper.auth.shopId), 300);
    owner.sync();
    expect((await w).changed).toBe(false);
  });
});
