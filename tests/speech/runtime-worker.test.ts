// B3.6.1 provider/process handling, tested against a MOCK worker (tests/speech/fake-worker.mjs) through a REAL child process.
// These tests prove spawn/cancel/kill/restart/reload/limit behaviour. They run no model and say nothing about recognition.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { prepareClip } from "@/ai/speech/audio";
import { SpeechError } from "@/ai/speech/contract";
import { SpeechEngine } from "@/ai/speech/engine";
import { NodeFsPackStorage } from "@/ai/speech/fs-storage";
import { PackManager } from "@/ai/speech/packs";
import { nodeWorkerSpawner } from "@/ai/speech/runtime/node-spawner";
import { LocalWorkerProvider } from "@/ai/speech/runtime/worker-provider";
import { bytesOf, fetcherOf, packOf, tone } from "./mock-provider";

const SCRIPT = path.resolve(import.meta.dirname, "fake-worker.mjs"), dirs: string[] = [], provs: LocalWorkerProvider[] = [];
afterEach(async () => { for (const p of provs.splice(0)) await p.dispose(); for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }); });
const clip = () => prepareClip({ samples: tone(800), sampleRate: 16000, channels: 1 });
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SpeechError ? e.code : "other:" + String(e); } };

async function rig(o: { experimentalContext?: boolean; maxRssBytes?: number; cancelGraceMs?: number; maxRestarts?: number; extraEnv?: Record<string, string> } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-rt-")); dirs.push(dir); const control = path.join(dir, "control.json"); const set = (c: object) => fs.writeFileSync(control, JSON.stringify(c)); set({});
  const root = path.join(dir, "store"), st = new NodeFsPackStorage(root, async () => 10 ** 12), p = packOf("en", { "model.bin": bytesOf(4000, 3), "tokens.txt": bytesOf(100, 4) }), mgr = new PackManager(st, fetcherOf(p.files));
  await mgr.install(p.manifest);
  const prov = new LocalWorkerProvider(nodeWorkerSpawner({ python: process.execPath, script: SCRIPT, extraEnv: { FAKE_CONTROL: control, ...(o.extraEnv ?? {}) } }), { resolveDir: (m) => path.join(root, m.dir), experimentalContext: o.experimentalContext, maxRssBytes: o.maxRssBytes, cancelGraceMs: o.cancelGraceMs ?? 300, maxRestarts: o.maxRestarts, loadTimeoutMs: 5000, transcribeHardTimeoutMs: 8000 });
  provs.push(prov); const eng = new SpeechEngine(prov, mgr, { manifests: { en: p.manifest } }, { availableBytes: async () => null });
  return { dir, root, set, prov, eng, mgr, p };
}

describe("local worker provider (mock worker, real child process)", () => {
  it("loads over the protocol, transcribes, and reports real-looking timing from the worker's own numbers", async () => {
    const { eng, prov } = await rig(); await eng.load("en"); const r = await eng.transcribe(clip(), { lang: "en" });
    expect(r.text).toBe("mock transcript 1"); expect(r.runtime).toEqual({ id: "local-worker", kind: "local_worker" }); expect(r.experimental).toBe(true);
    expect(prov.lastRun).toMatchObject({ engine: "faster_whisper", inferMs: 7, preprocessMs: 1, decodeMs: 0.5, rssBytes: 456 }); expect(prov.lastRun!.roundTripMs).toBeGreaterThan(0); expect(prov.lastLoad).toMatchObject({ loadMs: 1.5, rssBytes: 123 });
    expect(prov.hello?.offline).toBe(true);
  });
  it("the worker process gets an offline environment with no proxy and no token, even when the parent has them", async () => {
    process.env.HTTPS_PROXY = "http://proxy.invalid:1"; process.env.HF_TOKEN = "hf_secret"; try { const { prov } = await rig(); await prov.available(); const h = prov.hello as unknown as { env: Record<string, string | null> };
      expect(h.env).toEqual({ HF_HUB_OFFLINE: "1", HTTPS_PROXY: null, HF_TOKEN: null }); } finally { delete process.env.HTTPS_PROXY; delete process.env.HF_TOKEN; }
  });
  it("a missing engine package is reported as runtime_unavailable, not a crash", async () => {
    const { eng, set, prov } = await rig(); set({ engines: "none" }); expect(await prov.available()).toBe(false); expect(await code(() => eng.load("en"))).toBe("runtime_unavailable");
  });
  it("a failed model load is reported, leaves nothing loaded, and the next load works", async () => {
    const { eng, set } = await rig(); set({ loadFail: true }); expect(await code(() => eng.load("en"))).toBe("model_corrupt"); expect(eng.loadedLang).toBeNull(); set({}); await eng.load("en"); expect((await eng.transcribe(clip(), { lang: "en" })).text).toContain("mock transcript");
  });
  it("the worker re-verifies the files itself: a file changed after the pack check is refused at the worker", async () => {
    const { prov, mgr, p, root, eng } = await rig(); const ref = await mgr.open(p.manifest); const f = path.join(root, ref.dir, "model.bin"); const b = fs.readFileSync(f); b[5] ^= 1; fs.writeFileSync(f, b);
    expect(await code(() => prov.load(ref, {}))).toBe("model_corrupt"); expect(await code(() => eng.load("en"))).toBe("model_corrupt"); // and the engine's own check catches it first
    expect(await code(() => prov.load({ ...ref, files: ref.files.map((x) => ({ path: x.path, bytes: x.bytes })) }, {}))).toBe("model_corrupt"); // a ModelRef without checksums is refused before it reaches the worker
  });
  it("cancel while transcribing stops promptly when the worker honours it", async () => {
    const { eng, set } = await rig(); await eng.load("en"); set({ hang: true }); const ctl = new AbortController(); const t = Date.now(); const run = eng.transcribe(clip(), { lang: "en", signal: ctl.signal }); setTimeout(() => ctl.abort(), 100);
    expect(await code(() => run)).toBe("cancelled"); expect(Date.now() - t).toBeLessThan(2500); set({}); expect((await eng.transcribe(clip(), { lang: "en" })).text).toContain("mock transcript");
  });
  it("a worker that ignores cancel is killed after the grace period and the model is reloaded for the next command", async () => {
    const { eng, set, prov } = await rig({ cancelGraceMs: 200 }); await eng.load("en"); const pid1 = prov.hello!.pid; set({ hang: true, ignoreCancel: true }); const ctl = new AbortController(); const run = eng.transcribe(clip(), { lang: "en", signal: ctl.signal }); setTimeout(() => ctl.abort(), 100);
    expect(await code(() => run)).toBe("cancelled"); set({}); const r = await eng.transcribe(clip(), { lang: "en" }); expect(r.text).toContain("mock transcript"); expect(prov.hello!.pid).not.toBe(pid1); expect(prov.restarts).toBe(2);
  });
  it("an engine timeout stops a stuck worker and the engine is usable again", async () => {
    const { eng, set } = await rig({ cancelGraceMs: 150 }); await eng.load("en"); set({ hang: true, ignoreCancel: true }); expect(await code(() => eng.transcribe(clip(), { lang: "en", timeoutMs: 200 }))).toBe("timeout"); set({}); expect((await eng.transcribe(clip(), { lang: "en" })).text).toContain("mock transcript");
  });
  it("a worker crash during transcription is reported, and the next command restarts it and reloads the model", async () => {
    const { eng, set, dir } = await rig(); await eng.load("en"); set({ crashOnce: path.join(dir, "crashed") }); expect(await code(() => eng.transcribe(clip(), { lang: "en" }))).toBe("transcription_failed"); set({}); expect((await eng.transcribe(clip(), { lang: "en" })).text).toContain("mock transcript");
  });
  it("a worker that exceeds the memory limit is reported as low_memory, the model is dropped, and a fresh load works", async () => {
    const { eng, set } = await rig({ maxRssBytes: 1000 }); set({ rss: 5000 }); expect(await code(() => eng.load("en"))).toBe("low_memory"); expect(eng.loadedLang).toBeNull(); set({}); await eng.load("en");
    set({ rss: 5000, rssLimitHit: true }); expect(await code(() => eng.transcribe(clip(), { lang: "en" }))).toBe("low_memory");
  });
  it("a response that does not match the schema is an error, never a transcript", async () => {
    const { eng, set } = await rig(); await eng.load("en"); set({ garbage: true }); expect(await code(() => eng.transcribe(clip(), { lang: "en" }))).toBe("runtime_unavailable");
  });
  it("a worker that keeps dying is not restarted forever", async () => {
    const { prov } = await rig({ maxRestarts: 1, extraEnv: {} }); await prov.available(); for (let i = 0; i < 3; i++) { (prov as unknown as { killWorker(): void }).killWorker(); await prov.available(); } expect(await prov.available()).toBe(false);
  });
  it("unsupported language never reaches the worker", async () => {
    const { prov } = await rig(); const p2 = new LocalWorkerProvider(() => { throw new Error("must not spawn"); }, { resolveDir: () => "", engines: { en: "faster_whisper" } }); expect(p2.supports("hi")).toBe(false); expect(await code(() => p2.transcribe(clip(), { lang: "hi" }))).toBe("unsupported_language"); void prov;
  });
  it("a spawn failure is runtime_unavailable", async () => { const p = new LocalWorkerProvider(() => { throw new Error("no python"); }, { resolveDir: () => "" }); expect(await p.available()).toBe(false); });
});
