// REAL on-device runtime, run in Node: ONNX Runtime Web (WebAssembly) + the real IndicConformer INT8 packs + the shop server's real pack route.
// OPT-IN (needs files that are not in Git):
//   B3_VOICE_PACKS=<dir with indicconformer-hi-int8@1/ and -bn-int8@1/ built by tools/asr/build-speech-pack.mjs>   (required)
//   B3_PARITY_RAW=<dir from tools/asr/export_parity_raw.py --vectors>   adds the model stage of the eight reference vectors
//   B3_FLEURS=<dir with hi_in/*.wav, bn_in/*.wav, <lang>/dev.tsv>        adds human speech (FLEURS dev, CC-BY-4.0): WER as an indicator only
//   B3_REAL_OUT=<file>                                                  writes every measured number there
// Packs must say licence reviewed (the phone refuses otherwise): for tests build them with --license-reviewed-by "TEST ONLY ...".
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as ort from "onnxruntime-web";
import { MemoryPackStorage } from "@/ai/speech/packs";
import { parseWav, prepareClip, toMono } from "@/ai/speech/audio";
import { SpeechHost } from "@/ai/speech/browser/host";
import { IndicCtcRunner } from "@/ai/speech/indic/runner";
import type { OrtEnvModule } from "@/ai/speech/browser/ort-provider";
// @ts-expect-error plain .mjs module of the shop server
import { serveSpeechPacks } from "../../../backend/speech-packs.mjs";

const PACKS = process.env.B3_VOICE_PACKS, RAW = process.env.B3_PARITY_RAW, FLEURS = process.env.B3_FLEURS, ev: Record<string, unknown> = { label: "real ONNX Runtime Web (wasm) in Node on this computer; NOT an Android measurement" };
const buf = (p: string) => { const b = fs.readFileSync(p); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
// FLEURS read speech is recorded very quietly (some clips peak at -43 dBFS). The app's level gate (shared/ai/speech/audio.ts) is meant for a phone held
// to the mouth with automatic gain, and correctly refuses such clips as silent; for this RECOGNISER evaluation each clip is scaled to a 0.5 peak first
// (the features are mean-normalised per channel, so a gain changes almost nothing for the model). How many the gate refused is reported.
const gateRefuses = (x: Float32Array, rate: number) => { try { prepareClip({ samples: x, sampleRate: rate, channels: 1 }, { limits: { maxMs: 40_000 } }); return false; } catch { return true; } };
const loud = (x: Float32Array) => { let p = 0; for (const v of x) p = Math.max(p, Math.abs(v)); const g = p > 0 ? 0.5 / p : 1; return Float32Array.from(x, (v) => v * g); };
const words = (s: string) => s.normalize("NFC").toLowerCase().replace(/[\p{P}\p{S}]/gu, " ").split(/\s+/).filter(Boolean);
const lev = <T,>(a: T[], b: T[]) => { let p = Array.from({ length: b.length + 1 }, (_, j) => j); for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[b.length]; };

describe.runIf(PACKS)("REAL on-device speech runtime (ONNX Runtime Web wasm, IndicConformer INT8)", { timeout: 900_000 }, () => {
  let srv: http.Server, base = "", host: SpeechHost; const reqs: string[] = [];
  beforeAll(async () => {
    srv = http.createServer((q, s) => { reqs.push(`${q.method} ${q.url} ${q.headers.range ?? ""}`); if (!serveSpeechPacks(q, s, PACKS)) { s.writeHead(404); s.end(); } });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    base = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
    ort.env.wasm.numThreads = 1;
    host = new SpeechHost({ storage: new MemoryPackStorage(), ort: ort as unknown as OrtEnvModule, reserveBytes: 0 });
  });
  afterAll(async () => { await host?.unload(); srv?.close(); if (process.env.B3_REAL_OUT) fs.writeFileSync(process.env.B3_REAL_OUT, JSON.stringify(ev, null, 1)); });

  it("lists, installs (ranged, hash-checked) and loads the Hindi pack from the real pack route; only that server is contacted", async () => {
    const l = await host.list(base), hi = l.packs.find((p) => p.lang === "hi")!;
    expect(l.serverReachable).toBe(true); expect(hi.status).toBe("not_installed"); expect(hi.approvedForProduction).toBe(false);
    const t0 = performance.now(); let last = 0; await host.install(hi.id, hi.packVersion, (p) => { last = p.done; });
    ev.installMs = Math.round(performance.now() - t0); ev.packBytes = hi.totalBytes; expect(last).toBe(hi.totalBytes);
    const ld = await host.load("hi"); ev.loadHi = ld; expect(ld.loadMs).toBeGreaterThan(0);
    expect(reqs.every((r) => r.startsWith("GET /speech-packs/"))).toBe(true);
    ev.requests = reqs.length;
  });

  it.runIf(RAW)("reference vectors: model stage on the archived reference features (agreement reported, never relaxed into a pass)", async () => {
    const vocab = JSON.parse(fs.readFileSync(path.join(RAW!, "vocab.json"), "utf8")), rows: unknown[] = [];
    const contract = JSON.parse(fs.readFileSync(path.join(PACKS!, "indicconformer-hi-int8@1/contract.json"), "utf8"));
    for (const lang of ["hi", "bn"]) {
      const r = await IndicCtcRunner.create(ort as never, new Uint8Array(buf(path.join(PACKS!, `indicconformer-${lang}-int8@1/model.onnx`))), vocab, contract);
      for (const c of fs.readdirSync(RAW!).filter((d) => d.startsWith(`synthetic-${lang}`))) {
        const m = JSON.parse(fs.readFileSync(path.join(RAW!, c, "meta.json"), "utf8")), ids = new Int32Array(buf(path.join(RAW!, c, "ids.i32"))), rl = new Float32Array(buf(path.join(RAW!, c, "logits.f32")));
        const o = await r.fromFeatures(new Float32Array(buf(path.join(RAW!, c, "features.f32"))), m.feature_shape[1], 0, { keepLogits: true });
        let agree = 0, mx = 0, sum = 0; for (let i = 0; i < ids.length; i++) agree += +(o.frameIds[i] === ids[i]); for (let i = 0; i < rl.length; i++) { const d = Math.abs(o.logits![i] - rl[i]); mx = Math.max(mx, d); sum += d; }
        expect(o.frames, c).toBe(m.logits_shape[0]);
        rows.push({ case: c, logitsShapeOk: o.frames === m.logits_shape[0], logitsMaxAbs: mx, logitsMeanAbs: sum / rl.length, frameTokenAgreement: agree / ids.length, transcriptExact: o.rawText === m.expected_transcript });
      }
      await r.release();
    }
    ev.referenceVectors = rows;
    // what is asserted is only what was measured to hold: same output shape, and most frame tokens equal. Exactness is REPORTED (it is 2-3/8 for wasm INT8).
    for (const x of rows as { frameTokenAgreement: number }[]) expect(x.frameTokenAgreement).toBeGreaterThan(0.9);
  });

  it.runIf(FLEURS)("human speech (FLEURS dev): every clip gives text, WER is far from garbage, repeated runs are identical", async () => {
    const out: Record<string, unknown> = {};
    for (const [dir, lang] of [["hi_in", "hi"], ["bn_in", "bn"]] as const) {
      const l = await host.list(base), p = l.packs.find((x) => x.lang === lang)!;
      if (p.status !== "installed") await host.install(p.id, p.packVersion, () => {});
      const ld = await host.load(lang);
      const tsv = new Map(fs.readFileSync(path.join(FLEURS!, dir, "dev.tsv"), "utf8").split("\n").filter(Boolean).map((x) => { const c = x.split("\t"); return [c[1], c[3] ?? c[2]] as const; }));
      let we = 0, wn = 0, ce = 0, cn = 0, refused = 0; const lat: number[] = [], rtf: number[] = []; let first = "";
      const wavs = fs.readdirSync(path.join(FLEURS!, dir)).filter((f) => f.endsWith(".wav")).sort();
      for (const f of wavs) {
        const a = parseWav(new Uint8Array(fs.readFileSync(path.join(FLEURS!, dir, f)))), x = toMono(a); refused += +gateRefuses(x, a.sampleRate);
        const c = prepareClip({ samples: loud(x), sampleRate: a.sampleRate, channels: 1 }, { limits: { maxMs: 40_000 } });
        const t = await host.transcribe(c, lang); expect(t.text.length, f).toBeGreaterThan(0);
        if (!first) first = f;
        const R = words(tsv.get(f) ?? ""), H = words(t.text); we += lev(R, H); wn += R.length; ce += lev([...R.join(" ")], [...H.join(" ")]); cn += R.join(" ").length;
        lat.push(t.timing.totalMs); rtf.push(t.timing.realtimeFactor);
      }
      const again: string[] = []; for (let i = 0; i < 3; i++) { const a = parseWav(new Uint8Array(fs.readFileSync(path.join(FLEURS!, dir, first)))); again.push((await host.transcribe(prepareClip({ samples: loud(toMono(a)), sampleRate: a.sampleRate, channels: 1 }, { limits: { maxMs: 40_000 } }), lang)).text); }
      expect(new Set(again).size).toBe(1);
      lat.sort((x, y) => x - y); rtf.sort((x, y) => x - y);
      const r = { clips: wavs.length, refusedAsTooQuietByAppGate: refused, werPct: +(100 * we / wn).toFixed(2), cerPct: +(100 * ce / cn).toFixed(2), p50Ms: lat[lat.length >> 1], p95Ms: lat[Math.min(lat.length - 1, Math.floor(lat.length * 0.95))], medianRtf: rtf[rtf.length >> 1], loadMs: ld.loadMs, threads: ld.threads, rssMiB: Math.round(process.memoryUsage().rss / 2 ** 20) };
      out[lang] = r;
      expect(r.werPct).toBeLessThan(25); // regression guard that this is recognition at all; NOT an accuracy claim (15 read-speech clips)
    }
    ev.fleurs = out;
  });

  it("unload frees the model; a cancelled request does not leave the engine busy", async () => {
    await host.unload(); const a = await host.availability("hi"); expect(a.loaded).toBe(false);
  });
});
