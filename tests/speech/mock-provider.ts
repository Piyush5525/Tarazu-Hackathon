// TEST DOUBLE. This is NOT speech recognition: it returns scripted text so the infrastructure around a recogniser can be tested.
// Nothing measured with it may be quoted as an ASR result.
import { SpeechError, type AudioClip, type ModelRef, type RawTranscript, type SpeechLang, type SpeechProvider } from "@/ai/speech/contract";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { LANGPACK_VERSION } from "@/ai/speech/contract";
import { parseManifest, type Manifest } from "@/ai/speech/packs";

export class MockProvider implements SpeechProvider {
  readonly id = "test-double"; readonly kind = "test_double" as const; script: string[] = []; loadedRef: ModelRef | null = null; calls = { load: 0, unload: 0, transcribe: 0 };
  isAvailable = true; memory = 100; failNext = false; delayMs = 0; hang = false; langs: SpeechLang[] = ["hi", "bn", "en", "hinglish"]; failLoad = false;
  supports(l: SpeechLang) { return this.langs.includes(l); }
  async available() { return this.isAvailable; }
  estimatedMemoryBytes() { return this.memory; }
  async load(m: ModelRef) { this.calls.load++; if (this.failLoad) throw new Error("native load failed"); this.loadedRef = m; }
  async unload() { this.calls.unload++; this.loadedRef = null; }
  async transcribe(_c: AudioClip, o: { lang: SpeechLang; signal?: AbortSignal }): Promise<RawTranscript> {
    this.calls.transcribe++;
    if (this.failNext) { this.failNext = false; throw new Error("runtime crashed"); }
    if (this.hang) await new Promise((_, rej) => o.signal?.addEventListener("abort", () => rej(new SpeechError("cancelled"))));
    if (this.delayMs) await new Promise((r) => setTimeout(r, this.delayMs));
    return { text: this.script.shift() ?? "" };
  }
}
export const bytesOf = (n: number, seed = 1) => { const b = new Uint8Array(n); let x = seed; for (let i = 0; i < n; i++) { x = (x * 1103515245 + 12345) & 0x7fffffff; b[i] = x & 255; } return b; };
export function packOf(lang: SpeechLang, files: Record<string, Uint8Array>, o: { reviewed?: boolean; id?: string; version?: string } = {}): { manifest: Manifest; files: Record<string, Uint8Array> } {
  const manifest = parseManifest({ version: LANGPACK_VERSION, id: o.id ?? `test-${lang}`, packVersion: o.version ?? "1", lang, model: { family: "test-double", quantization: "none", runtime: "test" },
    files: Object.entries(files).map(([path, b]) => ({ path, bytes: b.length, sha256: bytesToHex(sha256(b)) })), license: { name: "test", reviewed: o.reviewed ?? true, restrictions: [] }, approvedForProduction: false });
  return { manifest, files };
}
export const fetcherOf = (files: Record<string, Uint8Array>, o: { dropAfterBytes?: number; corrupt?: string } = {}) => { let served = 0; return async (f: { path: string }, r: { start: number; end: number }) => {
  let b = files[f.path].slice(r.start, r.end); if (o.corrupt === f.path) { b = b.slice(); b[0] ^= 0xff; }
  if (o.dropAfterBytes !== undefined && served + b.length > o.dropAfterBytes) { const keep = Math.max(0, o.dropAfterBytes - served); served += keep; if (keep < b.length) throw new Error("connection lost"); }
  served += b.length; return b; }; };
export function wav16(samples: Float32Array, rate = 16000, channels = 1): Uint8Array {
  const n = samples.length, b = new Uint8Array(44 + n * 2), dv = new DataView(b.buffer), w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) b[o + i] = s.charCodeAt(i); };
  w(0, "RIFF"); dv.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, channels, true); dv.setUint32(24, rate, true); dv.setUint32(28, rate * channels * 2, true); dv.setUint16(32, channels * 2, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.max(-1, Math.min(1, samples[i])) * 32767, true); return b;
}
/** a synthetic "voiced" signal: a tone burst with a noise-free envelope, loud enough to count as speech */
export const tone = (ms: number, rate = 16000, amp = 0.3, hz = 220) => { const n = Math.round((ms / 1000) * rate), x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = amp * Math.sin((2 * Math.PI * hz * i) / rate); return x; };
