// Installing and updating the public catalogue on a slow or metered connection.
//   1. One tiny manifest request (a few hundred bytes, never cached) says what is current.
//   2. If the installed catalogue already has that content hash, nothing else is downloaded.
//   3. If the connection looks metered or slow, the download waits for an explicit yes (`allowLarge`).
//   4. The file is fetched in ranges; a dropped connection resumes where it stopped instead of starting over.
//   5. The whole file is hash-checked before it replaces anything. A failed or partial update leaves the installed catalogue untouched.
// Everything is injected so it is tested without a network.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import type { CatalogueInfo } from "./catalogue";

export type CatalogueManifest = { file: string; gzipSha256: string; bytesGz: number; contentSha256: string; rows: number; schema: string; licence: string; note: string };
export type Network = { online: boolean; saveData?: boolean; effectiveType?: string };
/** Where partly downloaded bytes are kept between attempts. The phone uses IndexedDB; tests use memory. */
export interface PartStore { load(key: string): Promise<Uint8Array | null>; save(key: string, bytes: Uint8Array): Promise<void>; clear(key: string): Promise<void> }
export type Installer = { info(): Promise<CatalogueInfo | null>; install(bytes: Uint8Array): Promise<unknown> };
export type FetchFn = (url: string, init?: { headers?: Record<string, string>; cache?: string }) => Promise<{ ok: boolean; status: number; arrayBuffer(): Promise<ArrayBuffer>; json(): Promise<unknown>; headers: { get(k: string): string | null } }>;

export type UpdatePlan =
  | { action: "none"; reason: "up_to_date" }
  | { action: "wait"; reason: "offline" | "slow_connection_needs_yes"; bytes: number }
  | { action: "download"; reason: "not_installed" | "newer"; bytes: number; resumeFrom: number };

export const slowType = (t?: string) => t === "slow-2g" || t === "2g";
const isMeteredOrSlow = (n: Network) => !!n.saveData || slowType(n.effectiveType);

/** Decide without touching the network. `partial` is the number of bytes already held from an earlier, interrupted attempt. */
export function planUpdate(installed: CatalogueInfo | null, m: CatalogueManifest, net: Network, o: { allowLarge?: boolean; partial?: number } = {}): UpdatePlan {
  if (installed && installed.contentSha256 === m.contentSha256) return { action: "none", reason: "up_to_date" };
  const resumeFrom = Math.min(o.partial ?? 0, m.bytesGz), bytes = m.bytesGz - resumeFrom;
  if (!net.online) return { action: "wait", reason: "offline", bytes };
  if (isMeteredOrSlow(net) && !o.allowLarge) return { action: "wait", reason: "slow_connection_needs_yes", bytes };
  return { action: "download", reason: installed ? "newer" : "not_installed", bytes, resumeFrom };
}

export async function fetchManifest(fetchFn: FetchFn, base = "/data"): Promise<CatalogueManifest> {
  const r = await fetchFn(`${base}/catalogue.manifest.json`, { cache: "no-store" });
  if (!r.ok) throw new Error(`manifest http ${r.status}`);
  const m = (await r.json()) as Partial<CatalogueManifest>;
  if (!m || typeof m.file !== "string" || !/^[0-9a-f]{64}$/.test(m.gzipSha256 ?? "") || !/^[0-9a-f]{64}$/.test(m.contentSha256 ?? "") || !Number.isInteger(m.bytesGz) || (m.bytesGz as number) <= 0) throw new Error("bad manifest");
  if (!/^[A-Za-z0-9._-]+$/.test(m.file)) throw new Error("bad manifest file name"); // never build a URL from anything else
  return m as CatalogueManifest;
}

/** Range download with resume. Returns the verified bytes, or throws and keeps what it has for the next attempt. */
export async function downloadResumable(fetchFn: FetchFn, url: string, m: CatalogueManifest, parts: PartStore, o: { chunk?: number; onProgress?: (have: number, total: number) => void } = {}): Promise<Uint8Array> {
  const key = `catalogue:${m.gzipSha256}`, chunk = o.chunk ?? 128 * 1024;
  let have = (await parts.load(key)) ?? new Uint8Array(0);
  if (have.length > m.bytesGz) have = new Uint8Array(0);
  while (have.length < m.bytesGz) {
    const end = Math.min(have.length + chunk, m.bytesGz) - 1;
    const r = await fetchFn(url, { headers: { Range: `bytes=${have.length}-${end}` }, cache: "no-store" });
    if (!r.ok) throw new Error(`http ${r.status}`);
    const body = new Uint8Array(await r.arrayBuffer());
    if (r.status === 206) {
      if (body.length === 0 || body.length > end - have.length + 1) throw new Error("bad range reply");
      const next = new Uint8Array(have.length + body.length); next.set(have); next.set(body, have.length); have = next;
    } else { // the server ignored Range and sent the whole file
      if (body.length !== m.bytesGz) throw new Error("size mismatch");
      have = body;
    }
    await parts.save(key, have); o.onProgress?.(have.length, m.bytesGz);
  }
  if (bytesToHex(sha256(have)) !== m.gzipSha256) { await parts.clear(key); throw new Error("hash mismatch"); } // corrupt: start clean next time
  return have;
}

export type UpdateResult = { plan: UpdatePlan; installed: boolean; error?: string };
export async function updateCatalogue(d: { fetch: FetchFn; store: Installer; parts: PartStore; net: Network; base?: string; allowLarge?: boolean; chunk?: number; onProgress?: (have: number, total: number) => void }): Promise<UpdateResult> {
  const base = d.base ?? "/data";
  if (!d.net.online) return { plan: { action: "wait", reason: "offline", bytes: 0 }, installed: false };
  let m: CatalogueManifest;
  try { m = await fetchManifest(d.fetch, base); } catch (e) { return { plan: { action: "wait", reason: "offline", bytes: 0 }, installed: false, error: String((e as Error).message) }; }
  const partial = (await d.parts.load(`catalogue:${m.gzipSha256}`))?.length ?? 0;
  const plan = planUpdate(await d.store.info(), m, d.net, { allowLarge: d.allowLarge, partial });
  if (plan.action !== "download") return { plan, installed: false };
  try {
    const bytes = await downloadResumable(d.fetch, `${base}/${m.file}`, m, d.parts, { chunk: d.chunk, onProgress: d.onProgress });
    await d.store.install(bytes); // transactional: validates, then replaces in one step
    await d.parts.clear(`catalogue:${m.gzipSha256}`);
    return { plan, installed: true };
  } catch (e) { return { plan, installed: false, error: String((e as Error).message) }; }
}

export class MemoryParts implements PartStore {
  private m = new Map<string, Uint8Array>();
  async load(k: string) { return this.m.get(k) ?? null; } async save(k: string, b: Uint8Array) { this.m.set(k, b); } async clear(k: string) { this.m.delete(k); }
}
/** Partial downloads survive a closed tab or a restart: kept in a small IndexedDB of their own, away from the ledger and the catalogue. */
export class IdbParts implements PartStore {
  private db: import("dexie").Dexie & { parts: import("dexie").Table<{ key: string; bytes: Uint8Array }, string> };
  constructor(DexieCtor: typeof import("dexie").default, name = "tarazu-catalogue-parts") {
    const d = new DexieCtor(name); d.version(1).stores({ parts: "key" }); this.db = d as never;
  }
  async load(k: string) { return (await this.db.parts.get(k))?.bytes ?? null; }
  async save(k: string, bytes: Uint8Array) { await this.db.parts.put({ key: k, bytes }); }
  async clear(k: string) { await this.db.parts.delete(k); }
}
