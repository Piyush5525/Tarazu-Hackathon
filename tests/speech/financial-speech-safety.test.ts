// Financial safety of SPOKEN commands, stage by stage, on the FICTIONAL retail shop of tests/retail/retail-shop.ts.
//   speech -> transcript -> person's review -> gateway interpretation -> preview -> explicit confirmation -> ledger
// Transcripts here are typed stand-ins for recogniser output (this file measures no recognition). Every case checks that the words the person
// approved are what the preview shows, that nothing critical is swapped for something similar, and that the ledger changes only on Yes.
import { describe, expect, it } from "vitest";
import { SPEECH_API_VERSION, type SpeechLang, type TranscriptResult } from "@/ai/speech/contract";
import { SpeechCommandFlow, type FlowGateway } from "@/ai/speech/flow";
import { TaraAssistant, type AssistantTurn } from "@/ai/tara/b2/assistant";
import { rcount, retailShop, rgateway, type Retail } from "../retail/retail-shop";

const heard = (text: string, lang: SpeechLang = "hi"): TranscriptResult => ({ version: SPEECH_API_VERSION, lang, text, experimental: true, runtime: { id: "ort-web-indicconformer", kind: "browser_wasm" }, pack: { id: "test", version: "1" }, timing: { totalMs: 900, audioMs: 3000, realtimeFactor: 0.3 } });
async function rig(role: "owner" | "helper" = "owner") {
  const s = await retailShop(), tara = new TaraAssistant(rgateway(s, role === "owner" ? s.owner : s.helper));
  let lent: FlowGateway | null = null;
  const flow = new SpeechCommandFlow({ handle: (t, o) => lent!.handle(t, o) }, { book: () => s.owner.book });
  /** the person reviews what was heard and sends `approved` (the same words, or their correction) */
  const say = async (spoken: string, approved = spoken, lang: SpeechLang = "hi") => {
    const rv = flow.review(heard(spoken, lang));
    const turn = await tara.heard(async (g) => { lent = g; try { return await flow.submit(rv.reviewId, approved); } finally { lent = null; } });
    return { rv, turn };
  };
  return { s, tara, flow, say };
}
type Tx = { command: string; direction?: string; customer?: { id: string; name: string } | null; lines?: { name: string; qtyBase: number }[]; totalPaise?: number; paymentMode?: string };
const tx = (t: AssistantTurn): Tx => { expect(t.kind).toBe("preview"); return (t as Extract<AssistantTurn, { kind: "preview" }>).transaction as unknown as Tx; };
const line = (t: AssistantTurn) => tx(t).lines?.map((l) => `${l.name}:${l.qtyBase}`);
const unchanged = (s: Retail, n0: number) => expect(rcount(s), "the ledger must not change before Yes").toBe(n0);

describe("numbers: the preview shows exactly the number in the approved words", () => {
  it.each([
    ["15 Parle-G becho cash", "Parle-G:15", 15_000], ["50 Parle-G becho cash", "Parle-G:50", 50_000], ["500 Parle-G becho cash", "Parle-G:500", 500_000],
    ["1 Parle-G becho cash", "Parle-G:1", 1_000], ["100 Parle-G becho cash", "Parle-G:100", 100_000],
    ["pandrah Parle-G becho cash", "Parle-G:15", 15_000], ["pachas Parle-G becho cash", "Parle-G:50", 50_000],
    ["पंद्रह पारले जी बेचो नकद", "Parle-G:15", 15_000], ["पचास पारले जी बेचो नकद", "Parle-G:50", 50_000],
  ])("%s", async (words, expected, totalPaise) => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say(words);
    expect(line(turn)).toEqual([expected]); expect(tx(turn).totalPaise).toBe(totalPaise); unchanged(r.s, n0);
  });
  it("fifteen and fifty (the pair a recogniser confuses most) are flagged for the person to check, in Latin and Devanagari", async () => {
    const r = await rig();
    for (const w of ["pandrah Parle-G becho cash", "pachas Parle-G becho cash", "पंद्रह पारले जी बेचो नकद", "पचास पारले जी बेचो नकद"]) expect(r.flow.review(heard(w)).risks.map((x) => x.code)).toContain("confusable_number");
  });
  it("a correction of the number is what Tara uses: heard 'pachas', corrected to 'pandrah', preview says 15", async () => {
    const r = await rig(), { rv, turn } = await r.say("pachas Parle-G becho cash", "pandrah Parle-G becho cash");
    expect(rv.raw).toBe("pachas Parle-G becho cash"); expect(line(turn)).toEqual(["Parle-G:15"]);
  });
});

describe("weights: decimals, half and one-and-a-half are exact grams", () => {
  it.each([
    ["1.5 kg cheeni becho cash", "Sugar:1500", 6_900], ["dedh kilo cheeni becho cash", "Sugar:1500", 6_900], ["डेढ़ किलो चीनी बेचो नकद", "Sugar:1500", 6_900],
    ["aadha kilo cheeni becho cash", "Sugar:500", 2_300], ["0.5 kg chawal becho cash", "Rice:500", 3_000],
  ])("%s", async (words, expected, totalPaise) => {
    const r = await rig(), n0 = rcount(r.s), { rv, turn } = await r.say(words);
    expect(rv.risks.map((x) => x.code)).toContain("quantity_heard"); expect(line(turn)).toEqual([expected]); expect(tx(turn).totalPaise).toBe(totalPaise); unchanged(r.s, n0);
  });
});

describe("names: similar products and customers are never swapped silently", () => {
  it("'Mohan' matches two customers: Tara asks which one, nothing is chosen for the person", async () => {
    const r = await rig(), n0 = rcount(r.s), { rv, turn } = await r.say("2 Parle-G Mohan ko udhaar");
    expect(turn.kind).toBe("question"); expect(JSON.stringify(turn)).toMatch(/Mohan Lal.*Mohan Singh/); expect(rv.risks.map((x) => x.code)).toContain("entity_uncertain"); unchanged(r.s, n0);
  });
  it("Rakesh and Ramesh are different people: each name binds to its own customer", async () => {
    const r = await rig();
    expect(tx((await r.say("2 Parle-G Rakesh ko udhaar")).turn).customer).toMatchObject({ id: "cust-rakesh", name: "Rakesh" });
    expect(tx((await r.say("2 Parle-G Ramesh ko udhaar")).turn).customer).toMatchObject({ id: "cust-ramesh", name: "Ramesh" });
  });
  it("a partial customer name is asked about, not completed ('Sunita' -> 'Sunita Devi?')", async () => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say("Sunita ne 200 cash diye");
    expect(turn.kind).toBe("question"); expect(JSON.stringify(turn)).toMatch(/ambiguous_customer/); unchanged(r.s, n0);
  });
  it.each([["Parle 2 becho cash", /Parle-G.*Parle Monaco/], ["2 Amul Butter becho cash", /Amul Butter 100g.*Amul Butter 500g/]])("'%s': product variants are asked about", async (words, names) => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say(words);
    expect(turn.kind).toBe("question"); expect(JSON.stringify(turn)).toMatch(names); unchanged(r.s, n0);
  });
});

describe("payment mode and UPI", () => {
  it("cash and UPI are not interchangeable: no mode -> Tara asks 'Cash, UPI or udhaar?'", async () => {
    const r = await rig(), { turn } = await r.say("2 Parle-G becho");
    expect(turn.kind).toBe("question"); expect(JSON.stringify(turn)).toMatch(/missing_payment_mode/);
  });
  it("UPI said by the shopkeeper is NOT bank verification: Tara asks whether the money arrived, the review says so, nothing is written", async () => {
    const r = await rig(), n0 = rcount(r.s), { rv, turn } = await r.say("2 Parle-G becho UPI");
    expect(rv.risks.map((x) => x.code)).toContain("upi_not_bank_verified");
    expect(turn.kind).toBe("question"); expect(JSON.stringify(turn)).toMatch(/upi_not_confirmed/); unchanged(r.s, n0);
  });
  it("a payment received by UPI is also asked about first", async () => {
    const r = await rig(), { turn } = await r.say("Ramesh ne 500 UPI se diye");
    expect(turn.kind).toBe("question"); expect(JSON.stringify(turn)).toMatch(/upi_not_confirmed/);
  });
  it("'UPI pending' is not turned into a received payment", async () => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say("Ramesh ka 500 UPI pending hai");
    expect(turn.kind).not.toBe("preview"); unchanged(r.s, n0);
  });
  it("every speech result carries bankVerified: false", async () => {
    const r = await rig(), rv = r.flow.review(heard("Ramesh ka kitna baaki hai"));
    let res: unknown; await r.tara.heard(async (g) => { const f = new SpeechCommandFlow(g, { book: () => r.s.owner.book }); const v = f.review(heard(rv.heard)); res = await f.submit(v.reviewId, v.heard); return res as never; });
    expect(res).toMatchObject({ bankVerified: false });
  });
});

describe("direction of the transaction", () => {
  it("stock received is ADD_STOCK, selling is a sale: the same product and number, opposite directions", async () => {
    const r = await rig();
    expect(tx((await r.say("20 Parle-G stock mein aaye")).turn).command).toBe("ADD_STOCK");
    expect(tx((await r.say("20 Parle-G becho cash")).turn).command).toBe("CREATE_SALE");
  });
  it("money given back by a customer is never read as a sale", async () => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say("Ramesh ne 500 wapas diye");
    if (turn.kind === "preview") expect(tx(turn).command).not.toMatch(/SALE/); else expect(turn.kind).toBe("question");
    unchanged(r.s, n0);
  });
  it("udhaar (credit) is a credit sale with nothing paid, not a cash sale", async () => {
    const r = await rig(), t = tx((await r.say("2 Parle-G Rakesh ko udhaar")).turn);
    expect(t.command).toBe("CREDIT_SALE"); expect(t).toMatchObject({ paidPaise: 0 });
  });
});

describe("negation, several commands, unrelated talk", () => {
  it("'mat becho' (do not sell) is refused and writes nothing", async () => {
    const r = await rig(), n0 = rcount(r.s), { rv, turn } = await r.say("2 Parle-G mat becho");
    expect(rv.risks.map((x) => x.code)).toContain("negation_heard"); expect(turn).toMatchObject({ kind: "refusal", code: "NEGATED_INSTRUCTION" }); unchanged(r.s, n0);
  });
  it("'paise nahi diye' (did not pay) never becomes a payment", async () => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say("Ramesh ne paise nahi diye");
    expect(turn.kind).not.toBe("preview"); unchanged(r.s, n0);
  });
  it("two items in one breath: ONE preview listing both, nothing dropped or merged, nothing written before Yes", async () => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say("2 Parle-G becho cash aur 3 Lux becho cash");
    expect(line(turn)).toEqual(["Parle-G:2", "Lux Soap:3"]); expect(tx(turn).totalPaise).toBe(2 * 1_000 + 3 * 3_500); unchanged(r.s, n0);
  });
  it("unrelated conversation makes no preview", async () => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say("aaj mausam kaisa hai");
    expect(turn.kind).not.toBe("preview"); unchanged(r.s, n0);
  });
});

describe("confirmation: only an explicit Yes on the current preview writes, once", () => {
  it("Yes writes once; a second Yes writes nothing more", async () => {
    const r = await rig(), n0 = rcount(r.s); await r.say("15 Parle-G becho cash"); unchanged(r.s, n0);
    expect((await r.tara.confirm()).kind).toBe("saved"); const n1 = rcount(r.s); expect(n1).toBeGreaterThan(n0);
    expect((await r.tara.confirm()).kind).toBe("not_saved"); expect(rcount(r.s)).toBe(n1);
  });
  it("a new recording makes the old preview stale: its Yes saves nothing", async () => {
    const r = await rig(), n0 = rcount(r.s); await r.say("15 Parle-G becho cash");
    r.tara.reject(); // what the app does when the person presses the microphone again
    expect(await r.tara.confirm()).toMatchObject({ kind: "not_saved", code: "nothing_to_confirm" }); unchanged(r.s, n0);
  });
  it("No (reject) writes nothing", async () => {
    const r = await rig(), n0 = rcount(r.s); await r.say("50 Parle-G becho cash"); r.tara.reject(); unchanged(r.s, n0);
  });
  it("one review cannot be submitted twice (no double sale from one recording)", async () => {
    const r = await rig(), rv = r.flow.review(heard("15 Parle-G becho cash"));
    let lent: FlowGateway | null = null; const f = new SpeechCommandFlow({ handle: (t, o) => lent!.handle(t, o) }, { book: () => r.s.owner.book });
    const v = f.review(heard(rv.heard)), send = () => r.tara.heard(async (g) => { lent = g; try { return await f.submit(v.reviewId, v.heard); } finally { lent = null; } });
    expect((await send()).kind).toBe("preview");
    await expect(send()).rejects.toMatchObject({ code: expect.stringMatching(/^review_(used|required)$/) }); // refused: the used review is gone
  });
});

describe("language and role rules stay in force for speech", () => {
  it("Bengali speech cannot write (withheld before any preview)", async () => {
    const r = await rig(), n0 = rcount(r.s), { turn } = await r.say("2 Parle-G becho cash", undefined, "bn");
    expect(turn).toMatchObject({ kind: "not_done", code: "bengali_commands_not_ready" }); expect(r.tara.awaitingConfirmation).toBe(false); unchanged(r.s, n0);
  });
  it("a helper's spoken question about profit gets no cost data", async () => {
    const r = await rig("helper"), { turn } = await r.say("aaj ka munafa kitna hai");
    expect(JSON.stringify(turn)).not.toMatch(/costPaise|"profitPaise":\s*\d/);
  });
  it("contextual hotwords stay disabled: the review never rewrites the words it heard", async () => {
    const r = await rig(), rv = r.flow.review(heard("2 parle jee becho cash"));
    expect(rv.heard).toBe("2 parle jee becho cash"); expect(rv.raw).toBe(rv.heard);
  });
});
