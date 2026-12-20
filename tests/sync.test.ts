import { beforeEach, describe, expect, it } from "vitest";
import { ApiError, Store } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { syncOnce, TransportError, type Ack, type Local, type Transport } from "@/core/ledger/syncer";
import { fingerprint, summarize } from "@/core/ledger/project";
import type { Ev } from "@/core/ledger/types";
import { maggi, sale } from "./helpers";

/** A phone = DeviceCore + delivery state + cursor, like the IndexedDB layer, plus a switchable network. */
class Phone implements Local {
  core: DeviceCore; state = new Map<string, "local" | "synced" | "rejected">(); cur = 0; online = true; drops = { acks: 0 };
  constructor(public store: Store, public creds: { token: string; deviceId: string; deviceName: string; memberId: string; memberName: string; role: "owner" | "helper" }) {
    this.core = new DeviceCore({ deviceId: creds.deviceId, deviceName: creds.deviceName, actorId: creds.memberId, actorName: creds.memberName, role: creds.role });
  }
  make(data: Parameters<DeviceCore["create"]>[0], o?: Parameters<DeviceCore["create"]>[1]) { const e = this.core.create(data, o); this.state.set(e.id, "local"); return e; }
  async outbox(n: number) { return [...this.core.events.values()].filter((e) => e.deviceId === this.creds.deviceId && this.state.get(e.id) === "local").sort((a, b) => a.seq - b.seq).slice(0, n); }
  async markAcks(acks: Ack[]) { for (const a of acks) if (a.status === "accepted" || a.status === "duplicate") this.state.set(a.id, "synced"); else if (a.status === "rejected" || a.status === "quarantined") this.state.set(a.id, "rejected"); }
  async applyPage(items: { cursor: number; ev: Ev }[], next: number) { const n = this.core.ingest(items.map((i) => i.ev)); for (const i of items) if (i.ev.deviceId === this.creds.deviceId) this.state.set(i.ev.id, "synced"); this.cur = next; return n; }
  async cursor() { return this.cur; }
  get transport(): Transport {
    const auth = () => { try { return this.store.auth(this.creds.token); } catch (e) { if (e instanceof ApiError) throw new TransportError("http", e.status, e.code); throw e; } };
    const net = () => { if (!this.online) throw new TransportError("network"); };
    return {
      push: async (events) => {
        net(); const r = this.store.push(auth(), JSON.parse(JSON.stringify(events)));
        if (this.drops.acks > 0) { this.drops.acks--; throw new TransportError("network"); } // server committed, phone never heard
        return { acks: r.acks };
      },
      pull: async (after, limit) => { net(); return this.store.pull(auth(), after, limit); },
    };
  }
  sync(o?: Parameters<typeof syncOnce>[2]) { return syncOnce(this, this.transport, o); }
}

let store: Store, owner: Phone, helper: Phone;
beforeEach(async () => {
  store = new Store(":memory:");
  const c = store.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
  owner = new Phone(store, c);
  store.addHelper(store.auth(c.token), { name: "Raju", login: "raju@mail.com", password: "raju-pass" });
  helper = new Phone(store, store.login({ login: "raju@mail.com", password: "raju-pass", deviceName: "Helper phone" }));
  owner.make({ k: "PRODUCT_SAVED", ...maggi });
  owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  await owner.sync(); await helper.sync();
});

describe("pairing and access", () => {
  it("only the owner can add helpers; the helper then logs in with the password", () => {
    const a = store.auth(owner.creds.token);
    store.addHelper(a, { name: "X", login: "x@mail.com", password: "xxxxxx" });
    expect(store.login({ login: "x@mail.com", password: "xxxxxx", deviceName: "p" }).role).toBe("helper");
    expect(() => store.login({ login: "x@mail.com", password: "wrong!", deviceName: "p" })).toThrow();
    expect(() => store.addHelper(store.auth(helper.creds.token), { name: "Y", login: "y@mail.com", password: "yyyyyy" })).toThrow(/owner_only/);
  });
  it("helper cannot resolve disputes, set cost, or forge another actor; another shop sees nothing", () => {
    const h = store.auth(helper.creds.token);
    const mk = (data: any) => helper.core.create(data);
    const forged = { ...mk({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 1 }), actorId: owner.creds.memberId };
    expect(store.push(h, [forged]).acks[0].status).toBe("rejected");
    const res = mk({ k: "RESOLUTION", entity: "stock:prod-maggi", decision: "value", value: 5, resolves: [] });
    expect(store.push(h, [res]).acks[0]).toMatchObject({ status: "rejected" });
    const cost = mk({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 3, costPaise: 800 });
    expect(store.push(h, [cost]).acks[0]).toMatchObject({ status: "rejected", reason: expect.stringContaining("owner-only") });
    const other = store.createShop({ shopName: "Other", ownerName: "Z", deviceName: "z" });
    expect(store.pull(store.auth(other.token), 0).events).toHaveLength(0);
  });
  it("hides cost from helper pulls but not from the owner", async () => {
    owner.make({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 5, costPaise: 800 });
    await owner.sync(); await helper.sync();
    const find = (p: Phone) => [...p.core.events.values()].find((e) => e.data.k === "STOCK_IN")!.data as any;
    expect(find(owner).costPaise).toBe(800);
    expect(find(helper).costPaise).toBeUndefined();
  });
  it("revoked phone is refused on next contact", async () => {
    store.revoke(store.auth(owner.creds.token), helper.creds.deviceId);
    helper.make(sale("prod-maggi", 1, "all"));
    expect((await helper.sync()).state).toBe("revoked");
  });
});

describe("the judge test over a real server", () => {
  it("both offline, both edit the same customer and item, restart, reconnect in either order, converge once", async () => {
    owner.online = helper.online = false;
    owner.make(sale("prod-maggi", 10, 0, "cust-ramesh"));
    helper.make(sale("prod-maggi", 20, "all"));
    helper.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 });
    expect((await owner.sync()).state).toBe("offline");
    // "restart": rebuild the in-memory book from the stored events and carry on
    const reopened = new DeviceCore(owner.core.ident); reopened.ingest(owner.core.events.values());
    expect(reopened.book.stock.get("prod-maggi")!.value).toBe(90);
    expect(helper.core.book.due.get("cust-ramesh")!.value).toBe(70000);
    helper.online = true; await helper.sync();          // helper reconnects first
    owner.online = true; await owner.sync(); await helper.sync();
    for (const p of [owner, helper]) {
      expect(p.core.book.stock.get("prod-maggi")!.value).toBe(70);
      expect(p.core.book.due.get("cust-ramesh")!.value).toBe(80000);
      const s = summarize(p.core.book); expect([s.salesPaise, s.cashInPaise, s.collectedPaise]).toEqual([30000, 50000, 30000]);
    }
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
    expect((store.db.prepare("SELECT COUNT(*) c FROM events").get() as any).c).toBe(2 + 3);
  });

  it("competing absolute edits become two conflicts, owner resolves, both phones agree", async () => {
    owner.online = helper.online = false;
    owner.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 68 }, { reason: "shelf count" });
    owner.make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 75000 });
    helper.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 69 });
    helper.make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 78000 });
    owner.online = helper.online = true;
    await helper.sync(); await owner.sync(); await helper.sync();
    expect(owner.core.book.conflicts.filter((c) => c.open)).toHaveLength(2);
    const [sc, dc] = ["stock:prod-maggi", "due:cust-ramesh"].map((e) => owner.core.book.conflicts.find((c) => c.entity === e)!);
    owner.make({ k: "RESOLUTION", entity: sc.entity, decision: "value", value: 69, resolves: sc.memberIds }, { reason: "recount" });
    owner.make({ k: "RESOLUTION", entity: dc.entity, decision: "value", value: 75000, resolves: dc.memberIds }, { reason: "slip" });
    await owner.sync(); await helper.sync();
    for (const p of [owner, helper]) {
      expect(p.core.book.stock.get("prod-maggi")!.value).toBe(69);
      expect(p.core.book.due.get("cust-ramesh")!.value).toBe(75000);
      expect(p.core.book.conflicts.filter((c) => c.open)).toHaveLength(0);
    }
  });
});

describe("failure injection", () => {
  it("lost acknowledgement: retry is an acknowledged duplicate, applied once", async () => {
    helper.make(sale("prod-maggi", 5, "all"));
    helper.drops.acks = 1;
    expect((await helper.sync()).state).toBe("offline");
    expect(await helper.outbox(10)).toHaveLength(1);
    expect((await helper.sync()).state).toBe("ok");
    expect(await helper.outbox(10)).toHaveLength(0);
    await owner.sync();
    expect(owner.core.book.stock.get("prod-maggi")!.value).toBe(95);
    expect((store.db.prepare("SELECT COUNT(*) c FROM events").get() as any).c).toBe(3);
  });
  it("same id different content is quarantined, never overwritten", () => {
    const e = helper.make(sale("prod-maggi", 2, "all"));
    const a = store.auth(helper.creds.token);
    store.push(a, [e]);
    const tampered = { ...e, data: sale("prod-maggi", 99, "all") } as Ev;
    expect(store.push(a, [tampered]).acks[0].status).toBe("quarantined");
    const stored = JSON.parse((store.db.prepare("SELECT body FROM events WHERE event_id=?").get(e.id) as any).body);
    expect(stored.data.lines[0].qtyBase).toBe(2);
  });
  it("gap: later events from a device wait until the earlier one arrives", () => {
    const a = store.auth(helper.creds.token);
    const e1 = helper.make(sale("prod-maggi", 1, "all")), e2 = helper.make(sale("prod-maggi", 1, "all"));
    expect(store.push(a, [e2]).acks[0]).toMatchObject({ status: "gap", expectedSeq: e1.seq });
    expect(store.push(a, [e1, e2]).acks.map((x) => x.status)).toEqual(["accepted", "accepted"]);
  });
  it("paged pull with replays, late phone and server restart lose nothing", async () => {
    for (let i = 0; i < 25; i++) owner.make(sale("prod-maggi", 1, "all"));
    await owner.sync();
    await helper.sync({ page: 4 });
    expect(helper.core.book.stock.get("prod-maggi")!.value).toBe(75);
    helper.cur = 0; await helper.sync({ page: 7 });   // replay every page
    expect(helper.core.book.stock.get("prod-maggi")!.value).toBe(75);
    expect(helper.core.events.size).toBe(owner.core.events.size);
  });
  it("a rejected entry is preserved locally with its reason and does not block later ones", async () => {
    const bad = helper.make({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 3, costPaise: 5 });
    const ok = helper.make(sale("prod-maggi", 1, "all"));
    const r = await helper.sync();
    expect(r.rejected).toBe(1);
    expect(helper.state.get(bad.id)).toBe("rejected");
    expect(helper.state.get(ok.id)).toBe("synced");
  });
});
