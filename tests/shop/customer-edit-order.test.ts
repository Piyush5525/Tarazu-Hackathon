// A customer edit that arrives BEFORE the customer it belongs to: the phone that created the customer has not synced yet, but another phone
// got the customer over the nearby link, edited it, and reached the shop computer first. The edit must not be lost, must not invent a
// customer, and must apply once the customer arrives: through the shop computer, through a relay, phone to phone, and through the owner's
// phone in no-computer mode, with repeats and restarts in between. Real Store (SQLite) and real signatures.
// SIMULATED: the radio. A "nearby link" is a function call that copies JSON; real Bluetooth hardware is NOT tested.
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { Store, type Auth } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { buildCustomerEdit } from "@/core/ledger/customer";
import { fingerprint, project } from "@/core/ledger/project";
import type { Ev, EventData } from "@/core/ledger/types";
import { newIdentity, signEvent, type Identity } from "@/core/sync/crypto";
import { acceptFromPeer, envelopesFor, makeSummary, relayBatch, type Directory, type Envelope } from "@/core/sync/nearby";

const C = "cust-sunita-01";
const wire = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });

class Phone {
  core: DeviceCore; id: Identity = newIdentity(); synced = new Set<string>(); held: Envelope[] = []; cursor = 0;
  constructor(public store: Store, public auth: Omit<Auth, "denied" | "granted"> & { token: string }, public clock = 1_000) {
    this.core = new DeviceCore({ deviceId: auth.deviceId, deviceName: auth.deviceName, actorId: auth.memberId, actorName: auth.memberName, role: auth.role }, () => this.clock++);
    store.registerKey(store.auth(auth.token), this.id.pub);
  }
  make(data: EventData): Ev { const e = this.core.create(data); const s = signEvent(e, this.id.seed); this.core.events.set(e.id, s); return s; }
  get a() { return this.store.auth(this.auth.token); }
  edit(input: Record<string, string>) {
    const r = buildCustomerEdit(this.core.book, { role: this.auth.role }, C, input);
    if (!r.ok) throw new Error("edit refused: " + JSON.stringify(r));
    return this.make(r.data);
  }
  /** push my own unsynced entries; returns the statuses */
  push() {
    const mine = [...this.core.events.values()].filter((e) => e.deviceId === this.auth.deviceId && !this.synced.has(e.id)).sort((x, y) => x.seq - y.seq);
    const acks = this.store.push(this.a, wire(mine)).acks;
    for (const k of acks) if (k.status === "accepted" || k.status === "duplicate") this.synced.add(k.id);
    return acks.map((k) => k.status);
  }
  pull() { for (let more = true; more;) { const p = this.store.pull(this.a, this.cursor, 300); this.core.ingest(wire(p.events.map((x) => x.ev))); this.cursor = p.nextCursor; more = p.hasMore; } }
  /** the app closed and opened again: the book is rebuilt from what the phone stored */
  restart() { const kept = [...this.core.events.values()]; this.core = new DeviceCore(this.core.ident, () => this.clock++); this.core.ingest(wire(kept)); }
}
const directory = (s: Store, p: Phone): Directory => wire(s.directory(p.a)) as unknown as Directory;
/** one way over the (simulated) nearby link */
function nearby(from: Phone, to: Phone, dir: Directory) {
  const r = acceptFromPeer(to.core, wire(envelopesFor(from.core, makeSummary(to.core, from.auth.shopId), { serverKey: dir.serverKey })), { directory: dir });
  to.held.push(...r.accepted);
  return r;
}
function shop() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tz-order-")); dirs.push(dir);
  const file = path.join(dir, "shop.db");
  const s = new Store(file);
  const own = s.createShop({ shopName: "Order Kirana", ownerName: "Meena", deviceName: "Owner phone", login: "meena-order@mail.com", password: "meena-order-pass" });
  const h1 = s.addHelper(s.auth(own.token), { name: "Raju", login: "raju-order@mail.com", password: "raju-order-pass" });
  void h1;
  const hc = s.login({ login: "raju-order@mail.com", password: "raju-order-pass", deviceName: "Helper phone" });
  return { s, file, own, hc, O: new Phone(s, own), H: new Phone(s, hc) };
}
const serverBook = (s: Store, token: string) => project(s.pull(s.auth(token), 0, 5000).events.map((x) => x.ev));

describe("customer edit before the customer: shop computer", () => {
  it("helper edits a customer he got over the nearby link and reaches the shop computer first: kept, waiting, then applied; repeats and a restart lose nothing", () => {
    const { s, file, own, O, H } = shop();
    // the owner's phone creates Sunita offline, with an old balance of ₹300, and passes her to the helper over the nearby link
    O.make({ k: "CUSTOMER_SAVED", customerId: C, name: "Sunita Devi", isNew: true, openingDuePaise: 30_000 });
    nearby(O, H, directory(s, H));
    expect(H.core.book.customers.get(C)!.name).toBe("Sunita Devi");
    H.edit({ name: "Sunita Devi Gupta", phone: "9876501234" });
    // the helper reaches the shop computer first: the edit is kept (not refused), and no customer is invented
    expect(H.push()).toEqual(["accepted"]);
    let book = serverBook(s, own.token);
    expect(book.customers.has(C)).toBe(false);
    expect([...book.status.values()]).toEqual(["waiting"]);
    // the helper's phone retries (it lost the answer): no second copy
    H.synced.clear();
    expect(H.push()).toEqual(["duplicate"]);
    // the shop computer restarts, and the helper's app restarts, before the owner's phone comes back
    s.db.close();
    const s2 = new Store(file); O.store = s2; H.store = s2;
    H.restart();
    expect(H.core.book.customers.get(C)!.name).toBe("Sunita Devi Gupta");
    expect(serverBook(s2, own.token).customers.has(C)).toBe(false);
    // the owner's phone syncs: the customer arrives and the waiting edit applies; the old balance counts once
    expect(O.push()).toEqual(["accepted"]);
    book = serverBook(s2, own.token);
    expect(book.customers.get(C)).toMatchObject({ name: "Sunita Devi Gupta", phone: "9876501234" });
    expect(book.due.get(C)!.value).toBe(30_000);
    expect([...book.status.values()].every((x) => x === "applied")).toBe(true);
    O.pull(); H.pull();
    expect(O.core.book.customers.get(C)!.name).toBe("Sunita Devi Gupta");
    expect(fingerprint(O.core.book)).toBe(fingerprint(H.core.book));
    expect(fingerprint(O.core.book)).toBe(fingerprint(book));
    s2.db.close();
  });

  it("through a relay: the helper uploads his edit and then the owner's entries on the owner's behalf; all kept, applied once", () => {
    const { s, own, O, H } = shop();
    O.make({ k: "CUSTOMER_SAVED", customerId: C, name: "Sunita Devi", isNew: true, openingDuePaise: 30_000 });
    nearby(O, H, directory(s, H));
    H.edit({ name: "Sunita Devi Gupta" });
    expect(H.push()).toEqual(["accepted"]);                       // his own edit first
    const relayed = s.relayPush(H.a, wire(relayBatch(H.held, H.auth.deviceId))).acks.map((k) => k.status);
    expect(relayed).toEqual(["accepted"]);                         // then the owner's customer, carried by the helper
    expect(s.relayPush(H.a, wire(relayBatch(H.held, H.auth.deviceId))).acks.map((k) => k.status)).toEqual(["duplicate"]);
    const book = serverBook(s, own.token);
    expect(book.customers.get(C)!.name).toBe("Sunita Devi Gupta");
    expect(book.due.get(C)!.value).toBe(30_000);
    expect([...book.customers.keys()]).toEqual([C]);
    s.db.close();
  });

  it("is never a way round the rules: a helper with editing switched off, or a removed phone, is still refused", () => {
    const { s, own, O, H } = shop();
    O.make({ k: "CUSTOMER_SAVED", customerId: C, name: "Sunita Devi", isNew: true });
    nearby(O, H, directory(s, H));
    H.edit({ name: "Sunita Devi Gupta" });
    s.setPermissions(s.auth(own.token), H.auth.memberId, ["edit_customer"]);
    expect(H.push()).toEqual(["rejected"]);
    expect(O.push()).toEqual(["accepted"]);
    expect(serverBook(s, own.token).customers.get(C)!.name).toBe("Sunita Devi");
    // a removed phone
    s.setPermissions(s.auth(own.token), H.auth.memberId, []);
    H.edit({ address: "Lane 4" });
    s.revoke(s.auth(own.token), H.auth.deviceId);
    expect(() => H.push()).toThrow();
    expect(serverBook(s, own.token).customers.get(C)!.address).toBeUndefined();
    s.db.close();
  });
});

describe("customer edit before the customer: phone to phone", () => {
  it("a third phone gets the edit before the customer over the nearby link: it waits, shows no customer, then applies; restart in between", () => {
    const { s, own, O, H } = shop();
    const third = s.login({ login: "raju-order@mail.com", password: "raju-order-pass", deviceName: "Second helper phone" });
    const T = new Phone(s, third);
    O.make({ k: "CUSTOMER_SAVED", customerId: C, name: "Sunita Devi", isNew: true, openingDuePaise: 30_000 });
    nearby(O, H, directory(s, H));
    H.edit({ name: "Sunita Devi Gupta" });
    // the third phone meets the helper and receives both phones' entries he holds, but drop the owner's: as if that part of the link failed
    const dir = directory(s, T);
    const envs = wire(envelopesFor(H.core, makeSummary(T.core, own.shopId), { serverKey: dir.serverKey })).filter((e) => e.ev.deviceId === H.auth.deviceId);
    const got = acceptFromPeer(T.core, envs, { directory: dir });
    expect(got.rejected).toEqual([]);
    expect(T.core.book.customers.has(C)).toBe(false);
    expect([...T.core.book.status.entries()].find(([id]) => T.core.book.byId.get(id)!.data.k === "CUSTOMER_EDIT")![1]).toBe("waiting");
    T.restart();
    expect(T.core.book.customers.has(C)).toBe(false);
    // later the owner's entry arrives too (repeated delivery of the helper's edit is harmless)
    nearby(H, T, dir); nearby(O, T, dir);
    expect(T.core.book.customers.get(C)!.name).toBe("Sunita Devi Gupta");
    expect(T.core.book.due.get(C)!.value).toBe(30_000);
    expect(fingerprint(T.core.book)).toBe(fingerprint(H.core.book));
    s.db.close();
  });
});

describe("customer edit before the customer: owner's phone as the hub (no computer)", () => {
  it("one helper's edit reaches the hub before the other helper's new customer: kept, then applied", async () => {
    const { Hub, MemoryLog, newHubState } = await import("@/core/ledger/hub");
    const { state, owner } = newHubState({ shopName: "Hub Kirana", ownerName: "Meena", deviceName: "Owner phone" });
    const hub = new Hub(state, new MemoryLog());
    const join = async (name: string) => {
      const inv = await hub.createInvite();
      const c = (await hub.handle({ op: "join", code: inv.code, name, deviceName: name + " phone" })).body as { token: string; deviceId: string; memberId: string; deviceName: string; memberName: string };
      return { c, core: new DeviceCore({ deviceId: c.deviceId, deviceName: c.deviceName, actorId: c.memberId, actorName: c.memberName, role: "helper" }) };
    };
    const a = await join("Asha"), b = await join("Bablu");
    const push = async (p: typeof a) => ((await hub.handle({ op: "push", token: p.c.token, events: wire([...p.core.events.values()].filter((e) => e.deviceId === p.c.deviceId).sort((x, y) => x.seq - y.seq)) })).body as { acks: { status: string }[] }).acks.map((k) => k.status);
    const hubBook = async () => project(((await hub.handle({ op: "pull", token: owner.token, after: 0, limit: 500 })).body as { events: { ev: Ev }[] }).events.map((x) => x.ev));
    a.core.create({ k: "CUSTOMER_SAVED", customerId: C, name: "Sunita Devi", isNew: true, openingDuePaise: 30_000 });
    b.core.ingest(wire([...a.core.events.values()]));            // nearby link
    const r = buildCustomerEdit(b.core.book, { role: "helper" }, C, { name: "Sunita Devi Gupta" });
    if (!r.ok) throw new Error(r.problem);
    b.core.create(r.data);
    expect(await push(b)).toEqual(["accepted"]);
    expect((await hubBook()).customers.has(C)).toBe(false);
    expect(await push(b)).toEqual(["duplicate"]);
    expect(await push(a)).toEqual(["accepted"]);
    const book = await hubBook();
    expect(book.customers.get(C)!.name).toBe("Sunita Devi Gupta");
    expect(book.due.get(C)!.value).toBe(30_000);
  });
});
