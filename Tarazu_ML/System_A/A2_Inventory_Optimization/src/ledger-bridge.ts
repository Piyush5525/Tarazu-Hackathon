// Read-only bridge from the append-only ledger projection to A2 inputs. Writes nothing, appends no event.
// The ledger knows sales, stock-in cost, price snapshots and the current stock figure. It does NOT know batches,
// expiry, suppliers' lead times, packs or purchase orders: those are supplied by the caller (see the integration guide).
import { dateKey } from "./calendar";
import { mulDiv } from "../../../../shared/core/ledger/money";
import type { Projection } from "../../../../shared/core/ledger/project";
import { entityStock } from "../../../../shared/core/ledger/types";
import type { DayRecord, ProductInput, SupplierTerms } from "./types";

export interface LedgerOptions {
  /** shop timezone offset in minutes (India = 330). Omit to use the device zone. */
  tzOffsetMin?: number;
  supplier?: SupplierTerms;
  category?: string | null;
  mlUnitBase?: number;
  /** owner devices only: cost per pack is derived from the product's costPaise */
  includeCost?: boolean;
}

/** Day records for one product, from its first ledger activity to `asOfMs`. Days with no event of ANY kind in the whole shop are left out (unknown, not zero). */
export function historyFromLedger(book: Projection, productId: string, asOfMs: number, o: LedgerOptions = {}): { history: DayRecord[]; stock: number | null; disputed: boolean } {
  const key = (t: number) => dateKey(t, o.tzOffsetMin);
  const today = key(asOfMs);
  const shopDays = new Set<string>();
  const sold = new Map<string, number>(), endLevel = new Map<string, number>(), price = new Map<string, number>();
  let first: string | null = null;
  const stockEnt = entityStock(productId);
  for (const e of book.events) {
    const st = book.status.get(e.id);
    if (st !== "applied" && st !== "info") continue;
    const d = key(e.at); if (d >= today) continue;
    shopDays.add(d);
    const x = e.data;
    const touches = (x.k === "SALE" && x.lines.some((l) => l.productId === productId)) || ((x.k === "STOCK_IN" || x.k === "STOCK_ADJUST" || x.k === "STOCK_COUNT") && x.productId === productId) || (x.k === "PRODUCT_SAVED" && x.productId === productId);
    if (touches && (first === null || d < first)) first = d;
    if (x.k === "SALE" && st === "applied") for (const l of x.lines) if (l.productId === productId) {
      sold.set(d, (sold.get(d) ?? 0) + l.qtyBase);
      if (l.rateBase > 0) price.set(d, mulDiv(l.ratePaise, 1000, l.rateBase)); // paise per 1000 base units: integer, scale-free for ratios
    }
    const eff = (book.effects.get(e.id) ?? []).find((f) => f.entity === stockEnt);
    if (eff && st === "applied") endLevel.set(d, eff.after); // events are in causal order: the last one of the day is the closing stock
  }
  const history: DayRecord[] = [];
  if (first !== null) {
    // a day that closes at zero (or below) stock is a stockout, even if nothing touched the product that day
    let level: number | null = null;
    for (const d of [...shopDays].sort()) {
      if (endLevel.has(d)) level = endLevel.get(d)!;
      if (d >= first) history.push({ date: d, units: sold.get(d) ?? 0, stockout: level !== null && level <= 0, pricePaise: price.get(d) ?? null });
    }
  }
  const s = book.stock.get(productId);
  return { history, stock: s ? s.value : null, disputed: !!s?.disputed };
}

export function productInputFromLedger(book: Projection, productId: string, asOfMs: number, o: LedgerOptions = {}): ProductInput | null {
  const p = book.products.get(productId); if (!p) return null;
  const { history, stock, disputed } = historyFromLedger(book, productId, asOfMs, o);
  const supplier: SupplierTerms = { ...(o.supplier ?? {}) };
  if (o.includeCost && p.costPaise !== undefined && supplier.packCostPaise === undefined && supplier.packSizeBase) supplier.packCostPaise = mulDiv(supplier.packSizeBase, p.costPaise, p.rateBase);
  if (!o.includeCost) delete supplier.packCostPaise;
  return {
    productId, name: p.name, baseUnit: p.baseUnit, unitLabel: p.unitLabel, category: o.category, mlUnitBase: o.mlUnitBase,
    history, onHandBase: stock ?? p.openingBase ?? 0, stockDisputed: disputed, batches: [], supplier, lowStockBase: p.lowStockBase,
  };
}
