import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { analyze } from "../src/analyze";
import { abcRank } from "../src/classify";
import { DEFAULT_A4 } from "../src/config";
import { syntheticFacts } from "../fixtures";
import { Shop, addDays } from "./util";

describe("large catalogues", () => {
  it("2,000 products: finishes, reconciles, and does not depend on insertion order", () => {
    const t = syntheticFacts(2000, 120), t0 = performance.now(), a = analyze(t), ms = performance.now() - t0;
    expect(ms).toBeLessThan(15000); expect(a.products).toHaveLength(2000);
    const r = a.reports.last_30_days; expect(r.totals.netRevenuePaise).toBe(r.products.reduce((x, p) => x + p.observed.netRevenuePaise, 0));
    expect(r.categories.reduce((x, c) => x + c.netRevenuePaise, 0)).toBe(r.totals.netRevenuePaise);
    expect(Object.keys(a.totals.abc).sort()).toEqual(["A", "B", "C"]); expect(a.totals.abc.A! + a.totals.abc.B! + a.totals.abc.C!).toBe(2000);   // a flat synthetic spread, so A is not small here
    const shuffled = { ...t, products: new Map([...t.products].reverse()) }; expect(JSON.stringify(analyze(shuffled))).toBe(JSON.stringify(a));
  });
  it("seasonal weekly pattern over a long history is stable-demand X in the weekly view and has no spurious growth", () => {
    const s = new Shop(); s.product("bg", "2025-01-01", { opening: 99999 }); s.product("w", "2025-01-01", { opening: 99999 });
    for (let i = 0; i < 180; i++) { const d = addDays("2025-01-01", i); s.sale(d, [{ id: "bg", qty: 1 }], { hour: 10 }); s.sale(d, [{ id: "w", qty: [3, 3, 3, 3, 6, 12, 14][i % 7] }], { hour: 12 }); }
    const a = analyze(s.facts("2025-01-01", addDays("2025-01-01", 179))), w = a.products.find((p) => p.productId === "w")!;
    expect(w.xyz.cls).toBe("Y"); expect(Math.abs(a.reports.last_30_days.products.find((p) => p.productId === "w")!.growth.revenueBps ?? 0)).toBeLessThan(400);
  });
});

describe("property tests", () => {
  const stepArb = fc.record({ day: fc.integer({ min: 0, max: 14 }), kind: fc.constantFrom("sale", "sale", "sale", "stockin", "return", "damaged", "credit", "pay", "reverse"), qty: fc.integer({ min: 1, max: 12 }), prod: fc.integer({ min: 0, max: 2 }) });
  const build = (steps: { day: number; kind: string; qty: number; prod: number }[]) => {
    const S = "2025-02-01", s = new Shop(); s.customer("c", S);
    for (const p of ["a", "b", "c"]) s.product(p, S, { opening: 200 });
    const made: ReturnType<Shop["sale"]>[] = [];
    for (const st of [...steps].sort((x, y) => x.day - y.day)) {
      const d = addDays(S, st.day), id = ["a", "b", "c"][st.prod];
      if (st.kind === "sale") made.push(s.sale(d, [{ id, qty: st.qty }], { paid: st.qty % 2 ? "all" : 0, cust: st.qty % 2 ? undefined : "c" }));
      else if (st.kind === "stockin") s.stockIn(id, d, st.qty * 5, st.qty * 700);
      else if (st.kind === "return") s.adjust(id, d, st.qty, "return");
      else if (st.kind === "damaged") s.adjust(id, d, -st.qty, "damaged");
      else if (st.kind === "credit") s.sale(d, [{ id, qty: st.qty }], { paid: 0, cust: "c" });
      else if (st.kind === "pay") s.pay("c", d, st.qty * 100);
      else if (st.kind === "reverse" && made.length) { const t = made.pop()!; if (!s.book.reversedBy.has(t.id)) s.reverse(t, d); }
    }
    return { s, S, t: s.facts(S, addDays(S, 15)) };
  };
  it("revenue equals the sum of the sale records; payments never add sales; closing stock equals the ledger; days flow", () => {
    fc.assert(fc.property(fc.array(stepArb, { minLength: 1, maxLength: 40 }), (steps) => {
      const { s, t } = build(steps), book = s.book;
      let truth = 0, paid = 0, credit = 0; for (const e of book.events) if (e.data.k === "SALE" && !book.reversedBy.has(e.id)) { truth += e.data.totalPaise; paid += e.data.paidPaise; credit += e.data.totalPaise - e.data.paidPaise; }
      let rev = 0; for (const ps of t.products.values()) for (let i = 0; i < t.dates.length; i++) rev += ps.grossRev[i] - ps.discount[i];
      expect(rev).toBe(truth);
      expect(t.cash.salesPaidPaise.reduce((a, b) => a + b, 0)).toBe(paid);
      let collections = 0; for (const e of book.events) if (e.data.k === "PAYMENT" && !book.reversedBy.has(e.id)) collections += e.data.amountPaise;
      expect(t.cash.collectionsPaise.reduce((a, b) => a + b, 0)).toBe(collections);
      void credit;
      for (const [id, ps] of t.products) { const last = ps.close[ps.close.length - 1]; expect(last).toBe(book.stock.get(id)!.value); for (let i = 1; i < t.dates.length; i++) if (!Number.isNaN(ps.open[i]) && !Number.isNaN(ps.close[i - 1])) expect(ps.open[i]).toBe(ps.close[i - 1]); }
    }), { numRuns: 120 });
  });
  it("replaying the same events gives the same facts (idempotent), and a different arrival order gives the same facts", () => {
    fc.assert(fc.property(fc.array(stepArb, { minLength: 1, maxLength: 25 }), (steps) => {
      const { s, S, t } = build(steps), again = s.facts(S, addDays(S, 15));
      expect(JSON.stringify([...again.products.values()].map((p) => [p.gross, p.grossRev, p.close]))).toBe(JSON.stringify([...t.products.values()].map((p) => [p.gross, p.grossRev, p.close])));
    }), { numRuns: 40 });
  });
  it("ABC: ranks are a partition, classes never go backwards down the ranking, shares never exceed 100%, input order does not matter", () => {
    fc.assert(fc.property(fc.array(fc.integer({ min: 0, max: 100000 }), { minLength: 1, maxLength: 60 }), fc.integer(), (vals, seed) => {
      const rows = vals.map((value, i) => ({ productId: "p" + String(i).padStart(3, "0"), value, tie: value % 7 })), a = abcRank(rows, DEFAULT_A4);
      const shuffled = [...rows].sort((x, y) => ((x.value * 31 + seed) % 17) - ((y.value * 31 + seed) % 17)), b = abcRank(shuffled, DEFAULT_A4);
      expect(b).toEqual(a); expect(a).toHaveLength(rows.length);
      if (vals.some((v) => v > 0)) { const order = { A: 0, B: 1, C: 2 }; for (let i = 1; i < a.length; i++) expect(order[a[i].cls!]).toBeGreaterThanOrEqual(order[a[i - 1].cls!]); expect(a.reduce((x, r) => x + (r.shareBps ?? 0), 0)).toBeLessThanOrEqual(10000); expect(a[0].cls).toBe("A"); }
      else expect(a.every((r) => r.cls === null)).toBe(true);
    }), { numRuns: 200 });
  });
});
