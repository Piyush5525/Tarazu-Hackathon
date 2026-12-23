// B3.6.1: EXPERIMENTAL local inference provider. Implements the B3.5 SpeechProvider over a persistent worker process (tools/asr/worker.py).
// DEVELOPMENT / SHOP-MACHINE runtime only. It is not an Android runtime and not approved for production. The process transport is injected
// (`WorkerSpawner`), so everything here is testable without Python, and the real transport lives in node-spawner.ts.
import { SpeechError, type AudioClip, type ModelRef, type RawTranscript, type SpeechErrorCode, type SpeechLang, type SpeechProvider } from "../contract";
import { RequestSchema, ResponseSchema, WORKER_PROTOCOL, type EngineName, type WorkerResponse } from "./protocol";

export interface WorkerHandle { send(line: string): void; onLine(cb: (line: string) => void): void; onExit(cb: (code: number | null) => void): void; kill(): void; readonly pid?: number }
export type WorkerSpawner = () => WorkerHandle;

export type LocalRuntimeConfig = {
  /** which engine runs which language. Default: Whisper for en/hinglish (the B3.1 baseline also ran it for hi/bn), CTC-ONNX for hi/bn. Configurable, not an approval. */
  engines?: Partial<Record<SpeechLang, EngineName>>;
  /** storage-relative ModelRef.dir -> absolute directory on disk */
  resolveDir: (m: ModelRef) => string;
  /** B3.4.6: default false. Only when true is a vocabulary hint ever sent to the worker; the worker additionally requires TARAZU_ASR_EXPERIMENTAL_CONTEXT=1 in its own environment. Set by developer code only. */
  experimentalContext?: boolean;
  maxRssBytes?: number; loadTimeoutMs?: number; transcribeHardTimeoutMs?: number; cancelGraceMs?: number; maxRestarts?: number;
  /** passed to the engine: computeType (int8), cpuThreads (2, as in B3.1) */
  engineConfig?: Record<string, string | number | boolean>;
  /** heuristic only (file bytes × factor + overhead). Real values come from `lastRun.rssBytes`, never from this. */
  memoryFactor?: number; memoryOverheadBytes?: number;
};
export const DEFAULT_ENGINES: Record<SpeechLang, EngineName> = { en: "faster_whisper", hinglish: "faster_whisper", hi: "ort_ctc", bn: "ort_ctc" };
export type RunReport = { lang: SpeechLang; engine: EngineName; roundTripMs: number; inferMs: number; preprocessMs: number; decodeMs: number; workerMs: number; audioMs: number; rssBytes: number | null; providerScore: RawTranscript["providerScore"] | null; /** B3.7.1: decoder output before normalisation and the front-end id, when the worker reports them */ rawText?: string; frontend?: string };
export type Hello = Extract<WorkerResponse, { op: "hello" }>;

type Pending = { resolve: (r: WorkerResponse) => void; reject: (e: Error) => void };

export class LocalWorkerProvider implements SpeechProvider {
  readonly id = "local-worker"; readonly kind = "local_worker" as const;
  lastRun: RunReport | null = null; lastLoad: { lang: SpeechLang; engine: EngineName; loadMs: number; rssBytes: number | null } | null = null; restarts = 0; hello: Hello | null = null;
  private w: WorkerHandle | null = null; private pending = new Map<string, Pending>(); private seq = 0; private model: ModelRef | null = null; private loadedLang: SpeechLang | null = null; private drain: Promise<void> = Promise.resolve(); private hooks = new Map<string, () => void>();
  private readonly cfg: Required<Pick<LocalRuntimeConfig, "loadTimeoutMs" | "transcribeHardTimeoutMs" | "cancelGraceMs" | "maxRestarts" | "memoryFactor" | "memoryOverheadBytes">> & LocalRuntimeConfig;
  constructor(private readonly spawn: WorkerSpawner, cfg: LocalRuntimeConfig) { this.cfg = { loadTimeoutMs: 120_000, transcribeHardTimeoutMs: 120_000, cancelGraceMs: 2000, maxRestarts: 3, memoryFactor: 3, memoryOverheadBytes: 300 * 2 ** 20, ...cfg }; }

  private engineFor(l: SpeechLang): EngineName | null { return (this.cfg.engines ?? DEFAULT_ENGINES)[l] ?? null; }
  supports(l: SpeechLang) { return this.engineFor(l) !== null; }
  estimatedMemoryBytes(m: ModelRef) { return Math.round(m.files.reduce((a, f) => a + f.bytes, 0) * this.cfg.memoryFactor + this.cfg.memoryOverheadBytes); }

  async available(): Promise<boolean> { try { const h = await this.ensureWorker(); return Object.values(h.engines).some((e) => e.available); } catch { return false; } }
  /** which engines the worker can actually import, for diagnostics */
  async engines(): Promise<Hello["engines"]> { return (await this.ensureWorker()).engines; }

  // ---- process management ----
  private onLine(line: string) {
    let obj: unknown; try { obj = JSON.parse(line); } catch { return; }
    const r = ResponseSchema.safeParse(obj); if (!r.success) { const id = (obj as { id?: unknown })?.id; if (typeof id === "string") this.settle(id, null, new SpeechError("runtime_unavailable", "worker sent a response that does not match the protocol")); return; }
    if (r.data.id === null) return; this.settle(r.data.id, r.data);
  }
  private settle(id: string, r: WorkerResponse | null, e?: Error) { const p = this.pending.get(id); if (!p) return; this.pending.delete(id); this.hooks.get(id)?.(); r ? p.resolve(r) : p.reject(e!); }
  private onExit(h: WorkerHandle) {
    if (this.w !== h) return; this.w = null; this.hello = null; this.loadedLang = null;
    for (const [id, p] of [...this.pending]) { this.pending.delete(id); this.hooks.get(id)?.(); p.reject(new SpeechError("transcription_failed", "the speech worker stopped unexpectedly")); }
  }
  private async ensureWorker(): Promise<Hello> {
    await this.drain; // a cancelled job may still be running inside the worker; wait until it finished or the worker was stopped
    if (this.w && this.hello) return this.hello;
    if (!this.w) {
      if (this.restarts > this.cfg.maxRestarts) throw new SpeechError("runtime_unavailable", "the speech worker keeps stopping; not restarting again until the provider is recreated");
      let h: WorkerHandle; try { h = this.spawn(); } catch (e) { throw new SpeechError("runtime_unavailable", `cannot start the speech worker: ${(e as Error).message}`); }
      this.w = h; h.onLine((l) => this.onLine(l)); h.onExit(() => this.onExit(h)); this.restarts++;
    }
    const r = await this.call({ op: "hello" }, 15_000); if (!r.ok || r.op !== "hello") throw new SpeechError("runtime_unavailable", "bad hello"); this.hello = r; return r;
  }
  private killWorker() { const h = this.w; this.w = null; this.hello = null; this.loadedLang = null; try { h?.kill(); } catch { /* already gone */ } for (const [id, p] of [...this.pending]) { this.pending.delete(id); this.hooks.get(id)?.(); p.reject(new SpeechError("transcription_failed", "the speech worker was stopped")); } }
  private call(req: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal, idOut?: (id: string) => void): Promise<WorkerResponse> {
    const w = this.w; if (!w) return Promise.reject(new SpeechError("runtime_unavailable", "worker not running"));
    const id = `r${++this.seq}`; idOut?.(id); const full = { v: WORKER_PROTOCOL, id, ...req };
    const v = RequestSchema.safeParse(full); if (!v.success) return Promise.reject(new SpeechError("manifest_invalid", v.error.issues[0]?.message ?? "bad request"));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { if (this.pending.delete(id)) { this.killWorker(); reject(new SpeechError("timeout", `the speech worker did not answer ${req.op} in ${timeoutMs} ms; it was stopped`)); } }, timeoutMs);
      const done = <T>(f: (x: T) => void) => (x: T) => { clearTimeout(timer); f(x); };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) }); void signal; w.send(JSON.stringify(full));
    });
  }
  private fail(r: Extract<WorkerResponse, { ok: false }>): never { throw new SpeechError(r.code as SpeechErrorCode, r.detail); }

  // ---- SpeechProvider ----
  async load(model: ModelRef, o: { signal?: AbortSignal } = {}): Promise<void> {
    const engine = this.engineFor(model.lang); if (!engine) throw new SpeechError("unsupported_language", model.lang);
    if (model.files.some((f) => !f.sha256)) throw new SpeechError("model_corrupt", "model files carry no checksum; open them through the pack manager");
    const h = await this.ensureWorker(); if (!h.engines[engine]?.available) throw new SpeechError("runtime_unavailable", `${engine} is not installed for the speech worker (see tools/asr/README.md)`);
    if (o.signal?.aborted) throw new SpeechError("cancelled");
    let r: WorkerResponse;
    try { r = await this.call({ op: "load", engine, lang: model.lang, dir: this.cfg.resolveDir(model), files: model.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 })), maxRssBytes: this.cfg.maxRssBytes, config: this.cfg.engineConfig ?? {} }, this.cfg.loadTimeoutMs); }
    catch (e) { this.model = null; this.loadedLang = null; throw e; }
    if (!r.ok) { this.model = null; this.loadedLang = null; this.fail(r); }
    if (r.op !== "load") throw new SpeechError("runtime_unavailable", "unexpected response");
    this.model = model; this.loadedLang = model.lang; this.lastLoad = { lang: model.lang, engine, loadMs: r.loadMs, rssBytes: r.rssBytes };
  }
  async unload(): Promise<void> { this.model = null; this.loadedLang = null; await this.drain; if (!this.w) return; try { await this.call({ op: "unload" }, 10_000); } catch { this.killWorker(); } }
  /** end the worker process for good */
  async dispose(): Promise<void> { if (this.w) { try { await this.call({ op: "shutdown" }, 3000); } catch { /* fall through */ } } this.killWorker(); this.model = null; }

  /** `context`: optional local vocabulary hint (see speech/vocab.ts). Engines without a biasing hook ignore it and report contextApplied=false. */
  async transcribe(clip: AudioClip, o: { lang: SpeechLang; signal?: AbortSignal; context?: string; onProgress?: unknown }): Promise<RawTranscript> {
    const engine = this.engineFor(o.lang); if (!engine) throw new SpeechError("unsupported_language", o.lang);
    await this.drain;
    if (!this.model || this.model.lang !== o.lang) throw new SpeechError("model_not_loaded", o.lang);
    if (!this.w || this.loadedLang !== o.lang) await this.load(this.model, {}); // recover after a worker crash or a hard cancel: reload the same verified model
    const t0 = performance.now(); const b = clip.samples;
    const b64 = Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("base64"); let rid = "";
    const p = this.call({ op: "transcribe", lang: o.lang, sampleRate: 16000, nSamples: b.length, samplesB64: b64, ...(o.context && this.cfg.experimentalContext === true ? { context: o.context } : {}) }, this.cfg.transcribeHardTimeoutMs, o.signal, (id) => (rid = id));
    const onAbort = () => { if (!this.w || !this.pending.has(rid)) return; try { this.w.send(JSON.stringify({ v: WORKER_PROTOCOL, id: `c${++this.seq}`, op: "cancel", target: rid })); } catch { /* worker already gone */ }
      this.drain = new Promise<void>((done) => { const t = setTimeout(() => { if (this.pending.has(rid)) this.killWorker(); }, this.cfg.cancelGraceMs); this.hooks.set(rid, () => { clearTimeout(t); this.hooks.delete(rid); done(); }); }); };
    if (o.signal?.aborted) onAbort(); else o.signal?.addEventListener("abort", onAbort, { once: true });
    let r: WorkerResponse; try { r = await p; } finally { o.signal?.removeEventListener("abort", onAbort); }
    if (!r.ok) { if (r.code === "low_memory") { this.model = null; this.loadedLang = null; } this.fail(r); }
    if (r.op !== "transcribe") throw new SpeechError("transcription_failed", "unexpected response");
    this.lastRun = { lang: o.lang, engine, roundTripMs: performance.now() - t0, inferMs: r.timing.inferMs, preprocessMs: r.timing.preprocessMs, decodeMs: r.timing.decodeMs, workerMs: r.timing.workerMs, audioMs: r.audioMs, rssBytes: r.rssBytes, providerScore: r.providerScore ?? null , ...(r.rawText !== undefined ? { rawText: r.rawText } : {}), ...(r.frontend ? { frontend: r.frontend } : {}) };
    return { text: r.text, ...(r.providerScore ? { providerScore: r.providerScore } : {}) };
  }
}
