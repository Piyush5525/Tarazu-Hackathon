// Phase 1 conflict cases 1-6 exactly as specified, each also delivered in 40 different orders to prove every phone ends with the same book.
import { describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { fingerprint, project } from "@/core/ledger/project";
import type { Ev } from "@/core/ledger/types";
import { ident, maggi, sale } from "./helpers";

const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
function shuffled<T>(a: T[], r: () => number): T[] { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; }
/** every delivery order must give the identical book */
function converges(all: Ev[]) {
  const want = fingerprint(project(all)), r = rng(7);
  for (let i = 0; i < 40; i++) expect(fingerprint(project(shuffled(all, r)))).toBe(want);
  return project(all);
}
const phones = (stock = 100, due = 100000) => {
  const owner = new DeviceCore(ident("owner", "owner", "Meena"), () => 1_000), helper = new DeviceCore(ident("helper", "helper", "Raju"), () => 2_000);
  owner.create({ k: "PRODUCT_SAVED", ...maggi, openingBase: stock });
  owner.create({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: due });
  helper.ingest(owner.events.values());                         // both start from the same synced book
  const meet = () => { const a = [...owner.events.values()], b = [...helper.events.values()]; owner.ingest(b); helper.ingest(a); };
  return { owner, helper, meet, all: () => [...new Map([...owner.events, ...helper.events]).values()] };
};

describe("conflict cases", () => {
  it("1. simultaneous sales: 100 - 10 - 20 = 70, no conflict", () => {
    const { owner, helper, meet, all } = phones(); owner.create(sale("prod-maggi", 10, "all")); helper.create(sale("prod-maggi", 20, "all")); meet();
    for (const p of [owner, helper]) { expect(p.book.stock.get("prod-maggi")!.value).toBe(70); expect(p.book.conflicts).toHaveLength(0); }
    expect(converges(all()).stock.get("prod-maggi")!.value).toBe(70);
  });
  it("2. credit and payment: 1000 + 500 - 300 = Rs 1,200", () => {
    const { owner, helper, meet, all } = phones(); owner.create({ k: "CREDIT_GIVEN", customerId: "cust-ramesh", amountPaise: 50000 }); helper.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 }); meet();
    for (const p of [owner, helper]) expect(p.book.due.get("cust-ramesh")!.value).toBe(120000);
    expect(converges(all()).due.get("cust-ramesh")!.value).toBe(120000);
  });
  it("3. conflicting counts 95 vs 92: both kept, flagged for the owner, never averaged or added", () => {
    const { owner, helper, meet, all } = phones();
    owner.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 95 }); helper.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 92 }); meet();
    const book = converges(all()); const c = book.conflicts.find((x) => x.entity === "stock:prod-maggi")!;
    expect(c.open).toBe(true); expect(c.kind).toBe("value");
    expect(c.proposals.map((p) => p.value).sort()).toEqual([92, 95]);
    expect(c.proposals.map((p) => p.by).sort()).toEqual(["Meena", "Raju"]);       // original actors preserved
    expect(c.proposals.every((p) => p.device && p.evId)).toBe(true);               // originating devices and transaction ids
    expect(book.stock.get("prod-maggi")!.disputed).toBe(true);
    expect(book.stock.get("prod-maggi")!.value).toBe(100);                        // the last uncontested figure stays until the owner decides (not 93.5, not 87)
    // the owner's approval is itself an event and reaches the helper
    owner.ingest(helper.events.values());
    owner.create({ k: "RESOLUTION", entity: c.entity, decision: "value", value: 92, resolves: c.memberIds }, { reason: "recounted with Raju" }); helper.ingest(owner.events.values());
    for (const p of [owner, helper]) { expect(p.book.stock.get("prod-maggi")!.value).toBe(92); expect(p.book.conflicts.filter((x) => x.open)).toHaveLength(0); }
    const done = owner.book.conflicts.find((x) => x.entity === c.entity)!; expect(done.open).toBe(false);       // decision history kept
  });
  it("4a. one transaction arriving by Bluetooth, cloud and a retry counts once", () => {
    const { owner, helper } = phones(); const e = owner.create(sale("prod-maggi", 10, "all"));
    for (const via of ["bluetooth", "cloud", "retry"]) { void via; helper.ingest([JSON.parse(JSON.stringify(e))]); }
    expect(helper.events.size).toBe(3); expect(helper.book.stock.get("prod-maggi")!.value).toBe(90);
    const again = owner.create(sale("prod-maggi", 10, "all"), { opId: e.opId });   // same operation id: the same entry, not a second sale
    expect(again.id).toBe(e.id); expect(owner.book.stock.get("prod-maggi")!.value).toBe(90);
  });
  it("4b. two independently recorded payments that look like one are both kept and flagged", () => {
    const { owner, helper, meet, all } = phones();
    owner.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 }); helper.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 }); meet();
    const book = converges(all()); const c = book.conflicts.find((x) => x.kind === "dup_payment");
    expect(c?.open).toBe(true); expect(book.events.filter((e) => e.data.k === "PAYMENT")).toHaveLength(2);   // nothing deleted
  });
  it("5. negative inventory: stock 10, sells 7 and 6 -> both kept, discrepancy of 3 flagged", () => {
    const { owner, helper, meet, all } = phones(10); owner.create(sale("prod-maggi", 7, "all")); helper.create(sale("prod-maggi", 6, "all")); meet();
    const book = converges(all()); expect(book.stock.get("prod-maggi")!.value).toBe(-3);
    const c = book.conflicts.find((x) => x.kind === "oversold")!; expect(c.open).toBe(true); expect(c.baseValue).toBe(-3);
    expect(book.events.filter((e) => e.data.k === "SALE")).toHaveLength(2);
  });
  it("6. simultaneous reversals of one sale reverse it once and flag the duplicate", () => {
    const { owner, helper, meet, all } = phones(); const s = owner.create(sale("prod-maggi", 10, "all")); helper.ingest([s]);
    owner.create({ k: "REVERSAL", targetId: s.id }); helper.create({ k: "REVERSAL", targetId: s.id }); meet();
    const book = converges(all()); expect(book.stock.get("prod-maggi")!.value).toBe(100);       // 100 - 10 + 10, not 110
    expect(book.conflicts.some((x) => x.kind === "dup_reversal" && x.open)).toBe(true);
    expect(book.events.filter((e) => e.data.k === "REVERSAL")).toHaveLength(2);
  });
});
