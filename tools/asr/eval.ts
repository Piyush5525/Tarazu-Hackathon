// B3.6.1 private batch evaluation CLI. Feeds recordings through the REAL local worker and the REAL TaraGateway on an isolated FICTIONAL ledger.
// It never confirms or executes anything. Output goes OUTSIDE the repository by default (it may contain transcripts of consented personal audio).
//
//   npx tsx tools/asr/eval.ts --items items.jsonl --packs <dir with <lang>/manifest.json> --out <dir outside the repo>
//        [--engines hi=ort_ctc,bn=ort_ctc,en=faster_whisper,hinglish=faster_whisper] [--python python] [--threads 2] [--max-rss-gb 6] [--allow-in-repo]
//
//   items.jsonl line: {"audioId":"c-001","lang":"hi","wav":"C:/data/c-001.wav","expect":{"status":"proposal","intent":"CREATE_SALE","productIds":["..."],"qtyBase":2000,"payMethod":"cash"}}
//   "expect" is optional and is used only to score; it is never given to the model or to the gateway.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { SPEECH_LANGS, type SpeechLang } from "../../shared/ai/speech/contract";
import { SpeechEngine } from "../../shared/ai/speech/engine";
import { evaluateAll, summarise, type EvalItem } from "../../shared/ai/speech/eval/bridge";
import { NodeFsPackStorage } from "../../shared/ai/speech/fs-storage";
import { PackManager, parseManifest, type Manifest } from "../../shared/ai/speech/packs";
import { DEFAULT_ENGINES, LocalWorkerProvider } from "../../shared/ai/speech/runtime/worker-provider";
import type { EngineName } from "../../shared/ai/speech/runtime/protocol";
import { nodeWorkerSpawner } from "../../shared/ai/speech/runtime/node-spawner";
import { devShop, gateway } from "../../tests/b2/dev-shop";

const ROOT = path.resolve(import.meta.dirname, "../..");
const args = new Map<string, string>(); for (let i = 2; i < process.argv.length; i++) { const a = process.argv[i]; if (a.startsWith("--")) { const nxt = process.argv[i + 1]; if (nxt && !nxt.startsWith("--")) { args.set(a.slice(2), nxt); i++; } else args.set(a.slice(2), "1"); } }
const need = (k: string) => { const v = args.get(k); if (!v) { console.error(`missing --${k}`); process.exit(2); } return v; };
const git = (...a: string[]) => { try { return execFileSync("git", a, { cwd: ROOT }).toString().trim(); } catch { return "unknown"; } };

async function main() {
  const itemsFile = need("items"), packsDir = path.resolve(need("packs")), out = path.resolve(need("out"));
  if (!args.has("allow-in-repo") && (out + path.sep).startsWith(ROOT + path.sep)) { console.error("refusing to write results inside the repository (they may contain personal audio transcripts); pass --allow-in-repo to override"); process.exit(2); }
  const engines: Partial<Record<SpeechLang, EngineName>> = { ...DEFAULT_ENGINES }; for (const kv of (args.get("engines") ?? "").split(",").filter(Boolean)) { const [l, e] = kv.split("="); if (SPEECH_LANGS.includes(l as SpeechLang) && (e === "faster_whisper" || e === "ort_ctc")) engines[l as SpeechLang] = e; }
  const manifests: Partial<Record<SpeechLang, Manifest>> = {}, sources: Partial<Record<SpeechLang, string>> = {};
  for (const l of SPEECH_LANGS) { const d = path.join(packsDir, l); if (fs.existsSync(path.join(d, "manifest.json"))) { manifests[l] = parseManifest(JSON.parse(fs.readFileSync(path.join(d, "manifest.json"), "utf8"))); sources[l] = d; } }
  let cur: SpeechLang = "hi"; const store = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-eval-store-")), mgr = new PackManager(new NodeFsPackStorage(store, async () => 10 ** 12), async (f, r) => { const d = sources[cur]!; return new Uint8Array(fs.readFileSync(path.join(d, f.path)).subarray(r.start, r.end)); });
  for (const [l, m] of Object.entries(manifests) as [SpeechLang, Manifest][]) { cur = l; await mgr.install(m); } // sequential: file names repeat across languages
  const cfg = { computeType: "int8", cpuThreads: Number(args.get("threads") ?? 2) }, python = args.get("python") ?? (process.platform === "win32" ? "python" : "python3");
  const prov = new LocalWorkerProvider(nodeWorkerSpawner({ python, script: path.join(ROOT, "tools/asr/worker.py") }), { resolveDir: (m) => path.join(store, m.dir), engines, engineConfig: cfg, maxRssBytes: Number(args.get("max-rss-gb") ?? 6) * 2 ** 30 });
  const engine = new SpeechEngine(prov, mgr, { manifests }, { availableBytes: async () => null }), shop = await devShop();
  const items: EvalItem[] = fs.readFileSync(itemsFile, "utf8").split("\n").filter(Boolean).map((l) => { const j = JSON.parse(l) as { audioId: string; lang: SpeechLang; wav: string; expect?: EvalItem["expect"] }; return { audioId: j.audioId, lang: j.lang, wav: new Uint8Array(fs.readFileSync(j.wav)), expect: j.expect }; });
  fs.mkdirSync(out, { recursive: true }); const recs = fs.createWriteStream(path.join(out, "records.jsonl"));
  const hello = await prov.available() ? prov.hello : null;
  const meta = { software: { version: "b3.6.1", commit: git("rev-parse", "HEAD"), dirty: git("status", "--porcelain", "--", "shared", "tools", "tests") !== "", node: process.version, python: hello?.python, engines: hello?.engines }, runtimeConfig: { engines, ...cfg, platform: process.platform, cpus: os.cpus()[0]?.model.trim(), cores: os.cpus().length, offline: true, ledger: "isolated fictional dev shop; handle() only, never run()" } };
  try {
    const rs = await evaluateAll(items, { engine, newGateway: () => { const g = gateway(shop); return { handle: (t, o) => g.handle(t, o) }; }, manifests, lastRun: () => prov.lastRun, meta }, (r) => recs.write(JSON.stringify(r) + "\n"));
    fs.writeFileSync(path.join(out, "summary.json"), JSON.stringify({ meta, ...summarise(rs) }, null, 2)); console.log(`wrote ${rs.length} records to ${out}`);
  } finally { recs.end(); await prov.dispose(); fs.rmSync(store, { recursive: true, force: true }); }
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
