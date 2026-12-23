// Reviewed speech into Tara (TaraAssistant.heard + SpeechCommandFlow), on the FICTIONAL retail shop of tests/retail/retail-shop.ts.
// Transcripts here are typed test inputs standing in for recogniser output; nothing in this file measures speech recognition.
import { describe, expect, it } from "vitest";
import { SPEECH_API_VERSION, SpeechError, type SpeechLang, type TranscriptResult } from "@/ai/speech/contract";
import { SpeechCommandFlow, type FlowGateway } from "@/ai/speech/flow";
import { TaraAssistant } from "@/ai/tara/b2/assistant";
import { rcount, retailShop, rgateway } from "../retail/retail-shop";

const heard = (text: string, lang: SpeechLang = "hi"): TranscriptResult => ({ version: SPEECH_API_VERSION, lang, text, experimental: true, runtime: { id: "ort-web-indicconformer", kind: "browser_wasm" }, pack: { id: "test", version: "1" }, timing: { totalMs: 900, audioMs: 3000, realtimeFactor: 0.3 } });
async function rig() {
  const s = await retailShop(), tara = new TaraAssistant(rgateway(s));
  let lent: FlowGateway | null = null; const sent: string[] = [];
  const flow = new SpeechCommandFlow({ handle: (t, o) => { sent.push(t); return lent!.handle(t, o); } }, { book: () => s.owner.book });
  const send = (id: string, text: string) => tara.heard(async (g) => { lent = g; try { return await flow.submit(id, text); } finally { lent = null; } });
  return { s, tara, flow, send, sent };
}

describe("speech into Tara: review first, then the same assistant as typed text, then the person's Yes", () => {
  it("recognised words make a preview and write NOTHING; only Yes on that preview writes, once", async () => {
    const r = await rig(), n0 = rcount(r.s), rv = r.flow.review(heard("2 Parle-G becho cash"));
    const turn = await r.send(rv.reviewId, rv.heard);
    expect(turn.kind).toBe("preview"); expect(rcount(r.s)).toBe(n0); expect(r.tara.awaitingConfirmation).toBe(true);
    const c = await r.tara.confirm(); expect(c.kind).toBe("saved"); expect(rcount(r.s)).toBeGreaterThan(n0);
    expect((await r.tara.confirm()).kind).toBe("not_saved");
  });
  it("the corrected text is what Tara judges, and the original stays in the review", async () => {
    const r = await rig(), rv = r.flow.review(heard("5 Parle-G becho cash"));
    const turn = await r.send(rv.reviewId, "2 Parle-G becho cash");
    expect(r.sent).toEqual(["2 Parle-G becho cash"]); expect(rv.raw).toBe("5 Parle-G becho cash");
    expect(turn.kind).toBe("preview");
    if (turn.kind === "preview") { expect(turn.preview.lines?.[0]).toMatchObject({ name: "Parle-G", qtyBase: 2 }); expect(turn.preview.numbers.totalPaise).toBe(2000); }
  });
  it("a new spoken sentence voids an earlier preview: its Yes can no longer save", async () => {
    const r = await rig(), n0 = rcount(r.s);
    const a = r.flow.review(heard("2 Parle-G becho cash")); expect((await r.send(a.reviewId, a.heard)).kind).toBe("preview");
    const b = r.flow.review(heard("Ramesh ka kitna baaki hai")); await r.send(b.reviewId, b.heard);
    expect(r.tara.awaitingConfirmation).toBe(false);
    expect(await r.tara.confirm()).toMatchObject({ kind: "not_saved", code: "nothing_to_confirm" }); expect(rcount(r.s)).toBe(n0);
  });
  it("a transcript that failed the quality checks cannot be sent as it is; nothing reaches Tara", async () => {
    const r = await rig(), rv = r.flow.review(heard("becho becho becho becho becho"));
    expect(rv.requiresCorrection).toBe(true);
    await expect(r.send(rv.reviewId, rv.heard)).rejects.toMatchObject({ code: "correction_required" });
    expect(r.sent).toEqual([]);
  });
  it("a review is used once; a second send is refused", async () => {
    const r = await rig(), rv = r.flow.review(heard("Ramesh ka kitna baaki hai"));
    expect((await r.send(rv.reviewId, rv.heard)).kind).toBe("answer");
    await expect(r.send(rv.reviewId, rv.heard)).rejects.toBeInstanceOf(SpeechError);
  });
  it("Bengali speech can ask, but a sale from it is withheld (no preview, nothing pending)", async () => {
    const r = await rig(), rv = r.flow.review(heard("2 Parle-G becho cash", "bn"));
    const turn = await r.send(rv.reviewId, rv.heard);
    expect(turn).toMatchObject({ kind: "not_done", code: "bengali_commands_not_ready" }); expect(r.tara.awaitingConfirmation).toBe(false);
  });
  it("amounts, negation, confusable numbers and spoken UPI are flagged for the person to check", async () => {
    const r = await rig(), rv = r.flow.review(heard("Ramesh ne pachas rupaye UPI se nahi diye"));
    const codes = rv.risks.map((x) => x.code);
    for (const c of ["negation_heard", "confusable_number", "payment_word_heard", "upi_not_bank_verified"]) expect(codes).toContain(c);
  });
});
