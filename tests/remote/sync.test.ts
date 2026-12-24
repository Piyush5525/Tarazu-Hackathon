// Phones that are never online together, meeting only through the relay. Numbers in the test names are the scenarios of the work order.
import "fake-indexeddb/auto"; // before anything that loads Dexie
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as remote from "@/core/sync/remote";
import { fingerprint as bookPrint } from "@/core/ledger/project";
import type { EventData } from "@/core/ledger/types";
import { MAGGI, maggi, pay, raju, RAJU, sale, stockIn } from "./shop";
import { Expected } from "./ledger";
import { join, ownerPhone, Relay, type Phone } from "./world";

let relay: Relay, O: Phone, want: Expected;
// a test that runs out of time keeps running into the next one and spoils its shop, so these whole-shop runs get room on a busy computer
vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => { relay = new Relay(); O = await ownerPhone(relay); await O.make(maggi()); await O.make(raju()); want = new Expected(); want.stock.set(MAGGI, 100); want.due.set(RAJU, 100_000); });
const settle = async (...p: Phone[]) => { for (let i = 0; i < 3; i++) for (const x of p) expect((await x.sync()).state).toBe("ok"); };
const same = (...p: Phone[]) => { for (const x of p) want.check(x); };
const off = (...p: Phone[]) => { for (const x of p) x.online = false; };
const on = (...p: Phone[]) => { for (const x of p) x.online = true; };

describe("the worst case in the work order", () => {
  it("6, 8, 11: owner and helper never online together, both closed and opened offline; repeated ten times nothing counts twice", async () => {
    const H = await join(O, "Sunil"); same(O, H);
    off(O, H);
    await O.make(sale(10, "cash")); await O.make(stockIn(50)); await O.make(pay(30_000));
    const a = await H.make(sale(20, "cash")), b = await H.make(sale(5, "udhaar"));
    expect((await O.sync()).state).toBe("offline"); expect((await H.sync()).state).toBe("offline");
    await O.restart(); await H.restart();
    expect(await H.counts()).toMatchObject({ local: 2, atRelay: 0 }); // saved on this phone, nowhere else

    on(H); expect((await H.sync()).state).toBe("ok"); off(H); await H.restart();
    expect(await H.counts()).toMatchObject({ local: 2, atRelay: 2 }); // the relay has them: that is NOT "synced"
    expect((await H.state(a.id))?.delivery).toBe("local");
    expect(O.book.stock.get(MAGGI)?.value).toBe(140);

    on(O); expect((await O.sync()).state).toBe("ok"); off(O); await O.restart();
    expect((await H.state(a.id))?.delivery).toBe("local"); // the helper has not heard yet
    on(H); await H.sync(); off(H); await H.restart();
    expect((await H.state(a.id))?.delivery).toBe("synced"); expect((await H.state(b.id))?.delivery).toBe("synced");

    const final = (p: Phone) => { expect(p.book.stock.get(MAGGI)?.value).toBe(115); expect(p.book.due.get(RAJU)?.value).toBe(80_000); };
    want.sold(MAGGI, 10, 20_000, "cash"); want.came(MAGGI, 50); want.paid(RAJU, 30_000, "cash"); want.sold(MAGGI, 20, 40_000, "cash"); want.sold(MAGGI, 5, 10_000, "udhaar", RAJU);
    expect(want.cash).toBe(90_000); expect(want.net).toBe(70_000);
    final(O); final(H); same(O, H);
    on(O, H); const print = bookPrint(O.book), n = O.core.events.size;
    for (let i = 0; i < 10; i++) { await H.sync(true); await O.sync(true); await H.restart(); await O.restart(); }
    final(O); final(H); same(O, H); expect(O.core.events.size).toBe(n); expect(H.core.events.size).toBe(n); expect(bookPrint(O.book)).toBe(print); expect(bookPrint(H.book)).toBe(print);
    expect(relay.waiting()).toBe(0);
  });
});

describe("order of coming online", () => {
  it("1, 5: both online", async () => { const H = await join(O, "Sunil"); await H.make(sale(3, "cash")); await O.make(sale(4, "upi")); await Promise.all([O.sync(), H.sync()]); await settle(H, O); want.sold(MAGGI, 3, 6000, "cash"); want.sold(MAGGI, 4, 8000, "upi"); same(O, H); });
  it("2, 3, 4, 7: one offline, then the other, then both; the owner comes back first", async () => {
    const H = await join(O, "Sunil");
    off(O); await H.make(sale(1, "cash")); await H.sync(); on(O); off(H); await O.make(sale(2, "cash")); await O.sync(); off(O); await O.make(sale(3, "upi")); await H.make(pay(5000, "upi"));
    on(O); await O.sync(); off(O); on(H); await H.sync(); await H.sync(); off(H); on(O); await O.sync(); off(O); on(H); await H.sync();
    want.sold(MAGGI, 1, 2000, "cash"); want.sold(MAGGI, 2, 4000, "cash"); want.sold(MAGGI, 3, 6000, "upi"); want.paid(RAJU, 5000, "upi"); same(O, H);
  });
  it("9, 10: three, then five helpers, each selling alone", async () => {
    const helpers: Phone[] = []; for (const n of ["A", "B", "C", "D", "E"]) { helpers.push(await join(O, n)); if (n === "C" || n === "E") { off(O); for (const h of helpers) { await h.make(sale(2, "cash")); want.sold(MAGGI, 2, 4000, "cash"); await h.make(sale(1, "udhaar")); want.sold(MAGGI, 1, 2000, "udhaar", RAJU); await h.sync(); } on(O); await settle(O, ...helpers); same(O, ...helpers); } }
    expect(O.book.stock.get(MAGGI)?.value).toBe(100 - 9 - 15);
  });
  it("28, 30: the network drops again and again; then months offline with 600 entries", async () => {
    const H = await join(O, "Sunil"); off(H);
    for (let i = 0; i < 600; i++) { await H.db.transaction("rw", H.db.events, H.db.meta, async () => { await H.make(sale(1, "cash")); }); want.sold(MAGGI, 1, 2000, "cash"); }
    on(H); let k = 0; relay.onReply = (p, r) => { if (++k % 3 === 0) throw new TypeError("Failed to fetch"); return r; };
    for (let i = 0; i < 12; i++) { await H.sync(); await O.sync(); }
    relay.onReply = undefined; await settle(H, O, H); same(O, H); expect((await H.counts()).local).toBe(0);
  }, 60_000);
});

describe("stopping in the middle", () => {
  for (const step of ["collected", "uploaded", "downloaded", "applying", "applied"]) it(`11, 12: the helper's phone dies at "${step}"`, async () => {
    const H = await join(O, "Sunil"); await H.make(sale(7, "cash")); await O.make(sale(1, "upi")); await O.sync(); want.sold(MAGGI, 7, 14_000, "cash"); want.sold(MAGGI, 1, 2000, "upi");
    expect(await H.dieAt(step)).toBe(true); await O.sync(); await H.sync(); await settle(H, O, H); same(O, H); expect((await H.counts()).local).toBe(0);
  });
  for (const step of ["downloaded", "judged", "answered", "uploaded"]) it(`12: the owner's phone dies at "${step}"`, async () => {
    const H = await join(O, "Sunil"); for (const q of [2, 3]) { await H.make(sale(q, "cash")); want.sold(MAGGI, q, q * 2000, "cash"); await H.sync(); }
    expect(await O.dieAt(step)).toBe(true); await H.make(sale(4, "cash")); want.sold(MAGGI, 4, 8000, "cash"); await settle(H, O, H); same(O, H); expect((await H.counts()).local).toBe(0);
  });
  it("15: the upload arrives but the answer is lost: the same letter goes again and is recognised", async () => {
    const H = await join(O, "Sunil"); await H.make(sale(5, "cash")); want.sold(MAGGI, 5, 10_000, "cash");
    relay.onReply = (p, r) => { if (p === "/v1/mail" && r.status === 200) { relay.onReply = undefined; throw new TypeError("Failed to fetch"); } return r; };
    expect((await H.sync()).state).toBe("offline"); expect(await H.counts()).toMatchObject({ local: 1, atRelay: 0 }); // it does not claim more than it knows
    await H.sync(); expect(relay.waiting(O.cfg && (await O.cfg())!.id.pub)).toBe(1); await settle(O, H); same(O, H);
  });
  it("26: storage fails while saving what came in: nothing is confirmed, nothing is half there", async () => {
    const H = await join(O, "Sunil"); await O.make(sale(1, "cash")); await O.make(sale(2, "cash")); await O.sync(); want.sold(MAGGI, 3, 6000, "cash");
    let n = 0; const boom = () => { if (++n === 2) throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); };
    H.db.events.hook("creating", boom); await expect(H.sync()).rejects.toThrow(); H.db.events.hook("creating").unsubscribe(boom);
    const pub = (await H.cfg())!.id.pub; expect(relay.waiting(pub)).toBe(1); expect(H.core.events.size).toBe(2);
    await H.sync(); same(O, H); expect(relay.waiting(pub)).toBe(0);
  });
});

describe("letters that repeat, swap or vanish", () => {
  it("13: every letter delivered three times", async () => {
    const H = await join(O, "Sunil"); relay.onReply = async (p, r) => { if (p !== "/v1/mail" || r.status !== 200) return r; const j = await r.clone().json(); if (!j.mails) return r; return Response.json({ ...j, mails: [...j.mails, ...j.mails, ...j.mails] }); };
    await H.make(sale(6, "cash")); await O.make(stockIn(10)); want.sold(MAGGI, 6, 12_000, "cash"); want.came(MAGGI, 10); await settle(H, O, H); same(O, H);
  });
  it("14: letters come in reverse order", async () => {
    const H = await join(O, "Sunil"); relay.onReply = async (p, r) => { if (p !== "/v1/mail" || r.status !== 200) return r; const j = await r.clone().json(); return j.mails ? Response.json({ ...j, mails: j.mails.reverse() }) : r; };
    for (let i = 1; i < 6; i++) { await H.make(sale(i, "cash")); await H.sync(); await O.make(sale(1, "upi")); await O.sync(); want.sold(MAGGI, i, i * 2000, "cash"); want.sold(MAGGI, 1, 2000, "upi"); }
    await settle(H, O, H, O); same(O, H);
  });
  it("the relay loses a letter from the owner: the helper notices the hole and asks again", async () => {
    const H = await join(O, "Sunil"); await O.make(sale(1, "cash")); await O.sync(); relay.sql.exec("DELETE FROM mail WHERE taken_at IS NULL"); await O.make(sale(2, "cash")); await O.sync();
    await H.sync(); await O.sync(); await H.sync(); want.sold(MAGGI, 1, 2000, "cash"); want.sold(MAGGI, 2, 4000, "cash"); same(O, H);
  });
  it("the relay loses the helper's letter: after asking where it is, the phone sends the entries again", async () => {
    const H = await join(O, "Sunil"); await H.make(sale(8, "cash")); await H.sync(); relay.sql.exec("DELETE FROM mail WHERE taken_at IS NULL"); want.sold(MAGGI, 8, 16_000, "cash");
    await O.sync(); expect(O.book.stock.get(MAGGI)?.value).toBe(100); expect(await H.counts()).toMatchObject({ local: 1, atRelay: 1 });
    H.skew = 11 * 60_000; await H.sync(); await O.sync(); await H.sync(); same(O, H); expect((await H.counts()).local).toBe(0);
  });
  it("the relay loses EVERYTHING: the owner's phone opens the room again and the shop goes on", async () => {
    const H = await join(O, "Sunil"); await H.make(sale(2, "cash")); await H.sync(); want.sold(MAGGI, 2, 4000, "cash");
    for (const t of ["mail", "devices", "invites", "rooms"]) relay.sql.exec("DELETE FROM " + t);
    expect((await H.sync()).state).toBe("busy"); expect((await H.cfg())!.status).toBe("active"); // not mistaken for "removed by the owner"
    await O.make(sale(1, "cash")); want.sold(MAGGI, 1, 2000, "cash"); await O.sync(); H.skew = 11 * 60_000; await settle(O, H, O, H); same(O, H); expect((await H.counts()).local).toBe(0);
  });
  it("29: the same entries through the direct link and through the relay", async () => {
    const H = await join(O, "Sunil"); const e = await H.make(sale(9, "cash")); await H.sync(); want.sold(MAGGI, 9, 18_000, "cash");
    const hub = await O.hub(), token = (await H.db.meta.get("creds"))!.value as { token: string };
    const r = await hub.handle({ op: "push", token: token.token, events: JSON.parse(JSON.stringify([H.core.events.get(e.id)])) }); expect((r.body as { acks: { status: string }[] }).acks[0].status).toBe("accepted");
    await settle(O, H, O); same(O, H); expect((await H.counts()).local).toBe(0);
  });
});

describe("two people change the same thing", () => {
  let H: Phone; beforeEach(async () => { H = await join(O, "Sunil"); });
  it("20: same customer name changed differently: kept for the owner; different fields: both kept", async () => {
    await O.make({ k: "CUSTOMER_EDIT", ver: 1, customerId: RAJU, set: { name: "Raju Sharma" }, was: { name: "Raju" } }); await H.make({ k: "CUSTOMER_EDIT", ver: 1, customerId: RAJU, set: { name: "Raju Verma" }, was: { name: "Raju" } });
    await settle(H, O, H); for (const p of [O, H]) expect([...p.book.customerConflicts].length).toBe(1); expect(bookPrint(O.book)).toBe(bookPrint(H.book));
    await O.make({ k: "CUSTOMER_SAVED", customerId: "cust-asha", name: "Asha", isNew: true }); await settle(O, H);
    await O.make({ k: "CUSTOMER_EDIT", ver: 1, customerId: "cust-asha", set: { phone: "9800000001" }, was: { phone: null } }); await H.make({ k: "CUSTOMER_EDIT", ver: 1, customerId: "cust-asha", set: { address: "Lane 2" }, was: { address: null } }); await settle(H, O, H);
    for (const p of [O, H]) expect(p.book.customers.get("cust-asha")).toMatchObject({ phone: "9800000001", address: "Lane 2" });
  });
  it("21: both cancel the same bill: one refund, stock back once", async () => {
    const s = await O.make(sale(10, "cash")); await O.make({ k: "POLICY_SET", helperRefund: { enabled: true, maxPaise: 100_000 } }); await settle(O, H); off(O, H);
    await O.make({ k: "REVERSAL", targetId: s.id }); await H.make({ k: "REVERSAL", targetId: s.id }); on(O, H); await settle(H, O, H);
    want.sold(MAGGI, 10, 20_000, "cash"); want.cancelled(MAGGI, 10, 20_000, "cash"); same(O, H);
  });
  it("22, 23: both sell and both add; more is sold than there was: every sale stands and stock goes below zero, not hidden", async () => {
    off(O, H); await O.make(stockIn(10)); await H.make(stockIn(20)); await O.make(sale(70, "cash")); await H.make(sale(80, "upi")); on(O, H); await settle(H, O, H);
    want.came(MAGGI, 30); want.sold(MAGGI, 70, 140_000, "cash"); want.sold(MAGGI, 80, 160_000, "upi"); same(O, H); expect(O.book.stock.get(MAGGI)!.value).toBe(-20);
  });
  it("a price changed on both phones never rewrites an old bill", async () => {
    await H.make(sale(1, "cash")); await settle(H, O); off(O, H); const { isNew: _n, openingBase: _o, ...m } = maggi() as Extract<EventData, { k: "PRODUCT_SAVED" }>;
    await O.make({ ...m, ratePaise: 2200 }); await H.make({ ...m, ratePaise: 2500 }); on(O, H); await settle(H, O, H); want.sold(MAGGI, 1, 2000, "cash"); same(O, H); expect(bookPrint(O.book)).toBe(bookPrint(H.book));
  });
  it("24: a change to a customer nobody else has yet waits, and applies when the customer arrives", async () => {
    const B = await join(O, "Bina"); off(H);
    const c = await H.make({ k: "CUSTOMER_SAVED", customerId: "cust-imran", name: "Imran", isNew: true }); await B.make({ k: "CUSTOMER_EDIT", ver: 1, customerId: "cust-imran", set: { phone: "9800000009" }, was: { phone: null } });
    await settle(B, O); expect(O.book.customers.has("cust-imran")).toBe(false); on(H); await settle(H, O, B, H); for (const p of [O, H, B]) expect(p.book.customers.get("cust-imran")).toMatchObject({ name: "Imran", phone: "9800000009" }); expect(c.id).toBeTruthy();
  });
});

describe("the relay is away or refuses", () => {
  it("25: everything keeps working on each phone and goes across later", async () => {
    const H = await join(O, "Sunil"); relay.down = true; await H.make(sale(2, "cash")); await O.make(sale(3, "cash")); expect((await H.sync()).state).toBe("offline"); expect(H.book.stock.get(MAGGI)?.value).toBe(98);
    relay.down = false; await settle(H, O, H); want.sold(MAGGI, 5, 10_000, "cash"); same(O, H);
  });
  it("27: 'slow down', a full day's limit and a full box are all waited out", async () => {
    const H = await join(O, "Sunil"); await H.make(sale(2, "cash")); want.sold(MAGGI, 2, 4000, "cash");
    relay.env.RL_PHONE = { limit: async () => ({ success: false }) }; expect(await H.sync()).toMatchObject({ state: "busy", detail: "slow_down" });
    relay.env.RL_PHONE = { limit: async () => ({ success: true }) }; const db = relay.env.DB; relay.env.DB = { prepare: () => { throw new Error("D1_ERROR: daily limit"); }, batch: async () => { throw new Error("x"); } }; expect(await H.sync()).toMatchObject({ state: "busy", detail: "try_later" });
    relay.env.DB = db; relay.env.MAX_WAITING = "0"; expect(await H.sync()).toMatchObject({ state: "busy", detail: "box_full" }); expect(await H.counts()).toMatchObject({ local: 1, atRelay: 0 });
    relay.env.MAX_WAITING = "2000"; await settle(H, O, H); same(O, H);
  });
  it("a phone whose clock is two days wrong still syncs, and keeps its own idea of the date", async () => { const H = await join(O, "Sunil"); H.skew = -2 * 86_400_000; await H.make(sale(1, "cash")); await settle(H, O, H); want.sold(MAGGI, 1, 2000, "cash"); same(O, H); });
  it("a phone that stays away does not make the owner's phone pile up letters without end, and still catches up", async () => {
    const H = await join(O, "Sunil"); const pub = (await H.cfg())!.id.pub; for (let i = 0; i < remote.TUNE.unread + 30; i++) { await O.make(sale(1, "cash")); want.sold(MAGGI, 1, 2000, "cash"); await O.sync(); }
    expect(relay.waiting(pub)).toBeLessThanOrEqual(remote.TUNE.unread); await H.sync(); await H.make(stockIn(1)); want.came(MAGGI, 1); await settle(H, O, H); same(O, H);
  }, 60_000);
});
