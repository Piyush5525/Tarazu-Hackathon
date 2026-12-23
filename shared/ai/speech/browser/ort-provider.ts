// On-device speech provider: IndicConformer CTC models through ONNX Runtime Web (WebAssembly), inside the phone's speech Web Worker.
// It implements the B3.5 SpeechProvider, so the existing SpeechEngine does pack verification (SHA-256 of every file), memory check,
// one-model-at-a-time, timeouts and cancellation. The ONNX Runtime WebAssembly binary comes FROM THE PACK (verified like the weights),
// so the app bundle stays small and nothing is fetched when a model is loaded.
import { SpeechError, type AudioClip, type ModelRef, type RawTranscript, type SpeechLang, type SpeechProvider } from "../contract";
import type { PackStorage } from "../packs";
import { IndicCtcRunner, type OrtModule } from "../indic/runner";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";

/** what ships in a pack built by tools/asr/build-speech-pack.mjs */
export const PACK_FILES = { model: "model.onnx", vocab: "vocab.json", contract: "contract.json", wasm: "ort-wasm-simd-threaded.wasm" } as const;
export type OrtEnvModule = OrtModule & { env: { wasm: { wasmBinary?: ArrayBufferLike | Uint8Array; numThreads?: number; proxy?: boolean }; versions?: { web?: string } } };

async function readAll(s: PackStorage, path: string): Promise<Uint8Array> {
  const x = s as PackStorage & { readAll?: (p: string) => Promise<Uint8Array> };
  if (x.readAll) return x.readAll(path);
  const n = await s.size(path); if (n === null) throw new SpeechError("model_missing", path);
  return s.read(path, 0, n);
}
/** SHA-256 of bytes already in memory: the platform's native hash where there is one (fast on phones), else the same JS hash the pack manager uses */
async function sha256Hex(b: Uint8Array): Promise<string> {
  const subtle = (globalThis as { crypto?: Crypto }).crypto?.subtle;
  if (subtle) { const d = new Uint8Array(await subtle.digest("SHA-256", b as Uint8Array<ArrayBuffer>)); return Array.from(d, (x) => x.toString(16).padStart(2, "0")).join(""); }
  return bytesToHex(sha256(b));
}

export type OrtProviderOptions = {
  /** threads for WebAssembly inference. More than 1 only takes effect when the page is cross-origin isolated (see next.config.mjs). */
  threads?: number;
  /** RAM a loaded 197 MB INT8 model was measured to need: about 2.5x the file plus the runtime (see docs/OFFLINE_VOICE_RELEASE_REPORT.md) */
  memoryFactor?: number; memoryOverheadBytes?: number;
  languages?: SpeechLang[];
};

export class OrtWebProvider implements SpeechProvider {
  readonly id = "ort-web-indicconformer"; readonly kind = "browser_wasm" as const;
  /** every file is read once and its SHA-256 checked on those exact bytes before the model is opened (see load) */
  readonly verifiesFiles = true;
  private runner: IndicCtcRunner | null = null; private wasmSet: string | null = null;
  lastLoad: { lang: SpeechLang; loadMs: number; threads: number } | null = null;
  constructor(private ort: OrtEnvModule, private storage: PackStorage, private o: OrtProviderOptions = {}) {}

  supports(l: SpeechLang) { return (this.o.languages ?? ["hi", "bn"]).includes(l); }
  async available() { return typeof WebAssembly === "object" && typeof WebAssembly.instantiate === "function"; }
  estimatedMemoryBytes(m: ModelRef) { const f = m.files.find((x) => x.path === PACK_FILES.model)?.bytes ?? 0; return Math.round(f * (this.o.memoryFactor ?? 2.5) + (this.o.memoryOverheadBytes ?? 120 * 2 ** 20)); }

  async load(model: ModelRef, o: { signal?: AbortSignal } = {}): Promise<void> {
    for (const k of Object.values(PACK_FILES)) if (!model.files.some((f) => f.path === k)) throw new SpeechError("manifest_invalid", `the pack has no ${k}`);
    const t0 = performance.now(), at = (p: string) => `${model.dir}/${p}`;
    // read a file once and check it against the manifest hash: what is checked is exactly what is used
    const verified = async (p: string): Promise<Uint8Array> => {
      const f = model.files.find((x) => x.path === p)!, b = await readAll(this.storage, at(p));
      if (b.length !== f.bytes || (await sha256Hex(b)) !== f.sha256) throw new SpeechError("model_corrupt", `${p} fails its checksum; delete the voice pack and install it again`);
      return b;
    };
    const contract = JSON.parse(new TextDecoder().decode(await verified(PACK_FILES.contract)));
    const want = contract?.runtime?.ortWeb, have = this.ort.env.versions?.web;
    if (want && have && want !== have) throw new SpeechError("model_corrupt", `this voice pack was built for ONNX Runtime Web ${want}, the app has ${have}; install the pack again`);
    if (this.wasmSet === null) {
      this.ort.env.wasm.wasmBinary = await verified(PACK_FILES.wasm); // the verified binary from the pack; no fetch
      const iso = (globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated === true;
      this.ort.env.wasm.numThreads = iso ? Math.max(1, Math.min(this.o.threads ?? 4, (globalThis.navigator?.hardwareConcurrency ?? 2))) : 1;
      this.ort.env.wasm.proxy = false; // we are already off the main thread
      this.wasmSet = want ?? "unknown";
    }
    if (o.signal?.aborted) throw new SpeechError("cancelled");
    const vocab = JSON.parse(new TextDecoder().decode(await verified(PACK_FILES.vocab)));
    let bytes: Uint8Array | null = await verified(PACK_FILES.model);
    await this.unload();
    try { this.runner = await IndicCtcRunner.create(this.ort, bytes, vocab, contract); }
    catch (e) {
      const m = String((e as Error)?.message ?? e);
      if (e instanceof RangeError || /memory|allocation|bad_alloc|OOM/i.test(m)) throw new SpeechError("low_memory", "the phone did not have enough free memory to load the voice model; close other apps and try again");
      throw new SpeechError("model_corrupt", "the voice model could not be opened: " + m.slice(0, 200));
    } finally { bytes = null; }
    this.lastLoad = { lang: model.lang, loadMs: Math.round(performance.now() - t0), threads: this.ort.env.wasm.numThreads ?? 1 };
  }
  async unload(): Promise<void> { const r = this.runner; this.runner = null; await r?.release().catch(() => undefined); }

  /** ONNX Runtime cannot interrupt a running inference; a cancel is honoured before it starts and the result is dropped after.
   *  The app's hard cancel ends the whole worker (frontend/src/lib/speech.ts). */
  async transcribe(clip: AudioClip, o: { lang: SpeechLang; signal?: AbortSignal }): Promise<RawTranscript> {
    if (!this.runner) throw new SpeechError("model_not_loaded", o.lang);
    if (o.signal?.aborted) throw new SpeechError("cancelled");
    const r = await this.runner.transcribe(clip.samples);
    if (o.signal?.aborted) throw new SpeechError("cancelled");
    return { text: r.text };
  }
}
