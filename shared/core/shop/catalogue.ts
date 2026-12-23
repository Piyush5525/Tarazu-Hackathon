// PUBLIC product catalogue (PackSense India snapshot derived from Open Food Facts, ODbL).
// It is reference data: names, brands, pack-size hints. It holds NO price, NO stock, NO expiry date, and its categories are only
// suggestions. It lives in its own database, apart from the shop's private ledger, and is read-only after install.
import { gunzipSync } from "fflate";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex } from "@noble/hashes/utils";
import Dexie, { type Table } from "dexie";

export const CATALOGUE_SCHEMA = "tarazu.public_catalogue/1";
export type CatalogueMeta = {
  schema: string; source: string; source_url: string; licence: string; licence_url: string; attribution: string; source_sha256?: string;
  requires_first_use_confirmation?: boolean; fields: string[];
};
export type PublicProduct = {
  gtin14: string; name: string; brand: string;
  /** a hint from the public source. NEVER used for forecasting or reporting until the shop sets its own category. */
  categoryHint: string; subcategoryHint: string;
  packAmountHint: string; packUnitHint: string; totalAmountHint: string; totalUnitHint: string;
};
export type CatalogueInfo = { meta: CatalogueMeta; rows: number; installedAt: number; contentSha256: string; bytes: number };
export interface CatalogueStore {
  info(): Promise<CatalogueInfo | null>;
  get(gtin14: string): Promise<PublicProduct | null>;
  /** Name suggestions from the public snapshot (every query word must appear in the name or brand). Optional: a store that cannot search cheaply leaves it out. SUGGESTIONS ONLY: never a local product, never a price. */
  suggest?(query: string, limit?: number): PublicProduct[];
}

type Bundle = { meta: CatalogueMeta; rows: string[][] };
const F = ["gtin14", "name", "brand", "category", "subcategory", "pack_amount_hint", "pack_unit_hint", "total_amount_hint", "total_unit_hint"] as const;
const toProduct = (r: string[]): PublicProduct => ({ gtin14: r[0], name: r[1], brand: r[2], categoryHint: r[3], subcategoryHint: r[4], packAmountHint: r[5], packUnitHint: r[6], totalAmountHint: r[7], totalUnitHint: r[8] });

export class CatalogueError extends Error { constructor(public code: "not_gzip_or_json" | "wrong_schema" | "missing_attribution" | "bad_rows" | "unsorted" | "bad_field_layout", detail = "") { super(code + (detail ? ": " + detail : "")); } }

/** Parse and VALIDATE the shipped file (gzip or plain JSON). A damaged or foreign file is refused whole, never half-installed. */
export function parseCatalogue(bytes: Uint8Array): { bundle: Bundle; sha256: string } {
  let json: Uint8Array;
  try { json = bytes[0] === 0x1f && bytes[1] === 0x8b ? gunzipSync(bytes) : bytes; } catch { throw new CatalogueError("not_gzip_or_json", "gunzip failed"); }
  let b: Bundle;
  try { b = JSON.parse(new TextDecoder().decode(json)); } catch { throw new CatalogueError("not_gzip_or_json", "JSON parse failed"); }
  if (!b?.meta || b.meta.schema !== CATALOGUE_SCHEMA) throw new CatalogueError("wrong_schema", String(b?.meta?.schema));
  if (!b.meta.attribution || !b.meta.licence || !b.meta.source) throw new CatalogueError("missing_attribution");
  if (!Array.isArray(b.meta.fields) || F.some((f, i) => b.meta.fields[i] !== f)) throw new CatalogueError("bad_field_layout");
  if (!Array.isArray(b.rows) || !b.rows.length) throw new CatalogueError("bad_rows", "empty");
  let prev = "";
  for (const r of b.rows) {
    if (!Array.isArray(r) || r.length !== F.length || !/^\d{14}$/.test(r[0]) || typeof r[1] !== "string" || !r[1]) throw new CatalogueError("bad_rows", String(r?.[0]));
    if (r[0] <= prev) throw new CatalogueError("unsorted", r[0]);
    prev = r[0];
  }
  return { bundle: b, sha256: bytesToHex(sha256(json)) };
}

/** In-memory store: binary search over the sorted rows (used in tests and as a fallback where IndexedDB is unavailable). */
export class MemoryCatalogue implements CatalogueStore {
  private constructor(private b: Bundle, private i: CatalogueInfo) {}
  static from(bytes: Uint8Array, now = Date.now()): MemoryCatalogue {
    const { bundle, sha256: h } = parseCatalogue(bytes);
    return new MemoryCatalogue(bundle, { meta: bundle.meta, rows: bundle.rows.length, installedAt: now, contentSha256: h, bytes: bytes.length });
  }
  private inv?: Map<string, number[]>;
  private words = (t: string) => t.toLowerCase().normalize("NFC").split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  /** built on first use (one pass, about one hash lookup per word), then every query is an intersection of short lists */
  suggest(query: string, limit = 5): PublicProduct[] {
    if (!this.inv) { const inv = new Map<string, number[]>(); this.b.rows.forEach((r, i) => { for (const w of new Set(this.words(r[1] + " " + r[2]))) (inv.get(w) ?? inv.set(w, []).get(w)!).push(i); }); this.inv = inv; }
    const q = [...new Set(this.words(query))]; if (!q.length) return [];
    const lists = q.map((w) => this.inv!.get(w)); if (lists.some((l) => !l)) return [];
    const sorted = (lists as number[][]).sort((x, y) => x.length - y.length); let cand = sorted[0];
    for (const l of sorted.slice(1)) { const set = new Set(l); cand = cand.filter((i) => set.has(i)); if (!cand.length) break; }
    return cand.slice(0, Math.max(1, Math.min(limit, 20))).map((i) => toProduct(this.b.rows[i]));
  }
  async info() { return this.i; }
  async get(gtin14: string) {
    const rows = this.b.rows; let lo = 0, hi = rows.length;
    while (lo < hi) { const mid = (lo + hi) >>> 1; if (rows[mid][0] < gtin14) lo = mid + 1; else hi = mid; }
    return rows[lo]?.[0] === gtin14 ? toProduct(rows[lo]) : null;
  }
}

type Row = PublicProduct;
class CatDb extends Dexie {
  products!: Table<Row, string>; meta!: Table<{ key: string; value: unknown }, string>;
  constructor(name: string) { super(name); this.version(1).stores({ products: "gtin14", meta: "key" }); }
}

/** IndexedDB store in its OWN database ("tarazu-public-catalogue"): primary-key lookups, no whole-file parse at start-up, nothing shared with the ledger database. */
export class IdbCatalogue implements CatalogueStore {
  private db: CatDb;
  constructor(name = "tarazu-public-catalogue") { this.db = new CatDb(name); }
  async info(): Promise<CatalogueInfo | null> { const r = await this.db.meta.get("info"); return (r?.value as CatalogueInfo | undefined) ?? null; }
  async get(gtin14: string) { return (await this.db.products.get(gtin14)) ?? null; }
  async count() { return this.db.products.count(); }
  async close() { this.db.close(); }
  /** One transaction: either the whole catalogue and its info row are there, or the previous state is untouched. Installing the same content again is a no-op. */
  async install(bytes: Uint8Array, now = Date.now(), chunk = 2000): Promise<{ installed: boolean; rows: number; ms: number }> {
    const t0 = performance.now();
    const { bundle, sha256: h } = parseCatalogue(bytes);
    const cur = await this.info();
    if (cur && cur.contentSha256 === h && (await this.db.products.count()) === bundle.rows.length) return { installed: false, rows: bundle.rows.length, ms: performance.now() - t0 };
    const info: CatalogueInfo = { meta: bundle.meta, rows: bundle.rows.length, installedAt: now, contentSha256: h, bytes: bytes.length };
    await this.db.transaction("rw", this.db.products, this.db.meta, async () => {
      await this.db.products.clear();
      for (let i = 0; i < bundle.rows.length; i += chunk) await this.db.products.bulkPut(bundle.rows.slice(i, i + chunk).map(toProduct));
      await this.db.meta.put({ key: "info", value: info });
    });
    return { installed: true, rows: bundle.rows.length, ms: performance.now() - t0 };
  }
  /** True when the stored catalogue is complete (info row and every row present). A half-written or tampered store is reported, not trusted. */
  async verify(): Promise<{ ok: boolean; reason?: string }> {
    const i = await this.info();
    if (!i) return { ok: false, reason: "not_installed" };
    return (await this.db.products.count()) === i.rows ? { ok: true } : { ok: false, reason: "row_count_mismatch" };
  }
}

export const attributionOf = (i: CatalogueInfo) => ({ text: i.meta.attribution, source: i.meta.source, sourceUrl: i.meta.source_url, licence: i.meta.licence, licenceUrl: i.meta.licence_url });
