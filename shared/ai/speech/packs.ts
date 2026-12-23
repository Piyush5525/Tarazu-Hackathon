// B3.5 language-pack manager. A pack is a versioned manifest plus files; each file has a size and a SHA-256. Install is staged, resumable, verified and atomic (one rename).
// The manager never touches the network itself: bytes come from an injected `Fetcher` (HTTP range reader, a USB folder, a shop-server endpoint...). No weights are in this repository.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import { z } from "zod";
import { LANGPACK_VERSION, SpeechError, type ModelRef, type Progress, type SpeechLang } from "./contract";

const hex = z.string().regex(/^[0-9a-f]{64}$/);
const rel = z.string().min(1).max(200).regex(/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/).refine((p) => !p.split("/").some((x) => x === "." || x === ".."), "no dot segments");
export const ManifestSchema = z.object({
  version: z.literal(LANGPACK_VERSION),
  id: z.string().regex(/^[a-z0-9][a-z0-9._-]{2,63}$/), packVersion: z.string().regex(/^[0-9A-Za-z._-]{1,32}$/),
  lang: z.enum(["hi", "bn", "en", "hinglish"]),
  model: z.object({ family: z.string().max(80), quantization: z.string().max(20), runtime: z.string().max(60), sourceRevision: z.string().max(80).optional() }).strict(),
  files: z.array(z.object({ path: rel, bytes: z.number().int().positive().max(2 ** 40), sha256: hex, url: z.string().max(500).optional() }).strict()).min(1).max(64),
  /** a pack cannot be installed until a person has reviewed the licence and the training-data terms and set `reviewed: true` */
  license: z.object({ name: z.string().max(80), reviewed: z.boolean(), restrictions: z.array(z.string().max(200)).max(10) }).strict(),
  approvedForProduction: z.literal(false), // flipping this is a decision for a person after the benchmarks; the software never sets it
}).strict().superRefine((m, c) => { const seen = new Set<string>(); for (const f of m.files) { if (seen.has(f.path)) c.addIssue({ code: "custom", message: "duplicate file path " + f.path }); seen.add(f.path); } });
export type Manifest = z.infer<typeof ManifestSchema>;
export const totalBytes = (m: Manifest) => m.files.reduce((n, f) => n + f.bytes, 0);
export function parseManifest(x: unknown): Manifest { const r = ManifestSchema.safeParse(x); if (!r.success) throw new SpeechError("manifest_invalid", r.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).slice(0, 3).join("; ")); return r.data; }

/** A byte store with an atomic directory rename. Implementations: MemoryPackStorage (tests), NodeFsPackStorage (shop server / desktop), and later an Android or browser one. */
export interface PackStorage {
  freeBytes(): Promise<number>;
  size(path: string): Promise<number | null>;
  read(path: string, start: number, end: number): Promise<Uint8Array>;
  write(path: string, bytes: Uint8Array): Promise<void>;
  append(path: string, bytes: Uint8Array): Promise<void>;
  /** remove a file or a whole directory tree; missing is fine */
  remove(path: string): Promise<void>;
  /** atomic: after it returns `to` holds everything `from` held, and `from` is gone; it never leaves a half-moved tree */
  rename(from: string, to: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}
export type Fetcher = (file: { url?: string; path: string; bytes: number }, range: { start: number; end: number }, signal?: AbortSignal) => Promise<Uint8Array>;

export type PackStatus = "not_installed" | "partial" | "installed" | "corrupt";
const STAGE = (id: string, v: string) => `staging/${id}@${v}`, LIVE = (id: string, v: string) => `packs/${id}@${v}`, MANIFEST = "manifest.json";
const CHUNK = 1 << 20;

export class PackManager {
  /** `reserveBytes` is kept free after an install (the app's own data must still fit) */
  constructor(private storage: PackStorage, private fetcher: Fetcher | null, private o: { reserveBytes?: number; chunkBytes?: number } = {}) {}

  /** sizes only, before anything is downloaded */
  async plan(m: Manifest) {
    const stage = STAGE(m.id, m.packVersion); let have = 0;
    for (const f of m.files) have += Math.min(f.bytes, (await this.storage.size(`${stage}/${f.path}.part`)) ?? (await this.storage.size(`${stage}/${f.path}`)) ?? 0);
    const need = totalBytes(m), remaining = need - have, free = await this.storage.freeBytes();
    return { totalBytes: need, alreadyDownloadedBytes: have, remainingBytes: remaining, freeBytes: free, enoughSpace: free >= remaining + (this.o.reserveBytes ?? 0) };
  }

  async install(m: Manifest, o: { signal?: AbortSignal; onProgress?: (p: Progress) => void } = {}): Promise<void> {
    if (!m.license.reviewed) throw new SpeechError("license_not_reviewed", `${m.id}: the licence and training-data terms have not been reviewed by a person`);
    if ((await this.status(m)) === "installed") return;
    const plan = await this.plan(m); if (!plan.enoughSpace) throw new SpeechError("storage_full", `need ${plan.remainingBytes} more bytes, ${plan.freeBytes} free`);
    if (!this.fetcher) throw new SpeechError("network_unavailable", "no download source is configured; sideload the files instead");
    const stage = STAGE(m.id, m.packVersion), chunk = this.o.chunkBytes ?? CHUNK, total = totalBytes(m); let done = plan.alreadyDownloadedBytes;
    for (const f of m.files) {
      const part = `${stage}/${f.path}.part`, whole = `${stage}/${f.path}`;
      if ((await this.storage.size(whole)) === f.bytes && (await this.hashOf(whole, f.bytes)) === f.sha256) continue; // already complete and correct
      let have = (await this.storage.size(part)) ?? 0; if (have > f.bytes) { await this.storage.remove(part); have = 0; }
      try {
        while (have < f.bytes) {
          if (o.signal?.aborted) throw new SpeechError("cancelled", "install cancelled; the partial download is kept so it can resume");
          const end = Math.min(f.bytes, have + chunk), bytes = await this.fetcher({ url: f.url, path: f.path, bytes: f.bytes }, { start: have, end }, o.signal);
          if (bytes.length !== end - have) throw new SpeechError("download_interrupted", `${f.path}: got ${bytes.length} of ${end - have} bytes`);
          await this.storage.append(part, bytes); have = end; done += bytes.length; o.onProgress?.({ phase: "download", done, total });
        }
      } catch (e) { if (e instanceof SpeechError) throw e; throw new SpeechError("download_interrupted", (e as Error).message); }
      o.onProgress?.({ phase: "verify", done, total });
      if ((await this.hashOf(part, f.bytes)) !== f.sha256) { await this.storage.remove(part); throw new SpeechError("model_corrupt", `${f.path}: checksum does not match the manifest; the file was discarded, install again`); }
      await this.storage.rename(part, whole);
    }
    await this.storage.write(`${stage}/${MANIFEST}`, new TextEncoder().encode(JSON.stringify(m)));
    await this.storage.remove(LIVE(m.id, m.packVersion));   // a previous broken copy of this exact version
    await this.storage.rename(stage, LIVE(m.id, m.packVersion)); // the single atomic step: the pack is either fully there or not there
  }

  private async hashOf(path: string, bytes: number): Promise<string> { const h = sha256.create(); for (let s = 0; s < bytes; s += CHUNK) h.update(await this.storage.read(path, s, Math.min(bytes, s + CHUNK))); return bytesToHex(h.digest()); }

  /** quick (sizes) by default; `full` re-hashes every file */
  async status(m: Manifest, o: { full?: boolean } = {}): Promise<PackStatus> {
    const live = LIVE(m.id, m.packVersion);
    if (await this.storage.exists(`${live}/${MANIFEST}`)) {
      for (const f of m.files) { if ((await this.storage.size(`${live}/${f.path}`)) !== f.bytes) return "corrupt"; if (o.full && (await this.hashOf(`${live}/${f.path}`, f.bytes)) !== f.sha256) return "corrupt"; }
      return "installed";
    }
    for (const f of m.files) if ((await this.storage.size(`${STAGE(m.id, m.packVersion)}/${f.path}.part`)) !== null || (await this.storage.size(`${STAGE(m.id, m.packVersion)}/${f.path}`)) !== null) return "partial";
    return "not_installed";
  }
  /** verified reference for a provider. Re-hashes every file (a damaged model is never loaded), unless `hashedByProvider`: the provider then
   *  hashes the bytes it loads itself (SpeechProvider.verifiesFiles) and only presence and sizes are checked here. */
  async open(m: Manifest, o: { hashedByProvider?: boolean } = {}): Promise<ModelRef> {
    const st = await this.status(m, { full: !o.hashedByProvider });
    if (st === "corrupt") throw new SpeechError("model_corrupt", `${m.id}: a file is missing, the wrong size or fails its checksum; delete and install again`);
    if (st !== "installed") throw new SpeechError("model_missing", `${m.id} is ${st.replace("_", " ")}`);
    return { packId: m.id, packVersion: m.packVersion, lang: m.lang as SpeechLang, dir: LIVE(m.id, m.packVersion), files: m.files.map((f) => ({ path: f.path, bytes: f.bytes, sha256: f.sha256 })) };
  }
  async remove(m: Pick<Manifest, "id" | "packVersion">): Promise<void> { await this.storage.remove(LIVE(m.id, m.packVersion)); await this.storage.remove(STAGE(m.id, m.packVersion)); }
  /** drop an interrupted download that will not be resumed */
  async discardPartial(m: Pick<Manifest, "id" | "packVersion">): Promise<void> { await this.storage.remove(STAGE(m.id, m.packVersion)); }
  /** true when the pack can be used with the network switched off */
  async availableOffline(m: Manifest): Promise<boolean> { return (await this.status(m)) === "installed"; }
}

/** Test and tooling storage: in memory, with optional fault injection. */
export class MemoryPackStorage implements PackStorage {
  files = new Map<string, Uint8Array>(); failAppendAfter: number | null = null; capacity: number;
  constructor(capacityBytes = Number.MAX_SAFE_INTEGER) { this.capacity = capacityBytes; }
  private used() { let n = 0; for (const v of this.files.values()) n += v.length; return n; }
  async freeBytes() { return Math.max(0, this.capacity - this.used()); }
  async size(p: string) { return this.files.get(p)?.length ?? null; }
  async read(p: string, s: number, e: number) { const v = this.files.get(p); if (!v) throw new Error("missing " + p); return v.slice(s, e); }
  async write(p: string, b: Uint8Array) { if (b.length > (await this.freeBytes()) + (this.files.get(p)?.length ?? 0)) throw new SpeechError("storage_full"); this.files.set(p, b.slice()); }
  async append(p: string, b: Uint8Array) {
    if (this.failAppendAfter !== null) { if (this.failAppendAfter <= 0) throw new Error("simulated I/O failure"); this.failAppendAfter--; }
    if (b.length > (await this.freeBytes())) throw new SpeechError("storage_full");
    const o = this.files.get(p) ?? new Uint8Array(0), n = new Uint8Array(o.length + b.length); n.set(o); n.set(b, o.length); this.files.set(p, n);
  }
  async remove(p: string) { for (const k of [...this.files.keys()]) if (k === p || k.startsWith(p + "/")) this.files.delete(k); }
  async rename(from: string, to: string) { const moved = [...this.files.keys()].filter((k) => k === from || k.startsWith(from + "/")); const m = new Map<string, Uint8Array>(); for (const k of moved) m.set(to + k.slice(from.length), this.files.get(k)!); for (const k of moved) this.files.delete(k); for (const [k, v] of m) this.files.set(k, v); }
  async exists(p: string) { return this.files.has(p) || [...this.files.keys()].some((k) => k.startsWith(p + "/")); }
}
