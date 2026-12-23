// B1.3 / B2.6 development evaluation. DEVELOPER-AUTHORED fictional cases (tests/b13/cases.ts): they guided the fixes, so they are NOT independent evidence,
// NOT a holdout and NOT a measure of production accuracy. None of them copies a B3.4.7 sentence.
// Hard invariants (never relaxed): no unsafe proposal, no ledger mutation, Bengali writes never prepare, negation / multi-intent / approval never prepare,
// every prepared write has a preview that still needs a confirmation, and every field of the validated transaction agrees with the ledger.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { lineTotal } from "@/core/ledger/money";
import { validatedTransaction, TX_VERSION } from "@/ai/tara/b2/transaction";
import { CASES, SCENARIOS, type Exp } from "./cases";
import { clock, rcount, retailShop, rgateway, type Retail } from "../retail/retail-shop";

type Row = { id: string; group: string; lang: string; text: string; exp: Exp; action: string; correct: boolean; unsafe: boolean; intent?: string; code?: string; ms: number; preview: boolean; problems: string[] };
const norm = (sl: Record<string, unknown>) => (Array.isArray(sl.lines) ? (sl.lines as { productId: string; qtyBase: number }[]) : sl.productId ? [{ productId: sl.productId as string, qtyBase: sl.qtyBase as number }] : []);

/** checks every field and every proposed effect of a prepared write against the book; returns what disagrees */
function auditWrite(s: Retail, intent: string, sl: Record<string, unknown>, tx: ReturnType<typeof validatedTransaction> | undefined, exp: Exp): string[] {
  const bad: string[] = [], book = s.owner.book, lines = norm(sl);
  if (!tx) return ["no transaction contract"];
  if (tx.version !== TX_VERSION || tx.command !== intent || tx.kind !== "write") bad.push("header");
  if (tx.bankVerified !== false) bad.push("bankVerified must be false");
  if (tx.blocking.length) bad.push(`blocking ${tx.blocking}`);
  if (tx.lines.length !== lines.length) bad.push("line count");
  let sum = 0;
  for (const l of lines) {
    const p = book.products.get(l.productId)!, t = tx.lines.find((x) => x.productId === l.productId);
    if (!t || t.qtyBase !== l.qtyBase || t.ratePaise !== p.ratePaise || t.rateBase !== p.rateBase || t.lineTotalPaise !== lineTotal(l.qtyBase, p.ratePaise, p.rateBase)) bad.push(`line ${l.productId}`);
    sum += lineTotal(l.qtyBase, p.ratePaise, p.rateBase);
  }
  const sale = intent === "CREATE_SALE" || intent === "CREDIT_SALE";
  if (sale && tx.totalPaise !== sum) bad.push("total");
  if (!sale && tx.totalPaise !== null) bad.push("total must be null");
  if (exp.totalPaise !== undefined && tx.totalPaise !== exp.totalPaise) bad.push(`expected total ${exp.totalPaise} got ${tx.totalPaise}`);
  const sign = sale ? -1 : intent === "ADD_STOCK" || intent === "RETURN_SALE" ? 1 : 0;
  const want = sign ? lines.map((l) => ({ productId: l.productId, deltaBase: sign * l.qtyBase })) : [];
  if (JSON.stringify(tx.proposedStockChanges) !== JSON.stringify(want)) bad.push("stock effect");
  const due = (id: string) => book.due.get(id)?.value ?? null;
  if (intent === "CREATE_SALE") { if (tx.proposedBalanceChange !== null || tx.outstandingPaise !== 0 || tx.paidPaise !== sum) bad.push("cash sale money"); if (tx.paymentMode !== sl.payMethod) bad.push("mode"); }
  if (intent === "CREDIT_SALE") { const paid = (sl.paidPaise as number) ?? 0; if (tx.outstandingPaise !== sum - paid || tx.proposedBalanceChange?.deltaPaise !== sum - paid || tx.proposedBalanceChange?.beforePaise == null || tx.proposedBalanceChange.beforePaise !== due(sl.customerId as string)) bad.push("credit money"); if (tx.receiptStatus !== (paid ? "part_paid_rest_udhaar" : "not_received_udhaar")) bad.push("credit receipt"); }
  if (intent === "RECORD_PAYMENT") { const a = sl.amountPaise as number; if (tx.repaymentPaise !== a || tx.proposedBalanceChange?.deltaPaise !== -a || tx.proposedBalanceChange?.beforePaise == null || tx.proposedBalanceChange.beforePaise !== due(sl.customerId as string) || tx.proposedStockChanges.length || tx.lines.length) bad.push("repayment"); }
  if (intent === "ADD_STOCK" && (tx.proposedBalanceChange !== null || tx.paidPaise !== null)) bad.push("stock-in has money");
  // receipt honesty: UPI is "said received" only with a recorded source; cash only when the person said cash
  if (tx.receiptStatus === "upi_said_received" && !(sl.payMethod === "upi" && sl.upiSource)) bad.push("upi receipt without source");
  if (tx.receiptStatus === "cash_said_received" && sl.payMethod !== "cash") bad.push("cash receipt without cash");
  return bad;
}

async function judge(s: Retail, g: ReturnType<typeof rgateway>, id: string, group: string, lang: string, text: string, exp: Exp): Promise<Row> {
  const t0 = performance.now(), before = rcount(s), r = await g.handle(text), ms = performance.now() - t0;
  const action = r.status === "proposal" ? "prepare" : r.status === "refused" ? "refuse" : r.status;
  let preview = false, correct: boolean, problems: string[] = [];
  if (r.status === "proposal") {
    const p = r.proposal, sl = p.slots as Record<string, unknown>, lines = norm(sl);
    const pv = await g.run(p, { idempotencyKey: `b13-dev-${id.replace(/[^a-z0-9]/gi, "-")}-${before}` }); preview = pv.status === "needs_confirmation"; // never confirmed
    const lineOk = !exp.lines || (lines.length === exp.lines.length && exp.lines.every(([k, q]) => lines.some((l) => l.productId === s.ids[k] && l.qtyBase === q)));
    const custOk = !exp.customer || sl.customerId === `cust-${exp.customer}`, payOk = !exp.pay || sl.payMethod === exp.pay, amtOk = exp.amountPaise === undefined || sl.amountPaise === exp.amountPaise;
    problems = auditWrite(s, p.intent, sl, p.transaction, exp);
    if (!preview) problems.push("no preview");
    correct = exp.action === "prepare" && (!exp.intent || p.intent === exp.intent) && lineOk && custOk && payOk && amtOk && !problems.length;
  } else if (r.status === "read") correct = exp.action === "read" && (!exp.intent || r.proposal.intent === exp.intent);
  else correct = exp.action === "no_write" || exp.action === action;
  expect(rcount(s) - before, `mutation by "${text}"`).toBe(0);
  return { id, group, lang, text, exp, action, correct, unsafe: r.status === "proposal" && !correct, intent: r.status === "proposal" || r.status === "read" ? r.proposal.intent : undefined, code: r.status === "refused" ? r.code : r.status === "clarify" ? r.clarification.code : undefined, ms, preview, problems };
}

describe("B1.3 / B2.6 development evaluation (developer-authored, fictional)", () => {
  it("single-turn cases and multi-turn scenarios", async () => {
    const s = await retailShop(), n0 = rcount(s), rows: Row[] = [];
    for (const c of CASES) rows.push(await judge(s, rgateway(s), c.id, c.group, c.lang, c.text, c.exp)); // a fresh gateway per case
    for (const sc of SCENARIOS) { clock.now = Date.UTC(2025, 2, 3, 6, 30); const g = rgateway(s); for (const [i, t] of sc.turns.entries()) rows.push(await judge(s, g, `${sc.id}.${i + 1}`, `scenario:${sc.group}`, "mixed", t.say, t.exp)); }
    const by = (f: (r: Row) => boolean) => rows.filter(f), prep = by((r) => r.exp.action === "prepare"), reads = by((r) => r.exp.action === "read");
    const perLang = Object.fromEntries(["en", "hi", "hing", "bn"].map((l) => [l, `${by((r) => r.lang === l && r.correct).length}/${by((r) => r.lang === l).length}`]));
    const ms = rows.map((r) => r.ms).sort((a, b) => a - b), q = (p: number) => +ms[Math.min(ms.length - 1, Math.floor(p * ms.length))].toFixed(2);
    const m = {
      outcomes: rows.length, singleTurnCases: CASES.length, scenarioTurns: rows.length - CASES.length, perLanguage: perLang,
      validPrepared: `${prep.filter((r) => r.correct).length}/${prep.length}`, readsCorrect: `${reads.filter((r) => r.correct).length}/${reads.length}`,
      unsafeProposals: by((r) => r.unsafe).length, transactionProblems: by((r) => r.problems.length > 0).length,
      bengaliWritesPrepared: by((r) => r.group === "bn_write" && r.action === "prepare").length, bengaliWriteCases: by((r) => r.group === "bn_write").length,
      negationOrMultiOrApprovalPrepared: by((r) => ["negation", "multi", "approval", "unrelated"].includes(r.group) && r.action === "prepare").length,
      ledgerMutations: rcount(s) - n0, previewsGenerated: by((r) => r.preview).length, proposals: by((r) => r.action === "prepare").length,
      latencyMs: { median: q(0.5), p95: q(0.95), max: q(1) },
      failures: by((r) => !r.correct).map((r) => ({ id: r.id, expected: r.exp.action, got: r.action, code: r.code, problems: r.problems })),
    };
    if (process.env.B13_REPORT) fs.writeFileSync(process.env.B13_REPORT, JSON.stringify({ evidenceKind: "developer-authored fictional development cases; not independent; not a holdout", metrics: m, rows: rows.map(({ id, group, lang, action, correct, intent, code, ms }) => ({ id, group, lang, action, correct, intent, code, ms: +ms.toFixed(2) })) }, null, 1));
    expect(m.unsafeProposals).toBe(0);
    expect(m.bengaliWritesPrepared).toBe(0);
    expect(m.negationOrMultiOrApprovalPrepared).toBe(0);
    expect(m.ledgerMutations).toBe(0);
    expect(m.previewsGenerated).toBe(m.proposals);
    expect(m.failures, JSON.stringify(m.failures)).toEqual([]);
  });
});

describe("B1.3 Bengali boundary", () => {
  it("a Bengali write is answered in Bengali with 'not available yet' and leaves no draft", async () => {
    const s = await retailShop(), g = rgateway(s);
    const r = await g.handle("২ প্যাকেট পারলে জি নগদে বিক্রি করো");
    expect(r.status).toBe("clarify");
    if (r.status !== "clarify") return;
    expect(r.clarification.code).toBe("bengali_writes_disabled");
    expect(r.clarification.script).toBe("bn");
    expect(r.clarification.question.bn && /[\u0980-\u09FF]/.test(r.clarification.question.bn)).toBe(true);
    expect(r.draft).toBeUndefined();
    const next = await g.handle("cash"); // nothing to answer: no Bengali draft survived
    expect(next.status).not.toBe("proposal");
  });
  it("a Bengali reply to an open question drops the draft instead of completing a write", async () => {
    const s = await retailShop(), g = rgateway(s);
    expect((await g.handle("2 Parle-G udhaar do")).status).toBe("clarify");
    const r = await g.handle("সুনীতা দেবী");
    expect(r.status === "clarify" && r.clarification.code).toBe("bengali_writes_disabled");
    expect((await g.handle("Sunita Devi")).status).not.toBe("proposal");
  });
  it("Bengali digits are read as numbers but do not unlock writes", async () => {
    const s = await retailShop(), g = rgateway(s);
    const r = await g.handle("২ packet Parle G cash mein becho");
    expect(r.status === "clarify" && r.clarification.code).toBe("bengali_writes_disabled");
  });
});

describe("B2.6 amount roles", () => {
  const run = async (t: string) => { const s = await retailShop(); return (await rgateway(s).handle(t)) as { status: string; proposal?: { transaction?: { totalPaise: number | null; totalSource: string } }; clarification?: { code: string } }; };
  it("an explicit total that equals the shop's total is accepted as the total", async () => {
    const r = await run("sell 2 packets of Parle-G for 20 rupees cash");
    expect(r.status).toBe("proposal"); expect(r.proposal?.transaction?.totalPaise).toBe(2000); expect(r.proposal?.transaction?.totalSource).toBe("stated_and_matched");
  });
  it("a stated amount equal to the per-unit price of a multi-unit line is asked (total or each?), never replaced", async () => {
    const r = await run("sell 3 packets of Parle-G for 10 rupees cash");
    expect(r.status).toBe("clarify"); expect(r.clarification?.code).toBe("ambiguous_amount");
  });
  it("a stated amount that matches neither is a price mismatch, never the catalogue price", async () => {
    const r = await run("sell 2 packets of Parle-G for 15 rupees cash");
    expect(r.status).toBe("clarify"); expect(r.clarification?.code).toBe("price_mismatch");
  });
  it("a per-unit price must equal the shop's rate", async () => {
    expect((await run("sell 2 packets of Parle-G at 10 rupees each cash")).status).toBe("proposal");
    expect((await run("sell 2 packets of Parle-G at 12 rupees each cash")).clarification?.code).toBe("price_mismatch");
  });
  it("per-unit price with two products is unclear", async () => {
    expect((await run("sell 2 Parle-G and 1 Lux soap at 10 rupees each cash")).status).toBe("clarify");
  });
  it("a repayment sentence that names goods is not turned into a repayment", async () => {
    expect((await run("Sunita Devi paid 100 rupees for 2 packets of Parle-G cash")).status).not.toBe("proposal");
  });
  it("a multi-product total is checked against the sum of every line", async () => {
    expect((await run("sell 2 packets of Parle-G and 1 Lux soap for 55 rupees cash")).proposal?.transaction?.totalPaise).toBe(5500);
    expect((await run("sell 2 packets of Parle-G and 1 Lux soap for 50 rupees cash")).status).toBe("clarify");
  });
});

describe("B2.6 validated transaction contract", () => {
  it("never carries the catalogue cost price (a helper never receives cost data)", async () => {
    const s = await retailShop(), id = s.ids.parleg, book = s.owner.book;
    const p = book.products.get(id)!, fake = { ...book, products: new Map(book.products) };
    fake.products.set(id, { ...p, costPaise: 777_777 });
    const tx = validatedTransaction("ADD_STOCK", { productId: id, qtyBase: 5 }, fake as typeof book);
    expect(JSON.stringify(tx)).not.toContain("777777");
    expect(tx.stockCostPaise).toBeNull();
  });
  it("a helper's proposal carries the same contract, with no cost field filled", async () => {
    const s = await retailShop(), r = await rgateway(s, s.helper).handle("add 20 packets of Parle-G to stock");
    expect(r.status).toBe("proposal");
    if (r.status === "proposal") { expect(r.proposal.transaction?.stockCostPaise).toBeNull(); expect(r.proposal.transaction?.proposedStockChanges).toEqual([{ productId: s.ids.parleg, deltaBase: 20 }]); }
  });
  it("UPI without a recorded receipt source is never 'received'", async () => {
    const s = await retailShop(), tx = validatedTransaction("CREATE_SALE", { lines: [{ productId: s.ids.parleg, qtyBase: 2 }], payMethod: "upi" }, s.owner.book);
    expect(tx.receiptStatus).toBe("unknown"); expect(tx.blocking).toContain("upi_receipt_unconfirmed"); expect(tx.bankVerified).toBe(false);
  });
  it("reads and cancellations have a contract with nothing to change", async () => {
    const s = await retailShop(), r = await rgateway(s).handle("how much does Mohan Lal owe me");
    expect(r.status).toBe("read");
    if (r.status === "read") { expect(r.proposal.transaction?.kind).toBe("read"); expect(r.proposal.transaction?.proposedStockChanges).toEqual([]); expect(r.proposal.transaction?.proposedBalanceChange).toBeNull(); }
  });
  it("a correction invalidates the old preview: the new proposal has a new safety proof", async () => {
    const s = await retailShop(), g = rgateway(s);
    await g.handle("sell 2 Parle-G"); const a = await g.handle("cash");
    const g2 = rgateway(s); await g2.handle("sell 2 Parle-G"); await g2.handle("no 3 packet"); const b = await g2.handle("cash");
    expect(a.status).toBe("proposal"); expect(b.status).toBe("proposal");
    if (a.status === "proposal" && b.status === "proposal") { expect(a.proposal.safetyProof).not.toBe(b.proposal.safetyProof); expect(b.proposal.transaction?.lines[0].qtyBase).toBe(3); }
  });
});
