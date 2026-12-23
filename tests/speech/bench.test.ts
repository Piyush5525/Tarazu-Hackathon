// Opt-in desktop measurement (B3_BENCH=1). Measures only the infrastructure around ASR on THIS computer. No phone, no recognition quality.
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { sha256 } from "@noble/hashes/sha256";
import { describe, it } from "vitest";
import { prepareClip } from "@/ai/speech/audio";
import { MemoryPackStorage, PackManager } from "@/ai/speech/packs";
import { bytesOf, fetcherOf, packOf, tone } from "./mock-provider";

const med = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
describe.runIf(process.env.B3_BENCH)("B3.5 desktop infrastructure timing", () => {
  it("measures", async () => {
    const t = (f: () => void, n = 7) => { const r: number[] = []; for (let i = 0; i < n; i++) { const s = performance.now(); f(); r.push(performance.now() - s); } return med(r); };
    const x = tone(30000, 48000, 0.3); const prep = t(() => prepareClip({ samples: x, sampleRate: 48000, channels: 1 }, { limits: { maxMs: 31000 } }));
    const big = bytesOf(32 * 1024 * 1024, 3); const h = t(() => sha256(big), 3);
    const files = { "model.bin": bytesOf(24 * 1024 * 1024, 5) }, p = packOf("hi", files); const ti = performance.now(); const m = new PackManager(new MemoryPackStorage(), fetcherOf(p.files)); await m.install(p.manifest); const inst = performance.now() - ti;
    const tv = performance.now(); await m.status(p.manifest, { full: true }); const ver = performance.now() - tv;
    const out = { note: "Desktop only; synthetic audio; memory storage; no ASR model involved. Phone: NOT MEASURED.", host: { cpu: os.cpus()[0]?.model, cores: os.cpus().length, node: process.version, platform: process.platform },
      preprocess_30s_48k_to_16k_mono_ms_median: +prep.toFixed(2), sha256_32MiB_ms_median: +h.toFixed(1), sha256_MiB_per_s: +(32 / (h / 1000)).toFixed(0), install_24MiB_memory_storage_ms: +inst.toFixed(0), full_verify_24MiB_ms: +ver.toFixed(0) };
    const dir = path.resolve(import.meta.dirname, "../../Tarazu_ML/System_B/B3_Speech_Recognition/B3.5_Audio_Processing/results"); fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "b3_5_desktop_infra_timing.json"), JSON.stringify(out, null, 2));
  }, 120000);
});
