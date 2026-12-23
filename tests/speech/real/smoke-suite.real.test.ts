// REAL-ASSET smoke SUITE (opt-in). Runs only when ALL of these are set explicitly; otherwise it is skipped and real inference stays "NOT EXECUTED":
//   B3_REAL_ASR=1              B3_REAL_LICENSE_ACK=1   (a person has read the licence review for this exact model and the manifest says license.reviewed=true)
//   B3_REAL_PACK_DIR=<dir>     manifest.json (tarazu.langpack/1) + the files it lists, supplied by you; nothing is downloaded or fetched
//   B3_REAL_WAV=<file>         a consented or clearly synthetic recording, never committed
//   B3_REAL_ENGINE=faster_whisper|ort_ctc   B3_PYTHON=<python of the isolated env, tools/asr/env/README.md>
//   B3_REAL_OUT=<file>         optional JSON result; REFUSED if it is inside the repository. The transcript is written only with B3_REAL_INCLUDE_TRANSCRIPT=1.
// What it proves (on whatever model you supply): hash-verified install, persistent offline worker, deterministic repeat, unload/reload, timeout and cancel recovery, latency/RSS series.
// What it does NOT prove: accuracy. The output is one transcript of one recording; it says nothing about WER, and contextual hints are never enabled here.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseWav, prepareClip } from "@/ai/speech/audio";
import { SpeechError } from "@/ai/speech/contract";
import { SpeechEngine } from "@/ai/speech/engine";
import { NodeFsPackStorage } from "@/ai/speech/fs-storage";
import { PackManager, parseManifest } from "@/ai/speech/packs";
import { detectPathology } from "@/ai/speech/pathology";
import { nodeWorkerSpawner } from "@/ai/speech/runtime/node-spawner";
import type { EngineName } from "@/ai/speech/runtime/protocol";
import { LocalWorkerProvider } from "@/ai/speech/runtime/worker-provider";

const env = process.env, ROOT = path.resolve(import.meta.dirname, "../../..");
const enabled = !!(env.B3_REAL_ASR && env.B3_REAL_LICENSE_ACK === "1" && env.B3_REAL_PACK_DIR && env.B3_REAL_WAV);
const python = env.B3_PYTHON ?? (process.platform === "win32" ? "python" : "python3"), engineName = (env.B3_REAL_ENGINE ?? "faster_whisper") as EngineName;
const code = async (f: () => Promise<unknown>) => { try { await f(); return "none"; } catch (e) { return e instanceof SpeechError ? e.code : "other:" + String(e); } };

describe.runIf(enabled)("REAL model smoke suite (supplied assets, explicit licence acknowledgement)", { timeout: 900_000 }, () => {
  it("install, load, transcribe, repeat, unload/reload, timeout and cancel recovery, series", async () => {
    if (env.B3_REAL_OUT) expect(path.resolve(env.B3_REAL_OUT).startsWith(ROOT + path.sep), "B3_REAL_OUT must be outside the repository").toBe(false);
    const dir = env.B3_REAL_PACK_DIR!, manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"))); expect(manifest.license.reviewed).toBe(true);
    const store = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-smoke-")), mgr = new PackManager(new NodeFsPackStorage(store, async () => 10 ** 12), async (f, r) => new Uint8Array(fs.readFileSync(path.join(dir, f.path)).subarray(r.start, r.end)));
    const prov = new LocalWorkerProvider(nodeWorkerSpawner({ python, script: path.join(ROOT, "tools/asr/worker.py") }), { resolveDir: (m) => path.join(store, m.dir), engines: { [manifest.lang]: engineName }, engineConfig: { computeType: "int8", cpuThreads: 2 }, maxRssBytes: 6 * 2 ** 30, cancelGraceMs: 1500 });
    const ev: Record<string, unknown> = { label: "REAL inference on supplied assets; one recording; not an accuracy result", model: manifest.id, packVersion: manifest.packVersion, lang: manifest.lang, engine: engineName, family: manifest.model, files: manifest.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 })), contextualBiasing: "off (never enabled by this suite)" };
    try {
      expect(await prov.available(), "the worker could not start or the engine package is missing: see tools/asr/env/README.md").toBe(true); const h = prov.hello!; expect(h.offline).toBe(true); expect(h.env).toMatchObject({ HF_HUB_OFFLINE: "1", HTTPS_PROXY: null, HF_TOKEN: null });
      ev.worker = { python: h.python, platform: h.platform, engines: h.engines, rssBytesAtStart: h.rssBytes };
      await mgr.install(manifest); const eng = new SpeechEngine(prov, mgr, { manifests: { [manifest.lang]: manifest } }, { availableBytes: async () => null });
      await eng.load(manifest.lang); ev.load = { ...prov.lastLoad };
      const clip = prepareClip(parseWav(new Uint8Array(fs.readFileSync(env.B3_REAL_WAV!)))), first = await eng.transcribe(clip, { lang: manifest.lang }); expect(first.text.length).toBeGreaterThan(0);
      ev.firstRun = { ...prov.lastRun, audioMs: first.timing.audioMs, transcriptChars: first.text.length, pathology: detectPathology(first.text, { audioMs: first.timing.audioMs }), providerScore: first.providerScore ?? null };
      const second = await eng.transcribe(clip, { lang: manifest.lang }); ev.deterministicRepeat = second.text === first.text; // temperature 0 / greedy: the same audio should give the same text
      const pid = prov.hello!.pid; await eng.unload(); expect(await code(() => eng.transcribe(clip, { lang: manifest.lang }))).toBe("model_not_loaded");
      await eng.load(manifest.lang); const third = await eng.transcribe(clip, { lang: manifest.lang }); ev.reloadSameText = third.text === first.text; ev.workerPidStableAcrossUnload = prov.hello!.pid === pid;
      ev.timeout = await code(() => eng.transcribe(clip, { lang: manifest.lang, timeoutMs: 1 })); expect(ev.timeout).toBe("timeout"); const afterTimeout = await eng.transcribe(clip, { lang: manifest.lang }); ev.recoveredAfterTimeout = afterTimeout.text.length > 0;
      const ctl = new AbortController(); setTimeout(() => ctl.abort(), 20); ev.cancel = await code(() => eng.transcribe(clip, { lang: manifest.lang, signal: ctl.signal })); expect(["cancelled", "none"]).toContain(ev.cancel);
      const afterCancel = await eng.transcribe(clip, { lang: manifest.lang }); ev.recoveredAfterCancel = afterCancel.text.length > 0; expect(ev.recoveredAfterTimeout && ev.recoveredAfterCancel).toBe(true);
      const series: { roundTripMs: number; inferMs: number; rssBytes: number | null; rtf: number }[] = [];
      for (let i = 0; i < 5; i++) { const t0 = performance.now(); await eng.transcribe(clip, { lang: manifest.lang }); series.push({ roundTripMs: +(performance.now() - t0).toFixed(1), inferMs: +(prov.lastRun!.inferMs).toFixed(1), rssBytes: prov.lastRun!.rssBytes ?? null, rtf: +(prov.lastRun!.inferMs / first.timing.audioMs).toFixed(3) }); }
      ev.series = series; ev.note = "desktop CPU figures: not Android, not battery, not thermal";
      if (env.B3_REAL_INCLUDE_TRANSCRIPT === "1") ev.transcript = first.text;
    } finally { await prov.dispose(); fs.rmSync(store, { recursive: true, force: true }); if (env.B3_REAL_OUT) fs.writeFileSync(env.B3_REAL_OUT, JSON.stringify(ev, null, 2)); }
  });
});
