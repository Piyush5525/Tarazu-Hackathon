// What Tara SAYS about money, checked against sums worked out by hand from the fictional shop's entries (see benchShop in run.ts).
import { describe, expect, it } from "vitest";
import { TaraAssistant } from "@/ai/tara/b2/assistant";
import { TaraGateway } from "@/ai/tara/b2/gateway";
import { notDoneText, questionText } from "@/components/tara-text";
import { clock, ok, D } from "../shop/harness";
import { correction } from "@/ai/tara/b2/ask";
import { benchShop, runCase, shown, textCtx } from "./run";

const talk = async () => { const s = await benchShop(), c = s.owner.creds, x = textCtx(s, "en"); const g = new TaraGateway({ sink: s.owner.sink, shopId: s.shopId, deviceId: c.deviceId, actorId: c.memberId, now: () => clock.now, tzOffsetMin: 330 } as never), a = new TaraAssistant(g); return { s, x, say: async (q: string) => shown(x, await a.say(q)).join(" ") }; };

describe("money answers", () => {
  // today: Maggi 10 x 14 = 140 cash; Soap 2 x 35 = 70 UPI; Maggi 3 x 14 = 42 udhaar; Ramesh paid 200 of old dues in cash
  it("keeps sales, cash, UPI, udhaar and old dues apart", async () => {
    const { say } = await talk();
    const all = await say("today's sales"); for (const w of ["₹252", "₹42 went on udhaar", "cash ₹340", "UPI ₹70", "₹200 of that was old dues"]) expect(all).toContain(w);
    expect(await say("cash received today")).toContain("₹340"); expect(await say("UPI received today")).toContain("₹70");
    expect(await say("yesterday sales")).toContain("Yesterday: sales ₹158"); // Maggi 5 x 14 + Sugar 2 kg x 44
  });
  it("adds up every customer who owes, not only the ones it lists", async () => {
    const { s, x, say } = await talk();
    for (let i = 0; i < 25; i++) s.owner.make({ k: "CUSTOMER_SAVED", customerId: "many-" + i, name: "Grahak " + i, isNew: true, openingDuePaise: 1000 + i } as never);
    void x; const total = [...s.owner.book.due.values()].reduce((a, d) => a + Math.max(0, d.value ?? 0), 0);
    expect(await say("total udhaar")).toContain("₹" + (total / 100).toLocaleString("en-IN"));
  });
  it("counts money with no way written on it by itself, never as cash", async () => {
    const { s, say } = await talk(); s.owner.make({ k: "PAYMENT", customerId: s.id.Meena, amountPaise: 5_000 } as never);
    const a = await say("cash received today"); expect(a).toContain("₹340 came in cash"); expect(a).toContain("₹50 has no cash or UPI written");
  });
  it("does not make up a profit when no buying cost is written", async () => {
    const { s, say } = await talk(); clock.now += 86_400_000; ok(await s.owner.cmd.completeSale({ saleId: D(900), paid: "full", pay: { method: "cash" }, lines: [{ productId: s.id.Soap, qtyBase: 1 }] } as never));
    expect(await say("today's profit")).toMatch(/cannot tell the profit/);
  });
});
describe("corrections and missing words", () => {
  it("reads both halves of a correction in either order", () => {
    for (const q of ["nahi 5 nahi 15", "no not 5, 15", "not 5 but 15", "5 nahi, 15"]) expect(correction(q), q).toEqual({ old: "5", now: "15" });
    expect(correction("no, 15")).toEqual({ now: "15" }); expect(correction("sold 5, 15")).toBeNull();
  });
  it("a correction of a figure nobody said changes nothing", async () => { const s = await benchShop(), r = await runCase(s, "5 Maggi cash me bechi // no not 7, 15 => N"); expect(r.got).not.toContain("*15"); });
  it("a question without its translation still shows words", async () => {
    const s = await benchShop(), x = textCtx(s, "bn"); expect(questionText({ code: "x", params: {}, question: { en: "Which one?" } } as never, "bn").length).toBeGreaterThan(0); expect(notDoneText(x, "never_seen_code").length).toBeGreaterThan(0);
  });
});

describe("Bengali names with an ending", () => {
  it("answers about that one customer, and still says so when the name is not known", async () => {
    const { s, say } = await talk(); s.owner.make({ k: "CUSTOMER_ALIAS", customerId: s.id.Ramesh, alias: "রমেশ", op: "add" } as never);
    const want = await say("Ramesh ka kitna baaki hai"); for (const q of ["রমেশের কত বাকি", "রমেশ কত বাকি"]) expect(await say(q)).toBe(want);
    const n = s.owner.book.events.length, no = await say("সুরেশের কত বাকি"); expect(no).not.toContain("Ramesh"); expect(s.owner.book.events.length).toBe(n);
  });
});
