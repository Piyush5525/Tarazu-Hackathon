// The owner's PHONE as the shop server (no computer). Same scenarios the judge runs, through the unchanged syncOnce().
import { beforeEach, describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { Hub, MemoryLog, newHubState, type Creds, type HubReply, type HubRequest } from "@/core/ledger/hub";
import { fingerprint, summarize } from "@/core/ledger/project";
import { syncOnce, TransportError, type Ack, type Local, type Transport } from "@/core/ledger/syncer";
import type { Ev } from "@/core/ledger/types";
import { maggi, sale } from "./helpers";

/** The owner phone: its own events go straight into the hub log (what the app does), the hub answers everyone else. */
class OwnerPhone {
  hub: Hub; log = new MemoryLog(); core: DeviceCore; creds: Creds;
  constructor() {
    const { state, owner } = newHubState({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
    this.creds = owner; this.hub = new Hub(state, this.log);
    this.core = new DeviceCore({ deviceId: owner.deviceId, deviceName: owner.deviceName, actorId: owner.memberId, actorName: owner.memberName, role: "owner" });
  }
  async make(data: Parameters<DeviceCore["create"]>[0], o?: Parameters<DeviceCore["create"]>[1]) {
    const e = this.core.create(data, o); await this.log.append(e); return e;
  }
  /** events other phones sent come into the owner's own book */
  absorb() { this.core.ingest(this.log.rows.map((r) => r.ev)); }
}
class HelperPhone implements Local {
  core!: DeviceCore; creds!: Creds; state = new Map<string, string>(); cur = 0; online = true; dropAcks = 0;
  constructor(public owner: OwnerPhone) {}
  async join(name = "Raju") {
    const inv = await this.owner.hub.createInvite();
    const r = await this.owner.hub.handle({ op: "join", code: inv.code, name, deviceName: "Helper phone" });
    if (r.status !== 200) throw new Error(JSON.stringify(r.body));
    this.creds = r.body as Creds;
    this.core = new DeviceCore({ deviceId: this.creds.deviceId, deviceName: this.creds.deviceName, actorId: this.creds.memberId, actorName: this.creds.memberName, role: "helper" });
  }
  make(data: Parameters<DeviceCore["create"]>[0]) { const e = this.core.create(data); this.state.set(e.id, "local"); return e; }
  async outbox(n: number) { return [...this.core.events.values()].filter((e) => e.deviceId === this.creds.deviceId && this.state.get(e.id) === "local").sort((a, b) => a.seq - b.seq).slice(0, n); }
  async markAcks(acks: Ack[]) { for (const a of acks) if (a.status === "accepted" || a.status === "duplicate") this.state.set(a.id, "synced"); else if (a.status === "rejected" || a.status === "quarantined") this.state.set(a.id, "rejected"); }
  async applyPage(items: { cursor: number; ev: Ev }[], next: number) { const n = this.core.ingest(items.map((i) => i.ev)); this.cur = next; return n; }
  async cursor() { return this.cur; }
  /** every message is copied through JSON, as it would be over a data channel */
  private call = async (req: HubRequest): Promise<HubReply> => {
    if (!this.online) throw new TransportError("network");
    const r = await this.owner.hub.handle(JSON.parse(JSON.stringify(req)));
    return JSON.parse(JSON.stringify(r));
  };
  get transport(): Transport {
    const ok = (r: HubReply) => { if (r.status !== 200) { const b = r.body as { error?: string }; throw new TransportError("http", r.status, b.error ?? ""); } return r.body as never; };
    return {
      push: async (events) => {
        const r = ok(await this.call({ op: "push", token: this.creds.token, events }));
        if (this.dropAcks > 0) { this.dropAcks--; throw new TransportError("network"); }
        return r;
      },
      pull: async (after, limit) => ok(await this.call({ op: "pull", token: this.creds.token, after, limit })),
    };
  }
  sync() { return syncOnce(this, this.transport); }
}

let owner: OwnerPhone, helper: HelperPhone;
beforeEach(async () => {
  owner = new OwnerPhone(); helper = new HelperPhone(owner); await helper.join();
  await owner.make({ k: "PRODUCT_SAVED", ...maggi });
  await owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  expect((await helper.sync()).state).toBe("ok");
});

describe("owner phone as the shop server", () => {
  it("the hub applies the owner's refund rule: a helper's cash refund is rejected by default and accepted within the owner's limit", async () => {
    const paid = helper.make(sale("prod-maggi", 2, "all"));
    await helper.sync();
    const bare = helper.make({ k: "REVERSAL", targetId: paid.id });
    await helper.sync();
    expect(helper.state.get(bare.id)).toBe("rejected");
    owner.absorb();
    expect(owner.core.book.reversedBy.has(paid.id)).toBe(false); // the money did not go back on the owner's book
    // the owner allows helper refunds up to Rs 50; the helper sees that rule, then refunds again
    await owner.make({ k: "POLICY_SET", helperRefund: { enabled: true, maxPaise: 5000 } });
    await helper.sync();
    const again = helper.make({ k: "REVERSAL", targetId: paid.id });
    await helper.sync();
    expect(helper.state.get(again.id)).toBe("synced");
    owner.absorb();
    expect(owner.core.book.reversedBy.has(paid.id)).toBe(true);
  });
  it("a helper cancelling an unpaid (udhaar) sale is not a cash refund and is accepted", async () => {
    const credit = helper.make(sale("prod-maggi", 1, 0, "cust-ramesh"));
    const rv = helper.make({ k: "REVERSAL", targetId: credit.id });
    await helper.sync();
    expect(helper.state.get(rv.id)).toBe("synced");
  });
  it("helper joins with a single-use code and receives the owner's book", () => {
    expect(helper.core.events.size).toBe(2);
    expect(helper.core.book.products.get("prod-maggi")?.name).toBe("Maggi");
  });
  it("a code works once; a wrong code fails; helper cannot create invites by itself (no API for it)", async () => {
    const inv = await owner.hub.createInvite();
    expect((await owner.hub.handle({ op: "join", code: inv.code, name: "A", deviceName: "p" })).status).toBe(200);
    expect(((await owner.hub.handle({ op: "join", code: inv.code, name: "B", deviceName: "q" })).body as { error: string }).error).toBe("code_used");
    expect(((await owner.hub.handle({ op: "join", code: "ZZZZZZZZ", name: "B", deviceName: "q" })).body as { error: string }).error).toBe("bad_code");
  });
  it("both phones offline and busy, then they meet: nothing lost, same book on both", async () => {
    helper.online = false;
    for (let i = 0; i < 20; i++) helper.make(sale("prod-maggi", 1, "all"));
    helper.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 20000 });
    for (let i = 0; i < 10; i++) await owner.make(sale("prod-maggi", 2, "all"));
    expect((await helper.sync()).state).toBe("offline");
    helper.online = true;
    expect((await helper.sync()).state).toBe("ok");
    owner.absorb();
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
    expect(summarize(owner.core.book).salesPaise).toBe(20 * 1000 + 10 * 2000);
    expect(owner.core.events.size).toBe(2 + 21 + 10);
  });
  it("competing absolute edits to the same customer balance and the same stock item are both kept and flagged on both phones", async () => {
    await owner.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 68 });
    await owner.make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 75000 });
    helper.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 69 });
    helper.make({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 78000 });
    await helper.sync(); owner.absorb();
    for (const p of [owner, helper]) {
      const open = p.core.book.conflicts.filter((c) => c.open);
      expect(open.map((c) => c.entity).sort()).toEqual(["due:cust-ramesh", "stock:prod-maggi"]);
    }
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });
  it("only the owner resolves: the owner's RESOLUTION reaches the helper, a helper's is rejected", async () => {
    await owner.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 68 });
    helper.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 69 });
    await helper.sync(); owner.absorb();
    const c = owner.core.book.conflicts.find((x) => x.open)!;
    const bad = helper.make({ k: "RESOLUTION", entity: c.entity, decision: "value", value: 69, resolves: c.memberIds });
    await helper.sync();
    expect(helper.state.get(bad.id)).toBe("rejected");
    await owner.make({ k: "RESOLUTION", entity: c.entity, decision: "value", value: 68, resolves: c.memberIds });
    await helper.sync(); owner.absorb();
    expect(owner.core.book.conflicts.filter((x) => x.open)).toHaveLength(0);
    expect(helper.core.book.conflicts.filter((x) => x.open)).toHaveLength(0);
    // (the helper's phone still shows its own refused entry as refused; the owner's book never contained it)
    expect(owner.log.rows.some((r) => r.ev.id === bad.id)).toBe(false);
  });
  it("the helper's phone never receives cost data", async () => {
    await owner.make({ k: "PRODUCT_SAVED", ...maggi, productId: "prod-x", name: "X", isNew: true, costPaise: 700 });
    await helper.sync();
    const copy = [...helper.core.events.values()].filter((e) => e.data.k === "PRODUCT_SAVED");
    expect(copy.length).toBe(2);
    expect(JSON.stringify(copy)).not.toContain("costPaise");
    const forged = helper.make({ k: "PRODUCT_SAVED", ...maggi, productId: "prod-y", name: "Y", isNew: true, costPaise: 1 });
    await helper.sync();
    expect(helper.state.get(forged.id)).toBe("rejected");
  });
  it("a lost reply is retried and stored once", async () => {
    helper.make(sale("prod-maggi", 3, "all")); helper.dropAcks = 1;
    expect((await helper.sync()).state).toBe("offline");
    expect((await helper.sync()).state).toBe("ok");
    expect(owner.log.rows.filter((r) => r.ev.deviceId === helper.creds.deviceId)).toHaveLength(1);
  });
  it("a removed helper is refused", async () => {
    await owner.hub.revoke(helper.creds.deviceId);
    helper.make(sale("prod-maggi", 1, "all"));
    expect((await helper.sync()).state).toBe("revoked");
  });
  it("a wrong token, a forged actor and a skipped sequence are not accepted", async () => {
    const bad = await owner.hub.handle({ op: "pull", token: "nope", after: 0, limit: 10 });
    expect(bad.status).toBe(401);
    const e = helper.core.create(sale("prod-maggi", 1, "all"));
    const forged = { ...e, actorId: owner.creds.memberId };
    const r = (await owner.hub.handle({ op: "push", token: helper.creds.token, events: [forged] })).body as { acks: Ack[] };
    expect(r.acks[0].status).toBe("rejected");
    const e2 = helper.core.create(sale("prod-maggi", 1, "all")); const e3 = helper.core.create(sale("prod-maggi", 1, "all"));
    const r2 = (await owner.hub.handle({ op: "push", token: helper.creds.token, events: [e3] })).body as { acks: Ack[] };
    expect(r2.acks[0].status).toBe("gap");
    void e2;
  });
  it("hundreds of events and concurrent requests keep the owner's log consistent", async () => {
    for (let i = 0; i < 400; i++) helper.make(sale("prod-maggi", 1, "all"));
    await Promise.all([helper.sync(), owner.hub.handle({ op: "pull", token: helper.creds.token, after: 0, limit: 50 })]);
    await helper.sync(); owner.absorb();
    expect(owner.log.rows.filter((r) => r.ev.deviceId === helper.creds.deviceId)).toHaveLength(400);
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });
});
