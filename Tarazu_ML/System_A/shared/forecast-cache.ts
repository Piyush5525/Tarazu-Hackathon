// Explicitly owned, content-addressed memo for forecast work. Pure TypeScript, no clock, no storage, no network.
// A key is a hash of everything the result depends on (the cleaned sales series, the date, horizon, category, settings,
// model version), so a new sale, a return, a stock correction that changes the series, a date rollover or a settings change
// produces a new key by construction and no stale value can be read. Eviction is least-recently-used.
// Nothing in here is owner-only: a forecast is a function of unit sales only (no cost, no price paid to suppliers).

/** FNV-1a over a string, 32-bit, returned as base-36. Same family as shared/core/ledger/money.ts shortHash. */
export function hash32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(36);
}

export interface CacheStats { hits: number; misses: number; evictions: number; size: number }

export class ForecastCache {
  private m = new Map<string, unknown>();
  hits = 0; misses = 0; evictions = 0;
  constructor(readonly maxEntries = 20000) {}
  /** returns the cached value or computes, stores and returns it. `compute` must be pure. */
  memo<T>(key: string, compute: () => T): T {
    if (this.m.has(key)) { const v = this.m.get(key) as T; this.m.delete(key); this.m.set(key, v); this.hits++; return v; }   // refresh recency
    this.misses++;
    const v = compute();
    this.m.set(key, v);
    if (this.m.size > this.maxEntries) { this.m.delete(this.m.keys().next().value as string); this.evictions++; }
    return v;
  }
  has(key: string) { return this.m.has(key); }
  clear() { this.m.clear(); }
  /** drop every entry whose key starts with the prefix (for example one product's series fingerprint) */
  invalidatePrefix(prefix: string): number { let n = 0; for (const k of [...this.m.keys()]) if (k.startsWith(prefix)) { this.m.delete(k); n++; } return n; }
  stats(): CacheStats { return { hits: this.hits, misses: this.misses, evictions: this.evictions, size: this.m.size }; }
  resetStats() { this.hits = 0; this.misses = 0; this.evictions = 0; }
}

export interface Fingerprintable { dates: string[]; status: string[]; demand: number[]; price: (number | null)[] }
const fpMemo = new WeakMap<object, string>();
/** content hash of a cleaned series; memoised on the object so the same object is hashed once */
export function fingerprintSeries(c: Fingerprintable): string {
  const hit = fpMemo.get(c); if (hit) return hit;
  let s = (c.dates[0] ?? "") + "|" + c.dates.length + "|";
  for (let i = 0; i < c.demand.length; i++) s += c.status[i][0] + c.demand[i] + (c.price[i] === null ? "" : "@" + c.price[i]) + ",";
  const fp = hash32(s) + c.dates.length.toString(36);
  fpMemo.set(c, fp); return fp;
}
