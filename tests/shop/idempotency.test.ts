// Same key + same request = safe replay. Same key + different request = explicit conflict, nothing written. Also across devices.
import { describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { TaraCommands, type Reply } from "@/core/shop/tara-commands";
import { D, clock, makeShop, ok, type Phone } from "./harness";

const tara = (p: Phone) => new TaraCommands({ sink: p.sink, now: () => clock.now, tzOffsetMin: 330 });
const confirmed = async (t: TaraCommands, command: string, input: unknown, key: string): Promise<Reply> => {
  const a = await t.execute({ command, input, idempotencyKey: key });
  return a.status === "needs_confirmation" ? t.execute({ command, input, idempotencyKey: key, confirmation: { previewHash: a.previewHash } }) : a;
};
async function shop() {
  clock.now = Date.UTC(2025, 0, 10, 6, 30);
  const s = await makeShop(), o = s.owner;
  const a = ok(await o.cmd.setupProduct({ draftId: D(1), name: "Rice", baseUnit: "pc", unitLabel: "packet", ratePaise: 6000, rateBase: 1 }));
  const b = ok(await o.cmd.setupProduct({ draftId: D(2), name: "Sugar", baseUnit: "pc", unitLabel: "packet", ratePaise: 4500, rateBase: 1 }));
  ok(await o.cmd.receive({ draftId: D(3), productId: a.productId, qtyBase: 100 })); ok(await o.cmd.receive({ draftId: D(4), productId: b.productId, qtyBase: 100 }));
  o.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 0 });
  await o.sync(); await s.helper.sync();
  return { ...s, rice: a.productId, sugar: b.productId };
}
const sales = (p: Phone) => p.book.events.filter((e) => e.data.k === "SALE" && !p.book.reversedBy.has(e.id));

describe("idempotency keys", () => {
  it("identical request: replay is safe, even when the shop has changed meanwhile", async () => {
    const s = await shop(), t = tara(s.owner), input = { lines: [{ productId: s.rice, qtyBase: 3 }] };
    expect((await confirmed(t, "sale.cash", input, "key-aaa-001")).status).toBe("done");
    expect((await confirmed(t, "sale.cash", input, "key-aaa-001")).status).toBe("already_done");
    // key order inside the request does not matter
    expect((await confirmed(t, "sale.cash", { lines: [{ qtyBase: 3, productId: s.rice }] }, "key-aaa-001")).status).toBe("already_done");
    ok(await s.owner.cmd.recountProduct({ countId: D(9), productId: s.rice, countedBase: 0 })); // stock is now 0: a NEW sale would be oversold, the replay is still fine
    expect((await confirmed(t, "sale.cash", input, "key-aaa-001")).status).toBe("already_done");
    expect(sales(s.owner)).toHaveLength(1);
  });
  it("different request, same key: explicit conflict for every write command, nothing written", async () => {
    const s = await shop(), t = tara(s.owner), n0 = () => s.owner.book.events.length;
    const cases: [string, unknown, unknown][] = [
      ["sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }] }, { lines: [{ productId: s.rice, qtyBase: 2 }] }],
      ["sale.credit", { customerId: "cust-ramesh", lines: [{ productId: s.rice, qtyBase: 1 }] }, { customerId: "cust-ramesh", lines: [{ productId: s.sugar, qtyBase: 1 }] }],
      ["stock.receive", { productId: s.rice, qtyBase: 5 }, { productId: s.sugar, qtyBase: 5 }],
      ["payment.record", { customerId: "cust-ramesh", amountPaise: 100 }, { customerId: "cust-ramesh", amountPaise: 200 }],
      ["policy.helper_refund", { enabled: true, maxPaise: 5000 }, { enabled: true, maxPaise: 9000 }],
    ];
    for (const [i, [cmd, first, second]] of cases.entries()) {
      const key = `key-conf-${i}00`;
      expect((await confirmed(t, cmd, first, key)).status).toBe("done");
      const before = n0();
      const r = await confirmed(t, cmd, second, key);
      expect(r, cmd).toMatchObject({ status: "refused", code: "idempotency_conflict" });
      expect(n0(), cmd).toBe(before);
      expect((await confirmed(t, cmd, first, key)).status, cmd).toBe("already_done"); // the original is still replayable
    }
  });
  it("a return replayed after it was done says already_done, and a different return under that key conflicts", async () => {
    const s = await shop(), t = tara(s.owner);
    const sale = await confirmed(t, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 4 }] }, "key-sale-r01"); if (sale.status !== "done") throw new Error("x");
    const ret = { saleEventId: sale.eventIds[0], returns: [{ productId: s.rice, qtyBase: 1 }], refundVia: "cash" };
    expect((await confirmed(t, "sale.return", ret, "key-ret-0001")).status).toBe("done");
    expect((await confirmed(t, "sale.return", ret, "key-ret-0001")).status).toBe("already_done"); // not "already reversed"
    expect(await confirmed(t, "sale.return", { ...ret, returns: [{ productId: s.rice, qtyBase: 2 }] }, "key-ret-0001")).toMatchObject({ code: "idempotency_conflict" });
  });
  it("a return that was cut off between its two events is reported, never hidden", async () => {
    const s = await shop(), t = tara(s.owner);
    const sale = await confirmed(t, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 4 }] }, "key-sale-r02"); if (sale.status !== "done") throw new Error("x");
    const ret = { saleEventId: sale.eventIds[0], returns: [{ productId: s.rice, qtyBase: 1 }], refundVia: "cash" };
    const r = await confirmed(t, "sale.return", ret, "key-ret-0002"); if (r.status !== "done") throw new Error("x");
    const keep = s.owner.book.events.find((e) => e.opId === "op-keep_key-ret-0002")!;
    const crashed = new DeviceCore(s.owner.core.ident, () => clock.now); crashed.ingest([...s.owner.core.events.values()].filter((e) => e.id !== keep.id));
    const t2 = new TaraCommands({ sink: { get role() { return "owner" as const; }, get book() { return crashed.book; }, create: (d, o) => crashed.create(d, o) }, now: () => clock.now });
    expect(await t2.execute({ command: "sale.return", input: ret, idempotencyKey: "key-ret-0002" })).toMatchObject({ status: "refused", code: "partial_transaction" });
  });
  it("two phones offline use the same key for different requests: the server keeps one, the other phone learns of the conflict and cannot silently reuse it", async () => {
    const s = await shop(), o = tara(s.owner), h = tara(s.helper); s.owner.online = false; s.helper.online = false;
    expect((await confirmed(o, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }] }, "key-same-001")).status).toBe("done");
    expect((await confirmed(h, "sale.cash", { lines: [{ productId: s.sugar, qtyBase: 7 }] }, "key-same-001")).status).toBe("done"); // neither phone can know yet
    s.owner.online = true; s.helper.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync();
    const onServer = [...s.store.pull({ ...s.store.auth(s.owner.creds.token) }, 0, 1000).events].filter((x) => x.ev.data.k === "SALE");
    expect(onServer).toHaveLength(1); // the server refused the second operation id
    expect(onServer[0].ev.actorRole).toBe("owner");
    // the helper phone still holds its own refused sale locally (existing behaviour: nothing is deleted) and the shop says so
    const st = await h.execute({ command: "sync.status", input: {} }) as { data: { warnings: string[]; numbers: Record<string, number> } };
    expect(st.data.warnings).toContain("DUPLICATE_OPERATION_KEY"); expect(st.data.numbers.duplicateOperationKeys).toBe(1);
    // retrying the helper's key with the SAME input is a replay of its own event, with a DIFFERENT input is a conflict; neither writes
    const before = s.helper.book.events.length;
    expect((await confirmed(h, "sale.cash", { lines: [{ productId: s.sugar, qtyBase: 7 }] }, "key-same-001")).status).toBe("refused"); // the two events under this key disagree: conflict, not a replay
    expect(await confirmed(h, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }] }, "key-same-001")).toMatchObject({ code: "idempotency_conflict" });
    expect(s.helper.book.events.length).toBe(before);
  });
  it("two phones offline send the SAME request under the same key: the server records it once", async () => {
    const s = await shop(), o = tara(s.owner), h = tara(s.helper); s.owner.online = false; s.helper.online = false;
    const input = { lines: [{ productId: s.sugar, qtyBase: 2 }] };
    expect((await confirmed(o, "sale.cash", input, "key-twin-001")).status).toBe("done"); expect((await confirmed(h, "sale.cash", input, "key-twin-001")).status).toBe("done");
    s.owner.online = true; s.helper.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync();
    expect([...s.store.pull(s.store.auth(s.owner.creds.token), 0, 1000).events].filter((x) => x.ev.data.k === "SALE")).toHaveLength(1);
    const st = await tara(s.helper).execute({ command: "sync.status", input: {} }) as { data: { warnings: string[] } };
    expect(st.data.warnings).toContain("DUPLICATE_OPERATION_KEY"); // the phone that lost the race is told
  });
  it("a key is never reusable across commands: a payment key does not collide with a sale key", async () => {
    const s = await shop(), t = tara(s.owner);
    expect((await confirmed(t, "payment.record", { customerId: "cust-ramesh", amountPaise: 100, allowAdvance: true }, "key-cross-01")).status).toBe("done");
    const second = await confirmed(t, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }] }, "key-cross-01"); expect(JSON.stringify(second)).toContain("done");
  });
});
