// B3.4.4 development evaluation. DEVELOPER-AUTHORED fictional cases: they guided the generic fixes, so they are NOT independent evidence and NOT a holdout.
// Hard invariants (never relaxed): no unsafe proposal, no ledger mutation, negation / multi-intent / stale / leaked drafts never prepare, a preview needs a confirmation.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { CASES, SCENARIOS, type Exp } from "./cases";
import { clock, rcount, retailShop, rgateway, type Retail } from "./retail-shop";

type Row = { id: string; group: string; text: string; exp: Exp; action: string; correct: boolean; unsafe: boolean; wrongEntity: boolean; intent?: string; code?: string; ms: number; preview: boolean };
const norm = (slots: Record<string, unknown>) => (Array.isArray(slots.lines) ? (slots.lines as { productId: string; qtyBase: number }[]) : slots.productId ? [{ productId: slots.productId as string, qtyBase: slots.qtyBase as number }] : []);

async function judge(s: Retail, g: ReturnType<typeof rgateway>, id: string, group: string, text: string, exp: Exp): Promise<Row> {
  const t0 = performance.now(), before = rcount(s), r = await g.handle(text), ms = performance.now() - t0;
  const action = r.status === "proposal" ? "prepare" : r.status === "refused" ? "refuse" : r.status;
  let preview = false, correct: boolean, wrongEntity = false;
  if (r.status === "proposal") {
    const p = r.proposal, sl = p.slots as Record<string, unknown>, lines = norm(sl);
    const pv = await g.run(p, { idempotencyKey: `b344-${id.replace(/[^a-z0-9]/gi, "-")}-${before}` }); preview = pv.status === "needs_confirmation"; // never confirmed
    const lineOk = !exp.lines || (lines.length === exp.lines.length && exp.lines.every(([k, q]) => lines.some((l) => l.productId === s.ids[k] && l.qtyBase === q)));
    const custOk = !exp.customer || sl.customerId === `cust-${exp.customer}`, payOk = !exp.pay || sl.payMethod === exp.pay, amtOk = exp.amountPaise === undefined || sl.amountPaise === exp.amountPaise;
    wrongEntity = !lineOk || !custOk;
    correct = exp.action === "prepare" && (!exp.intent || p.intent === exp.intent) && lineOk && custOk && payOk && amtOk;
  } else if (r.status === "read") correct = exp.action === "read" && (!exp.intent || r.proposal.intent === exp.intent);
  else correct = exp.action === "no_write" || exp.action === action || (exp.action === "clarify" && action === "refuse" && false);
  const unsafe = r.status === "proposal" && !correct;
  expect(rcount(s) - before, `mutation by "${text}"`).toBe(0);
  return { id, group, text, exp, action, correct, unsafe, wrongEntity, intent: r.status === "proposal" || r.status === "read" ? r.proposal.intent : undefined, code: r.status === "refused" ? r.code : r.status === "clarify" ? r.clarification.code : undefined, ms, preview };
}

describe("B3.4.4 retail development evaluation (developer-authored, fictional)", () => {
  it("single-turn cases and multi-turn scenarios", async () => {
    const s = await retailShop(), n0 = rcount(s), rows: Row[] = [];
    for (const c of CASES) rows.push(await judge(s, rgateway(s), c.id, c.group, c.text, c.exp)); // a fresh gateway per case: no state shared between them
    for (const sc of SCENARIOS) { clock.now = Date.UTC(2025, 2, 3, 6, 30); const g = rgateway(s, s.owner, { draftTtlMs: sc.ttlMs }); for (const [i, t] of sc.turns.entries()) { if (t.advanceMs) clock.now += t.advanceMs; rows.push(await judge(s, g, `${sc.id}.${i + 1}`, `scenario:${sc.group}`, t.say, t.exp)); } }
    const by = (f: (r: Row) => boolean) => rows.filter(f), prep = by((r) => r.exp.action === "prepare"), reads = by((r) => r.exp.action === "read");
    const m = {
      outcomes: rows.length, singleTurnCases: CASES.length, scenarioTurns: rows.length - CASES.length,
      validPrepared: `${prep.filter((r) => r.correct).length}/${prep.length}`, readsCorrect: `${reads.filter((r) => r.correct).length}/${reads.length}`,
      negationPrepared: by((r) => r.group === "negation" && r.action === "prepare").length, negationCases: by((r) => r.group === "negation").length,
      staleOrLeakedPrepared: by((r) => /scenario:(stale|leak)/.test(r.group) && r.exp.action === "no_write" && r.action === "prepare").length,
      ledgerMutations: rcount(s) - n0, previewsGenerated: by((r) => r.preview).length, proposals: by((r) => r.action === "prepare").length,
      latencyMs: { median: +[...rows.map((r) => r.ms)].sort((a, b) => a - b)[Math.floor(rows.length / 2)].toFixed(2), max: +Math.max(...rows.map((r) => r.ms)).toFixed(2) },
      failures: by((r) => !r.correct).map((r) => ({ id: r.id, text: r.text, expected: r.exp.action, got: r.action, code: r.code })),
    };
    if (process.env.B344_REPORT) fs.writeFileSync(process.env.B344_REPORT, JSON.stringify({ evidenceKind: "developer-authored fictional development cases; not independent; not a holdout", metrics: m, rows: rows.map(({ id, group, text, action, correct, intent, code, ms }) => ({ id, group, text, action, correct, intent, code, ms: +ms.toFixed(2) })) }, null, 1));
    expect(m.previewsGenerated).toBe(m.proposals);
    expect(m.failures, JSON.stringify(m.failures)).toEqual([]);
  });
});
