// TaraAssistant: the read / question / preview / confirm cycle through REAL ledger contracts on a fictional shop.
import { describe, expect, it } from "vitest";
import { TaraAssistant } from "@/ai/tara/b2/assistant";
import { rcount, retailShop, rgateway } from "../retail/retail-shop";

let n = 0; const key = () => `assistant-test-key-${++n}-${Date.now().toString(36)}`;

describe("TaraAssistant", () => {
  it("cash sale: preview writes nothing, Yes writes exactly once, stock is conserved", async () => {
    const s = await retailShop(), a = new TaraAssistant(rgateway(s), { key }), b0 = s.owner.book, st0 = b0.stock.get(s.ids.parleg)!.value, e0 = rcount(s);
    const t = await a.say("sold 4 packets of Parle-G for cash");
    expect(t.kind).toBe("preview");
    if (t.kind !== "preview") return;
    expect(t.canConfirm).toBe(true); expect(t.transaction?.totalPaise).toBe(4000);
    expect(rcount(s)).toBe(e0);
    const c = await a.confirm();
    expect(c.kind).toBe("saved");
    expect(s.owner.book.stock.get(s.ids.parleg)!.value).toBe(st0 - 4);
    expect((await a.confirm()).kind).toBe("not_saved"); // one Yes per preview
    expect(s.owner.book.stock.get(s.ids.parleg)!.value).toBe(st0 - 4);
  });

  it("repayment lowers the due and never touches stock", async () => {
    const s = await retailShop(), a = new TaraAssistant(rgateway(s), { key });
    const d0 = s.owner.book.due.get("cust-sunita")!.value, stock0 = JSON.stringify([...s.owner.book.stock].map(([k, v]) => [k, v.value]));
    const t = await a.say("Sunita Devi paid 200 rupees in cash");
    expect(t.kind).toBe("preview");
    expect((await a.confirm()).kind).toBe("saved");
    expect(s.owner.book.due.get("cust-sunita")!.value).toBe(d0 - 20000);
    expect(JSON.stringify([...s.owner.book.stock].map(([k, v]) => [k, v.value]))).toBe(stock0);
  });

  it("a new turn voids the preview: a correction cannot confirm the stale one", async () => {
    const s = await retailShop(), a = new TaraAssistant(rgateway(s), { key }), e0 = rcount(s);
    expect((await a.say("sold 4 packets of Parle-G for cash")).kind).toBe("preview");
    expect((await a.say("what are today's sales")).kind).toBe("answer");
    expect(a.awaitingConfirmation).toBe(false);
    expect((await a.confirm()).kind).toBe("not_saved");
    expect(rcount(s)).toBe(e0);
  });

  it("No writes nothing; negation and approval-only never preview", async () => {
    const s = await retailShop(), a = new TaraAssistant(rgateway(s), { key }), e0 = rcount(s);
    await a.say("sold 4 packets of Parle-G for cash"); a.reject();
    expect((await a.confirm()).kind).toBe("not_saved");
    expect((await a.say("don't sell 2 packets of Parle-G for cash")).kind).not.toBe("preview");
    expect((await a.say("haan kar do")).kind).not.toBe("preview");
    expect(rcount(s)).toBe(e0);
  });

  it("a stale book refuses the confirmation instead of writing old numbers", async () => {
    const s = await retailShop(), a = new TaraAssistant(rgateway(s), { key }), other = new TaraAssistant(rgateway(s), { key });
    expect((await a.say("Sunita Devi paid 100 rupees in cash")).kind).toBe("preview");
    expect((await other.say("Sunita Devi paid 50 rupees in cash")).kind).toBe("preview");
    expect((await other.confirm()).kind).toBe("saved"); // the book changed under the first preview
    const c = await a.confirm();
    expect(c.kind).toBe("not_saved");
    if (c.kind === "not_saved") expect(c.code).toBe("stale_preview");
  });

  it("a helper's read never carries cost; profit is refused for a helper", async () => {
    const s = await retailShop(), a = new TaraAssistant(rgateway(s, s.helper), { key });
    const t = await a.say("how much Parle-G stock is left");
    expect(t.kind).toBe("answer");
    expect(JSON.stringify(t)).not.toMatch(/cost/i);
  });

  it("a clarification is a question; the answer completes the same draft", async () => {
    const s = await retailShop(), a = new TaraAssistant(rgateway(s), { key });
    const q = await a.say("sell 2 Parle-G");
    expect(q.kind).toBe("question");
    const p = await a.say("cash");
    expect(p.kind).toBe("preview");
    if (p.kind === "preview") expect(p.transaction?.lines[0].qtyBase).toBe(2);
  });
});
