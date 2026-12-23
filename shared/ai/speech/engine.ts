// B3.5 speech engine: one loaded model at a time, per-language packs, verified before load, memory-checked, cancellable, time-limited, offline.
// It turns an AudioClip into TEXT and nothing else. It knows nothing about sales, customers or the ledger.
import { SPEECH_API_VERSION, SpeechError, type Availability, type AudioClip, type MemoryProbe, type ModelRef, type Progress, type SpeechLang, type SpeechProvider, type TranscriptResult } from "./contract";
import type { Manifest, PackManager } from "./packs";

/** which pack serves which language: configuration, not code. A language without an entry is unsupported. */
export type EngineConfig = { manifests: Partial<Record<SpeechLang, Manifest>>; defaultTimeoutMs?: number; memoryMarginRatio?: number; clock?: () => number };

export class SpeechEngine {
  private loaded: { lang: SpeechLang; ref: ModelRef } | null = null; private busy = false; private loading: Promise<void> | null = null;
  constructor(private provider: SpeechProvider, private packs: PackManager, private cfg: EngineConfig, private memory: MemoryProbe = { availableBytes: async () => null }) {}
  private now() { return (this.cfg.clock ?? (() => performance.now()))(); }
  get loadedLang(): SpeechLang | null { return this.loaded?.lang ?? null; }

  async availability(lang: SpeechLang): Promise<Availability> {
    const m = this.cfg.manifests[lang], runtimeAvailable = await this.provider.available().catch(() => false), loaded = this.loaded?.lang === lang;
    const base = { lang, runtimeAvailable, loaded };
    if (!m || !this.provider.supports(lang)) return { ...base, usable: false, reason: "unsupported_language", pack: m ? await this.packs.status(m) : "not_configured" };
    const pack = await this.packs.status(m);
    if (pack !== "installed") return { ...base, usable: false, reason: pack === "corrupt" ? "model_corrupt" : "model_missing", pack };
    if (!runtimeAvailable) return { ...base, usable: false, reason: "runtime_unavailable", pack };
    return { ...base, usable: true, reason: null, pack };
  }

  /** Loads the pack for `lang` (unloading any other first). Verifies every file's checksum and checks free memory before the provider is asked to load. */
  async load(lang: SpeechLang, o: { signal?: AbortSignal; onProgress?: (p: Progress) => void } = {}): Promise<void> {
    if (this.busy) throw new SpeechError("busy", "a transcription is running");
    if (this.loaded?.lang === lang) return;
    if (this.loading) throw new SpeechError("busy", "a model is loading");
    const m = this.cfg.manifests[lang]; if (!m || !this.provider.supports(lang)) throw new SpeechError("unsupported_language", lang);
    if (!(await this.provider.available().catch(() => false))) throw new SpeechError("runtime_unavailable", `${this.provider.id} is not present on this device`);
    this.loading = (async () => {
      const ref = await this.packs.open(m, { hashedByProvider: this.provider.verifiesFiles === true }); // model_missing / model_corrupt
      const need = Math.ceil(this.provider.estimatedMemoryBytes(ref) * (1 + (this.cfg.memoryMarginRatio ?? 0.25))), free = await this.memory.availableBytes();
      if (free !== null && free < need) throw new SpeechError("low_memory", `needs about ${need} bytes, ${free} available; close other apps or use a smaller model`);
      await this.unload(); // only the model that is needed stays in memory
      o.onProgress?.({ phase: "load", done: 0, total: 1 });
      try { await this.provider.load(ref, o); } catch (e) { await this.provider.unload().catch(() => undefined); throw e instanceof SpeechError ? e : new SpeechError("transcription_failed", "the runtime could not load the model: " + (e as Error).message); }
      this.loaded = { lang, ref }; o.onProgress?.({ phase: "load", done: 1, total: 1 });
    })();
    try { await this.loading; } finally { this.loading = null; }
  }
  async unload(): Promise<void> { if (!this.loaded) return; this.loaded = null; await this.provider.unload().catch(() => undefined); }

  /** One transcription at a time. Cancellation and the timeout both abort the provider; the engine stays usable afterwards (a failed run never leaves it busy). */
  /** `context`: experimental vocabulary hint from speech/context-policy.ts. Providers drop it unless they were explicitly built to accept it. Never set by default. */
  async transcribe(clip: AudioClip, o: { lang: SpeechLang; timeoutMs?: number; signal?: AbortSignal; onProgress?: (p: Progress) => void; context?: string }): Promise<TranscriptResult> {
    if (this.busy) throw new SpeechError("busy", "another transcription is running");
    if (!this.loaded || this.loaded.lang !== o.lang) throw new SpeechError("model_not_loaded", `load ${o.lang} first`);
    if (o.signal?.aborted) throw new SpeechError("cancelled", "cancelled before it started");
    this.busy = true; const t0 = this.now(), ctl = new AbortController(), onAbort = () => ctl.abort(); o.signal?.addEventListener("abort", onAbort);
    const limit = o.timeoutMs ?? this.cfg.defaultTimeoutMs ?? 60_000; let timer: ReturnType<typeof setTimeout> | undefined, timedOut = false;
    try {
      const guard = new Promise<never>((_, rej) => { timer = setTimeout(() => { timedOut = true; ctl.abort(); rej(new SpeechError("timeout", `no result within ${limit} ms`)); }, limit); ctl.signal.addEventListener("abort", () => { if (!timedOut) rej(new SpeechError("cancelled", "cancelled")); }); });
      const raw = await Promise.race([this.provider.transcribe(clip, { lang: o.lang, signal: ctl.signal, onProgress: o.onProgress, ...(o.context ? { context: o.context } : {}) }), guard]);
      const text = String(raw.text ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
      if (!text) throw new SpeechError("transcription_failed", "the model returned no text");
      const total = this.now() - t0;
      return { version: SPEECH_API_VERSION, lang: o.lang, text, experimental: true, runtime: { id: this.provider.id, kind: this.provider.kind }, pack: { id: this.loaded.ref.packId, version: this.loaded.ref.packVersion }, timing: { totalMs: Math.round(total), audioMs: clip.durationMs, realtimeFactor: clip.durationMs ? +(total / clip.durationMs).toFixed(3) : 0 }, ...(raw.providerScore ? { providerScore: raw.providerScore } : {}) };
    } catch (e) {
      if (e instanceof SpeechError) throw e;
      throw new SpeechError("transcription_failed", (e as Error).message ?? "the runtime failed");
    } finally { clearTimeout(timer); o.signal?.removeEventListener("abort", onAbort); this.busy = false; }
  }

  /** after a failed run: drop the model so the next call starts clean (the audio is not kept anywhere, so the person simply records again) */
  async recover(): Promise<void> { this.busy = false; await this.unload(); }
}
