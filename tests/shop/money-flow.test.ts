// Cash and UPI in and out, checked against sums done by hand and against a separate little cash drawer kept by the test.
// Nothing here calls the app's own money code to work out what it expects.
import { describe, expect, it } from "vitest";
import { buildReport } from "@/core/ledger/reports";
import { describe as words } from "@/core/ledger/describe";
import { summarize } from "@/core/ledger/project";
import { auditAccounts } from "@/core/shop/accounting";
import { moneyFlow, paymentSummary, upiReconciliation } from "@/core/shop/payments";
import { profitReport } from "@/core/shop/profit";
import { unfinishedReturns } from "@/core/shop/returns";
import { TaraCommands } from "@/core/shop/tara-commands";
import { TaraAssistant } from "@/ai/tara/b2/assistant";
import { TaraGateway } from "@/ai/tara/b2/gateway";
import { benchShop, shown, textCtx } from "../tara-bench/run";
import { clock, D, makeShop, ok, type Phone } from "./harness";

type Way = "cash" | "upi"; const DAY = 86_400_000, T0 = clock.now, WAYS: Way[] = ["cash", "upi"], R = 100;
const pay = (w: Way) => (w === "upi" ? { method: "upi" as const, source: "shopkeeper_attested" as const } : { method: "cash" as const });
/** rice at Rs 30, bought at Rs 20 */
async function shop() {
  clock.now = T0; const s = await makeShop(), o = s.owner; let n = 10;
  const rice = (ok(await o.cmd.setupProduct({ draftId: D(1), name: "Rice", aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 30 * R, rateBase: 1, costPaise: 20 * R, lowStockBase: 1 } as never)) as unknown as { productId: string }).productId;
  o.make({ k: "CUSTOMER_SAVED", customerId: "c-asha", name: "Asha", isNew: true } as never);
  const sell = async (q: number, w: Way, x: { customerId?: string; paid?: number | "full" | "none"; on?: Phone } = {}) => ok(await (x.on ?? o).cmd.completeSale({ saleId: D(n++), paid: x.paid ?? "full", ...(x.customerId ? { customerId: x.customerId } : {}), pay: pay(w), lines: [{ productId: rice, qtyBase: q }] } as never)).events[0].id;
  const back = async (saleEventId: string, q: number, via?: Way, on: Phone = o) => ok(await on.cmd.refundSale({ returnId: D(n++), saleEventId, returns: [{ productId: rice, qtyBase: q }], refundVia: via }));
  const tara = async (from = "2025-01-10", to = from) => { const t = new TaraCommands({ sink: o.sink, now: () => clock.now, tzOffsetMin: 330 }), r = await t.execute({ command: "report.sales", input: { from, to } } as never) as unknown as { data: { numbers: Record<string, number> } }; return r.data.numbers; };
  return { s, o, rice, sell, back, tara };
}
/** the four places that show money must say the same */
async function everywhere(x: Awaited<ReturnType<typeof shop>>, want: Record<Way, [came: number, back: number]>) {
  const f = moneyFlow(x.o.book), t = await x.tara(), rep = profitReport(x.o.book, "owner", 0, Infinity)!.money, srv = buildReport(x.o.core.events.values(), { withCost: true }).money;
  for (const m of [f, rep, srv]) for (const w of WAYS) expect([m[w].receivedPaise, m[w].refundedPaise, m[w].netPaise]).toEqual([want[w][0] * R, want[w][1] * R, (want[w][0] - want[w][1]) * R]);
  expect([t.receivedCashPaise, t.refundedCashPaise, t.netCashPaise]).toEqual([want.cash[0] * R, want.cash[1] * R, (want.cash[0] - want.cash[1]) * R]);
  expect([t.receivedUpiPaise, t.refundedUpiPaise, t.netUpiPaise]).toEqual([want.upi[0] * R, want.upi[1] * R, (want.upi[0] - want.upi[1]) * R]);
  expect(auditAccounts(x.o.book).issues).toEqual([]);
}

describe("a sale and its refund, every way round (3 packets for Rs 90)", () => {
  it.each([
    ["cash", "cash", 1, { cash: [90, 30], upi: [0, 0] }], ["cash", "upi", 1, { cash: [90, 0], upi: [0, 30] }],
    ["upi", "cash", 1, { cash: [0, 30], upi: [90, 0] }], ["upi", "upi", 1, { cash: [0, 0], upi: [90, 30] }],
    ["cash", "cash", 3, { cash: [90, 90], upi: [0, 0] }], ["cash", "upi", 3, { cash: [90, 0], upi: [0, 90] }],
    ["upi", "cash", 3, { cash: [0, 90], upi: [90, 0] }], ["upi", "upi", 3, { cash: [0, 0], upi: [90, 90] }],
  ] as [Way, Way, number, Record<Way, [number, number]>][])("%s sale, %s refund of %i", async (paid, via, q, want) => {
    const x = await shop(), sale = await x.sell(3, paid); await x.back(sale, q, via); await everywhere(x, want);
    const f = moneyFlow(x.o.book), kept = 90 - q * 30; expect([f.grossSalesPaise, f.returnedGoodsPaise, f.netSalesPaise]).toEqual([90 * R, q * 30 * R, kept * R]); expect(summarize(x.o.book).salesPaise).toBe(kept * R);
    // profit is Rs 10 a packet kept, whichever way the money went
    expect(profitReport(x.o.book, "owner", 0, Infinity)!.grossProfitPaise).toBe((3 - q) * 10 * R);
  });
  it("several part returns on one bill, each its own way", async () => {
    const x = await shop(), sale = await x.sell(10, "upi"); // Rs 300 by UPI
    const a = await x.back(sale, 2, "cash"), b = await x.back(a.keptSaleId!, 3, "upi"); await x.back(b.keptSaleId!, 1, "cash");
    await everywhere(x, { cash: [0, 60 + 30], upi: [300, 90] }); const f = moneyFlow(x.o.book);
    expect([f.grossSalesPaise, f.returnedGoodsPaise, f.netSalesPaise, f.bills]).toEqual([300 * R, 180 * R, 120 * R, 1]); expect(f.total.netPaise).toBe(120 * R);
  });
  it("part paid, rest on udhaar: only real money moves, and the balance is right", async () => {
    const x = await shop(), sale = await x.sell(5, "upi", { customerId: "c-asha", paid: 100 * R }); expect(x.o.book.due.get("c-asha")!.value).toBe(50 * R);
    const a = await x.back(sale, 1, undefined); expect(a.refundPaise).toBe(0); expect(x.o.book.due.get("c-asha")!.value).toBe(20 * R); // only udhaar falls
    await x.back(a.keptSaleId!, 1, "cash"); await everywhere(x, { cash: [0, 10], upi: [100, 0] }); expect(x.o.book.due.get("c-asha")!.value).toBe(0);
  });
  it("the way of a refund never changes what a customer owes, the sales or the profit", async () => {
    const seen = []; for (const via of WAYS) { const x = await shop(), sale = await x.sell(4, "cash", { customerId: "c-asha", paid: 90 * R }); await x.back(sale, 2, via); const p = profitReport(x.o.book, "owner", 0, Infinity)!; seen.push([x.o.book.due.get("c-asha")!.value, p.revenuePaise, p.costPaise, p.grossProfitPaise, x.o.book.stock.get(x.rice)!.value]); }
    expect(seen[0]).toEqual(seen[1]); expect(seen[0].slice(0, 4)).toEqual([0, 60 * R, 40 * R, 20 * R]);
  });
});

describe("days, corrections and two phones", () => {
  it("money given back counts on the day it was given; yesterday's drawer does not change", async () => {
    const x = await shop(), sale = await x.sell(3, "upi"); const day1 = await x.tara("2025-01-10"); expect(day1.receivedUpiPaise).toBe(90 * R);
    clock.now = T0 + DAY; try {
      await x.back(sale, 1, "cash"); const y = await x.tara("2025-01-10"), t = await x.tara("2025-01-11");
      expect([y.receivedUpiPaise, y.netUpiPaise, y.netCashPaise]).toEqual([90 * R, 90 * R, 0]); expect([t.receivedCashPaise, t.refundedCashPaise, t.netCashPaise, t.netUpiPaise]).toEqual([0, 30 * R, -30 * R, 0]);
      const both = await x.tara("2025-01-10", "2025-01-11"); expect([both.netCashPaise, both.netUpiPaise, both.netMoneyPaise]).toEqual([-30 * R, 90 * R, 60 * R]);
    } finally { clock.now = T0; }
  });
  it("a return never rewrites what was saved before", async () => {
    const x = await shop(), sale = await x.sell(3, "upi"), before = JSON.stringify([...x.o.core.events.values()]); await x.back(sale, 1, "cash");
    expect(JSON.stringify([...x.o.core.events.values()].slice(0, JSON.parse(before).length))).toBe(before);
    const rev = x.o.book.events.find((e) => e.data.k === "REVERSAL")!; expect(words(rev, x.o.book, "en").detail).toContain("₹30 given back in cash");
  });
  it("a cancelled bill counts as if it never happened, also after a part return", async () => {
    const x = await shop(), one = await x.sell(1, "cash"); x.o.make({ k: "REVERSAL", targetId: one }); await everywhere(x, { cash: [0, 0], upi: [0, 0] });
    const a = await x.back(await x.sell(3, "upi"), 1, "cash"); x.o.make({ k: "REVERSAL", targetId: a.keptSaleId! }); await everywhere(x, { cash: [0, 30], upi: [30, 0] }); // the 30 that came and went is all that is left of it
  });
  it("an old return with no way written is kept apart, never put in cash or UPI", async () => {
    const x = await shop(); await x.back(await x.sell(3, "cash"), 1, undefined); const f = moneyFlow(x.o.book);
    expect([f.cash.netPaise, f.upi.netPaise, f.notWritten.refundedPaise, f.total.netPaise]).toEqual([90 * R, 0, 30 * R, 60 * R]);
  });
  it("the app closing between the two entries of a return loses no money", async () => {
    const x = await shop(), sale = await x.sell(3, "upi"), r = await x.back(sale, 1, "cash"), half = [...x.o.core.events.values()].filter((e) => e.id !== r.keptSaleId);
    expect(buildReport(half, { withCost: true }).money.upi.receivedPaise).toBe(90 * R); expect(buildReport(half, { withCost: true }).money.cash.refundedPaise).toBe(30 * R); expect(unfinishedReturns(x.o.book, x.o.creds.deviceId)).toEqual([]);
  });
  it("two phones return the same bill offline: the money that came in is not counted twice, and the clash stays open", async () => {
    const x = await shop(), sale = await x.sell(3, "upi"), h = x.s.helper; ok(await x.o.cmd.setRefundPolicy({ opId: D(80), enabled: true, maxPaise: 500 * R }));
    await x.o.sync(); await h.sync(); await x.back(sale, 1, "cash"); await x.back(sale, 1, "cash", h); await x.o.sync(); await h.sync(); await x.o.sync();
    expect(moneyFlow(h.book)).toEqual(moneyFlow(x.o.book)); expect(moneyFlow(x.o.book).upi.receivedPaise).toBe(90 * R); expect(x.o.book.conflicts.some((c) => c.kind === "dup_reversal" && c.open)).toBe(true);
  });
  it("offline returns reach the other phone and the server with the same totals", async () => {
    const x = await shop(), h = x.s.helper, a = await x.sell(4, "upi"), b = await x.sell(2, "cash"); await x.o.sync(); x.o.online = false;
    await x.back(a, 1, "cash"); await x.back(b, 1, "upi"); await expect(x.o.sync()).resolves.toBeDefined().catch(() => undefined); x.o.online = true; await x.o.sync(); await h.sync();
    const want = { cash: [60, 30], upi: [120, 30] } as Record<Way, [number, number]>; await everywhere(x, want); expect(moneyFlow(h.book)).toEqual(moneyFlow(x.o.book)); expect(x.s.store.report(x.s.store.auth(x.o.creds.token)).money).toEqual(moneyFlow(x.o.book));
    expect(moneyFlow(x.o.restart().book)).toEqual(moneyFlow(x.o.book));
  });
});

describe("UPI the owner did not find in the bank", () => {
  it("is left out everywhere, and a part return does not turn it into received money", async () => {
    const x = await shop(), sale = await x.sell(3, "upi"); ok(await x.o.cmd.reconcilePayment({ opId: D(90), targetId: sale, status: "failed" })); await everywhere(x, { cash: [0, 0], upi: [0, 0] });
    await x.back(sale, 1, "cash"); await everywhere(x, { cash: [0, 30], upi: [0, 0] }); expect(moneyFlow(x.o.book).upiNotReceivedPaise).toBe(90 * R); expect(paymentSummary(x.o.book).upiPaise).toBe(0); expect(upiReconciliation(x.o.book).map((u) => u.status)).toEqual(["failed"]);
  });
  it("a payment that was found stays found after a part return", async () => {
    const x = await shop(), sale = await x.sell(3, "upi"); ok(await x.o.cmd.reconcilePayment({ opId: D(90), targetId: sale, status: "matched" })); await x.back(sale, 1, "upi"); expect(upiReconciliation(x.o.book).map((u) => u.status)).toEqual(["matched"]);
  });
});

describe("a separate drawer kept by the test", () => {
  it.each([1, 2, 3, 4, 5, 6])("random days of sales, dues and returns, run %i", async (seed) => {
    let z = seed * 7919; const rnd = (n: number) => { z = (Math.imul(z ^ (z >>> 15), 2246822519) + 0x9e3779b9) >>> 0; return (z >>> 8) % n; };
    const x = await shop(), open: { id: string; q: number; paid: number }[] = [], drawer = { cash: { in: 0, out: 0 }, upi: { in: 0, out: 0 } }; let sold = 0, returned = 0, owed = 0, packets = 0;
    for (let i = 0; i < 60; i++) {
      clock.now = T0 + i * 3_600_000; const w = WAYS[rnd(2)], k = rnd(10);
      if (k < 5 || !open.length) { const q = 1 + rnd(6), total = q * 30, paid = rnd(3) ? total : rnd(total + 1); const id = await x.sell(q, w, { customerId: "c-asha", paid: paid === total ? "full" : paid * R }); if (paid) drawer[w].in += paid; sold += total; owed += total - paid; packets += q; open.push({ id, q, paid }); }
      else if (k < 6 && owed > 5) { const a = 1 + rnd(owed); x.o.make({ k: "PAYMENT", customerId: "c-asha", amountPaise: a * R, pay: pay(w) } as never); drawer[w].in += a; owed -= a; }
      else { const at = rnd(open.length), b = open[at], q = 1 + rnd(b.q), left = (b.q - q) * 30, stays = Math.min(b.paid, left), give = b.paid - stays; const r = await x.back(b.id, q, give ? w : undefined); drawer[w].out += give; returned += q * 30; owed += left - stays - (b.q * 30 - b.paid); packets -= q; if (r.keptSaleId) open[at] = { id: r.keptSaleId, q: b.q - q, paid: stays }; else open.splice(at, 1); }
    }
    await clockBack(); const f = moneyFlow(x.o.book); for (const w of WAYS) expect([f[w].receivedPaise, f[w].refundedPaise, f[w].netPaise]).toEqual([drawer[w].in * R, drawer[w].out * R, (drawer[w].in - drawer[w].out) * R]);
    expect([f.grossSalesPaise, f.returnedGoodsPaise, f.netSalesPaise]).toEqual([sold * R, returned * R, (sold - returned) * R]); expect(x.o.book.due.get("c-asha")!.value).toBe(owed * R); expect(profitReport(x.o.book, "owner", 0, Infinity)!.grossProfitPaise).toBe(packets * 10 * R);
    // money in hand = what the goods kept are worth, less what is still owed
    expect(f.total.netPaise).toBe((sold - returned - owed) * R);
    const days = Array.from({ length: 4 }, (_, i) => moneyFlow(x.o.book, T0 - DAY + i * DAY, T0 + i * DAY)); expect(days.reduce((a, d) => a + d.cash.netPaise, 0)).toBe(f.cash.netPaise); expect(days.reduce((a, d) => a + d.upi.netPaise, 0)).toBe(f.upi.netPaise);
  });
});
const clockBack = async () => { clock.now = T0; };

describe("what Tara says", () => {
  it("a UPI sale refunded in cash comes out of the cash", async () => {
    clock.now = T0; const s = await benchShop(), c = s.owner.creds, x = textCtx(s, "en"), g = new TaraGateway({ sink: s.owner.sink, shopId: s.shopId, deviceId: c.deviceId, actorId: c.memberId, now: () => clock.now, tzOffsetMin: 330 } as never), a = new TaraAssistant(g), say = async (q: string) => shown(x, await a.say(q)).join(" ");
    // before: cash 340, UPI 70 (two soaps at 35)
    const soap = s.owner.book.events.find((e) => e.data.k === "SALE" && e.data.pay?.method === "upi" && e.data.paidPaise === 70 * R)!; ok(await s.owner.cmd.refundSale({ returnId: D(700), saleEventId: soap.id, returns: [{ productId: (soap.data as { lines: { productId: string }[] }).lines[0].productId, qtyBase: 1 }], refundVia: "cash" }));
    const cash = await say("cash received today"); expect(cash).toContain("₹340 came in cash"); expect(cash).toContain("₹35 was given back in cash, so ₹305 cash is left");
    const upi = await say("UPI received today"); expect(upi).toContain("₹70 came by UPI"); expect(upi).not.toContain("given back"); expect(await say("today's sales")).toContain("₹305 cash is left");
  });
});
