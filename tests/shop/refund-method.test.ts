import { describe, expect, it } from "vitest";
import { describe as words } from "@/core/ledger/describe";
import { EvSchema } from "@/core/ledger/schema";
import { refundsOf } from "@/core/shop/accounting";
import { refundVia } from "@/core/shop/returns";
import { TaraCommands } from "@/core/shop/tara-commands";
import { clock, D, makeShop, ok } from "./harness";

async function sold(pay: "cash" | "upi" = "upi") {
  const s = await makeShop(), o = s.owner, p = ok(await o.cmd.setupProduct({ draftId: D(1), name: "Rice", aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 3000, rateBase: 1, lowStockBase: 1 } as never)) as unknown as { productId: string };
  const sale = ok(await o.cmd.completeSale({ saleId: D(2), paid: "full", pay: pay === "upi" ? { method: pay, source: "shopkeeper_attested" } : { method: pay }, lines: [{ productId: p.productId, qtyBase: 3 }] } as never)); return { s, o, pid: p.productId, saleEventId: sale.events[0].id };
}
describe("how money went back", () => {
  it.each([["upi", "by UPI"], ["cash", "in cash"]] as const)("%s is kept, shown in history, and still in a form an older phone accepts", async (via, text) => {
    const { o, pid, saleEventId } = await sold(), r = ok(await o.cmd.refundSale({ returnId: D(3), saleEventId, returns: [{ productId: pid, qtyBase: 1 }], refundVia: via, note: "torn; given back by UPI" }));
    const ev = r.events[0]; expect(refundVia(ev)).toBe(via); expect(words(ev, o.book, "en").detail).toContain("₹30 given back " + text); expect(refundsOf(o.book)[0]).toMatchObject({ via, consistent: true });
    expect(ev.data.k === "REVERSAL" && ev.data.refund?.method).toBe("cash"); // the only word older versions accept, see types.ts
  });
  it("an old record nobody was asked about says so, and is never turned into cash; a note cannot pretend", async () => {
    const { o, pid, saleEventId } = await sold(), r = ok(await o.cmd.refundSale({ returnId: D(3), saleEventId, returns: [{ productId: pid, qtyBase: 1 }], note: "given back by UPI" }));
    expect(refundVia({ ...r.events[0], reason: "return of sale abc; refund 3000 paise" })).toBe("not_written"); expect(words({ ...r.events[0], reason: undefined }, o.book, "en").detail).toContain("cash or UPI not written");
  });
  it("a record that already carries upi is read and passes the check", async () => {
    const { o, pid, saleEventId } = await sold(), ev = ok(await o.cmd.refundSale({ returnId: D(3), saleEventId, returns: [{ productId: pid, qtyBase: 1 }], refundVia: "upi" })).events[0]; if (ev.data.k !== "REVERSAL") throw new Error("kind");
    const next = { ...ev, data: { ...ev.data, refund: { ...ev.data.refund!, method: "upi" as const } } }; expect(EvSchema.safeParse(next).success).toBe(true); expect(refundVia({ ...next, reason: undefined })).toBe("upi");
    expect(EvSchema.safeParse({ ...next, data: { ...next.data, refund: { ...next.data.refund, method: "none" } } }).success).toBe(false);
  });
  it("Tara's return command does not go ahead until the way is said", async () => {
    const { o, pid, saleEventId } = await sold(), t = new TaraCommands({ sink: o.sink, now: () => clock.now, tzOffsetMin: 330 }), input = { saleEventId, returns: [{ productId: pid, qtyBase: 1 }] };
    const a = await t.execute({ requestId: "r1", command: "sale.return", input, idempotencyKey: "k-refund-0001" } as never) as { preview?: { blocking: string[]; numbers: Record<string, unknown> } }; expect(a.preview?.blocking).toContain("refund_way_needed");
    const b = await t.execute({ requestId: "r2", command: "sale.return", input: { ...input, refundVia: "upi" }, idempotencyKey: "k-refund-0002" } as never) as typeof a; expect(b.preview?.blocking).toEqual([]); expect(b.preview?.numbers.refundMethod).toBe("upi");
  });
});
