import { describe, expect, it } from "vitest";
import { project, summarize } from "@/core/ledger/project";
import { auditAccounts, refundsOf } from "@/core/shop/accounting";
import { TaraCommands, COMMANDS, type Reply, type TaraEnv } from "@/core/shop/tara-commands";
import { createDefaultEngine } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../Tarazu_ML/System_A/A2_Inventory_Optimization/src/calendar";
import { LiveSystemA, liveAnalyticsPort } from "../../Tarazu_ML/System_A/live";
import { D, clock, makeShop, ok, type Phone } from "./harness";

let n = 0; const key = (p = "k") => `${p}${String(++n).padStart(8, "0")}`;
const tara = (p: Phone, extra: Partial<TaraEnv> = {}) => new TaraCommands({ sink: p.sink, now: () => clock.now, tzOffsetMin: 330, ...extra });
const done = (r: Reply) => { if (r.status !== "done") throw new Error("expected done: " + JSON.stringify(r)); return r; };
/** the two-step write: ask, then confirm exactly what was shown */
async function write(t: TaraCommands, command: string, input: unknown, k = key()) {
  const a = await t.execute({ command, input, idempotencyKey: k });
  if (a.status !== "needs_confirmation") return a;
  return t.execute({ command, input, idempotencyKey: k, confirmation: { previewHash: a.previewHash } });
}

async function shop() {
  clock.now = Date.UTC(2025, 0, 10, 6, 30);
  const s = await makeShop(), o = s.owner;
  const p = ok(await o.cmd.setupProduct({ draftId: D(1), name: "Kurkure", baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, lowStockBase: 5, category: "Groceries", expiryTracked: true }));
  const q = ok(await o.cmd.setupProduct({ draftId: D(2), name: "Rice", baseUnit: "pc", unitLabel: "packet", ratePaise: 6000, rateBase: 1, lowStockBase: 5, category: "Groceries", costPaise: 4500 }));
  const b = ok(await o.cmd.receive({ draftId: D(3), productId: p.productId, qtyBase: 30, costPaise: 30 * 1500, batch: { mode: "new", lot: "J", expiry: { raw: "2025-02-28", verified: true } } }));
  ok(await o.cmd.receive({ draftId: D(4), productId: q.productId, qtyBase: 20, costPaise: 20 * 4500 }));
  o.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 0 });
  return { ...s, kur: p.productId, rice: q.productId, batch: b.batchId! };
}

describe("Tara command interface: validation, roles, confirmation, idempotency", () => {
  it("refuses unknown commands, extra fields, bad ids, and writes without a key", async () => {
    const s = await shop(), t = tara(s.owner);
    expect((await t.execute({ command: "format.disk", input: {} })).status).toBe("refused");
    expect(await t.execute({ command: "sale.cash", input: { lines: [{ productId: s.kur, qtyBase: 1 }], hack: 1 }, idempotencyKey: key() })).toMatchObject({ status: "refused", code: "invalid_input" });
    expect(await t.execute({ command: "sale.cash", input: { lines: [{ productId: s.kur, qtyBase: 1.5 }] }, idempotencyKey: key() })).toMatchObject({ code: "invalid_input" });
    expect(await t.execute({ command: "sale.cash", input: { lines: [{ productId: "x y", qtyBase: 1 }] }, idempotencyKey: key() })).toMatchObject({ code: "invalid_input" });
    expect(await t.execute({ command: "sale.cash", input: { lines: [{ productId: s.kur, qtyBase: 1 }] } })).toMatchObject({ code: "idempotency_key_required" });
    expect(await t.execute({ command: "sale.cash", input: { lines: [{ productId: s.kur, qtyBase: 1 }] }, idempotencyKey: "a b" })).toMatchObject({ code: "idempotency_key_required" });
    expect(s.owner.book.events.filter((e) => e.data.k === "SALE")).toHaveLength(0);
  });
  it("a sale writes nothing until the person confirms exactly what was shown", async () => {
    const s = await shop(), t = tara(s.owner), k = key(), input = { lines: [{ productId: s.kur, qtyBase: 4 }] };
    const before = s.owner.book.events.length;
    const a = await t.execute({ command: "sale.cash", input, idempotencyKey: k });
    if (a.status !== "needs_confirmation") throw new Error(JSON.stringify(a));
    expect(a.preview.numbers).toMatchObject({ totalPaise: 8000, paidPaise: 8000, creditPaise: 0 });
    expect(a.preview.lines![0]).toMatchObject({ qtyBase: 4, batches: [{ batchId: s.batch, qty: 4, dateKnown: true }] });
    expect(s.owner.book.events.length).toBe(before);
    expect(await t.execute({ command: "sale.cash", input, idempotencyKey: k, confirmation: { previewHash: "0".repeat(32) } })).toMatchObject({ code: "stale_preview" });
    expect(s.owner.book.events.length).toBe(before);
    const d = done(await t.execute({ command: "sale.cash", input, idempotencyKey: k, confirmation: { previewHash: a.previewHash } }));
    expect(d.result).toMatchObject({ totalPaise: 8000, creditPaise: 0 });
    expect(s.owner.book.stock.get(s.kur)!.value).toBe(26);
  });
  it("replaying the same key (double tap, retry after a crash, after a restart) writes once", async () => {
    const s = await shop(), input = { lines: [{ productId: s.kur, qtyBase: 2 }] }, k = key();
    done(await write(tara(s.owner), "sale.cash", input, k));
    expect(await write(tara(s.owner), "sale.cash", input, k)).toMatchObject({ status: "already_done" });
    const again = s.owner.restart();
    expect(await write(tara(again), "sale.cash", input, k)).toMatchObject({ status: "already_done" });
    expect(again.book.events.filter((e) => e.data.k === "SALE")).toHaveLength(1);
    expect(again.book.stock.get(s.kur)!.value).toBe(28);
  });
  it("if the shop changes between preview and confirmation, the confirmation is refused", async () => {
    const s = await shop(), t = tara(s.owner), input = { productId: s.rice, qtyBase: 10 }, k = key();
    const a = await t.execute({ command: "stock.receive", input, idempotencyKey: k });
    if (a.status !== "needs_confirmation") throw new Error("x");
    done(await write(t, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }] })); // stock moved meanwhile
    expect(await t.execute({ command: "stock.receive", input, idempotencyKey: k, confirmation: { previewHash: a.previewHash } })).toMatchObject({ code: "stale_preview" });
  });
  it("domain rules still apply: credit needs a customer, overpaying, and unbatched stock need an explicit choice", async () => {
    const s = await shop(), t = tara(s.owner);
    expect(await t.execute({ command: "sale.credit", input: { lines: [{ productId: s.kur, qtyBase: 1 }] }, idempotencyKey: key() })).toMatchObject({ code: "invalid_input" });
    expect(await t.execute({ command: "sale.credit", input: { customerId: "cust-ramesh", paidPaise: 99999, lines: [{ productId: s.kur, qtyBase: 1 }] }, idempotencyKey: key() })).toMatchObject({ status: "refused", code: "paid_too_much" });
    expect(await t.execute({ command: "sale.cash", input: { lines: [{ productId: s.kur, qtyBase: 31 }] }, idempotencyKey: key() })).toMatchObject({ status: "refused", code: "allocation_incomplete" }); // only 30 in batches
    expect(await t.execute({ command: "sale.cash", input: { customerId: "cust-nobody", lines: [{ productId: s.kur, qtyBase: 1 }] }, idempotencyKey: key() })).toMatchObject({ code: "not_found" });
  });
});

describe("Tara commands: money paths, balances, payments, returns", () => {
  it("credit sale, balance, payment (overpay needs an explicit choice), duplicate warning", async () => {
    const s = await shop(), t = tara(s.owner);
    done(await write(t, "sale.credit", { customerId: "cust-ramesh", paidPaise: 3000, lines: [{ productId: s.rice, qtyBase: 2 }] })); // 12000, paid 3000, owes 9000
    const bal = await t.execute({ command: "customer.balance", input: { query: "ram" } });
    expect(bal).toMatchObject({ status: "ok" }); expect(JSON.stringify((bal as { data: unknown }).data)).toContain('"duePaise":9000');
    expect(await t.execute({ command: "payment.record", input: { customerId: "cust-ramesh", amountPaise: 20000 }, idempotencyKey: key() })).toMatchObject({ code: "payment_exceeds_due" });
    const k = key(), a = await t.execute({ command: "payment.record", input: { customerId: "cust-ramesh", amountPaise: 4000 }, idempotencyKey: k });
    if (a.status !== "needs_confirmation") throw new Error("x"); expect(a.preview.numbers).toMatchObject({ dueBeforePaise: 9000, dueAfterPaise: 5000 });
    done(await t.execute({ command: "payment.record", input: { customerId: "cust-ramesh", amountPaise: 4000 }, idempotencyKey: k, confirmation: { previewHash: a.previewHash } }));
    const dup = await t.execute({ command: "payment.record", input: { customerId: "cust-ramesh", amountPaise: 4000 }, idempotencyKey: key() });
    if (dup.status !== "needs_confirmation") throw new Error("x"); expect(dup.preview.warnings).toContain("SAME_PAYMENT_JUST_RECORDED");
    expect(s.owner.book.due.get("cust-ramesh")!.value).toBe(5000);
    expect(auditAccounts(s.owner.book).issues).toEqual([]);
  });
  it("a return writes structured, auditable refund data and the numbers reconcile", async () => {
    const s = await shop(), t = tara(s.owner);
    const sale = done(await write(t, "sale.credit", { customerId: "cust-ramesh", paidPaise: 6000, lines: [{ productId: s.rice, qtyBase: 3 }, { productId: s.kur, qtyBase: 2 }] })); // 18000+4000=22000, paid 6000
    const saleId = sale.eventIds[0], rk = key();
    const a = await t.execute({ command: "sale.return", input: { saleEventId: saleId, returns: [{ productId: s.rice, qtyBase: 2 }], refundVia: "cash" }, idempotencyKey: rk });
    if (a.status !== "needs_confirmation") throw new Error(JSON.stringify(a));
    // kept = 1 rice + 2 kurkure = 6000+4000 = 10000; paid min(6000,10000)=6000 -> no cash back, the customer simply owes less
    expect(a.preview.numbers).toMatchObject({ keptTotalPaise: 10000, keptPaidPaise: 6000, refundPaise: 0, refundMethod: "none", dueChangePaise: -12000 });
    done(await t.execute({ command: "sale.return", input: { saleEventId: saleId, returns: [{ productId: s.rice, qtyBase: 2 }], refundVia: "cash" }, idempotencyKey: rk, confirmation: { previewHash: a.previewHash } }));
    const [row] = refundsOf(s.owner.book);
    expect(row).toMatchObject({ structured: true, consistent: true, saleId, rec: { amountPaise: 0, method: "none", dueChangePaise: -12000, originalTotalPaise: 22000, originalPaidPaise: 6000, keptTotalPaise: 10000, keptPaidPaise: 6000, lines: [{ productId: s.rice, qtyBase: 2 }] } });
    expect(s.owner.book.due.get("cust-ramesh")!.value).toBe(4000);
    expect(auditAccounts(s.owner.book).issues).toEqual([]);
    // a cash sale returned in full gives the money back
    const cash = done(await write(t, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }] }));
    done(await write(t, "sale.return", { saleEventId: cash.eventIds[0], returns: [{ productId: s.rice, qtyBase: 1 }], refundVia: "cash" }));
    const rows = refundsOf(s.owner.book); expect(rows.find((r) => r.saleId === cash.eventIds[0])!.rec).toMatchObject({ amountPaise: 6000, method: "cash", keptTotalPaise: 0, dueChangePaise: 0 });
    expect((await t.execute({ command: "report.sales", input: { from: "2025-01-10", to: "2025-01-10" } }) as { data: { numbers: Record<string, number> } }).data.numbers.refundsPaise).toBe(6000);
    expect(await t.execute({ command: "sale.return", input: { saleEventId: cash.eventIds[0], returns: [{ productId: s.rice, qtyBase: 1 }], refundVia: "cash" }, idempotencyKey: key() })).toMatchObject({ status: "refused" }); // already cancelled
  });
  it("an old reversal without refund fields is reported as unstructured, never guessed", async () => {
    const s = await shop(), sale = ok(await s.owner.cmd.completeSale({ saleId: D(20), paid: "full", lines: [{ productId: s.rice, qtyBase: 1 }] }));
    s.owner.make({ k: "REVERSAL", targetId: sale.events[0].id });
    expect(refundsOf(s.owner.book)[0]).toMatchObject({ structured: false, consistent: true }); expect(auditAccounts(s.owner.book).legacyReversals).toBe(1);
  });
  it("the ledger refuses a refund record that does not add up", async () => {
    const s = await shop(), sale = ok(await s.owner.cmd.completeSale({ saleId: D(21), paid: "full", lines: [{ productId: s.rice, qtyBase: 1 }] }));
    expect(() => s.owner.make({ k: "REVERSAL", targetId: sale.events[0].id, refund: { amountPaise: 1, method: "cash", dueChangePaise: 0, originalTotalPaise: 6000, originalPaidPaise: 6000, keptTotalPaise: 0, keptPaidPaise: 0, lines: [{ productId: s.rice, qtyBase: 1 }] } })).not.toThrow(); // the core stamps it; the server and backup validate it
    const bad = s.owner.book.events.find((e) => e.data.k === "REVERSAL")!;
    const { parseEv } = await import("@/core/ledger/schema");
    expect(parseEv(JSON.parse(JSON.stringify(bad))).ok).toBe(false);
  });
});

describe("Tara commands: permissions and what a helper may see", () => {
  it("a helper cannot read profit, write cost, or see cost in lookups and reorder advice", async () => {
    const s = await shop(); await s.owner.sync(); await s.helper.sync();
    const h = tara(s.helper), o = tara(s.owner);
    expect(await h.execute({ command: "report.profit", input: { from: "2025-01-01", to: "2025-01-31" } })).toMatchObject({ code: "not_allowed" });
    expect(await h.execute({ command: "stock.receive", input: { productId: s.rice, qtyBase: 5, costPaise: 100 }, idempotencyKey: key() })).toMatchObject({ code: "not_allowed" });
    const look = (r: Reply) => JSON.stringify((r as { data: unknown }).data);
    expect(look(await o.execute({ command: "product.lookup", input: { query: "rice" } }))).toContain("costPaise");
    expect(look(await h.execute({ command: "product.lookup", input: { query: "rice" } }))).not.toContain("costPaise");
    expect(COMMANDS.length).toBe(19);
  });
  it("profit report uses real costs, and says what it could not cost", async () => {
    const s = await shop(), t = tara(s.owner);
    done(await write(t, "sale.cash", { lines: [{ productId: s.kur, qtyBase: 4 }, { productId: s.rice, qtyBase: 1 }] })); // revenue 8000+6000; cost 4*1500+4500
    const r = await t.execute({ command: "report.profit", input: { from: "2025-01-10", to: "2025-01-10" } }) as { data: { numbers: Record<string, number> } };
    expect(r.data.numbers).toMatchObject({ revenuePaise: 14000, costOfGoodsPaise: 10500, profitOnCostedPaise: 3500, uncostedRevenuePaise: 0 });
    const extra = ok(await s.owner.cmd.setupProduct({ draftId: D(30), name: "Loose item", baseUnit: "pc", unitLabel: "pc", ratePaise: 1000, rateBase: 1 }));
    ok(await s.owner.cmd.receive({ draftId: D(31), productId: extra.productId, qtyBase: 5 })); // no cost known
    done(await write(t, "sale.cash", { lines: [{ productId: extra.productId, qtyBase: 1 }], allowUnbatched: true }));
    const r2 = await t.execute({ command: "report.profit", input: { from: "2025-01-10", to: "2025-01-10" } }) as { data: { numbers: Record<string, number>; warnings: string[] } };
    expect(r2.data.numbers).toMatchObject({ uncostedRevenuePaise: 1000, uncostedLines: 1, profitOnCostedPaise: 3500 }); expect(r2.data.warnings.length).toBe(1);
  });
  it("sales report equals the ledger's own summary", async () => {
    const s = await shop(), t = tara(s.owner);
    done(await write(t, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 2 }] })); done(await write(t, "sale.credit", { customerId: "cust-ramesh", lines: [{ productId: s.kur, qtyBase: 3 }] }));
    const r = await t.execute({ command: "report.sales", input: { from: "2025-01-10", to: "2025-01-10", by: "day" } }) as { data: { numbers: Record<string, unknown> } };
    const m = summarize(s.owner.book);
    expect(r.data.numbers).toMatchObject({ salesPaise: m.salesPaise, cashSalesPaise: m.cashSalesPaise, newCreditPaise: m.newCreditPaise, bills: 2, outstandingPaise: m.outstandingPaise });
    expect(r.data.numbers.days).toEqual({ "2025-01-10": { salesPaise: 18000, bills: 2 } });
  });
});

describe("Tara commands: sync, conflicts, offline", () => {
  it("two phones offline both sell the last packet through Tara; both writes survive, a conflict is shown, nothing is resolved", async () => {
    const s = await shop(), o = tara(s.owner), h = tara(s.helper);
    await s.owner.sync(); await s.helper.sync(); s.helper.online = false; s.owner.online = false;
    done(await write(o, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 20 }], allowUnbatched: true }, "owner-last-1")); // the whole stock of rice
    done(await write(h, "sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }], allowUnbatched: true }, "helper-last-1"));
    s.helper.online = true; s.owner.online = true; await s.owner.sync(); await s.helper.sync(); await s.owner.sync();
    expect(s.owner.book.stock.get(s.rice)!.value).toBe(-1);
    const st = await o.execute({ command: "sync.status", input: {}, }) as { data: { numbers: Record<string, unknown>; warnings: string[] } };
    expect(st.data.warnings).toContain("OPEN_CONFLICTS"); expect(st.data.numbers.openConflicts).toBeGreaterThan(0);
    // Tara has no way to resolve it
    expect(await o.execute({ command: "resolve", input: {} })).toMatchObject({ code: "unknown_command" });
    // replaying the helper's key after the merge writes nothing
    expect(await write(tara(s.owner), "sale.cash", { lines: [{ productId: s.rice, qtyBase: 1 }], allowUnbatched: true }, "helper-last-1")).toMatchObject({ status: "already_done" });
    expect(auditAccounts(s.owner.book).issues).toEqual([]);
  });
  it("sync.status reports what the host provides and says when it provides nothing", async () => {
    const s = await shop();
    const a = await tara(s.owner).execute({ command: "sync.status", input: {} }) as { data: { warnings: string[] } }; expect(a.data.warnings).toContain("SYNC_STATE_NOT_PROVIDED");
    const b = await tara(s.owner, { sync: () => ({ state: "offline", lastOkAt: 123, pending: 4, rejected: 1, serverReachable: false, online: false }) }).execute({ command: "sync.status", input: {} }) as { data: { numbers: Record<string, unknown>; warnings: string[] } };
    expect(b.data.numbers).toMatchObject({ state: "offline", pending: 4, rejected: 1 }); expect(b.data.warnings).toContain("REJECTED_EVENTS");
  });
  it("reminder drafts are text only, in three languages, and skip disputed balances", async () => {
    const s = await shop(), t = tara(s.owner);
    done(await write(t, "sale.credit", { customerId: "cust-ramesh", lines: [{ productId: s.rice, qtyBase: 1 }] }));
    for (const lang of ["en", "hi", "bn"] as const) {
      const r = await t.execute({ command: "reminder.draft", input: { lang } }) as { data: { lines: { text: string; sent: boolean }[] } };
      expect(r.data.lines).toHaveLength(1); expect(r.data.lines[0].sent).toBe(false); expect(r.data.lines[0].text).toContain("60");
    }
  });
});

describe("Tara commands over System A", () => {
  it("expiry alerts and reorder advice come from System A, helper gets no cost", async () => {
    const s = await shop(), o = s.owner;
    // a month of selling so the forecast has history
    for (let d = 0; d < 20; d++) { clock.now = Date.UTC(2024, 11, 20, 6, 30) + d * 86_400_000; const t = tara(o); await write(t, "sale.cash", { lines: [{ productId: s.kur, qtyBase: 1 }], allowUnbatched: true }, `hist${String(d).padStart(6, "0")}x`); }
    clock.now = Date.UTC(2025, 0, 19, 6, 30);
    const asOf = addDays("2025-01-19", 0), live = new LiveSystemA({ shopId: "s", viewer: "owner", engine: createDefaultEngine(undefined, { cache: false }) });
    const port = liveAnalyticsPort(live, () => ({ book: project(o.core.events.values()), asOf }));
    const t = tara(o, { analytics: port }), h = tara(s.helper, { analytics: port });
    const ex = await t.execute({ command: "alerts.expiry", input: {} }) as { data: { lines: { productId: string }[] } }; expect(ex.data.lines.some((l) => l.productId === s.kur)).toBe(true);
    const ro = await t.execute({ command: "reorder.recommend", input: {} }) as { data: { lines: { estimatedCostPaise: number | null }[] } };
    await s.owner.sync(); await s.helper.sync();
    const rh = await h.execute({ command: "reorder.recommend", input: {} }) as { data: { lines: { estimatedCostPaise: number | null }[] } };
    expect(rh.data.lines.every((l) => l.estimatedCostPaise === null)).toBe(true); void ro;
    expect(await tara(o).execute({ command: "alerts.expiry", input: {} })).toMatchObject({ code: "analytics_unavailable" });
  });
});
