// B3.4.6 transcript quality + post-transcription matching. Development examples are authored here, not taken from the consumed pilot, and no threshold was tuned on them.
import net from "node:net";
import { describe, expect, it } from "vitest";
import type { TranscriptResult } from "@/ai/speech/contract";
import { SpeechCommandFlow } from "@/ai/speech/flow";
import { detectPathology, unexpectedScript } from "@/ai/speech/pathology";
import { applySelection, suggestFromTranscript } from "@/ai/speech/post-match";
import { CASES, SCENARIOS } from "./cases";
import { rcount, retailShop, rgateway } from "./retail-shop";

const tr = (text: string, o: { lang?: any; audioMs?: number; score?: number } = {}): TranscriptResult => ({ version: "tarazu.speech/1" as never, lang: o.lang ?? "hinglish", text, experimental: true, runtime: { id: "t", kind: "local_worker" as never }, pack: { id: "p", version: "1" },
  timing: { totalMs: 1, audioMs: o.audioMs ?? 4000, realtimeFactor: 1 }, ...(o.score !== undefined ? { providerScore: { name: "mean_segment_avg_logprob", value: o.score } } : {}) });

describe("false rejection of legitimate development transcripts", () => {
  it("none of the developer-authored commands or scenario turns is flagged as pathological", () => {
    const texts = [...CASES.map((c) => c.text), ...SCENARIOS.flatMap((s) => s.turns.map((t) => t.say))], flagged = texts.filter((t) => detectPathology(t, { audioMs: 4000 }).pathological || unexpectedScript(t, "hinglish").flagged);
    expect(flagged, JSON.stringify(flagged)).toEqual([]); expect(texts.length).toBeGreaterThan(120);
  });
});

describe("rejection of failure shapes", () => {
  it("wrong-script and garbage output is flagged; Devanagari and Latin Hinglish are not", () => {
    for (const t of ["这是一个测试 这是一个测试 卖两包", "продай два пакета пожалуйста", "بيع اثنين من"]) expect(unexpectedScript(t, "hinglish").flagged, t).toBe(true);
    for (const t of ["2 पारले जी becho cash", "sell 2 Parle-G", "सुनीता ने दो सौ रुपये दिए"]) expect(unexpectedScript(t, "hinglish").flagged, t).toBe(false);
    expect(unexpectedScript("সুনীতা দুই প্যাকেট", "en").flagged).toBe(true); expect(unexpectedScript("সুনীতা দুই প্যাকেট", "bn").flagged).toBe(false);
  });
  it("empty, whitespace and symbol-only transcripts need correction", () => { for (const t of ["", "   ", "...", "?!"]) expect(detectPathology(t).reasons).toContain("no_words"); });
  it("a low recognizer score or a wrong script forces a correction; a good score does not approve anything", async () => {
    const s = await retailShop(), flow = new SpeechCommandFlow(rgateway(s));
    expect(flow.review(tr("2 Parle-G becho cash", { score: -1.6 })).requiresCorrection).toBe(true);
    expect(flow.review(tr("这是一个测试 卖两包 cash")).requiresCorrection).toBe(true);
    const fine = flow.review(tr("2 Parle-G becho cash", { score: -0.2 })); expect(fine.requiresCorrection).toBe(false);
    const out = await flow.submit(fine.reviewId, fine.heard); expect(out.status).toBe("proposal"); expect(out.requiresPreviewAndConfirmation).toBe(true); // a high score changed nothing about confirmation
  });
});

describe("post-transcription matching", () => {
  it("keeps the raw transcript, lists verified and uncertain mentions separately, and rewrites nothing", async () => {
    const s = await retailShop(), raw = "2 Parlej Sunita didi ko becho", m = suggestFromTranscript(s.owner.book, raw);
    expect(m.raw).toBe(raw);
    expect(m.verified.some((v) => v.kind === "customer" && v.id === "cust-sunita" && v.via === "alias")).toBe(true); // owner-verified alias
    const fuzzy = m.candidates.find((c) => c.kind === "product"); expect(fuzzy?.why).toBe("fuzzy"); expect(fuzzy!.options.map((o) => o.id)).toContain(s.ids.parleg);
    expect(m.verified.some((v) => v.kind === "product")).toBe(false); // a fuzzy product is never "verified"
  });
  it("variants and pack sizes stay separate options", async () => {
    const s = await retailShop(), m = suggestFromTranscript(s.owner.book, "do Amul Butter becho cash"), c = m.candidates.find((x) => x.kind === "product");
    expect(c?.options.map((o) => o.label).sort()).toEqual(["Amul Butter 100g", "Amul Butter 500g"]);
  });
  it("a person's selection changes only that phrase, never numbers, negation or payment words, and the result is judged again", async () => {
    const s = await retailShop(), flow = new SpeechCommandFlow(rgateway(s), { book: () => s.owner.book }), n0 = rcount(s);
    const rv = flow.review(tr("2 Parlej becho cash")); expect(rv.risks.map((r) => r.code)).toContain("entity_uncertain"); expect(rv.raw).toBe("2 Parlej becho cash");
    const idx = rv.suggestions!.candidates.findIndex((c) => c.kind === "product"), sel = flow.select(rv.reviewId, idx, s.ids.parleg);
    expect(sel.ok).toBe(true); if (sel.ok) { expect(sel.text).toBe("2 Parle-G becho cash"); expect(sel.replaced.from).toBe("Parlej"); }
    expect(flow.select(rv.reviewId, idx, "p_not_offered")).toEqual({ ok: false, reason: "option_not_offered" });
    // submitting the RAW fuzzy text still never auto-selects: the gateway does not prepare it
    expect((await flow.submit(rv.reviewId, rv.heard)).status).not.toBe("proposal");
    const rv2 = flow.review(tr("2 Parlej becho cash")), ok = await flow.submit(rv2.reviewId, sel.ok ? sel.text : ""); expect(ok.status).toBe("proposal"); expect(ok.transcriptEdited).toBe(true); expect(rcount(s)).toBe(n0);
  });
  it("refuses a replacement that is ambiguous or touches digits", () => {
    const cand = { kind: "product" as const, text: "atta", options: [{ id: "a", label: "Aashirvaad Atta" }], why: "several_matches" as const };
    expect(applySelection("atta atta becho", cand, "a")).toEqual({ ok: false, reason: "phrase_not_unique" });
    expect(applySelection("Atta 5kg becho", { ...cand, text: "Atta 5kg" }, "a")).toEqual({ ok: false, reason: "phrase_has_digits" });
    expect(applySelection("x", { ...cand, options: [] }, "a")).toEqual({ ok: false, reason: "no_options" });
  });
});

describe("safety still holds through the speech path, offline", () => {
  it("negation heard is flagged and never prepared; direction and unreviewed submission are not possible", async () => {
    const s = await retailShop(), flow = new SpeechCommandFlow(rgateway(s), { book: () => s.owner.book }), n0 = rcount(s);
    const rv = flow.review(tr("2 Parle-G mat becho cash")); expect(rv.risks.map((r) => r.code)).toContain("negation_heard"); expect((await flow.submit(rv.reviewId, rv.heard)).status).not.toBe("proposal");
    const g = rgateway(s), r: any = await g.handle("ek Aashirvaad Atta 5kg cash mein de diya"); if (r.status === "proposal") expect(r.proposal.intent).toBe("CREATE_SALE");
    await expect(flow.submit("rv-missing", "2 Parle-G becho cash")).rejects.toMatchObject({ code: "review_required" }); expect(rcount(s)).toBe(n0);
  });
  it("a dropped negation cannot be detected from text alone: the flag exists only when the word survives", async () => {
    // documents the limit: "mat becho" transcribed as "becho" is a valid sale command and looks normal
    expect(detectPathology("2 Parle-G becho cash").pathological).toBe(false);
  });
  it("makes no network attempt and mutates nothing from transcript to preview", async () => {
    const calls = { fetch: 0, socket: 0 }, f0 = globalThis.fetch, c0 = net.Socket.prototype.connect;
    globalThis.fetch = (() => { calls.fetch++; throw new Error("blocked"); }) as typeof fetch; net.Socket.prototype.connect = function () { calls.socket++; throw new Error("blocked"); } as never;
    try {
      const s = await retailShop(), g = rgateway(s), flow = new SpeechCommandFlow(g, { book: () => s.owner.book }), n0 = rcount(s);
      const rv = flow.review(tr("2 Parle-G becho cash")), out: any = await flow.submit(rv.reviewId, rv.heard); expect(out.status).toBe("proposal");
      const pv = await g.run(out.result.proposal, { idempotencyKey: "quality-policy-offline-1" }); expect(pv.status, JSON.stringify((pv as any).code ?? pv)).toBe("needs_confirmation"); expect(rcount(s)).toBe(n0);
    } finally { globalThis.fetch = f0; net.Socket.prototype.connect = c0; }
    expect(calls).toEqual({ fetch: 0, socket: 0 });
  });
});
