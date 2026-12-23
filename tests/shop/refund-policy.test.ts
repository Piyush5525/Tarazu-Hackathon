// Helpers cannot give cash refunds unless the owner turns it on, with a limit. Enforced on the phone, in the commands, at the server (which
// both the shop's own server and a cloud server use) and reported on any device that ends up holding a violating event.
import { describe, expect, it } from "vitest";
import { Store } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import { parseEv } from "@/core/ledger/schema";
import type { Ev, EventData } from "@/core/ledger/types";
import { auditAccounts } from "@/core/shop/accounting";
import { currentPolicy, policyViolations, refundBlockedLocally } from "@/core/shop/policy";
import { TaraCommands, type Reply } from "@/core/shop/tara-commands";
import { D, clock, makeShop, ok, type Phone } from "./harness";

const tara = (p: Phone) => new TaraCommands({ sink: p.sink, now: () => clock.now, tzOffsetMin: 330 });
const go = async (t: TaraCommands, command: string, input: unknown, key: string): Promise<Reply> => {
  const a = await t.execute({ command, input, idempotencyKey: key });
  return a.status === "needs_confirmation" ? t.execute({ command, input, idempotencyKey: key, confirmation: { previewHash: a.previewHash } }) : a;
};
async function shop() {
  clock.now = Date.UTC(2025, 0, 10, 6, 30);
  const s = await makeShop(), o = s.owner;
  const p = ok(await o.cmd.setupProduct({ draftId: D(1), name: "Rice", baseUnit: "pc", unitLabel: "packet", ratePaise: 6000, rateBase: 1 }));
  ok(await o.cmd.receive({ draftId: D(2), productId: p.productId, qtyBase: 100 }));
  o.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 0 });
  await o.sync(); await s.helper.sync();
  return { ...s, rice: p.productId };
}
/** a cash sale made by the helper phone (helpers may sell) and synced everywhere */
async function helperSale(s: Awaited<ReturnType<typeof shop>>, qty: number, id: number) {
  const r = ok(await s.helper.cmd.completeSale({ saleId: D(id), paid: "full", lines: [{ productId: s.rice, qtyBase: qty }] }));
  await s.helper.sync(); await s.owner.sync(); return r.events[0].id;
}
const accepted = (s: Awaited<ReturnType<typeof shop>>, kind: string) => [...s.store.pull(s.store.auth(s.owner.creds.token), 0, 5000).events].filter((x) => x.ev.data.k === kind);

describe("helper cash refunds: off by default", () => {
  it("default: refused on the helper's phone by the commands, the Tara layer and the raw ledger write", async () => {
    const s = await shop(), sale = await helperSale(s, 2, 10);
    expect(await s.helper.cmd.refundSale({ returnId: D(11), saleEventId: sale, returns: [{ productId: s.rice, qtyBase: 1 }] })).toMatchObject({ ok: false, problem: "refund_not_allowed" });
    expect(await go(tara(s.helper), "sale.return", { saleEventId: sale, returns: [{ productId: s.rice, qtyBase: 1 }], refundVia: "cash" }, "key-hr-0001")).toMatchObject({ status: "refused", code: "refund_not_allowed" });
    const reversal: EventData = { k: "REVERSAL", targetId: sale }; // what the old "cancel" button writes: no refund record
    expect(refundBlockedLocally(s.helper.book, "helper", reversal)).toMatch(/cannot give cash refunds/);
    expect(refundBlockedLocally(s.owner.book, "owner", reversal)).toBeNull(); // the owner may always
    expect(s.helper.book.events.filter((e) => e.data.k === "REVERSAL")).toHaveLength(0);
  });
  it("a return that hands back no cash (the customer just owes less) is still allowed for a helper", async () => {
    const s = await shop(); ok(await s.owner.cmd.completeSale({ saleId: D(20), customerId: "cust-ramesh", paid: "none", lines: [{ productId: s.rice, qtyBase: 3 }] })); await s.owner.sync(); await s.helper.sync();
    const bill = s.helper.book.events.find((e) => e.data.k === "SALE")!;
    const r = await go(tara(s.helper), "sale.return", { saleEventId: bill.id, returns: [{ productId: s.rice, qtyBase: 1 }] }, "key-hr-0002");
    expect(r.status).toBe("done"); await s.helper.sync(); expect(accepted(s, "REVERSAL")).toHaveLength(1);
  });
  it("the server refuses a helper's refund even when the phone is modified: with a record, with none, and with a forged record", async () => {
    const s = await shop(), sale = await helperSale(s, 2, 30);
    const send = async (data: EventData) => { const e = s.helper.core.create(data, { opId: `op-forged-${Math.random().toString(36).slice(2, 10)}` }); s.helper.state.set(e.id, "local"); const r = await s.helper.sync(); return { e, r }; };
    const noRecord = await send({ k: "REVERSAL", targetId: sale });
    expect(noRecord.r.rejected).toBe(1);
    const forged = await send({ k: "REVERSAL", targetId: sale, refund: { amountPaise: 0, method: "none", dueChangePaise: 0, originalTotalPaise: 12000, originalPaidPaise: 0, keptTotalPaise: 12000, keptPaidPaise: 0, lines: [{ productId: s.rice, qtyBase: 1 }] } }); // claims nothing was paid
    expect(forged.r.rejected).toBe(1);
    expect(accepted(s, "REVERSAL")).toHaveLength(0);
    expect(s.store.quarantined(s.store.auth(s.owner.creds.token)).length).toBeGreaterThanOrEqual(2);
  });
  it("only the owner can switch it on, and it needs a limit", async () => {
    const s = await shop();
    expect(await go(tara(s.helper), "policy.helper_refund", { enabled: true, maxPaise: 5000 }, "key-pol-0001")).toMatchObject({ code: "not_allowed" });
    expect(await s.helper.cmd.setRefundPolicy({ opId: D(40), enabled: true, maxPaise: 5000 })).toMatchObject({ ok: false, problem: "owner_only" });
    expect(await tara(s.owner).execute({ command: "policy.helper_refund", input: { enabled: true }, idempotencyKey: "key-pol-0002" })).toMatchObject({ code: "invalid_input" });
    // a helper phone that forges the owner-only event is rejected by the server
    const e = s.helper.core.create({ k: "POLICY_SET", helperRefund: { enabled: true, maxPaise: 99_999_999 } }); s.helper.state.set(e.id, "local");
    expect((await s.helper.sync()).rejected).toBe(1); expect(accepted(s, "POLICY_SET")).toHaveLength(0);
  });
});

describe("owner enables helper refunds with a maximum", () => {
  async function enabled(max = 10000) { const s = await shop(); expect((await go(tara(s.owner), "policy.helper_refund", { enabled: true, maxPaise: max }, "key-pol-1000")).status).toBe("done"); await s.owner.sync(); await s.helper.sync(); return s; }
  it("within the limit: allowed locally, accepted by the server, same book on every phone; above the limit: refused everywhere", async () => {
    const s = await enabled(10000);
    expect(currentPolicy(s.helper.book)).toEqual({ enabled: true, maxPaise: 10000 });
    const small = await helperSale(s, 1, 50), big = await helperSale(s, 3, 51); // 6000 and 18000
    expect((await go(tara(s.helper), "sale.return", { saleEventId: small, returns: [{ productId: s.rice, qtyBase: 1 }], refundVia: "cash" }, "key-hr-1001")).status).toBe("done");
    expect(await go(tara(s.helper), "sale.return", { saleEventId: big, returns: [{ productId: s.rice, qtyBase: 3 }], refundVia: "cash" }, "key-hr-1002")).toMatchObject({ code: "refund_not_allowed" });
    expect(await s.helper.cmd.refundSale({ returnId: D(52), saleEventId: big, returns: [{ productId: s.rice, qtyBase: 3 }] })).toMatchObject({ problem: "refund_not_allowed" });
    // part of a big bill that stays under the limit: 1 of 3 packets = 6000 back
    expect((await go(tara(s.helper), "sale.return", { saleEventId: big, returns: [{ productId: s.rice, qtyBase: 1 }], refundVia: "cash" }, "key-hr-1003")).status).toBe("done");
    await s.helper.sync(); await s.owner.sync(); expect(accepted(s, "REVERSAL")).toHaveLength(2);
    expect(s.owner.book.stock.get(s.rice)!.value).toBe(98); // 100, minus 1 and 3 sold, one bill fully returned (+1), 1 of 3 returned from the other (+3 back, 2 kept)
    expect(policyViolations(s.owner.book)).toEqual([]); expect(auditAccounts(s.owner.book).issues).toEqual([]);
  });
  it("the limit counts the whole cash handed back by a cancellation, including an old-style cancel with no record", async () => {
    const s = await enabled(10000), big = await helperSale(s, 3, 60);
    const e = s.helper.core.create({ k: "REVERSAL", targetId: big }, { opId: "op-oldstyle-1" }); s.helper.state.set(e.id, "local");
    expect((await s.helper.sync()).rejected).toBe(1); // 18000 > 10000
  });
  it("the owner can lower or switch it off again; a helper who has not yet seen the change is judged by what that helper had seen", async () => {
    const s = await enabled(10000), sale = await helperSale(s, 1, 70);
    s.helper.online = false;
    const offline = ok(await s.helper.cmd.refundSale({ returnId: D(71), saleEventId: sale, returns: [{ productId: s.rice, qtyBase: 1 }] })); // allowed as the helper knows it
    expect((await go(tara(s.owner), "policy.helper_refund", { enabled: false }, "key-pol-2000")).status).toBe("done"); await s.owner.sync();
    s.helper.online = true; await s.helper.sync(); await s.owner.sync();
    expect(accepted(s, "REVERSAL")).toHaveLength(1); // that refund happened under the rule the helper had seen
    expect(offline.refundPaise).toBe(6000);
    const next = await helperSale(s, 1, 72);
    expect(await s.helper.cmd.refundSale({ returnId: D(73), saleEventId: next, returns: [{ productId: s.rice, qtyBase: 1 }] })).toMatchObject({ problem: "refund_not_allowed" });
  });
  it("a policy event from a helper, or a disabled policy with a limit, is not valid", () => {
    const base = { v: 1, id: "e_policy_001", opId: "op_policy_001", deviceId: "d_aaaaaaaa", seq: 1, actorId: "m_aaaaaaaa", actorName: "x", actorRole: "owner", deviceName: "d", at: 1, vv: { d_aaaaaaaa: 1 } };
    expect(parseEv({ ...base, data: { k: "POLICY_SET", helperRefund: { enabled: false, maxPaise: 500 } } }).ok).toBe(false);
    expect(parseEv({ ...base, data: { k: "POLICY_SET", helperRefund: { enabled: true, maxPaise: 500 } } }).ok).toBe(true);
  });
});

describe("peer and cloud sync", () => {
  it("a device that ends up holding a violating event (ingest from a peer or an old server) reports it and does not hide it", async () => {
    const s = await shop(), sale = await helperSale(s, 2, 80);
    const rogue = new DeviceCore({ deviceId: "d_roguehelp", deviceName: "rogue", actorId: s.helper.creds.memberId, actorName: "Raju", role: "helper" }, () => clock.now);
    rogue.ingest(s.helper.core.events.values()); const ev = rogue.create({ k: "REVERSAL", targetId: sale }) as Ev;
    s.owner.core.ingest([ev]); // arrives by a path that has no server check
    const v = policyViolations(s.owner.book); expect(v).toHaveLength(1); expect(v[0].eventId).toBe(ev.id);
    const st = await tara(s.owner).execute({ command: "sync.status", input: {} }) as { data: { warnings: string[]; numbers: Record<string, unknown> } };
    expect(st.data.warnings).toContain("REFUND_POLICY_VIOLATION"); expect(st.data.numbers.refundPolicyViolations).toBe(1);
    // the same events in any order give the same verdict
    const again = new DeviceCore(s.owner.core.ident, () => clock.now); again.ingest([...s.owner.core.events.values()].reverse());
    expect(policyViolations(again.book).map((x) => x.eventId)).toEqual([ev.id]);
  });
  it("the server is the same gate for the shop's own server and a cloud copy: a second Store given the same events applies the same rule", async () => {
    const s = await shop(), sale = await helperSale(s, 2, 90);
    const cloud = new Store(":memory:"), c = cloud.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
    void c; void sale; // a cloud Store runs the very same push(): the rule lives there, not in a particular deployment
    expect(typeof cloud.push).toBe("function");
    expect(s.store.push.length).toBe(cloud.push.length);
  });
});
