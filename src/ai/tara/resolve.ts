// Turns raw slots into a draft the app can preview, or into the one question that unblocks it. Pure and deterministic.
import type { Draft } from "@/components/retail/Txn";
import { amountPaise, quantityMilli, similar, UNIT_ALIASES } from "./normalize";
import type { Parsed } from "./schema";
import type { Projection } from "@/core/ledger/project";
import { mulDiv } from "@/core/ledger/money";
import { UNIT_FACTORS } from "@/core/ledger/money";
import type { BaseUnit } from "@/core/ledger/types";

export type Ask = { code: string; en: string; hi: string; bn?: string; options?: { id: string; label: string }[]; field?: "customer" | "product" };
export type Resolved =
  | { status: "ready"; kind: "sale" | "stockin" | "credit" | "payment"; draft: Draft }
  | { status: "ask"; ask: Ask; parsed: Parsed }
  | { status: "query"; intent: Parsed["intent"]; customerId?: string; productId?: string }
  | { status: "none" };

type Hit<T> = { id: string; score: number; v: T };
function best<T>(items: { id: string; names: string[]; v: T }[], text: string, th = 0.78): { hits: Hit<T>[]; exact: boolean } {
  const scored = items.map((i) => ({ id: i.id, v: i.v, score: Math.max(...i.names.filter(Boolean).map((n) => similar(text, n))) })).filter((h) => h.score >= th).sort((a, b) => b.score - a.score);
  if (!scored.length) return { hits: [], exact: false };
  const top = scored[0].score;
  return { hits: scored.filter((h) => h.score >= top - 0.001), exact: scored.filter((h) => h.score >= top - 0.001).length === 1 };
}

export function findCustomer(book: Projection, text: string) {
  return best([...book.customers.values()].map((c) => ({ id: c.customerId, names: [c.name], v: c })), text, 0.72);
}
export function findProduct(book: Projection, text: string) {
  return best([...book.products.values()].map((p) => ({ id: p.productId, names: [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases], v: p })), text, 0.78);
}

/** quantity text + spoken unit -> integer base units for that product, or a reason it cannot be decided. */
export function toBaseQty(unit: BaseUnit, milli: number | null, spoken: string | null): { base: number } | { why: "no_qty" | "no_unit" | "fraction" | "wrong_unit" } {
  if (milli === null || milli <= 0) return { why: "no_qty" };
  const u = spoken ?? (unit === "pc" ? "pc" : null);
  if (!u) return { why: "no_unit" };
  const factor = UNIT_FACTORS[unit][u === "pc" ? "pc" : u];
  if (factor === undefined) return { why: "wrong_unit" };
  const base = mulDiv(milli, factor, 1000);
  if (unit === "pc" && milli % 1000 !== 0 && factor === 1) return { why: "fraction" };
  return base > 0 ? { base } : { why: "no_qty" };
}

export type Pins = { customerId?: string; products?: Record<string, string> };
/** A model may return "ek kilo" as one quantity. Split a trailing unit word off so quantity and unit are separate, as the rules do. */
function splitUnit(it: Parsed["items"][number]): Parsed["items"][number] {
  if (!it.quantityText) return it;
  const w = it.quantityText.trim().split(/\s+/), last = w[w.length - 1]?.toLowerCase();
  if (w.length > 1 && last && UNIT_ALIASES[last]) return { ...it, quantityText: w.slice(0, -1).join(" "), unit: it.unit ?? UNIT_ALIASES[last] };
  return it;
}
const HONOR = /\b(bhaiya|bhai|bhaiyya|ji|sahab|saab|sir|madam|didi|aunty|uncle|bhabhi|chacha|kaka|seth)\b|भैया|भाई|जी|साहब|दीदी|चाचा|सेठ/gi;
export function resolve(book: Projection, p0: Parsed, pins: Pins = {}): Resolved {
  const p: Parsed = { ...p0, customerText: p0.customerText ? p0.customerText.replace(HONOR, " ").replace(/\s+/g, " ").trim() || null : null, items: p0.items.map(splitUnit) };
  const ask = (a: Ask): Resolved => ({ status: "ask", ask: a, parsed: p });
  switch (p.intent) {
    case "unknown": case "cancel": case "clarify": return { status: "none" };
    case "daily_summary": case "low_stock": case "explain_conflict": return { status: "query", intent: p.intent };
    case "lookup_dues": case "payment_received": case "credit_sale": case "sale": case "stock_in": case "lookup_stock": break;
  }
  // customer
  let customerId: string | undefined;
  const needsCustomer = p.intent === "payment_received" || p.intent === "credit_sale" || p.intent === "lookup_dues";
  if (pins.customerId && book.customers.has(pins.customerId)) customerId = pins.customerId;
  else if (p.customerText) {
    const r = findCustomer(book, p.customerText);
    if (r.hits.length > 1) return ask({ code: "which_customer", en: `Which ${p.customerText}?`, hi: `कौन सा ${p.customerText}?`, bn: `কোন ${p.customerText}?`, field: "customer", options: r.hits.map((h) => ({ id: h.id, label: [h.v.name, h.v.phone, h.v.note].filter(Boolean).join(" · ") })) });
    if (r.hits.length === 1) customerId = r.hits[0].id;
    else if (needsCustomer || p.customerText) return ask({ code: "unknown_customer", en: `I do not know a customer called "${p.customerText}". Pick or add one.`, hi: `"${p.customerText}" नाम का ग्राहक नहीं मिला। चुनो या नया जोड़ो।`, field: "customer", options: [...book.customers.values()].slice(0, 8).map((c) => ({ id: c.customerId, label: c.name })) });
  } else if (needsCustomer) {
    return ask({ code: "who", en: p.intent === "payment_received" ? "Who paid?" : "Which customer?", hi: p.intent === "payment_received" ? "किसने पैसे दिए?" : "कौन सा ग्राहक?", bn: p.intent === "payment_received" ? "কে টাকা দিল?" : "কোন গ্রাহক?", field: "customer", options: [...book.customers.values()].slice(0, 8).map((c) => ({ id: c.customerId, label: c.name })) });
  }
  if (p.intent === "lookup_dues") return { status: "query", intent: p.intent, customerId };

  if (p.intent === "payment_received") {
    const amt = amountPaise(p.amountText);
    if (!amt) return ask({ code: "how_much", en: "How much did he pay?", hi: "कितने पैसे दिए?", bn: "কত টাকা দিল?" });
    return { status: "ready", kind: "payment", draft: { customerId, amountPaise: amt, confirm: true } };
  }
  if (p.intent === "credit_sale" && !p.items.length) {
    const amt = amountPaise(p.amountText);
    if (!amt) return ask({ code: "how_much", en: "How much udhaar?", hi: "कितना उधार?", bn: "কত বাকি?" });
    return { status: "ready", kind: "credit", draft: { customerId, amountPaise: amt, confirm: true } };
  }

  // items
  if (!p.items.length) return ask({ code: "what_item", en: "Which item?", hi: "कौन सा सामान?", bn: "কোন জিনিস?", field: "product" });
  const lines: { productId: string; qtyBase: number }[] = [];
  for (const it of p.items) {
    const pinned = pins.products?.[it.productText];
    const r = pinned && book.products.has(pinned) ? { hits: [{ id: pinned, score: 1, v: book.products.get(pinned)! }], exact: true } : findProduct(book, it.productText);
    if (r.hits.length > 1) return ask({ code: "which_product", en: `Which one: ${it.productText}?`, hi: `कौन सा: ${it.productText}?`, bn: `কোনটা: ${it.productText}?`, field: "product", options: r.hits.map((h) => ({ id: h.id, label: h.v.name })) });
    if (!r.hits.length) return ask({ code: "unknown_product", en: `I do not have "${it.productText}" in stock list. Add it first or pick another.`, hi: `"${it.productText}" माल की सूची में नहीं है। पहले जोड़ो या दूसरा चुनो।`, field: "product", options: [...book.products.values()].slice(0, 8).map((x) => ({ id: x.productId, label: x.name })) });
    const prod = r.hits[0].v;
    if (p.intent === "lookup_stock") { lines.push({ productId: prod.productId, qtyBase: 1 }); continue; }
    const q = toBaseQty(prod.baseUnit, quantityMilli(it.quantityText), it.unit);
    if ("why" in q) {
      const m: Record<string, [string, string]> = { no_qty: [`How many ${prod.name}?`, `${prod.name} कितना?`], no_unit: [`${prod.name}: kilo or gram?`, `${prod.name}: किलो या ग्राम?`], fraction: [`${prod.name} is counted in whole ${prod.unitLabel}s. How many?`, `${prod.name} पूरे ${prod.unitLabel} में गिनते हैं। कितने?`], wrong_unit: [`${prod.name} is not sold in that unit. How much?`, `${prod.name} इस माप में नहीं बिकता। कितना?`] };
      return ask({ code: q.why, en: m[q.why][0], hi: m[q.why][1] });
    }
    lines.push({ productId: prod.productId, qtyBase: q.base });
  }
  if (p.intent === "stock_in") {
    if (lines.length !== 1) return ask({ code: "one_item", en: "Stock in: one item at a time, please.", hi: "माल आया: एक बार में एक सामान बताओ।" });
    return { status: "ready", kind: "stockin", draft: { productId: lines[0].productId, qtyBase: lines[0].qtyBase, confirm: true } };
  }
  if (p.intent === "lookup_stock") return { status: "query", intent: p.intent, productId: lines[0]?.productId };
  return { status: "ready", kind: "sale", draft: { customerId, lines, paid: p.intent === "credit_sale" ? "none" : "full", confirm: true } };
}
