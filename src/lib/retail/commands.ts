// Pure builders that turn validated user input into events. Prices come from the product master (snapshotted), arithmetic from money.ts.
// Nothing here is called with a number invented by a language model: Tara supplies text, people confirm, these functions compute.
import { lineTotal } from "./money";
import type { Projection } from "./project";
import type { EventData, SaleLine } from "./types";

export type LineIn = { productId: string; qtyBase: number };
export type SaleIn = { customerId?: string; lines: LineIn[]; paid: "full" | "none" | number };

export type Problem = "no_lines" | "bad_qty" | "unknown_product" | "unknown_customer" | "credit_needs_customer" | "paid_too_much" | "bad_amount";

export function priceLines(book: Projection, lines: LineIn[]): { lines: SaleLine[]; totalPaise: number } | Problem {
  if (!lines.length) return "no_lines";
  const out: SaleLine[] = [];
  for (const l of lines) {
    const p = book.products.get(l.productId);
    if (!p) return "unknown_product";
    if (!Number.isInteger(l.qtyBase) || l.qtyBase <= 0) return "bad_qty";
    out.push({ productId: l.productId, qtyBase: l.qtyBase, ratePaise: p.ratePaise, rateBase: p.rateBase, linePaise: lineTotal(l.qtyBase, p.ratePaise, p.rateBase) });
  }
  // merge repeated products into one line so the read-back is short
  const merged = new Map<string, SaleLine>();
  for (const l of out) { const m = merged.get(l.productId); if (m) { m.qtyBase += l.qtyBase; m.linePaise = lineTotal(m.qtyBase, m.ratePaise, m.rateBase); } else merged.set(l.productId, { ...l }); }
  const ls = [...merged.values()];
  return { lines: ls, totalPaise: ls.reduce((a, l) => a + l.linePaise, 0) };
}

export function buildSale(book: Projection, i: SaleIn): { data: Extract<EventData, { k: "SALE" }>; creditPaise: number } | Problem {
  const priced = priceLines(book, i.lines);
  if (typeof priced === "string") return priced;
  if (i.customerId && !book.customers.has(i.customerId)) return "unknown_customer";
  const paid = i.paid === "full" ? priced.totalPaise : i.paid === "none" ? 0 : i.paid;
  if (!Number.isInteger(paid) || paid < 0) return "bad_amount";
  if (paid > priced.totalPaise) return "paid_too_much";
  if (paid < priced.totalPaise && !i.customerId) return "credit_needs_customer";
  return { data: { k: "SALE", customerId: i.customerId, lines: priced.lines, totalPaise: priced.totalPaise, paidPaise: paid }, creditPaise: priced.totalPaise - paid };
}

export function buildMoney(book: Projection, kind: "PAYMENT" | "CREDIT_GIVEN", customerId: string, amountPaise: number, note?: string): EventData | Problem {
  if (!book.customers.has(customerId)) return "unknown_customer";
  if (!Number.isInteger(amountPaise) || amountPaise <= 0) return "bad_amount";
  return kind === "PAYMENT" ? { k: "PAYMENT", customerId, amountPaise, ref: note } : { k: "CREDIT_GIVEN", customerId, amountPaise, note };
}

export function buildStockIn(book: Projection, productId: string, qtyBase: number, costPaise?: number): EventData | Problem {
  if (!book.products.has(productId)) return "unknown_product";
  if (!Number.isInteger(qtyBase) || qtyBase <= 0) return "bad_qty";
  return { k: "STOCK_IN", productId, qtyBase, costPaise };
}

/** What the customer's book will look like after this entry: the preview shown before any signature. */
export function dueAfter(book: Projection, customerId: string | undefined, deltaPaise: number) {
  if (!customerId) return null;
  const before = book.due.get(customerId)?.value ?? 0;
  return { before, after: before + deltaPaise };
}
