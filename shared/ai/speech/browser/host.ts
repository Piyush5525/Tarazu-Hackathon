// What runs inside the phone's speech Web Worker: language packs (list, install, resume, verify, delete) and on-device transcription.
// Storage, fetch and ONNX Runtime are injected, so the same class is tested in Node with in-memory storage.
//
// Pack list = what the app's own server offers (GET /speech-packs/index.json) plus what is already installed on this phone, so installed
// packs keep working with no network at all. A pack can be installed only when its manifest says a person reviewed the licence
// (the PackManager enforces it), and nothing is ever installed automatically.
import { SPEECH_API_VERSION, SpeechError, type AudioClip, type SpeechLang } from "../contract";
import { SpeechEngine } from "../engine";
import { PackManager, parseManifest, totalBytes, type Fetcher, type Manifest, type PackStorage } from "../packs";
import { httpRangeFetcher } from "./fetcher";
import { OrtWebProvider, type OrtEnvModule, type OrtProviderOptions } from "./ort-provider";
import type { AvailabilityReply, LoadReply, PackView, PacksReply } from "./protocol";

export const INDEX_PATH = "/speech-packs/index.json";
const INSTALLED = "installed.json", CATALOG = "catalog.json";
const key = (m: { id: string; packVersion: string }) => `${m.id}@${m.packVersion}`;
const cmpVersion = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

export type HostDeps = { storage: PackStorage; ort: OrtEnvModule; fetch?: typeof fetch; provider?: OrtProviderOptions; reserveBytes?: number; chunkBytes?: number; memory?: () => Promise<number | null> };

export class SpeechHost {
  private installed = new Map<string, Manifest>(); private catalog = new Map<string, Manifest>(); private loaded = false;
  private base = ""; private engine: SpeechEngine | null = null; private engineKey = ""; private ctl: AbortController | null = null;
  readonly provider: OrtWebProvider;
  constructor(private d: HostDeps) { this.provider = new OrtWebProvider(d.ort, d.storage, d.provider); }

  private async readJson(path: string): Promise<unknown> { const n = await this.d.storage.size(path); if (n === null) return null; try { return JSON.parse(new TextDecoder().decode(await this.d.storage.read(path, 0, n))); } catch { return null; } }
  private async writeJson(path: string, v: unknown) { await this.d.storage.write(path, new TextEncoder().encode(JSON.stringify(v))); }
  private async boot() {
    if (this.loaded) return; this.loaded = true;
    for (const [file, into] of [[INSTALLED, this.installed], [CATALOG, this.catalog]] as const) {
      const v = await this.readJson(file); if (!Array.isArray(v)) continue;
      for (const x of v) { try { const m = parseManifest(x); into.set(key(m), m); } catch { /* a damaged list entry is dropped, not trusted */ } }
    }
  }
  private fetcher(): Fetcher | null { return this.base ? httpRangeFetcher({ base: this.base, fetch: this.d.fetch }) : null; }
  private packs() { return new PackManager(this.d.storage, this.fetcher(), { reserveBytes: this.d.reserveBytes ?? 50 * 2 ** 20, chunkBytes: this.d.chunkBytes ?? 4 * 2 ** 20 }); }
  private find(id: string, v: string): Manifest { const m = this.installed.get(`${id}@${v}`) ?? this.catalog.get(`${id}@${v}`); if (!m) throw new SpeechError("model_missing", `${id}@${v} is not known`); return m; }

  /** read the server's list when it can be reached; otherwise use the last copy. Never fails just because the network is down. */
  async list(base: string): Promise<PacksReply> {
    await this.boot(); this.base = base; let serverReachable = false;
    try {
      const r = await (this.d.fetch ?? fetch)(new URL(INDEX_PATH, base), { cache: "no-store", credentials: "omit" });
      if (r.ok) {
        const j = (await r.json()) as { version?: string; packs?: unknown[] };
        if (j.version === "tarazu.speech-index/1" && Array.isArray(j.packs)) {
          serverReachable = true; this.catalog.clear();
          for (const x of j.packs) { try { const m = parseManifest(x); this.catalog.set(key(m), m); } catch { /* an invalid manifest is not offered */ } }
          await this.writeJson(CATALOG, [...this.catalog.values()]);
        }
      }
    } catch { /* offline: keep the last list */ }
    const pm = this.packs(), all = new Map([...this.catalog, ...this.installed]), out: PackView[] = [];
    for (const m of all.values()) {
      const plan = await pm.plan(m), status = await pm.status(m);
      out.push({ id: m.id, packVersion: m.packVersion, lang: m.lang as SpeechLang, family: m.model.family, runtime: m.model.runtime, quantization: m.model.quantization, sourceRevision: m.model.sourceRevision,
        totalBytes: totalBytes(m), status, downloadedBytes: status === "installed" ? totalBytes(m) : plan.alreadyDownloadedBytes, remainingBytes: status === "installed" ? 0 : plan.remainingBytes,
        freeBytes: plan.freeBytes, enoughSpace: plan.enoughSpace, license: m.license, approvedForProduction: false, onServer: serverReachable ? this.catalog.has(key(m)) : this.catalog.has(key(m)) });
    }
    out.sort((a, b) => a.lang.localeCompare(b.lang) || cmpVersion(b.packVersion, a.packVersion));
    return { packs: out, serverReachable };
  }

  async install(id: string, v: string, onProgress: (p: { phase: "download" | "verify" | "load" | "transcribe"; done: number; total: number }) => void): Promise<void> {
    await this.boot(); const m = this.find(id, v);
    this.ctl?.abort(); const ctl = (this.ctl = new AbortController());
    try { await this.packs().install(m, { signal: ctl.signal, onProgress }); } finally { if (this.ctl === ctl) this.ctl = null; }
    this.installed.set(key(m), m); await this.writeJson(INSTALLED, [...this.installed.values()]); await this.resetEngine();
  }
  cancel() { this.ctl?.abort(); }
  async remove(id: string, v: string): Promise<void> {
    await this.boot(); const m = this.find(id, v);
    if (this.engine?.loadedLang === m.lang) await this.engine.unload();
    await this.packs().remove(m); this.installed.delete(key(m)); await this.writeJson(INSTALLED, [...this.installed.values()]); await this.resetEngine();
  }
  /** full re-hash of every file */
  async verify(id: string, v: string) { await this.boot(); return this.packs().status(this.find(id, v), { full: true }); }

  /** newest installed pack per language */
  private chosen(): Partial<Record<SpeechLang, Manifest>> {
    const by: Partial<Record<SpeechLang, Manifest>> = {};
    for (const m of this.installed.values()) { const l = m.lang as SpeechLang, cur = by[l]; if (!cur || cmpVersion(m.packVersion, cur.packVersion) > 0) by[l] = m; }
    return by;
  }
  private async resetEngine() { await this.engine?.unload(); this.engine = null; this.engineKey = ""; }
  private async eng(): Promise<SpeechEngine> {
    await this.boot(); const ch = this.chosen(), k = Object.values(ch).map((m) => key(m!)).sort().join(",");
    if (!this.engine || k !== this.engineKey) {
      await this.engine?.unload();
      this.engine = new SpeechEngine(this.provider, this.packs(), { manifests: ch, defaultTimeoutMs: 45_000 }, { availableBytes: this.d.memory ?? (async () => null) });
      this.engineKey = k;
    }
    return this.engine;
  }
  async availability(lang: SpeechLang): Promise<AvailabilityReply> { return (await this.eng()).availability(lang); }
  async load(lang: SpeechLang, onProgress?: (p: { phase: "load"; done: number; total: number }) => void): Promise<LoadReply> {
    const e = await this.eng(), already = e.loadedLang === lang, t0 = performance.now(); await e.load(lang, { onProgress: onProgress as never });
    const l = this.provider.lastLoad; return { lang, loadMs: !already && l?.lang === lang ? l.loadMs : null, totalMs: Math.round(performance.now() - t0), threads: l?.threads ?? null, alreadyLoaded: already };
  }
  async unload() { await this.engine?.unload(); }
  async transcribe(clip: AudioClip, lang: SpeechLang, timeoutMs?: number) {
    const e = await this.eng(); if (e.loadedLang !== lang) await e.load(lang);
    try { return await e.transcribe(clip, { lang, timeoutMs }); }
    catch (x) { if (x instanceof SpeechError && (x.code === "timeout" || x.code === "transcription_failed")) await e.recover(); throw x; }
    finally { clip.samples.fill(0); } // audio is not kept, not even in the worker
  }
}

export const clipFrom = (samples: Float32Array, durationMs: number, stats: AudioClip["stats"], hitRecordingLimit: boolean): AudioClip => ({ version: SPEECH_API_VERSION, sampleRate: 16000, samples, durationMs, stats, hitRecordingLimit });
