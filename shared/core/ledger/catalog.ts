// Suppliers, purchases, categories, variants and unit conversions, derived from the SAME event set as everything else (no second source of truth).
// Stock effects of a purchase are not computed here: project() adds them to stock like any other movement (deltasOf). This module only
// builds the lists and history around them. Integer paise only.
import { mulDiv } from "./money";
import type { Projection } from "./project";
import type { Ev, PurchaseLine } from "./types";

export type SupplierRow = { supplierId: string; name: string; phone?: string; note?: string; purchases: number; boughtPaise: number | null; paidPaise: number | null; owedPaise: number | null; lastPurchaseAt: number | null };
export type PurchaseRow = { id: string; at: number; supplierId: string; supplierName: string; by: string; invoiceRef?: string; lines: (PurchaseLine & { name: string })[]; totalPaise: number | null; paidPaise: number | null; reversed: boolean };
export type SupplierTxn = { id: string; at: number; kind: "PURCHASE" | "SUPPLIER_PAYMENT"; amountPaise: number | null; paidPaise?: number | null; by: string; reversed: boolean };
export type CategoryRow = { categoryId: string; name: string; parentId?: string; productIds: string[] };
export type VariantGroup = { parentId: string; parentName: string; variants: { productId: string; label: string; name: string }[] };
export type Conversion = { productId: string; unit: string; baseQty: number };
export type Catalog = {
  suppliers: SupplierRow[]; purchases: PurchaseRow[]; categories: CategoryRow[]; variants: VariantGroup[]; conversions: Conversion[];
  supplierHistory: Record<string, SupplierTxn[]>;
};

/** `withMoney` = the caller may see purchase costs and supplier balances (owner, or a helper with "view_costs"). Otherwise those figures are null. */
export function buildCatalog(book: Projection, withMoney: boolean): Catalog {
  const sup = new Map<string, SupplierRow>(), cats = new Map<string, CategoryRow>(), conv = new Map<string, Conversion>();
  const purchases: PurchaseRow[] = [], hist: Record<string, SupplierTxn[]> = {};
  const m = (n: number) => (withMoney ? n : null);
  for (const e of book.events) {
    const x = e.data;
    if (x.k === "SUPPLIER_SAVED") {
      const prev = sup.get(x.supplierId);
      sup.set(x.supplierId, { supplierId: x.supplierId, name: x.name, phone: x.phone, note: x.note, purchases: prev?.purchases ?? 0, boughtPaise: prev?.boughtPaise ?? 0, paidPaise: prev?.paidPaise ?? 0, owedPaise: null, lastPurchaseAt: prev?.lastPurchaseAt ?? null });
    } else if (x.k === "CATEGORY_SAVED") cats.set(x.categoryId, { categoryId: x.categoryId, name: x.name, parentId: x.parentId, productIds: [] });
    else if (x.k === "UNIT_CONVERSION") conv.set(x.productId + "|" + x.unit, { productId: x.productId, unit: x.unit, baseQty: x.baseQty });
  }
  const row = (id: string) => sup.get(id) ?? sup.set(id, { supplierId: id, name: "?", purchases: 0, boughtPaise: 0, paidPaise: 0, owedPaise: null, lastPurchaseAt: null }).get(id)!;
  for (const e of book.events) {
    const x = e.data, reversed = book.reversedBy.has(e.id);
    if (x.k === "PURCHASE") {
      const s = row(x.supplierId);
      const total = x.totalPaise ?? (x.lines.every((l) => l.lineCostPaise !== undefined) ? x.lines.reduce((a, l) => a + (l.lineCostPaise ?? 0), 0) : undefined);
      purchases.push({ id: e.id, at: e.at, supplierId: x.supplierId, supplierName: s.name, by: e.actorName, invoiceRef: x.invoiceRef, reversed,
        lines: x.lines.map((l) => ({ ...l, lineCostPaise: withMoney ? l.lineCostPaise : undefined, name: book.products.get(l.productId)?.name ?? "?" })), totalPaise: withMoney ? total ?? null : null, paidPaise: withMoney ? x.paidPaise ?? null : null });
      (hist[x.supplierId] ??= []).push({ id: e.id, at: e.at, kind: "PURCHASE", amountPaise: withMoney ? total ?? null : null, paidPaise: withMoney ? x.paidPaise ?? null : null, by: e.actorName, reversed });
      if (!reversed) { s.purchases++; s.boughtPaise = (s.boughtPaise ?? 0) + (total ?? 0); s.paidPaise = (s.paidPaise ?? 0) + (x.paidPaise ?? 0); s.lastPurchaseAt = Math.max(s.lastPurchaseAt ?? 0, e.at); }
    } else if (x.k === "SUPPLIER_PAYMENT") {
      const s = row(x.supplierId);
      (hist[x.supplierId] ??= []).push({ id: e.id, at: e.at, kind: "SUPPLIER_PAYMENT", amountPaise: m(x.amountPaise), by: e.actorName, reversed });
      if (!reversed) s.paidPaise = (s.paidPaise ?? 0) + x.amountPaise;
    }
  }
  for (const s of sup.values()) { s.owedPaise = withMoney ? (s.boughtPaise ?? 0) - (s.paidPaise ?? 0) : null; if (!withMoney) { s.boughtPaise = null; s.paidPaise = null; } }
  for (const p of book.products.values()) if (p.categoryId) cats.get(p.categoryId)?.productIds.push(p.productId);
  const vg = new Map<string, VariantGroup>();
  for (const p of book.products.values()) if (p.variantOf) { const g = vg.get(p.variantOf) ?? vg.set(p.variantOf, { parentId: p.variantOf, parentName: book.products.get(p.variantOf)?.name ?? "?", variants: [] }).get(p.variantOf)!; g.variants.push({ productId: p.productId, label: p.variantLabel ?? p.name, name: p.name }); }
  const byId = <T,>(k: (t: T) => string) => (a: T, b: T) => (k(a) < k(b) ? -1 : 1);
  return {
    suppliers: [...sup.values()].sort(byId((s) => s.supplierId)), purchases: purchases.sort((a, b) => b.at - a.at || (a.id < b.id ? -1 : 1)),
    categories: [...cats.values()].map((c) => ({ ...c, productIds: c.productIds.sort() })).sort(byId((c) => c.categoryId)),
    variants: [...vg.values()].map((g) => ({ ...g, variants: g.variants.sort(byId((v) => v.productId)) })).sort(byId((g) => g.parentId)),
    conversions: [...conv.values()].sort(byId((c) => c.productId + c.unit)), supplierHistory: hist,
  };
}

/** Convert "n units" to base units using the owner's explicit conversion; null if no conversion is defined (never guessed). */
export function toBase(c: Catalog, productId: string, unit: string, n: number): number | null {
  const k = c.conversions.find((x) => x.productId === productId && x.unit === unit);
  return k ? n * k.baseQty : null;
}
/** Cost of qty at a per-rateBase cost price. */
export const lineCost = (qtyBase: number, costPaise: number, rateBase: number) => mulDiv(qtyBase, costPaise, rateBase);
export type { Ev };
