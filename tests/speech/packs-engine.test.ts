// B3.5 language packs and the engine, with a TEST DOUBLE provider. None of this measures speech recognition.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { prepareClip } from "@/ai/speech/audio";
import { SpeechError } from "@/ai/speech/contract";
import { SpeechEngine } from "@/ai/speech/engine";
import { NodeFsPackStorage } from "@/ai/speech/fs-storage";
import { MemoryPackStorage, PackManager, parseManifest } from "@/ai/speech/packs";
import { bytesOf, fetcherOf, MockProvider, packOf, tone } from "./mock-provider";

const clip = () => prepareClip({ samples: tone(800), sampleRate: 16000, channels: 1 });
const FILES = () => ({ "model.bin": bytesOf(5000, 7), "tokens.txt": bytesOf(300, 9) });
const rig = async (o: { capacity?: number; memory?: number | null } = {}) => {
  const st = new MemoryPackStorage(o.capacity), p = packOf("hi", FILES()), mgr = new PackManager(st, fetcherOf(p.files), { chunkBytes: 1024 }), prov = new MockProvider();
  const eng = new SpeechEngine(prov, mgr, { manifests: { hi: p.manifest } }, { availableBytes: async () => (o.memory === undefined ? null : o.memory) });
  return { st, p, mgr, prov, eng };
};
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SpeechError ? e.code : "other:" + String(e); } };

describe("manifests", () => {
  it("are strict: bad hashes, path escapes, duplicates and an approved flag are rejected", () => {
    const ok = packOf("hi", FILES()).manifest;
    for (const bad of [{ ...ok, files: [{ ...ok.files[0], sha256: "zz" }] }, { ...ok, files: [{ ...ok.files[0], path: "../evil" }] }, { ...ok, files: [ok.files[0], ok.files[0]] }, { ...ok, approvedForProduction: true }, { ...ok, version: "other" }, { ...ok, extra: 1 }]) expect(() => parseManifest(bad)).toThrow(SpeechError);
  });
});
describe("install, resume, verify, delete", () => {
  it("installs atomically, reports sizes, and is available offline afterwards", async () => {
    const { mgr, p, st } = await rig(); const plan = await mgr.plan(p.manifest); expect(plan.totalBytes).toBe(5300); expect(plan.enoughSpace).toBe(true);
    const seen: number[] = []; await mgr.install(p.manifest, { onProgress: (x) => seen.push(x.done) }); expect(await mgr.status(p.manifest, { full: true })).toBe("installed"); expect(seen.at(-1)).toBeGreaterThan(5000);
    expect([...st.files.keys()].some((k) => k.startsWith("staging/"))).toBe(false); expect(await mgr.availableOffline(p.manifest)).toBe(true);
    const offline = new PackManager(st, null); expect(await offline.availableOffline(p.manifest)).toBe(true); // no fetcher at all
  });
  it("an interrupted download leaves a partial that resumes from where it stopped, and nothing is installed meanwhile", async () => {
    const st = new MemoryPackStorage(), p = packOf("hi", FILES()); const m1 = new PackManager(st, fetcherOf(p.files, { dropAfterBytes: 2500 }), { chunkBytes: 1024 });
    expect(await code(() => m1.install(p.manifest))).toBe("download_interrupted"); expect(await m1.status(p.manifest)).toBe("partial"); expect((await m1.plan(p.manifest)).alreadyDownloadedBytes).toBeGreaterThan(2000);
    let fetched = 0; const m2 = new PackManager(st, async (f, r) => { fetched += r.end - r.start; return p.files[f.path].slice(r.start, r.end); }, { chunkBytes: 1024 }); await m2.install(p.manifest); expect(fetched).toBeLessThan(5300 - 2000); expect(await m2.status(p.manifest, { full: true })).toBe("installed");
  });
  it("an I/O failure mid-install never leaves a live pack", async () => {
    const st = new MemoryPackStorage(), p = packOf("hi", FILES()); st.failAppendAfter = 3; const m = new PackManager(st, fetcherOf(p.files), { chunkBytes: 1024 });
    expect(await code(() => m.install(p.manifest))).toBe("download_interrupted"); expect(await m.status(p.manifest)).toBe("partial"); expect([...st.files.keys()].some((k) => k.startsWith("packs/"))).toBe(false);
  });
  it("a corrupted download is discarded and reported; nothing is installed", async () => {
    const st = new MemoryPackStorage(), p = packOf("hi", FILES()); const m = new PackManager(st, fetcherOf(p.files, { corrupt: "model.bin" }), { chunkBytes: 1024 });
    expect(await code(() => m.install(p.manifest))).toBe("model_corrupt"); expect(await m.status(p.manifest)).not.toBe("installed"); expect(await st.exists("packs")).toBe(false);
  });
  it("checks storage first and keeps a reserve", async () => {
    const { mgr, p } = await rig({ capacity: 4000 }); expect((await mgr.plan(p.manifest)).enoughSpace).toBe(false); expect(await code(() => mgr.install(p.manifest))).toBe("storage_full");
    const st = new MemoryPackStorage(5400); const m2 = new PackManager(st, fetcherOf(p.files), { reserveBytes: 500 }); expect(await code(() => m2.install(p.manifest))).toBe("storage_full");
  });
  it("refuses to install a pack whose licence has not been reviewed, and without a download source says so", async () => {
    const st = new MemoryPackStorage(), u = packOf("hi", FILES(), { reviewed: false }); expect(await code(() => new PackManager(st, fetcherOf(u.files)).install(u.manifest))).toBe("license_not_reviewed");
    const p = packOf("hi", FILES()); expect(await code(() => new PackManager(st, null).install(p.manifest))).toBe("network_unavailable");
  });
  it("detects a damaged installed file (wrong size or flipped byte) and removes cleanly", async () => {
    const { mgr, p, st } = await rig(); await mgr.install(p.manifest); const f = `packs/${p.manifest.id}@1/model.bin`; const b = st.files.get(f)!.slice(); b[10] ^= 1; st.files.set(f, b);
    expect(await mgr.status(p.manifest)).toBe("installed"); expect(await mgr.status(p.manifest, { full: true })).toBe("corrupt"); expect(await code(() => mgr.open(p.manifest))).toBe("model_corrupt");
    st.files.set(f, b.slice(0, 100)); expect(await mgr.status(p.manifest)).toBe("corrupt"); await mgr.remove(p.manifest); expect(await mgr.status(p.manifest)).toBe("not_installed");
  });
  it("works on a real directory (NodeFsPackStorage), including resume and the atomic rename", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-pack-")); try {
      const st = new NodeFsPackStorage(dir, async () => 10 ** 12), p = packOf("hi", FILES()); expect(await code(() => new PackManager(st, fetcherOf(p.files, { dropAfterBytes: 1500 }), { chunkBytes: 1024 }).install(p.manifest))).toBe("download_interrupted");
      const m = new PackManager(st, fetcherOf(p.files), { chunkBytes: 1024 }); await m.install(p.manifest); expect(await m.status(p.manifest, { full: true })).toBe("installed"); expect(fs.existsSync(path.join(dir, "staging", `${p.manifest.id}@1`))).toBe(false);
      await expect(st.read("../x", 0, 1)).rejects.toThrow(); await m.remove(p.manifest); expect(await m.status(p.manifest)).toBe("not_installed");
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
});
describe("engine", () => {
  it("availability says why a language cannot be used", async () => {
    const { eng, mgr, p, prov } = await rig(); expect(await eng.availability("hi")).toMatchObject({ usable: false, reason: "model_missing", pack: "not_installed" }); expect(await eng.availability("bn")).toMatchObject({ usable: false, reason: "unsupported_language", pack: "not_configured" });
    await mgr.install(p.manifest); expect(await eng.availability("hi")).toMatchObject({ usable: true, reason: null }); prov.isAvailable = false; expect(await eng.availability("hi")).toMatchObject({ usable: false, reason: "runtime_unavailable" });
  });
  it("unsupported language, missing model, corrupt model and missing runtime are refused at load", async () => {
    const { eng, mgr, p, prov, st } = await rig(); expect(await code(() => eng.load("bn"))).toBe("unsupported_language"); expect(await code(() => eng.load("hi"))).toBe("model_missing");
    await mgr.install(p.manifest); const f = `packs/${p.manifest.id}@1/tokens.txt`; const b = st.files.get(f)!.slice(); b[0] ^= 1; st.files.set(f, b); expect(await code(() => eng.load("hi"))).toBe("model_corrupt"); expect(prov.calls.load).toBe(0);
    st.files.set(f, bytesOf(300, 9)); prov.isAvailable = false; expect(await code(() => eng.load("hi"))).toBe("runtime_unavailable");
  });
  it("transcribes offline and reports timing without inventing a confidence", async () => {
    const { eng, mgr, p, prov } = await rig(); await mgr.install(p.manifest); prov.script = ["  rice   do kilo "]; await eng.load("hi"); const r = await eng.transcribe(clip(), { lang: "hi" });
    expect(r.text).toBe("rice do kilo"); expect(r.experimental).toBe(true); expect(r.runtime.kind).toBe("test_double"); expect(r).not.toHaveProperty("confidence"); expect(r.timing.audioMs).toBeGreaterThan(700);
  });
  it("transcribing without a loaded model, or for another language, is refused", async () => { const { eng, mgr, p } = await rig(); await mgr.install(p.manifest); expect(await code(() => eng.transcribe(clip(), { lang: "hi" }))).toBe("model_not_loaded"); await eng.load("hi"); expect(await code(() => eng.transcribe(clip(), { lang: "en" }))).toBe("model_not_loaded"); });
  it("low memory is refused before the model is touched; enough memory loads", async () => {
    const { eng, mgr, p, prov } = await rig({ memory: 50 }); await mgr.install(p.manifest); expect(await code(() => eng.load("hi"))).toBe("low_memory"); expect(prov.calls.load).toBe(0);
    const r2 = await rig({ memory: 1000 }); await r2.mgr.install(r2.p.manifest); await r2.eng.load("hi"); expect(r2.prov.calls.load).toBe(1);
  });
  it("only one model stays loaded: loading another language unloads the first", async () => {
    const st = new MemoryPackStorage(), a = packOf("hi", FILES()), b = packOf("en", { "m.bin": bytesOf(700, 3) }), mgr = new PackManager(st, fetcherOf({ ...a.files, ...b.files })), prov = new MockProvider();
    const eng = new SpeechEngine(prov, mgr, { manifests: { hi: a.manifest, en: b.manifest } }); await mgr.install(a.manifest); await mgr.install(b.manifest); await eng.load("hi"); await eng.load("en"); expect(eng.loadedLang).toBe("en"); expect(prov.loadedRef?.packId).toBe(b.manifest.id); expect(prov.calls.unload).toBeGreaterThanOrEqual(1);
  });
  it("cancel and timeout abort the run and leave the engine usable", async () => {
    const { eng, mgr, p, prov } = await rig(); await mgr.install(p.manifest); await eng.load("hi");
    prov.hang = true; const ctl = new AbortController(); const run = eng.transcribe(clip(), { lang: "hi", signal: ctl.signal }); setTimeout(() => ctl.abort(), 10); expect(await code(() => run)).toBe("cancelled");
    expect(await code(() => eng.transcribe(clip(), { lang: "hi", timeoutMs: 30 }))).toBe("timeout");
    prov.hang = false; prov.script = ["ok phir se"]; expect((await eng.transcribe(clip(), { lang: "hi" })).text).toBe("ok phir se");
    const pre = new AbortController(); pre.abort(); expect(await code(() => eng.transcribe(clip(), { lang: "hi", signal: pre.signal }))).toBe("cancelled");
  });
  it("a failed transcription is reported, is not left busy, and recover() starts clean; a refused second run says busy", async () => {
    const { eng, mgr, p, prov } = await rig(); await mgr.install(p.manifest); await eng.load("hi"); prov.failNext = true; expect(await code(() => eng.transcribe(clip(), { lang: "hi" }))).toBe("transcription_failed");
    prov.script = [""]; expect(await code(() => eng.transcribe(clip(), { lang: "hi" }))).toBe("transcription_failed"); // an empty result is a failure, not an empty command
    await eng.recover(); expect(eng.loadedLang).toBeNull(); await eng.load("hi"); prov.script = ["theek hai"]; prov.delayMs = 40; const a = eng.transcribe(clip(), { lang: "hi" }); expect(await code(() => eng.transcribe(clip(), { lang: "hi" }))).toBe("busy"); expect((await a).text).toBe("theek hai");
  });
  it("a runtime that fails to load is reported and leaves nothing loaded", async () => { const { eng, mgr, p, prov } = await rig(); await mgr.install(p.manifest); prov.failLoad = true; expect(await code(() => eng.load("hi"))).toBe("transcription_failed"); expect(eng.loadedLang).toBeNull(); });
  it("works with every network primitive removed", async () => {
    const g = globalThis as Record<string, unknown>, saved: Record<string, unknown> = {}; for (const k of ["fetch", "XMLHttpRequest", "WebSocket", "EventSource"]) { saved[k] = g[k]; g[k] = () => { throw new Error("network used: " + k); }; }
    try { const { eng, mgr, p, prov } = await rig(); await mgr.install(p.manifest); prov.script = ["ek kilo chawal"]; await eng.load("hi"); expect((await eng.transcribe(clip(), { lang: "hi" })).text).toBe("ek kilo chawal"); } finally { for (const k of Object.keys(saved)) g[k] = saved[k]; }
  });
});
