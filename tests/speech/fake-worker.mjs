// MOCK ASR WORKER (Node). NOT speech recognition and NOT the real worker (tools/asr/worker.py).
// It speaks the tarazu.asr-worker/1 protocol so the provider's process handling (spawn, cancel, kill, restart, reload) can be tested.
// Behaviour is steered by a JSON control file (FAKE_CONTROL) re-read on every request.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import readline from "node:readline";
const V = "tarazu.asr-worker/1", ctl = () => { try { return JSON.parse(fs.readFileSync(process.env.FAKE_CONTROL, "utf8")); } catch { return {}; } };
const out = (o) => process.stdout.write(JSON.stringify({ v: V, ...o }) + "\n");
const cancelled = new Set(); let loaded = null, nTranscribe = 0;
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", async (line) => {
  const m = JSON.parse(line), c = ctl();
  if (m.op === "cancel") { cancelled.add(m.target); return; }
  const fail = (code, detail = "") => out({ id: m.id, ok: false, code, detail });
  if (c.garbage && m.op === "transcribe") { process.stdout.write('{"v":"tarazu.asr-worker/1","id":"' + m.id + '","ok":true,"op":"transcribe","text":5}\n'); return; }
  if (m.op === "hello") return out({ id: m.id, ok: true, op: "hello", python: "mock", platform: "mock", pid: process.pid, offline: true, rssBytes: 1, engines: { faster_whisper: { available: c.engines !== "none", version: "mock" }, ort_ctc: { available: c.engines !== "none", version: "mock" } },
    env: { HF_HUB_OFFLINE: process.env.HF_HUB_OFFLINE ?? null, HTTPS_PROXY: process.env.HTTPS_PROXY ?? null, HF_TOKEN: process.env.HF_TOKEN ?? null } });
  if (m.op === "load") {
    if (c.loadFail) return fail("model_corrupt", "mock load failure");
    for (const f of m.files) { const p = path.join(m.dir, f.path); if (!fs.existsSync(p)) return fail("model_missing", f.path); const b = fs.readFileSync(p); if (b.length !== f.bytes || crypto.createHash("sha256").update(b).digest("hex") !== f.sha256) return fail("model_corrupt", "checksum mismatch for " + f.path); }
    if (c.rss && m.maxRssBytes && c.rss > m.maxRssBytes) return fail("low_memory", "mock rss over limit");
    loaded = m.lang; return out({ id: m.id, ok: true, op: "load", loadMs: 1.5, rssBytes: 123, engine: m.engine });
  }
  if (m.op === "unload") { loaded = null; return out({ id: m.id, ok: true, op: "unload", rssBytes: 1 }); }
  if (m.op === "shutdown") { out({ id: m.id, ok: true, op: "shutdown" }); process.exit(0); }
  if (m.op === "transcribe") {
    nTranscribe++; if (!loaded) return fail("model_not_loaded");
    if (c.crashOnce && !fs.existsSync(c.crashOnce)) { fs.writeFileSync(c.crashOnce, "x"); process.exit(3); }
    if (c.hang) { const t0 = Date.now(); while (Date.now() - t0 < 60000) { await new Promise((r) => setTimeout(r, 10)); if (!c.ignoreCancel && cancelled.has(m.id)) return fail("cancelled", "cancelled by caller"); } return; }
    if (c.rss && c.rssLimitHit) return fail("low_memory", "mock rss over limit");
    const text = (c.text ?? "mock transcript " + nTranscribe) + (m.context ? " ctx:" + m.context : ""); // the mock reveals a received hint so tests can prove none was sent
    return out({ id: m.id, ok: true, op: "transcribe", text, providerScore: { name: "mock", value: -0.1 }, timing: { preprocessMs: 1, inferMs: 7, decodeMs: 0.5, workerMs: 9 }, rssBytes: 456, audioMs: m.nSamples / 16 });
  }
});
rl.on("close", () => process.exit(0));
