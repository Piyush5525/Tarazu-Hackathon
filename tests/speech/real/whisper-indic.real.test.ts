// REAL-ASSET smoke test (opt-in). Runs ONLY when licence-reviewed model files and a consented/synthetic recording are supplied. Otherwise it is skipped,
// and "real inference with Whisper / IndicConformer: NOT EXECUTED" stays true. Nothing is downloaded. Nothing is written into the repository.
//
//   B3_REAL_PACK_DIR   directory holding manifest.json (tarazu.langpack/1, license.reviewed=true) and the files it lists
//   B3_REAL_WAV        a 16-bit/float WAV, any rate; consented or clearly synthetic
//   B3_REAL_ENGINE     faster_whisper | ort_ctc          B3_REAL_OUT  optional path for a JSON result (kept outside the repo)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseWav, prepareClip } from "@/ai/speech/audio";
import { SpeechEngine } from "@/ai/speech/engine";
import { NodeFsPackStorage } from "@/ai/speech/fs-storage";
import { PackManager, parseManifest } from "@/ai/speech/packs";
import { nodeWorkerSpawner } from "@/ai/speech/runtime/node-spawner";
import type { EngineName } from "@/ai/speech/runtime/protocol";
import { LocalWorkerProvider } from "@/ai/speech/runtime/worker-provider";

const dir = process.env.B3_REAL_PACK_DIR, wav = process.env.B3_REAL_WAV, engineName = (process.env.B3_REAL_ENGINE ?? "faster_whisper") as EngineName;
const ROOT = path.resolve(import.meta.dirname, "../../.."), python = process.env.B3_PYTHON ?? (process.platform === "win32" ? "python" : "python3");
describe.runIf(process.env.B3_REAL_ASR && dir && wav)("REAL model smoke test (supplied assets)", () => {
  it("installs the supplied pack (hash-verified), loads it in the persistent worker, transcribes the supplied recording offline", async () => {
    const manifest = parseManifest(JSON.parse(fs.readFileSync(path.join(dir!, "manifest.json"), "utf8"))); expect(manifest.license.reviewed).toBe(true);
    const store = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-pack-")), mgr = new PackManager(new NodeFsPackStorage(store, async () => 10 ** 12), async (f, r) => new Uint8Array(fs.readFileSync(path.join(dir!, f.path)).subarray(r.start, r.end)));
    const prov = new LocalWorkerProvider(nodeWorkerSpawner({ python, script: path.join(ROOT, "tools/asr/worker.py") }), { resolveDir: (m) => path.join(store, m.dir), engines: { [manifest.lang]: engineName }, engineConfig: { computeType: "int8", cpuThreads: 2 }, maxRssBytes: 6 * 2 ** 30 });
    try {
      await mgr.install(manifest); const eng = new SpeechEngine(prov, mgr, { manifests: { [manifest.lang]: manifest } }, { availableBytes: async () => null }); await eng.load(manifest.lang);
      const clip = prepareClip(parseWav(new Uint8Array(fs.readFileSync(wav!)))), r = await eng.transcribe(clip, { lang: manifest.lang }); expect(r.text.length).toBeGreaterThan(0);
      if (process.env.B3_REAL_OUT) fs.writeFileSync(process.env.B3_REAL_OUT, JSON.stringify({ lang: manifest.lang, engine: engineName, model: manifest.id, transcript: r.text, run: prov.lastRun, load: prov.lastLoad, audioMs: r.timing.audioMs }, null, 2));
    } finally { await prov.dispose(); fs.rmSync(store, { recursive: true, force: true }); }
  }, 600_000);
});
