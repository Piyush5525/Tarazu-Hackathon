// Ledger projection -> analytics fact table. Read-only: it never writes an event and never changes the projection.
// Time-aligned: stock level, in-stock share and day buckets come from replaying the ordered events, not from today's snapshot.
// Not fabricated: write-offs, expiry losses and confirmed incoming are NOT in the ledger today, so they are missing unless the caller
// passes them in; refunds and historical cost are missing unless the ledger holds them (see docs).
import { mulDiv } from "../../../../shared/core/ledger/money";
import { deltasOf, type Projection } from "../../../../shared/core/ledger/project";
import { entityStock, type Ev, type ProductData } from "../../../../shared/core/ledger/types";
import { addDays, diffDays, toUtc } from "../../A2_Inventory_Optimization/src/calendar";
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";
import { DEFAULT_A4, type A4Config } from "./config";
import { ANALYTICS_SCHEMA, KIND_CODE, type DailyFactRow, type FactTable, type ProductSeries } from "./contract";
import { DAY_KINDS } from "./contract";

const DAY = 86_400_000;
export interface BatchLossIn { productId: string; date: DateKey; kind: "expired" | "written_off" | "damaged"; qty: number }
export interface IncomingIn { productId: string; date: DateKey; qty: number; confirmed: boolean }
export interface FactOptions {
  shopId: string; from: DateKey; to: DateKey; viewer?: "owner" | "helper";
  config?: Partial<A4Config>; closedDates?: DateKey[];
  /** the ledger has no categories; the app's catalogue supplies them */
  categoryOf?: (p: ProductData) => string | undefined;
  batchLosses?: BatchLossIn[]; incoming?: IncomingIn[];
  /** build series only for these products (an incremental update after one sale). Shop-wide cash and day figures still cover every event. */
  only?: ReadonlySet<string>;
  /** time of 'now' (ms). If it falls inside the last day, that day is partial */
  nowTs?: number;
}

export const localDay = (ts: number, tz: number) => Math.floor((ts + tz * 60_000) / DAY);
export const dateOfLocalDay = (n: number): DateKey => new Date(n * DAY).toISOString().slice(0, 10);

function newSeries(p: ProductData, n: number, category: string): ProductSeries {
  const nan = () => new Float64Array(n).fill(NaN), zero = () => new Float64Array(n);
  return { productId: p.productId, category, name: p.name, baseUnit: p.baseUnit, listedFrom: n, kind: new Uint8Array(n).fill(KIND_CODE.missing),
    gross: zero(), returned: zero(), purchased: zero(), grossRev: zero(), discount: zero(), cogs: nan(), costedRev: zero(), costedUnits: zero(), open: nan(), close: nan(), inFrac: nan(),
    writeOff: nan(), damaged: zero(), expiryLoss: nan(), incoming: nan(), otherAdj: zero(), lastSoldIdx: -1, flags: [] };
}

export function buildFacts(book: Projection, o: FactOptions): FactTable {
  const cfg: A4Config = { ...DEFAULT_A4, ...o.config }, tz = cfg.tzOffsetMin, viewer = o.viewer ?? "owner", owner = viewer === "owner";
  const n = diffDays(o.to, o.from) + 1;
  const warnings: string[] = [];
  if (!(n >= 1 && n <= 4000)) throw new Error("range must be 1 to 4000 days");
  const dates: DateKey[] = Array.from({ length: n }, (_, i) => addDays(o.from, i));
  const day0 = Math.floor(toUtc(o.from) / DAY);
  const partialLast = o.nowTs !== undefined && localDay(o.nowTs, tz) - day0 === n - 1;
  const endTl = partialLast ? o.nowTs! + tz * 60_000 : (day0 + n) * DAY;
  const idxOfTl = (tl: number) => Math.floor(tl / DAY) - day0;

  const shopDay = new Uint8Array(n), closed = new Uint8Array(n);
  for (const d of o.closedDates ?? []) { const i = diffDays(d, o.from); if (i >= 0 && i < n) closed[i] = 1; }
  const cash = { salesPaidPaise: new Float64Array(n), creditExtendedPaise: new Float64Array(n), collectionsPaise: new Float64Array(n) };
  const series = new Map<string, ProductSeries>();
  type St = { created: number; level: number; lastTl: number; inMs: Float64Array; poolUnits: number; poolValue: number; disputed: boolean };
  const st = new Map<string, St>();
  let firstEventIdx = Infinity, voided = 0;
  const catOf = (p: ProductData) => o.categoryOf?.(p) ?? "Uncategorised";

  /** remove `q` units from stock that held `before`; returns the costed units and their value that went with it */
  const shrinkPool = (s: St, q: number, before: number): { units: number; value: number } => {
    if (s.poolUnits <= 0 || before <= 0 || q <= 0) return { units: 0, value: 0 };
    const units = Math.min(s.poolUnits, mulDiv(Math.min(q, before), s.poolUnits, before)), value = units === s.poolUnits ? s.poolValue : mulDiv(units, s.poolValue, s.poolUnits);
    s.poolUnits -= units; s.poolValue -= value; return { units, value };
  };
  const accrue = (ps: ProductSeries, s: St, tl: number) => {
    while (s.lastTl < tl) {
      const d = Math.floor(s.lastTl / DAY), segEnd = Math.min(tl, (d + 1) * DAY), i = d - day0;
      if (i >= 0 && i < n) { if (Number.isNaN(ps.open[i])) ps.open[i] = s.level; if (s.level > 0) s.inMs[i] += segEnd - s.lastTl; ps.close[i] = s.level; }
      s.lastTl = segEnd;
    }
  };
  const ensure = (productId: string, tl: number): { ps: ProductSeries; s: St } | null => {
    let ps = series.get(productId);
    if (!ps) {
      if (o.only && !o.only.has(productId)) return null;
      const p = book.products.get(productId); if (!p) return null;
      ps = newSeries(p, n, catOf(p)); series.set(productId, ps);
      st.set(productId, { created: tl, level: 0, lastTl: tl, inMs: new Float64Array(n), poolUnits: 0, poolValue: 0, disputed: !!book.stock.get(productId)?.disputed });
    }
    return { ps, s: st.get(productId)! };
  };

  for (const ev of book.events) {
    const x = ev.data, own = ev.at + tz * 60_000;
    if (!Number.isFinite(own)) continue;
    const od = idxOfTl(own);                              // the day it happened (the event's own time): used for every sales, purchase and cash figure
    if (od >= n) continue;                                // later than the range
    // each product's stock clock is monotone (events are replayed in causal order); products do not constrain one another
    const reversedOriginal = book.reversedBy.has(ev.id);
    const sd = (e: { s: St }) => idxOfTl(e.s.lastTl);   // the day on this product's own stock clock
    const touch = (pid: string) => { const e = ensure(pid, own); if (e) { accrue(e.ps, e.s, own); const d = sd(e); if (d >= 0 && d < n && Number.isNaN(e.ps.open[d])) e.ps.open[d] = e.s.level; } return e; };
    const setClose = (e: { ps: ProductSeries; s: St }) => { const d = sd(e); if (d >= 0 && d < n) e.ps.close[d] = e.s.level; };
    const markActive = () => { if (od >= 0) shopDay[od] = 1; };
    if (x.k !== "PRODUCT_SAVED" && x.k !== "CUSTOMER_SAVED" && x.k !== "RESOLUTION" && x.k !== "BALANCE_SET" && x.k !== "REVERSAL") { firstEventIdx = Math.min(firstEventIdx, od); markActive(); }
    else if (x.k === "PRODUCT_SAVED") firstEventIdx = Math.min(firstEventIdx, od);

    if (x.k === "PRODUCT_SAVED") {
      const e = ensure(x.productId, own); if (!e) continue;            // a new product exists from the moment it was saved, even if the event arrives late
      if (e.ps.listedFrom > od) e.ps.listedFrom = Math.max(0, od);
      accrue(e.ps, e.s, own);
      for (const d of deltasOf(ev)) e.s.level += d.d;
      { const d = sd(e); if (d >= 0 && d < n && Number.isNaN(e.ps.open[d])) e.ps.open[d] = e.s.level; }   // the opening quantity is in place from the day the product is created
      setClose(e);
    } else if (x.k === "SALE") {
      const sumLines = x.lines.reduce((a, l) => a + l.linePaise, 0), disc = Math.max(0, sumLines - x.totalPaise);
      let left = disc;
      x.lines.forEach((l, li) => {
        const e = touch(l.productId); if (!e) return;
        const before = e.s.level;
        e.s.level -= l.qtyBase; setClose(e);
        if (reversedOriginal) return;                       // a voided sale is not a sale (and takes nothing from the costed pool)
        if (od < 0 || od >= n) { shrinkPool(e.s, l.qtyBase, before); return; }
        const share = li === x.lines.length - 1 ? left : sumLines ? mulDiv(disc, l.linePaise, sumLines) : 0; left -= share;
        e.ps.gross[od] += l.qtyBase; e.ps.grossRev[od] += l.linePaise; e.ps.discount[od] += share; e.ps.lastSoldIdx = Math.max(e.ps.lastSoldIdx, od);
        if (owner) {
          const c = shrinkPool(e.s, l.qtyBase, before);   // costed units this sale took, in proportion to how much of the stock has a recorded cost
          if (c.units > 0) { e.ps.cogs[od] = (Number.isNaN(e.ps.cogs[od]) ? 0 : e.ps.cogs[od]) + c.value; e.ps.costedUnits[od] += c.units; e.ps.costedRev[od] += mulDiv(c.units, l.linePaise, l.qtyBase); }
        }
      });
      if (reversedOriginal) { voided++; continue; }
      if (od >= 0 && od < n) { cash.salesPaidPaise[od] += x.paidPaise; cash.creditExtendedPaise[od] += x.totalPaise - x.paidPaise; }
    } else if (x.k === "STOCK_IN") {
      const e = touch(x.productId); if (!e) continue;
      e.s.level += x.qtyBase; setClose(e);
      if (!reversedOriginal) {
        if (od >= 0 && od < n) e.ps.purchased[od] += x.qtyBase;
        if (owner && x.costPaise !== undefined && x.costPaise >= 0) { e.s.poolUnits += x.qtyBase; e.s.poolValue += x.costPaise; }
      }
    } else if (x.k === "STOCK_ADJUST") {
      const e = touch(x.productId); if (!e) continue;
      if (x.deltaBase < 0 && !reversedOriginal) shrinkPool(e.s, -x.deltaBase, e.s.level);
      e.s.level += x.deltaBase; setClose(e);
      if (!reversedOriginal && od >= 0 && od < n) {
        if (x.why === "return" && x.deltaBase > 0) e.ps.returned[od] += x.deltaBase;
        else if (x.why === "damaged" && x.deltaBase < 0) e.ps.damaged[od] += -x.deltaBase;
        else if ((x.why === "write_off" || x.why === "expired") && x.deltaBase < 0) { const col = x.why === "expired" ? e.ps.expiryLoss : e.ps.writeOff; col[od] = (Number.isNaN(col[od]) ? 0 : col[od]) + -x.deltaBase; }
        else { e.ps.otherAdj[od] += x.deltaBase; if (!e.ps.flags.includes("unclassified_adjustment")) e.ps.flags.push("unclassified_adjustment"); }
      }
    } else if (x.k === "STOCK_COUNT") {
      const e = touch(x.productId); if (!e) continue;
      if (e.s.disputed) { if (!e.ps.flags.includes("stock_disputed")) e.ps.flags.push("stock_disputed"); continue; }
      if (od >= 0 && od < n) e.ps.otherAdj[od] += x.countedBase - e.s.level;
      if (x.countedBase < e.s.level) shrinkPool(e.s, e.s.level - x.countedBase, e.s.level);
      e.s.level = x.countedBase; setClose(e);
    } else if (x.k === "REVERSAL") {
      const t = book.byId.get(x.targetId);
      if (t && book.reversedBy.get(t.id) === ev.id) for (const d of deltasOf(t)) { const pid = d.entity.startsWith("stock:") ? d.entity.slice(6) : null; if (!pid) continue; const e = touch(pid); if (!e) continue; e.s.level -= d.d; setClose(e); }
    } else if (x.k === "PAYMENT") { if (!reversedOriginal && od >= 0) { cash.collectionsPaise[od] += x.amountPaise; } }
    else if (x.k === "CREDIT_GIVEN") { if (!reversedOriginal && od >= 0) cash.creditExtendedPaise[od] += x.amountPaise; }
  }

  // finish every product to the end of the range, then fill the day kinds
  const first = Number.isFinite(firstEventIdx) ? firstEventIdx : n;
  for (const [pid, ps] of series) {
    const s = st.get(pid)!;
    accrue(ps, s, endTl);
    for (let i = 0; i < n; i++) {
      const dayStart = (day0 + i) * DAY, from0 = Math.max(dayStart, s.created), to0 = partialLast && i === n - 1 ? endTl : dayStart + DAY;
      const denom = Math.max(1, to0 - from0);                     // a product is measured only from the moment it existed
      if (i < ps.listedFrom || i < first) { ps.inFrac[i] = NaN; } else ps.inFrac[i] = Math.min(1, s.inMs[i] / denom);
      if (Number.isNaN(ps.open[i]) && i >= ps.listedFrom && i >= first) { ps.open[i] = i > 0 ? ps.close[i - 1] : 0; if (Number.isNaN(ps.open[i])) ps.open[i] = 0; ps.close[i] = ps.open[i]; if (ps.open[i] > 0) ps.inFrac[i] = 1; else ps.inFrac[i] = 0; }
      if (i < first) ps.kind[i] = KIND_CODE.missing;                 // before the shop's first record: unknown, for every product
      else if (i < ps.listedFrom) ps.kind[i] = KIND_CODE.not_listed;
      else if (closed[i]) ps.kind[i] = KIND_CODE.closed;
      else if (!shopDay[i] && cfg.noActivityIsClosed) ps.kind[i] = KIND_CODE.no_shop_activity;
      else if (ps.gross[i] > 0) ps.kind[i] = KIND_CODE.sold;
      else ps.kind[i] = ps.inFrac[i] < cfg.genuineZeroMinInStock ? KIND_CODE.stockout : KIND_CODE.zero_sale;
      if (i < ps.listedFrom || i < first) { ps.gross[i] = ps.returned[i] = ps.purchased[i] = ps.grossRev[i] = ps.discount[i] = 0; }
    }
    const fromLedger = book.stock.get(pid)?.value;
    if (fromLedger !== undefined && !book.stock.get(pid)!.disputed && !partialLast && s.level !== fromLedger && !ps.flags.includes("stock_disputed")) ps.flags.push("stock_differs_from_ledger");
  }
  for (const l of o.batchLosses ?? []) {
    const ps = series.get(l.productId), i = diffDays(l.date, o.from); if (!ps || i < 0 || i >= n || !(l.qty >= 0)) continue;
    const col = l.kind === "expired" ? ps.expiryLoss : l.kind === "damaged" ? ps.damaged : ps.writeOff;
    col[i] = (Number.isNaN(col[i]) ? 0 : col[i]) + l.qty;
  }
  for (const l of o.incoming ?? []) { if (!l.confirmed) continue; const ps = series.get(l.productId), i = diffDays(l.date, o.from); if (!ps || i < 0 || i >= n || !(l.qty >= 0)) continue; ps.incoming[i] = (Number.isNaN(ps.incoming[i]) ? 0 : ps.incoming[i]) + l.qty; }
  if (!Number.isFinite(firstEventIdx)) warnings.push("The ledger has no events yet.");
  else if (firstEventIdx > 0) warnings.push(`Records start ${firstEventIdx} day(s) into the range; earlier days are missing, not zero.`);
  if (partialLast) warnings.push("The last day is not finished.");
  return { schema: ANALYTICS_SCHEMA, shopId: o.shopId, dates, shopDay, closed, firstEventIdx: first, products: series, cash, voidedSales: voided, partialLastDay: partialLast, viewer, warnings };
}

/** the exported, versioned row form (money fields the ledger lacks are null) */
export function rowsOf(t: FactTable, productId?: string): DailyFactRow[] {
  const out: DailyFactRow[] = [], nn = (v: number) => (Number.isNaN(v) ? null : v);
  for (const ps of t.products.values()) {
    if (productId && ps.productId !== productId) continue;
    for (let i = 0; i < t.dates.length; i++) {
      const k = DAY_KINDS[ps.kind[i]], isNum = (v: number) => !Number.isNaN(v);
      const net = ps.gross[i] - ps.returned[i];
      out.push({ schema: ANALYTICS_SCHEMA, shopId: t.shopId, productId: ps.productId, variantId: ps.variantId, category: ps.category, date: t.dates[i], kind: k,
        grossUnits: ps.gross[i], returnedUnits: ps.returned[i], netUnits: net, purchasedUnits: ps.purchased[i],
        grossRevenuePaise: ps.grossRev[i], discountPaise: k === "missing" || k === "not_listed" ? null : ps.discount[i], refundPaise: null, netRevenuePaise: ps.grossRev[i] - ps.discount[i],
        cogsPaise: t.viewer === "owner" ? nn(ps.cogs[i]) : null, openingStock: nn(ps.open[i]), closingStock: nn(ps.close[i]), inStockFraction: nn(ps.inFrac[i]),
        stockoutMinutes: isNum(ps.inFrac[i]) ? Math.round((1 - ps.inFrac[i]) * 1440) : null,
        writeOffUnits: nn(ps.writeOff[i]), damagedUnits: ps.damaged[i], expiryLossUnits: nn(ps.expiryLoss[i]), incomingConfirmedUnits: nn(ps.incoming[i]), flags: ps.flags });
    }
  }
  return out;
}
void entityStock; void ({} as Ev);
