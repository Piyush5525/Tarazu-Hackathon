// Every payment, credit and refund path, driven at random on two phones, must keep an independent re-computation equal to the book.
import { describe, expect, it } from "vitest";
import { fingerprint } from "@/core/ledger/project";
import { auditAccounts, refundsOf } from "@/core/shop/accounting";
import { D, clock, makeShop, ok } from "./harness";

const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

describe("accounting audit", () => {
  it.each([11, 12, 13, 14, 15, 16])("seed %i: sales, credit, payments, partial and full refunds, syncs", async (seed) => {
    clock.now = Date.UTC(2025, 0, 10, 6, 30);
    const r = rng(seed), s = await makeShop(), O = s.owner, H = s.helper;
    const prods = [] as string[];
    for (let i = 0; i < 3; i++) { const p = ok(await O.cmd.setupProduct({ draftId: D(i + 1), name: "Item" + i, baseUnit: "pc", unitLabel: "pc", ratePaise: 700 + 130 * i, rateBase: 1 })); prods.push(p.productId); ok(await O.cmd.receive({ draftId: D(i + 10), productId: p.productId, qtyBase: 500 })); }
    for (const c of ["cust-aaaa01", "cust-bbbb02"]) O.make({ k: "CUSTOMER_SAVED", customerId: c, name: c, isNew: true, openingDuePaise: c.endsWith("01") ? 2500 : 0 });
    await O.sync(); await H.sync();
    const sales: string[] = []; let n = 100;
    for (let i = 0; i < 80; i++) {
      clock.now += 61_000 * (1 + Math.floor(r() * 5));
      const ph = r() < 0.6 ? O : H, x = r(), cust = r() < 0.6 ? "cust-aaaa01" : "cust-bbbb02", pr = prods[Math.floor(r() * 3)], q = 1 + Math.floor(r() * 4);
      if (x < 0.4) { const c = ph.cmd.completeSale({ saleId: D(++n), paid: "full", lines: [{ productId: pr, qtyBase: q }] }); const out = ok(await c); sales.push(out.events[0].id); }
      else if (x < 0.55) { const out = await ph.cmd.completeSale({ saleId: D(++n), customerId: cust, paid: Math.floor(r() * 2) ? "none" : 500, lines: [{ productId: pr, qtyBase: q }] }); if (out.ok) sales.push(out.events[0].id); }
      else if (x < 0.7) ph.make({ k: "PAYMENT", customerId: cust, amountPaise: 100 * (1 + Math.floor(r() * 30)) }, { opId: D(++n) });
      else if (x < 0.75) ph.make({ k: "CREDIT_GIVEN", customerId: cust, amountPaise: 100 * (1 + Math.floor(r() * 10)) }, { opId: D(++n) });
      else if (x < 0.9 && sales.length) {
        const id = sales[Math.floor(r() * sales.length)], sale = O.book.byId.get(id); if (!sale || sale.data.k !== "SALE" || O.book.reversedBy.has(id)) continue;
        const l = sale.data.lines[0], back = 1 + Math.floor(r() * l.qtyBase), res = await O.cmd.refundSale({ returnId: D(++n), saleEventId: id, returns: [{ productId: l.productId, qtyBase: Math.min(back, l.qtyBase) }] });
        if (res.ok && res.keptSaleId) sales.push(res.keptSaleId);
      } else { await O.sync(); await H.sync(); }
    }
    await O.sync(); await H.sync(); await O.sync();
    for (const id of sales) { const sale = O.book.byId.get(id); if (sale?.data.k === "SALE" && !O.book.reversedBy.has(id) && refundsOf(O.book).length < 2) { const l = sale.data.lines[0]; ok(await O.cmd.refundSale({ returnId: D(++n), saleEventId: id, returns: [{ productId: l.productId, qtyBase: 1 }] })); } }
    await O.sync(); await H.sync(); await O.sync();
    expect(fingerprint(O.book)).toBe(fingerprint(H.book));
    for (const b of [O.book, H.book]) { const a = auditAccounts(b); expect(a.issues, JSON.stringify(a.issues.slice(0, 3))).toEqual([]); expect(a.checked.customers + a.checked.products).toBeGreaterThan(0); }
    const rows = refundsOf(O.book); expect(rows.length).toBeGreaterThan(0); expect(rows.every((x) => x.structured && x.consistent)).toBe(true);
    expect(O.core.events.size).toBe(H.core.events.size);
  });
  it("the audit catches a wrong total, so it is not a rubber stamp", async () => {
    const s = await makeShop(), p = ok(await s.owner.cmd.setupProduct({ draftId: D(1), name: "X", baseUnit: "pc", unitLabel: "pc", ratePaise: 100, rateBase: 1 })); ok(await s.owner.cmd.receive({ draftId: D(2), productId: p.productId, qtyBase: 5 }));
    const sale = ok(await s.owner.cmd.completeSale({ saleId: D(3), paid: "full", lines: [{ productId: p.productId, qtyBase: 1 }] }));
    s.owner.make({ k: "REVERSAL", targetId: sale.events[0].id, refund: { amountPaise: 100, method: "cash", dueChangePaise: 0, originalTotalPaise: 100, originalPaidPaise: 100, keptTotalPaise: 0, keptPaidPaise: 0, lines: [{ productId: p.productId, qtyBase: 5 }] } });
    expect(auditAccounts(s.owner.book).issues.map((i) => i.code)).toContain("REFUND_INCONSISTENT"); // returned 5 of 1 sold
  });
});
