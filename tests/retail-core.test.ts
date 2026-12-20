import { describe, expect, it } from "vitest";
import { project, summarize, fingerprint } from "@/core/ledger/project";
import { twoPhones, sale } from "./helpers";

const stock = (d: { book: ReturnType<typeof project> }, id = "prod-maggi") => d.book.stock.get(id)!;
const due = (d: { book: ReturnType<typeof project> }, id = "cust-ramesh") => d.book.due.get(id)!;

describe("judge scenario: both phones offline", () => {
  it("starts at 100 packets and Rs 1,000 owed", () => {
    const { owner, helper } = twoPhones();
    for (const d of [owner, helper]) { expect(stock(d).value).toBe(100); expect(due(d).value).toBe(100000); }
  });

  it("merges independent offline work and shows each phone's own view until reconnect", () => {
    const { owner, helper, sync } = twoPhones();
    owner.create(sale("prod-maggi", 10, 0, "cust-ramesh"));           // 10 packets on credit
    helper.create(sale("prod-maggi", 20, "all"));                   // 20 for cash
    helper.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 });
    expect([stock(owner).value, due(owner).value]).toEqual([90, 110000]);
    expect([stock(helper).value, due(helper).value]).toEqual([80, 70000]);
    sync(owner, helper);
    for (const d of [owner, helper]) {
      expect([stock(d).value, due(d).value]).toEqual([70, 80000]);
      const s = summarize(d.book);
      expect(s.salesPaise).toBe(30000);
      expect(s.cashInPaise).toBe(50000);
      expect(s.collectedPaise).toBe(30000);
      expect(d.book.conflicts).toHaveLength(0);
    }
    expect(fingerprint(owner.book)).toBe(fingerprint(helper.book));
  });

  it("flags competing absolute edits, keeps both proposals and the last uncontested figure, owner resolves", () => {
    const { owner, helper, sync } = twoPhones();
    owner.create(sale("prod-maggi", 10, 0, "cust-ramesh"));
    helper.create(sale("prod-maggi", 20, "all")); helper.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 });
    sync(owner, helper);
    owner.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 68 }, { reason: "counted shelf" });
    owner.create({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 75000 }, { reason: "he said 750" });
    helper.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 69 }, { reason: "recount" });
    helper.create({ k: "BALANCE_SET", customerId: "cust-ramesh", duePaise: 78000 });
    sync(owner, helper);
    for (const d of [owner, helper]) {
      const open = d.book.conflicts.filter((c) => c.open);
      expect(open).toHaveLength(2);
      expect(stock(d)).toMatchObject({ value: 70, disputed: true });
      expect(due(d)).toMatchObject({ value: 80000, disputed: true });
      const sc = open.find((c) => c.entity === "stock:prod-maggi")!;
      expect(sc.proposals.map((p) => [p.by, p.value]).sort()).toEqual([["Meena", 68], ["Raju", 69]]);
    }
    // helper may not decide; only an owner resolution counts
    const [cs, cd] = owner.book.conflicts.filter((c) => c.open);
    const stockC = [cs, cd].find((c) => c.entity.startsWith("stock"))!, dueC = [cs, cd].find((c) => c.entity.startsWith("due"))!;
    helper.create({ k: "RESOLUTION", entity: stockC.entity, decision: "value", value: 69, resolves: stockC.memberIds });
    expect(helper.book.conflicts.filter((c) => c.open)).toHaveLength(2);
    owner.ingest(helper.events.values());
    owner.create({ k: "RESOLUTION", entity: stockC.entity, decision: "value", value: 69, resolves: stockC.memberIds }, { reason: "recount with Raju" });
    owner.create({ k: "RESOLUTION", entity: dueC.entity, decision: "value", value: 75000, resolves: dueC.memberIds }, { reason: "Ramesh showed the slip" });
    sync(owner, helper);
    for (const d of [owner, helper]) {
      expect(d.book.conflicts.filter((c) => c.open)).toHaveLength(0);
      expect([stock(d).value, due(d).value]).toEqual([69, 75000]);
      expect(d.book.conflicts.every((c) => c.proposals.length === 2)).toBe(true);
    }
    expect(fingerprint(owner.book)).toBe(fingerprint(helper.book));
  });

  it("a resolution that did not see a late proposal is stale and the dispute reopens", () => {
    const { owner, helper, sync } = twoPhones();
    owner.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 90 });
    helper.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 95 });
    owner.ingest(helper.events.values());
    const c = owner.book.conflicts[0];
    owner.create({ k: "RESOLUTION", entity: c.entity, decision: "value", value: 90, resolves: c.memberIds });
    expect(owner.book.conflicts.filter((x) => x.open)).toHaveLength(0);
    const third = twoPhones().helper; void third;
    // a second helper-side count made without seeing the resolution
    helper.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 97 });
    sync(owner, helper);
    expect(stock(owner)).toMatchObject({ disputed: true });
    expect(owner.book.conflicts.filter((x) => x.open).length).toBe(1);
  });
});

describe("reversal, duplicates, oversell", () => {
  it("reverses every leg of a sale exactly once, even when both phones reverse it", () => {
    const { owner, helper, sync } = twoPhones();
    const s = owner.create(sale("prod-maggi", 5, 0, "cust-ramesh"));
    sync(owner, helper);
    owner.create({ k: "REVERSAL", targetId: s.id }, { reason: "wrong customer" });
    helper.create({ k: "REVERSAL", targetId: s.id }, { reason: "mistake" });
    sync(owner, helper);
    for (const d of [owner, helper]) {
      expect([stock(d).value, due(d).value]).toEqual([100, 100000]);
      expect(d.book.conflicts.filter((c) => c.kind === "dup_reversal" && c.open)).toHaveLength(1);
    }
  });

  it("flags two similar repayments recorded on two phones, applying both until the owner decides", () => {
    const { owner, helper, sync } = twoPhones();
    owner.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 50000, ref: "A" });
    helper.create({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 50000, ref: "B" });
    sync(owner, helper);
    expect(due(owner).value).toBe(0);
    const dup = owner.book.conflicts.find((c) => c.kind === "dup_payment")!;
    expect(dup.open).toBe(true);
    const second = dup.pair![1];
    owner.create({ k: "REVERSAL", targetId: second }, { reason: "same cash counted twice" });
    expect(due(owner).value).toBe(50000);
    expect(owner.book.conflicts.find((c) => c.kind === "dup_payment")).toBeUndefined();
  });

  it("flags an oversold item and never clamps", () => {
    const { owner, helper, sync } = twoPhones();
    owner.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 10 });
    sync(owner, helper);
    owner.create(sale("prod-maggi", 7, "all")); helper.create(sale("prod-maggi", 6, "all"));
    sync(owner, helper);
    expect(stock(owner).value).toBe(-3);
    expect(owner.book.conflicts.some((c) => c.kind === "oversold" && c.open)).toBe(true);
  });

  it("a count concurrent with a sale is a count-vs-movement conflict, never applied twice", () => {
    const { owner, helper, sync } = twoPhones();
    helper.create(sale("prod-maggi", 4, "all"));
    owner.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 96 });
    sync(owner, helper);
    const c = owner.book.conflicts.find((x) => x.kind === "count_vs_movement")!;
    expect(c.open).toBe(true);
    expect(stock(owner).value).toBe(96); // 100 - 4 : uncontested figure ignores the count
    owner.create({ k: "RESOLUTION", entity: c.entity, decision: "value", value: 96, resolves: c.memberIds }, { reason: "count included the sale" });
    expect(stock(owner).value).toBe(96);
  });
});

describe("convergence", () => {
  it("same event set, any delivery order, same book", () => {
    const { owner, helper, sync } = twoPhones();
    owner.create(sale("prod-maggi", 3, 0, "cust-ramesh")); helper.create(sale("prod-maggi", 2, "all"));
    owner.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 90 }); helper.create({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 91 });
    sync(owner, helper);
    const all = [...owner.events.values()];
    const base = fingerprint(project(all));
    for (let i = 0; i < 25; i++) {
      const sh = [...all].sort(() => Math.random() - 0.5);
      expect(fingerprint(project([...sh, ...sh.slice(0, 3)]))).toBe(base); // reordered AND duplicated
    }
  });
});
