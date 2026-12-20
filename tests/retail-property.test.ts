import { describe, expect, it } from "vitest";
import { project, fingerprint, summarize } from "@/core/ledger/project";
import { DeviceCore } from "@/core/ledger/device";
/** small seeded PRNG (mulberry32) so failing worlds are reproducible */
const rng = (seed: number) => () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
import { ident, maggi, sale } from "./helpers";

function world(seed: number, withAbsolutes: boolean) {
  const r = rng(seed);
  const pick = <T,>(a: T[]) => a[Math.floor(r() * a.length)];
  const devs = [new DeviceCore(ident("d0", "owner", "Meena"), () => 1), new DeviceCore(ident("d1", "helper", "Raju"), () => 2), new DeviceCore(ident("d2", "helper", "Sonu"), () => 3)];
  devs[0].create({ k: "PRODUCT_SAVED", ...maggi });
  devs[0].create({ k: "CUSTOMER_SAVED", customerId: "c1", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  devs[0].create({ k: "CUSTOMER_SAVED", customerId: "c2", name: "Suresh", isNew: true });
  for (const d of devs.slice(1)) d.ingest(devs[0].events.values());
  let nSold = 0, nIn = 0, credit = 0, paid = 0;
  const made: string[] = [];
  for (let i = 0; i < 60; i++) {
    const d = pick(devs), c = pick(["c1", "c2"]);
    const roll = r();
    if (roll < 0.35) { const q = 1 + Math.floor(r() * 5); const p = r() < 0.5 ? 0 : "all" as const; const e = d.create(sale("prod-maggi", q, p, c)); nSold += q; if (p === 0) credit += q * 1000; made.push(e.id); }
    else if (roll < 0.55) { const a = 1000 * (1 + Math.floor(r() * 20)); d.create({ k: "PAYMENT", customerId: c, amountPaise: a }); paid += a; }
    else if (roll < 0.65) { const q = 1 + Math.floor(r() * 30); d.create({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: q }); nIn += q; }
    else if (roll < 0.72 && withAbsolutes) { d.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: Math.floor(r() * 100) }); }
    else if (roll < 0.76 && withAbsolutes) { d.create({ k: "BALANCE_SET", customerId: c, duePaise: Math.floor(r() * 200) * 100 }); }
    else if (roll < 0.8 && withAbsolutes && d.ident.role === "owner") {
      const open = d.book.conflicts.filter((x) => x.open && (x.kind === "value" || x.kind === "count_vs_movement"));
      if (open.length) { const x = pick(open); d.create({ k: "RESOLUTION", entity: x.entity, decision: "value", value: x.baseValue, resolves: x.memberIds }); }
    } else {
      const a = pick(devs), b = pick(devs);
      if (a !== b) { const x = [...a.events.values()]; b.ingest(x); }
    }
  }
  return { devs, nSold, nIn, credit, paid };
}

describe("property: random offline work on three phones", () => {
  it("without absolute edits the totals equal the arithmetic of every event, once", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const w = world(seed, false);
      const all = new Map(w.devs.flatMap((d) => [...d.events]));
      for (const d of w.devs) d.ingest(all.values());
      const s = w.devs.map((d) => d.book.stock.get("prod-maggi")!.value);
      expect(new Set(s).size).toBe(1);
      expect(s[0]).toBe(100 + w.nIn - w.nSold);
      const dueSum = (d: DeviceCore) => [...d.book.due.values()].reduce((a, x) => a + x.value, 0);
      expect(dueSum(w.devs[0])).toBe(100000 + w.credit - w.paid);
      expect(new Set(w.devs.map((d) => fingerprint(d.book))).size).toBe(1);
      expect(summarize(w.devs[0].book).saleCount + 0).toBeGreaterThanOrEqual(0);
    }
  });

  it("with absolute edits: every event kept, every phone identical, any delivery order or duplication", () => {
    for (let seed = 100; seed <= 160; seed++) {
      const w = world(seed, true);
      const all = new Map(w.devs.flatMap((d) => [...d.events]));
      for (const d of w.devs) d.ingest(all.values());
      const fp = new Set(w.devs.map((d) => fingerprint(d.book)));
      expect(fp.size).toBe(1);
      expect(w.devs[0].book.events.length).toBe(all.size);
      const list = [...all.values()];
      const base = fingerprint(project(list));
      const shuffled = [...list].sort((a, b) => (a.id < b.id ? 1 : -1));
      expect(fingerprint(project([...shuffled, ...list.slice(0, 7)]))).toBe(base);
    }
  });
});
