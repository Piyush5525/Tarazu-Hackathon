// ABC (revenue contribution), XYZ (demand stability), FSN (movement). All rules and thresholds are in config.ts and docs.
import type { A4Config } from "./config";
import type { FactTable, ProductSeries } from "./contract";
import { KIND_CODE } from "./contract";
import { aggregate, cfgOf, makePeriod, type Period, type PeriodSpec } from "./period";

// ---------- ABC ----------
export type AbcClass = "A" | "B" | "C";
export interface AbcItem { productId: string; value: number; cls: AbcClass | null; shareBps: number | null; cumulativeBeforeBps: number | null; provisional: boolean; flags: string[] }
/** Rank by value (ties: more units, then product id). A product is A if the cumulative share BEFORE it is below the A limit, so the product that
 *  crosses 80% is still A; B if that share is below the B limit; otherwise C. Exact integer comparison (BigInt), no rounding at the boundary. */
export function abcRank(rows: { productId: string; value: number; tie?: number; provisional?: boolean }[], cfg: Pick<A4Config, "abcA" | "abcB">): AbcItem[] {
  const sorted = [...rows].sort((a, b) => b.value - a.value || (b.tie ?? 0) - (a.tie ?? 0) || (a.productId < b.productId ? -1 : 1));
  const total = sorted.reduce((a, r) => a + Math.max(0, r.value), 0), T = BigInt(total);
  let cum = 0;
  return sorted.map((r) => {
    const flags: string[] = []; if (r.provisional) flags.push("PROVISIONAL_SHORT_HISTORY");
    if (total === 0) return { productId: r.productId, value: r.value, cls: null, shareBps: null, cumulativeBeforeBps: null, provisional: !!r.provisional, flags: [...flags, "NO_REVENUE_IN_PERIOD"] };
    const before = BigInt(cum), v = Math.max(0, r.value);
    const cls: AbcClass = before * 10000n < BigInt(cfg.abcA) * T ? "A" : before * 10000n < BigInt(cfg.abcB) * T ? "B" : "C";
    if (v === 0) flags.push("NO_SALES_IN_PERIOD");
    const out = { productId: r.productId, value: r.value, cls, shareBps: Number((BigInt(v) * 10000n) / T), cumulativeBeforeBps: Number((before * 10000n) / T), provisional: !!r.provisional, flags };
    cum += v; return out;
  });
}

// ---------- XYZ ----------
export type XyzClass = "X" | "Y" | "Z" | "unknown";
export interface XyzResult { cls: XyzClass; cvBps: number | null; basis: "daily" | "weekly" | null; observations: number; zeroShare: number | null; reasons: string[] }
export function xyz(ps: ProductSeries, t: FactTable, p: Period, cfg: A4Config): XyzResult {
  const g = aggregate(ps, t, p.a, p.b), n = g.eligibleDaily.length, reasons: string[] = [];
  const base = { observations: n, zeroShare: null as number | null };
  if (n < cfg.xyzMinDays) return { cls: "unknown", cvBps: null, basis: null, ...base, reasons: ["INSUFFICIENT_OBSERVATIONS"] };
  const zeros = g.eligibleDaily.filter((x) => x <= 0).length, zeroShare = zeros / n;
  const cv = (xs: number[]) => { const m = xs.reduce((a, b) => a + b, 0) / xs.length; if (m <= 0) return null; const sd = Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length); return Math.round((sd / m) * 10000); };
  let c: number | null, basis: "daily" | "weekly" = "daily";
  if (zeroShare > cfg.intermittentZeroShare) {
    // intermittent: daily CV is dominated by the zeros, so use whole weeks that were observed on at least 6 of 7 days
    const wk = new Map<number, { s: number; d: number }>();
    g.eligibleIdx.forEach((i, k) => { const w = Math.floor((i - p.a) / 7), e = wk.get(w) ?? { s: 0, d: 0 }; e.s += g.eligibleDaily[k]; e.d++; wk.set(w, e); });
    const full = [...wk.values()].filter((e) => e.d >= 6).map((e) => e.s);
    if (full.length < cfg.xyzMinWeeks) return { cls: "unknown", cvBps: null, basis: "weekly", ...base, zeroShare, reasons: ["INTERMITTENT_TOO_FEW_WEEKS"] };
    c = cv(full); basis = "weekly"; reasons.push("INTERMITTENT_WEEKLY_BASIS");
  } else c = cv(g.eligibleDaily);
  if (c === null) return { cls: "unknown", cvBps: null, basis, ...base, zeroShare, reasons: ["NO_DEMAND_TO_MEASURE"] };
  return { cls: c <= cfg.xyzX ? "X" : c <= cfg.xyzY ? "Y" : "Z", cvBps: c, basis, ...base, zeroShare, reasons };
}

/** ABC x XYZ -> a stocking policy code the recommendation engine and the screen can translate */
export type Segment = `${AbcClass}${"X" | "Y" | "Z" | "?"}`;
export const SEGMENT_POLICY: Record<Segment, string> = {
  AX: "AUTO_REPLENISH_TIGHT", AY: "REPLENISH_WITH_BUFFER", AZ: "WATCH_CLOSELY", BX: "AUTO_REPLENISH_LEAN", BY: "PERIODIC_REVIEW", BZ: "ORDER_TO_DEMAND",
  CX: "MINIMUM_STOCK", CY: "MINIMUM_STOCK_REVIEW", CZ: "REVIEW_RANGE", "A?": "COLLECT_MORE_DATA", "B?": "COLLECT_MORE_DATA", "C?": "COLLECT_MORE_DATA",
};
export const segmentOf = (a: AbcClass | null, x: XyzClass): Segment | null => (a === null ? null : (`${a}${x === "unknown" ? "?" : x}` as Segment));

// ---------- FSN ----------
export type FsnClass = "F" | "S" | "N" | "new" | "unknown";
export interface FsnResult { cls: FsnClass; reasons: string[]; velocityPerInStockDay: number | null; inStockDays: number; listedDays: number; inStockDaysSinceLastSale: number | null; peerRank: number | null; peers: number; peerGroup: string; turnoverUnits: number | null; avgStockUnits: number | null }
export function fsnAll(t: FactTable, p: Period, cfg: A4Config): Map<string, FsnResult> {
  const out = new Map<string, FsnResult>();
  type Row = { eligible: boolean; ps: ProductSeries; v: number | null; inStock: number; listed: number; since: number | null; cls: FsnClass; reasons: string[]; sold: number; avg: number | null };
  const rows: Row[] = [];
  for (const ps of t.products.values()) {
    const g = aggregate(ps, t, p.a, p.b), listed = g.days.total - g.days.notListed - g.days.missing;
    // in-stock days since the last sale, within the period and before it only as far as the period starts
    let since = 0, found = false;
    for (let i = p.b; i >= Math.max(0, p.a); i--) { const k = ps.kind[i]; if (k === KIND_CODE.sold) { found = true; break; } if (k === KIND_CODE.zero_sale || k === KIND_CODE.stockout) since += Number.isNaN(ps.inFrac[i]) ? 0 : ps.inFrac[i]; }
    let sum = 0, cnt = 0; for (let i = Math.max(0, p.a); i <= Math.min(p.b, t.dates.length - 1); i++) { if (!Number.isNaN(ps.open[i]) && !Number.isNaN(ps.close[i])) { sum += (ps.open[i] + ps.close[i]) / 2; cnt++; } }
    const avg = cnt ? sum / cnt : null, reasons: string[] = [];
    let cls: FsnClass; let v: number | null = g.inStockDays >= 1 ? g.netUnits / g.inStockDays : null;
    if (listed < cfg.fsnMinListedDays) { cls = "new"; reasons.push("NEW_PRODUCT_TOO_SHORT_HISTORY"); }
    else if (g.inStockDays < cfg.fsnMinInStockDays) { cls = "unknown"; reasons.push("INSUFFICIENT_AVAILABILITY"); }
    else if (!found && since >= cfg.fsnNonMovingInStockDays) { cls = "N"; reasons.push("NO_SALE_WHILE_IN_STOCK"); }
    else cls = "S";   // refined below against peers
    rows.push({ eligible: cls === "S", ps, v, inStock: g.inStockDays, listed, since: found || g.inStockDays ? since : null, cls, reasons, sold: g.netUnits, avg });
  }
  const pool = (r: Row) => rows.filter((o) => o !== r && o.eligible && o.ps.baseUnit === r.ps.baseUnit && o.v !== null);
  for (const r of rows) {
    let peers = "", rank: number | null = null, np = 0;
    if (r.eligible) {
      let same = pool(r).filter((o) => o.ps.category === r.ps.category); peers = `${r.ps.category}|${r.ps.baseUnit}`;
      if (same.length + 1 < cfg.fsnMinPeers) { same = pool(r); peers = `shop|${r.ps.baseUnit}`; }
      np = same.length + 1;
      if (np < cfg.fsnMinPeers) { r.cls = "unknown"; r.reasons.push("FEW_COMPARABLE_PRODUCTS"); }
      else { const below = same.filter((o) => o.v! < r.v!).length, eq = same.filter((o) => o.v! === r.v!).length; rank = (below + eq / 2) / same.length; if (rank >= cfg.fsnFastPercentile) { r.cls = "F"; r.reasons.push("TOP_OF_PEER_GROUP_BY_VELOCITY"); } else r.reasons.push("BELOW_FAST_THRESHOLD"); }
    }
    out.set(r.ps.productId, { cls: r.cls, reasons: r.reasons, velocityPerInStockDay: r.v === null ? null : Math.round(r.v * 1000) / 1000, inStockDays: Math.round(r.inStock * 100) / 100, listedDays: r.listed, inStockDaysSinceLastSale: r.since === null ? null : Math.round(r.since * 100) / 100, peerRank: rank === null ? null : Math.round(rank * 1000) / 1000, peers: np, peerGroup: peers, turnoverUnits: r.avg && r.avg > 0 ? Math.round((r.sold / r.avg) * 1000) / 1000 : null, avgStockUnits: r.avg === null ? null : Math.round(r.avg * 100) / 100 });
  }
  return out;
}
export { makePeriod, cfgOf };
export type { PeriodSpec };
