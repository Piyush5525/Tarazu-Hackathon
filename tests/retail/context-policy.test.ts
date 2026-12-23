// B3.4.6: contextual ASR biasing is OFF by default and cannot be switched on by data. Pathological transcripts cannot become commands unreviewed.
// Pathology examples are independently authored development examples (invented here, modelled on the failure SHAPES reported by B3.4.5: loops and absurd length), not recorded model output.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareClip } from "@/ai/speech/audio";
import { SpeechError, type TranscriptResult } from "@/ai/speech/contract";
import { SpeechCommandFlow } from "@/ai/speech/flow";
import { CONTEXT_FAILURES, DEFAULT_CONTEXT_CONFIG, resolveBiasingContext, VALIDATED_CONTEXT_CONFIGS } from "@/ai/speech/context-policy";
import { detectPathology } from "@/ai/speech/pathology";
import { SpeechEngine } from "@/ai/speech/engine";
import { NodeFsPackStorage } from "@/ai/speech/fs-storage";
import { PackManager } from "@/ai/speech/packs";
import { nodeWorkerSpawner } from "@/ai/speech/runtime/node-spawner";
import { LocalWorkerProvider } from "@/ai/speech/runtime/worker-provider";
import { bytesOf, fetcherOf, packOf, tone } from "../speech/mock-provider";
import { rcount, retailShop, rgateway } from "./retail-shop";

const dirs: string[] = [], provs: LocalWorkerProvider[] = [];
afterEach(async () => { for (const p of provs.splice(0)) await p.dispose(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const SCRIPT = path.resolve(import.meta.dirname, "../speech/fake-worker.mjs");
async function rig(experimentalContext?: boolean) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-ctx-")); dirs.push(dir); fs.writeFileSync(path.join(dir, "control.json"), "{}");
  const root = path.join(dir, "store"), st = new NodeFsPackStorage(root, async () => 10 ** 12), p = packOf("en", { "model.bin": bytesOf(4000, 3), "tokens.txt": bytesOf(100, 4) }), mgr = new PackManager(st, fetcherOf(p.files));
  await mgr.install(p.manifest);
  const prov = new LocalWorkerProvider(nodeWorkerSpawner({ python: process.execPath, script: SCRIPT, extraEnv: { FAKE_CONTROL: path.join(dir, "control.json") } }), { resolveDir: (m) => path.join(root, m.dir), experimentalContext, loadTimeoutMs: 5000, transcribeHardTimeoutMs: 8000 });
  provs.push(prov); const eng = new SpeechEngine(prov, mgr, { manifests: { en: p.manifest } }, { availableBytes: async () => null }); await eng.load("en");
  return { eng, mgr, p };
}
const clip = () => prepareClip({ samples: tone(800), sampleRate: 16000, channels: 1 });

describe("contextual biasing is off by default", () => {
  it("the default config is off, nothing is validated, and the two B3.4.5 failures are recorded", () => {
    expect(DEFAULT_CONTEXT_CONFIG.mode).toBe("off"); expect(VALIDATED_CONTEXT_CONFIGS).toEqual([]);
    expect(CONTEXT_FAILURES.map((f) => f.hintedWerPct / f.baselineWerPct > 2)).toEqual([true, true]);
  });
  it("no hint is produced without an explicit experimental development config, for any engine or model", async () => {
    const s = await retailShop(), book = s.owner.book;
    for (const cfg of [undefined, DEFAULT_CONTEXT_CONFIG, { mode: "off" } as const, { mode: "experimental_development" } as never, { mode: "experimental_development", acknowledgeUnvalidated: false } as never])
      for (const rt of [{ engine: "faster_whisper", modelId: "hinglish-tiny-int8" }, { engine: "faster_whisper", modelId: "hinglish-base-int8" }, { engine: "faster_whisper", modelId: "anything" }])
        expect(resolveBiasingContext(cfg as never, rt, book)).toEqual({ context: undefined, applied: false, reason: "off_by_default" });
  });
  it("an explicit development config works only for an engine that has a hook, and says it was experimental", async () => {
    const s = await retailShop(), cfg = { mode: "experimental_development", acknowledgeUnvalidated: true } as const;
    const a = resolveBiasingContext(cfg, { engine: "faster_whisper", modelId: "x" }, s.owner.book); expect(a.applied).toBe(true); expect(a.reason).toBe("experimental_development"); expect(a.context).toContain("Parle-G");
    expect(resolveBiasingContext(cfg, { engine: "ort_ctc", modelId: "x" }, s.owner.book)).toEqual({ context: undefined, applied: false, reason: "engine_unsupported" });
  });
});

describe("a provider sends no hint unless built for it", () => {
  it("by default a hint handed to the engine never reaches the worker", async () => {
    const { eng } = await rig(); const r = await eng.transcribe(clip(), { lang: "en", context: "Parle-G, Sunita Devi" }); expect(r.text).not.toContain("ctx:");
  });
  it("only an explicitly experimental provider forwards it (proves the gate is the switch)", async () => {
    const { eng } = await rig(true); const r = await eng.transcribe(clip(), { lang: "en", context: "Parle-G" }); expect(r.text).toContain("ctx:Parle-G");
  });
  it("installing or updating a language pack, or changing the catalogue, does not enable biasing", async () => {
    const s = await retailShop(), { eng, mgr, p } = await rig(); await mgr.install(p.manifest); // reinstall / update path
    s.owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-new", name: "Naya Grahak", isNew: true, openingDuePaise: 0 } as never); // catalogue / customer update
    expect(resolveBiasingContext(undefined, { engine: "faster_whisper", modelId: "en" }, s.owner.book).applied).toBe(false);
    expect((await eng.transcribe(clip(), { lang: "en", context: "Naya Grahak" })).text).not.toContain("ctx:");
  });
  it("post-transcription catalogue matching and verified aliases still resolve without any hint", async () => {
    const s = await retailShop(), g = rgateway(s);
    const r: any = await g.handle("2 पारले जी becho cash"); expect(r.status).toBe("proposal"); expect(r.proposal.slots.lines[0].productId).toBe(s.ids.parleg);
    const c: any = await g.handle("sunita didi ne 100 rupaye cash diye"); expect(c.status).toBe("proposal"); expect(c.proposal.slots.customerId).toBe("cust-sunita");
    expect((await rgateway(s).handle("2 Parlej becho cash")).status).not.toBe("proposal"); // a fuzzy spelling is still only a candidate
  });
});

describe("transcript pathology (developer-authored examples)", () => {
  const loop = "parle g parle g parle g parle g parle g parle g parle g";
  const wordLoop = "teen teen teen teen teen teen";
  const huge = Array.from({ length: 90 }, (_, i) => "word" + i).join(" ");
  const flood = "ek do teen char paanch chhe saat aath nau das gyarah barah"; // 12 words
  it("flags loops, runaway length and impossible speech rate", () => {
    expect(detectPathology(loop).reasons).toContain("repetition_loop"); expect(detectPathology(wordLoop).reasons).toContain("repetition_loop");
    expect(detectPathology("namak namak namak namak").pathological).toBe(true); expect(detectPathology("aaaaaaaaaaaaaaaa").reasons).toContain("repetition_loop");
    expect(detectPathology(huge).reasons).toContain("too_long"); expect(detectPathology(flood, { audioMs: 1200 }).reasons).toContain("implausible_length");
    expect(detectPathology("   ").reasons).toContain("no_words");
    expect(detectPathology("बेचो बेचो बेचो बेचो पारले जी").reasons).toContain("repetition_loop");
  });
  it("does not flag ordinary commands, including legitimate repeats and long lists", () => {
    for (const t of ["2 Parle-G becho cash", "do do packet Parle-G becho", "sell 2 Parle-G and 3 Lux soap for cash", "Sunita Devi ne 200 rupaye cash diye", "ek ek kilo cheeni aur ek kilo chawal becho cash", "kal ka stock kitna bacha hai"]) expect(detectPathology(t, { audioMs: 4000 }).pathological, t).toBe(false);
  });
  const tr = (text: string, audioMs = 3000): TranscriptResult => ({ version: "tarazu.speech/1" as never, lang: "hinglish", text, experimental: true, runtime: { id: "t", kind: "local_worker" as never }, pack: { id: "p", version: "1" }, timing: { totalMs: 1, audioMs, realtimeFactor: 1 } });
  it("a pathological transcript cannot be submitted unedited; the review stays usable and nothing is judged", async () => {
    const s = await retailShop(), g = rgateway(s), seen: string[] = [], flow = new SpeechCommandFlow({ handle: (t) => { seen.push(t); return g.handle(t); } }), n0 = rcount(s);
    const rv = flow.review(tr("sell 2 Parle-G Parle-G Parle-G Parle-G Parle-G Parle-G cash")); expect(rv.requiresCorrection).toBe(true); expect(rv.risks.map((r) => r.code)).toContain("transcript_pathological");
    await expect(flow.submit(rv.reviewId, rv.heard)).rejects.toMatchObject({ code: "correction_required" }); expect(seen).toEqual([]); expect(rcount(s)).toBe(n0);
    await expect(flow.submit(rv.reviewId, "sell sell sell sell 2 Parle-G cash")).rejects.toMatchObject({ code: "correction_required" }); // a "correction" that is still a loop
    const ok = await flow.submit(rv.reviewId, "sell 2 Parle-G for cash"); expect(ok.status).toBe("proposal"); expect(ok.transcriptEdited).toBe(true); expect(ok.requiresPreviewAndConfirmation).toBe(true); expect(seen.length).toBe(1);
  });
  it("an implausible rate for the audio length also forces a correction", () => {
    const flow = new SpeechCommandFlow({ handle: async () => { throw new Error("must not run"); } });
    expect(flow.review(tr("sell 2 Parle-G for cash please give me now and also much more words here", 1000)).requiresCorrection).toBe(true);
    expect(flow.review(tr("sell 2 Parle-G for cash", 3000)).requiresCorrection).toBe(false);
  });
  it("a normal transcript still submits unedited and only previews", async () => {
    const s = await retailShop(), flow = new SpeechCommandFlow(rgateway(s)), rv = flow.review(tr("2 Parle-G becho cash")); const out = await flow.submit(rv.reviewId, rv.heard);
    expect(out.status).toBe("proposal"); expect(out.bankVerified).toBe(false); void SpeechError;
  });
});

describe("UPI confirmation is bound to the current draft", () => {
  const lines = (r: any) => (r.proposal?.slots?.lines ?? []).map((l: any) => [l.productId, l.qtyBase]);
  it("a yes counts only for the draft it was asked about", async () => {
    const s = await retailShop(), g = rgateway(s);
    expect((await g.handle("2 Parle-G becho UPI") as any).clarification.code).toBe("upi_not_confirmed");
    const r: any = await g.handle("haan aa gaya"); expect(r.status).toBe("proposal"); expect(r.proposal.slots.payMethod).toBe("upi"); expect(lines(r)).toEqual([[s.ids.parleg, 2]]);
    const pv: any = await g.run(r.proposal, { idempotencyKey: "upi-bind-1" }); expect(pv.status).toBe("needs_confirmation"); // still needs the explicit preview confirmation; a yes is not authorisation
  });
  it("a yes after the draft was replaced does not carry over", async () => {
    const s = await retailShop(), g = rgateway(s);
    await g.handle("2 Parle-G becho UPI"); await g.handle("3 Lux soap becho UPI"); // new draft replaces the old
    const r: any = await g.handle("haan aa gaya"); expect(r.status).toBe("proposal"); expect(lines(r)).toEqual([[s.ids.lux, 3]]); // bound to the CURRENT draft only
    const r2: any = await g.handle("haan aa gaya"); expect(r2.status).not.toBe("proposal"); // and spent: nothing left to confirm
  });
  it("a quantity change in the same breath voids the yes and asks again", async () => {
    const s = await retailShop(), g = rgateway(s); await g.handle("2 Parle-G becho UPI");
    const r: any = await g.handle("haan aa gaya 5 packet"); expect(r.status).toBe("clarify"); expect(r.clarification.code).toBe("upi_not_confirmed");
    const r2: any = await g.handle("haan aa gaya"); expect(r2.status).toBe("proposal"); expect(lines(r2)).toEqual([[s.ids.parleg, 5]]);
  });
  it("a stale draft cannot be confirmed by a late yes", async () => {
    const s = await retailShop(), g = rgateway(s, s.owner, { draftTtlMs: 1000 }); await g.handle("2 Parle-G becho UPI");
    (await import("./retail-shop")).clock.now += 5000; const r: any = await g.handle("haan aa gaya"); expect(r.status).not.toBe("proposal");
  });
  it("is the shopkeeper's statement: the proposal is never marked bank verified and a bare yes with no UPI question prepares nothing", async () => {
    const s = await retailShop(), g = rgateway(s); expect((await g.handle("haan aa gaya") as any).status).not.toBe("proposal");
    await g.handle("2 Parle-G becho UPI"); const r: any = await g.handle("haan"); expect(JSON.stringify(r)).not.toMatch(/bank_?verified"\s*:\s*true/i);
  });
});
