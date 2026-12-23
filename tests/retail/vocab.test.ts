// B3.4.4 contextual ASR vocabulary: what may be offered as a hint, and the false-mention measurement (scripted transcripts only; no ASR engine is run here).
import { describe, expect, it } from "vitest";
import { buildVocabulary, CONTEXT_SUPPORT, measureFalseMentions } from "@/ai/speech/vocab";
import { RequestSchema as WorkerRequest, WORKER_PROTOCOL } from "@/ai/speech/runtime/protocol";
import { retailShop } from "./retail-shop";

describe("buildVocabulary", () => {
  it("offers only this shop's own product and customer names", async () => {
    const s = await retailShop(), v = buildVocabulary(s.owner.book);
    for (const t of ["Parle-G", "Tata Salt", "Sunita Devi", "Sunil Kumar", "Lux Soap"]) expect(v.terms, t).toContain(t);
    const own = new Set([...s.owner.book.products.values()].flatMap((p) => [p.name, p.nameHi ?? "", ...p.aliases]).concat([...s.owner.book.customers.values()].flatMap((c) => [c.name, ...(c.aliases ?? [])])).map((x) => x.toLowerCase()));
    for (const t of v.terms) expect(own.has(t.toLowerCase()), t).toBe(true);
    expect(v.hotwords).toBe(v.terms.join(", "));
  });
  it("never offers numbers, amounts, payment words or units", async () => {
    const s = await retailShop(), v = buildVocabulary(s.owner.book);
    for (const t of v.terms) { expect(t).not.toMatch(/[0-9]/); expect(t).not.toMatch(/\b(cash|upi|udhaar|udhar|paid|received|pending|rupaye|rupees|kilo|kg)\b/i); }
    expect(v.rejected.some((r) => r.term === "Aashirvaad Atta 5kg" && r.why === "number")).toBe(true);
  });
  it("rejects hostile or payment-like names instead of passing them on", async () => {
    const s = await retailShop(); s.owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-x", name: "UPI received", isNew: true, openingDuePaise: 0 } as never); s.owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-y", name: "Cash Paid 500", isNew: true, openingDuePaise: 0 } as never);
    const v = buildVocabulary(s.owner.book); expect(v.terms).not.toContain("UPI received"); expect(v.terms.join(" ")).not.toMatch(/cash paid|500/i);
  });
  it("respects the size limits and is deterministic", async () => {
    const s = await retailShop(), a = buildVocabulary(s.owner.book, { maxTerms: 5 }), b = buildVocabulary(s.owner.book, { maxTerms: 5 });
    expect(a.terms.length).toBe(5); expect(a).toEqual(b); expect(buildVocabulary(s.owner.book, { maxChars: 40 }).hotwords.length).toBeLessThanOrEqual(40);
    expect(buildVocabulary(s.owner.book, { includeCustomers: false }).terms).not.toContain("Sunita Devi");
  });
});

describe("support is stated, not simulated", () => {
  it("faster-whisper supports a hint, plain CTC does not", () => { expect(CONTEXT_SUPPORT.faster_whisper.supported).toBe(true); expect(CONTEXT_SUPPORT.ort_ctc.supported).toBe(false); });
  it("the worker protocol carries an optional bounded context and nothing else new", () => {
    const base = { v: WORKER_PROTOCOL, id: "a", op: "transcribe", lang: "hi", sampleRate: 16000, nSamples: 1, samplesB64: "AAAA" } as never as Record<string, unknown>;
    expect(WorkerRequest.safeParse({ ...base, context: "Parle-G, Sunita Devi" }).success).toBe(true);
    expect(WorkerRequest.safeParse({ ...base, context: "x".repeat(1001) }).success).toBe(false);
    expect(WorkerRequest.safeParse({ ...base, hotwords: "x" }).success).toBe(false);
  });
});

describe("measureFalseMentions (scripted transcripts)", () => {
  it("counts shop items that appear only with the hint", async () => {
    const s = await retailShop(), r = measureFalseMentions(s.owner.book, [
      { id: "u1", plain: "kal raat hamne movie dekhi thi", hinted: "kal raat hamne movie dekhi thi" },
      { id: "u2", plain: "friday tak report submit karni hogi", hinted: "friday tak report Sunita Devi submit karni hogi" },
      { id: "u3", plain: "Sunita Devi aayi", hinted: "aayi" },
    ]);
    expect(r.clips).toBe(3); expect(r.clipsWithFalseMentions).toBe(1); expect(r.falseMentionsAdded).toBe(1); expect(r.mentionsRemoved).toBe(1);
  });
  it("reports zero for identical transcripts", async () => { const s = await retailShop(); expect(measureFalseMentions(s.owner.book, [{ id: "a", plain: "2 Parle-G becho", hinted: "2 Parle-G becho" }]).falseMentionsAdded).toBe(0); });
});
