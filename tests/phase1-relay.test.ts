// Phase 1 connectivity scenarios 1-5 plus relay attacks. Real Store (in-memory SQLite) and real cryptography.
// SIMULATED: the radio. A "nearby link" here is a function call that copies JSON; real Bluetooth / Nearby hardware is NOT tested.
import { beforeEach, describe, expect, it } from "vitest";
import { ApiError, Store, type Auth } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { fingerprint, summarize } from "@/core/ledger/project";
import type { Ev, EventData } from "@/core/ledger/types";
import { newIdentity, open, signEvent, type Identity } from "@/core/sync/crypto";
import { acceptFromPeer, acceptRelayedPage, envelopesFor, makeSummary, relayBatch, verifyAcks, type Directory, type Envelope } from "@/core/sync/nearby";
import { maggi, sale } from "./helpers";

const wire = <T,>(x: T): T => JSON.parse(JSON.stringify(x));
const codeOf = (fn: () => unknown): string => { try { fn(); return "no error"; } catch (e) { return e instanceof ApiError ? e.code : String(e); } };

class Phone {
  core: DeviceCore; id: Identity = newIdentity(); synced = new Set<string>(); held: Envelope[] = []; cursor = 0; online = true;
  constructor(public store: Store, public auth: Auth & { token: string }, public clock = 1_000) {
    this.core = new DeviceCore({ deviceId: auth.deviceId, deviceName: auth.deviceName, actorId: auth.memberId, actorName: auth.memberName, role: auth.role }, () => this.clock++);
    store.registerKey(store.auth(auth.token), this.id.pub);
  }
  make(data: EventData, o?: { opId?: string }): Ev { const e = this.core.create(data, o); const signed = signEvent(e, this.id.seed); this.core.events.set(e.id, signed); return signed; }
  get a() { return this.store.auth(this.auth.token); }
  /** direct (own-token) sync with the server: push mine, pull everything */
  cloudSync() {
    const mine = [...this.core.events.values()].filter((e) => e.deviceId === this.auth.deviceId && !this.synced.has(e.id)).sort((x, y) => x.seq - y.seq);
    const r = this.store.push(this.a, wire(mine));
    for (const k of r.acks) if (k.status === "accepted" || k.status === "duplicate") this.synced.add(k.id);
    for (let more = true; more;) { const p = this.store.pull(this.a, this.cursor, 300); for (const e of wire(p.events.map((x) => x.ev)) as Ev[]) if (e.seq === (this.core.known[e.deviceId] ?? 0) + 1) this.core.ingest([e]); this.cursor = p.nextCursor; more = p.hasMore; }
    return r.acks;
  }
}
const directory = (s: Store, p: Phone): Directory => wire(s.directory(p.a)) as unknown as Directory;
/** nearby exchange, both directions, one round */
function nearby(from: Phone, to: Phone, dir: Directory) {
  const envs = envelopesFor(from.core, makeSummary(to.core, from.auth.shopId), { serverKey: dir.serverKey });
  const r = acceptFromPeer(to.core, wire(envs), { directory: dir });
  to.held.push(...r.accepted);
  return r;
}

let loginSeq = 0;
/** The owner adds a helper account, and the helper logs in on their phone (replaces the removed invite code). */
const joinAs = (st: Store, a: Parameters<Store["addHelper"]>[0], name: string, deviceName: string) => {
  const login = `h${++loginSeq}@test.com`;
  st.addHelper(a, { name, login, password: "pass1234" });
  return st.login({ login, password: "pass1234", deviceName });
};
let store: Store, owner: Phone, helper: Phone;
const seed = () => {
  store = new Store(":memory:");
  const c = store.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
  owner = new Phone(store, { ...store.auth(c.token), token: c.token });
  const j = joinAs(store, owner.a, "Raju", "Helper phone");
  helper = new Phone(store, { ...store.auth(j.token), token: j.token }, 5_000);
  owner.make({ k: "PRODUCT_SAVED", ...maggi, costPaise: 700 });
  owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  owner.cloudSync(); helper.cloudSync();
};
beforeEach(seed);

describe("scenario 1: solo owner", () => {
  it("works with no helper and no network, then uploads and reconciles when the network returns", () => {
    const s = new Store(":memory:"); const c = s.createShop({ shopName: "Solo", ownerName: "Meena", deviceName: "p" });
    const solo = new Phone(s, { ...s.auth(c.token), token: c.token });
    solo.make({ k: "PRODUCT_SAVED", ...maggi }); for (let i = 0; i < 5; i++) solo.make(sale("prod-maggi", 2, "all"));
    expect(solo.core.book.stock.get("prod-maggi")!.value).toBe(90);          // balance correct before any upload
    expect(s.latest(solo.auth.shopId)).toBe(0);                                // nothing reached the server yet
    solo.cloudSync();
    expect(s.latest(solo.auth.shopId)).toBe(6);
    expect(s.report(solo.a).sales.totalPaise).toBe(10_000);
    expect(s.backup).toBeTypeOf("function");
  });
});

describe("scenario 2: both online", () => {
  it("each phone saves locally, uploads, and the other receives it", () => {
    owner.make(sale("prod-maggi", 10, "all")); owner.cloudSync();
    helper.make(sale("prod-maggi", 20, "all")); helper.cloudSync(); owner.cloudSync();
    expect(owner.core.book.stock.get("prod-maggi")!.value).toBe(70); expect(helper.core.book.stock.get("prod-maggi")!.value).toBe(70);
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });
});

describe("scenario 3: owner offline, helper online, phones nearby", () => {
  it("helper relays the owner's entries to the cloud and the cloud's changes back, sealed; helper learns no owner-only data", () => {
    const dir = directory(store, helper);
    owner.make(sale("prod-maggi", 10, "all"));
    owner.make({ k: "PRODUCT_SAVED", ...maggi, productId: "prod-tea", name: "Tea", isNew: true, costPaise: 3100, openingBase: 40 });
    helper.make(sale("prod-maggi", 20, "all")); helper.cloudSync();     // the helper IS online
    // 1. owner -> helper over the nearby link (owner-only cost data rides sealed to the SERVER)
    const r = nearby(owner, helper, dir);
    expect(r.rejected).toEqual([]); expect(r.accepted.length).toBe(2);
    const helperView = JSON.stringify([...helper.core.events.values()]);
    expect(helperView).not.toContain("costPaise");                          // helper never saw any cost price (a bare "3100" can appear by chance inside a signature)
    expect(JSON.stringify(helper.held.map((h) => h.ev))).not.toContain("costPaise");
    // 2. helper forwards to the cloud with ITS token; the cloud validates the ORIGIN (owner) device and signature
    const up = store.relayPush(helper.a, wire(relayBatch(helper.held, helper.auth.deviceId)));
    expect(up.acks.map((k) => k.status)).toEqual(["accepted", "accepted"]);
    const tea = store.pull(owner.a, 0, 500).events.find((x) => x.ev.data.k === "PRODUCT_SAVED" && (x.ev.data as { productId: string }).productId === "prod-tea")!;
    expect((tea.ev.data as { costPaise?: number }).costPaise).toBe(3100);   // the cloud holds the full, authentic entry
    // 3. genuine acknowledgements travel back to the owner; an invented one is refused
    const good = verifyAcks(owner.auth.shopId, wire(up.acks), up.serverKey);
    expect(good.length).toBe(2);
    const forged = wire(up.acks).map((k) => ({ ...k, status: "accepted", cursor: 999 }));
    expect(verifyAcks(owner.auth.shopId, forged, up.serverKey).length).toBe(0);
    for (const k of good) owner.synced.add(k.id);
    // 4. cloud changes for the owner (the helper's sale) travel sealed through the helper
    const page = store.relayPull(helper.a, owner.auth.deviceId, owner.cursor, 300);
    expect(JSON.stringify(page)).not.toContain("Raju");                     // opaque to the relay
    expect(() => open(page.sealed, helper.id.seed)).toThrow();              // the helper cannot open it
    const got = acceptRelayedPage(owner.core, wire(page), { seed: owner.id.seed, serverKey: page.serverKey, shopId: owner.auth.shopId });
    expect(got.merged).toBeGreaterThan(0);
    expect(owner.core.book.stock.get("prod-maggi")!.value).toBe(70);
    expect(helper.core.book.stock.get("prod-maggi")!.value).toBe(70);
    expect(summarize(owner.core.book).salesPaise).toBe(summarize(helper.core.book).salesPaise);
    // 5. when the owner is online again nothing is counted twice
    const before = store.latest(owner.auth.shopId); owner.cloudSync(); expect(store.latest(owner.auth.shopId)).toBe(before);
    const dup = store.relayPush(helper.a, wire(relayBatch(helper.held, helper.auth.deviceId)));
    expect(dup.acks.every((k) => k.status === "duplicate")).toBe(true);
    expect(store.latest(owner.auth.shopId)).toBe(before);
  });
});

describe("scenario 4: helper offline, owner online (the owner's phone is the gateway)", () => {
  it("helper's entries reach the cloud through the owner; the helper gets cloud changes sealed", () => {
    const dir = directory(store, owner);
    helper.make(sale("prod-maggi", 20, "all")); helper.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 });
    owner.make({ k: "CREDIT_GIVEN", customerId: "cust-ramesh", amountPaise: 50000 }); owner.cloudSync();
    nearby(helper, owner, dir);
    const up = store.relayPush(owner.a, wire(relayBatch(owner.held, owner.auth.deviceId)));
    expect(up.acks.every((k) => k.status === "accepted")).toBe(true);
    expect(verifyAcks(helper.auth.shopId, wire(up.acks), up.serverKey).length).toBe(2);
    const page = store.relayPull(owner.a, helper.auth.deviceId, helper.cursor, 300);
    expect(() => open(page.sealed, owner.id.seed)).toThrow();
    acceptRelayedPage(helper.core, wire(page), { seed: helper.id.seed, serverKey: page.serverKey, shopId: helper.auth.shopId });
    owner.cloudSync();
    expect(helper.core.book.due.get("cust-ramesh")!.value).toBe(100000 + 50000 - 30000);
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });
});

describe("scenario 5: both offline", () => {
  it("A: nearby, no internet at all: both exchange missing entries and balances match; cloud stays pending, never duplicated later", () => {
    const dir = directory(store, owner);
    owner.make(sale("prod-maggi", 10, "all")); helper.make(sale("prod-maggi", 20, "all"));
    nearby(owner, helper, dir); nearby(helper, owner, dir);
    for (const p of [owner, helper]) expect(p.core.book.stock.get("prod-maggi")!.value).toBe(70);
    expect(store.latest(owner.auth.shopId)).toBe(2);                        // still only the seed entries: cloud untouched
    owner.cloudSync(); helper.cloudSync(); owner.cloudSync();
    expect(store.latest(owner.auth.shopId)).toBe(4);
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
    nearby(owner, helper, dir); expect(helper.core.events.size).toBe(4);   // second exchange adds nothing
  });
  it("B: physically apart: each uploads when it gets a network; both end identical", () => {
    owner.make(sale("prod-maggi", 10, "all")); owner.make({ k: "CREDIT_GIVEN", customerId: "cust-ramesh", amountPaise: 50000 });
    helper.make(sale("prod-maggi", 20, "all")); helper.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 });
    owner.cloudSync();                                                      // owner reconnects first
    expect(helper.core.book.due.get("cust-ramesh")!.value).toBe(70000);    // helper sees only its own payment so far, and is NOT told the owner's entries exist
    helper.cloudSync(); owner.cloudSync();
    for (const p of [owner, helper]) { expect(p.core.book.stock.get("prod-maggi")!.value).toBe(70); expect(p.core.book.due.get("cust-ramesh")!.value).toBe(120000); }
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });
  it("nearby entries arriving out of order wait for the missing one instead of leaving a false 'seen up to N'", () => {
    const dir = directory(store, owner);
    const e1 = owner.make(sale("prod-maggi", 1, "all")), e2 = owner.make(sale("prod-maggi", 1, "all")), e3 = owner.make(sale("prod-maggi", 1, "all"));
    const r1 = acceptFromPeer(helper.core, wire([{ ev: e3, hops: 0 }, { ev: e2, hops: 0 }] as Envelope[]), { directory: dir });
    expect(r1.accepted.length).toBe(0); expect(r1.deferred).toBe(2);
    const r2 = acceptFromPeer(helper.core, wire([{ ev: e3, hops: 0 }, { ev: e2, hops: 0 }, { ev: e1, hops: 0 }] as Envelope[]), { directory: dir });
    expect(r2.accepted.length).toBe(3);
  });
  it("one phone's clock a day wrong changes nothing", () => {
    helper.clock += 86_400_000; owner.make(sale("prod-maggi", 10, "all")); helper.make(sale("prod-maggi", 20, "all"));
    owner.cloudSync(); helper.cloudSync(); owner.cloudSync();
    expect(owner.core.book.stock.get("prod-maggi")!.value).toBe(70); expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });
});

describe("a relay is never trusted", () => {
  it("an entry altered by the relay is rejected, and the real one can still arrive later", () => {
    const dir = directory(store, helper);
    const e = owner.make(sale("prod-maggi", 10, "all"));
    nearby(owner, helper, dir);
    const env = wire(helper.held)[0] as Envelope; (env.ev.data as { lines: { qtyBase: number }[] }).lines[0].qtyBase = 9;   // still a valid sale, so only the signature can catch it
    const r = store.relayPush(helper.a, [env]);
    expect(r.acks[0].status).toBe("rejected");
    expect((r.acks[0] as { reason: string }).reason).toMatch(/signature/);
    const ok = store.relayPush(helper.a, wire(helper.held));
    expect(ok.acks[0].status).toBe("accepted");                             // the forged copy did NOT burn the real entry's sequence number
    void e;
  });
  it("a relay cannot push entries of a phone that has no registered key, of a removed phone, or of another shop", () => {
    const o2 = new Store(":memory:"); const c2 = o2.createShop({ shopName: "Other", ownerName: "X", deviceName: "p" });
    const other = new Phone(o2, { ...o2.auth(c2.token), token: c2.token }); const foreign = other.make(sale("prod-maggi", 1, "all"));
    expect(store.relayPush(helper.a, [foreign]).acks[0].status).toBe("rejected");
    const j = joinAs(store, owner.a, "Old", "old phone");
    const oldPhone = new DeviceCore({ deviceId: j.deviceId, deviceName: j.deviceName, actorId: j.memberId, actorName: j.memberName, role: "helper" });
    const unsigned = oldPhone.create(sale("prod-maggi", 1, "all"));
    const r = store.relayPush(helper.a, [unsigned]);
    expect(r.acks[0]).toMatchObject({ status: "rejected" }); expect((r.acks[0] as { reason: string }).reason).toMatch(/no registered key/);
    owner.make(sale("prod-maggi", 1, "all")); store.revoke(owner.a, helper.auth.deviceId);
    const stranger = new Phone(store, (() => { const k = joinAs(store, owner.a, "Z", "z"); return { ...store.auth(k.token), token: k.token }; })());
    store.revoke(owner.a, stranger.auth.deviceId);
    const sig = stranger.make(sale("prod-maggi", 1, "all"));
    expect(store.relayPush(owner.a, [sig]).acks[0]).toMatchObject({ status: "rejected" });
  });
  it("an entry may be forwarded by one phone only (no relay loops or chains)", () => {
    const dir = directory(store, helper); owner.make(sale("prod-maggi", 1, "all")); nearby(owner, helper, dir);
    const env = wire(helper.held)[0] as Envelope; env.hops = 2;
    expect(store.relayPush(helper.a, [env]).acks[0]).toMatchObject({ status: "rejected" });
    expect(() => relayBatch(helper.held, helper.auth.deviceId)).not.toThrow();
  });
  it("a page the server did not sign, or addressed to someone else, is refused", () => {
    const page = wire(store.relayPull(helper.a, owner.auth.deviceId, 0, 300)) as ReturnType<Store["relayPull"]>;
    const ctx = { seed: owner.id.seed, serverKey: page.serverKey, shopId: owner.auth.shopId };
    expect(() => acceptRelayedPage(owner.core, { ...page, serverSig: "0".repeat(128) }, ctx)).toThrow(/signature/);
    expect(() => acceptRelayedPage(helper.core, page, { ...ctx, seed: helper.id.seed })).toThrow(/another phone/);
    const tampered = wire(page); tampered.sealed.c = tampered.sealed.c.slice(0, -2) + (tampered.sealed.c.endsWith("00") ? "11" : "00");
    expect(() => acceptRelayedPage(owner.core, tampered, ctx)).toThrow();
  });
  it("shops are isolated: another shop's owner cannot pull, relay-pull or learn about this shop", () => {
    const o2 = new Store(":memory:"); void o2;
    const c2 = store.createShop({ shopName: "Other", ownerName: "X", deviceName: "p" }); const a2 = store.auth(c2.token);
    expect(store.pull(a2, 0, 500).events).toEqual([]);
    expect(() => store.relayPull(a2, owner.auth.deviceId, 0)).toThrow(ApiError);
    expect(store.report(a2).sales.count).toBe(0);
    expect(store.directory(a2).devices.length).toBe(1);
  });
  it("a phone's registered key cannot be replaced (a stolen token cannot swap it)", () => {
    expect(codeOf(() => store.registerKey(helper.a, newIdentity().pub))).toBe("key_exists");
    expect(store.registerKey(helper.a, helper.id.pub)).toMatchObject({ ok: true });
  });
});

describe("owner-controlled permissions", () => {
  it("a switched-off ability is refused by the server and by nearby phones, kept for review, and the owner is never restricted", () => {
    const helperMember = store.members(owner.a).find((m) => m.role === "helper")!;
    expect(codeOf(() => store.setPermissions(helper.a, helperMember.id, ["sell"]))).toBe("owner_only");
    store.setPermissions(owner.a, helperMember.id, ["sell"]);
    const s1 = helper.make(sale("prod-maggi", 1, "all")); const r = helper.cloudSync();
    expect(r.find((k) => k.id === s1.id)).toMatchObject({ status: "rejected" });
    expect(store.quarantined(owner.a).some((q) => /switched off/.test(String(q.reason)))).toBe(true);
    const dir = directory(store, owner); const e = helper.make(sale("prod-maggi", 1, "all"));
    expect(acceptFromPeer(owner.core, wire([{ ev: e, hops: 0 }] as Envelope[]), { directory: dir }).rejected[0].reason).toMatch(/switched off/);
    helper.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 100 });                 // other abilities untouched
    expect(helper.cloudSync().some((k) => k.status === "accepted")).toBe(true);
    expect(codeOf(() => store.setPermissions(owner.a, owner.auth.memberId, ["sell"]))).toBe("owner_unrestricted");
    expect(codeOf(() => store.setPermissions(owner.a, helperMember.id, ["fly"]))).toBe("bad_input");
    expect(store.activity(owner.a).some((x) => x.action === "permissions_changed")).toBe(true);
  });
  it("reports: owner sees cost, valuation and profit; a helper sees none of it", () => {
    owner.make(sale("prod-maggi", 10, "all")); owner.cloudSync();
    const o = store.report(owner.a), h = store.report(helper.a);
    expect(o.profit?.grossPaise).toBe(10 * (1000 - 700)); expect(o.inventory.valuationPaise).toBeGreaterThan(0);
    expect(h.profit).toBeNull(); expect(h.inventory.valuationPaise).toBe(0);
    expect(o.byActor.find((a) => a.name === "Meena")?.salesPaise).toBe(10_000);
  });
});
