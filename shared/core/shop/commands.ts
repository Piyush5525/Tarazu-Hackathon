// Shop commands: the only place a scan, a receipt or a counter sale turns into ledger events.
// A scan never writes. A person confirms; then ONE event carries the whole fact (a sale with its batch allocation, a receipt with its batch),
// stamped with a caller-supplied operation id, so a retry, a double tap or a replayed confirmation can never apply twice.
import { lineTotal } from "../ledger/money";
import { aliasKey, type Projection } from "../ledger/project";
import { refundBlockedLocally } from "./policy";
import type { BaseUnit, BatchAlloc, DateRec, Ev, EventData, PayInfo, RefundRec, Role, SaleLine } from "../ledger/types";
import { parseBatchDate } from "../../../Tarazu_ML/System_A/A3_Expiry_Risk/src/dates";
import { barcodeIndex, isUnbatched, projectBatches, UNBATCHED, type BatchBook, type BatchView } from "./batches";
import type { CatalogueStore, PublicProduct } from "./catalogue";
import { suggestAllocation, type FefoSuggestion } from "./fefo";
import { interpretText, toDateRecs, type Gs1 } from "./gs1";
import { normaliseGtin, symbologyOf, type GtinProblem, type Symbology } from "./gtin";

export interface Sink { role: Role; book: Projection; create(data: EventData, o?: { opId?: string; reason?: string; at?: number }): Ev | Promise<Ev> }
export type Problem =
  | "no_lines" | "bad_qty" | "unknown_product" | "unknown_customer" | "unknown_batch" | "bad_amount" | "credit_needs_customer" | "paid_too_much"
  | "batch_not_enough" | "batch_not_sellable" | "allocation_too_big" | "allocation_incomplete" | "batch_belongs_to_other_product" | "invalid_date" | "date_before_receipt_warning"
  | "owner_only" | "name_needed" | "bad_rate" | "barcode_invalid" | "barcode_taken" | "draft_needed" | "sale_not_found" | "sale_already_reversed" | "return_too_big" | "nothing_to_open" | "stock_disputed" | "new_batch_needs_choice" | "refund_not_allowed" | "bad_payment" | "upi_needs_confirmation" | "not_a_upi_payment" | "customer_needed" | "alias_invalid" | "alias_unknown_customer";
/** The one rule for a payment label: UPI says who confirmed it; udhaar means nothing was paid; cash and UPI mean something was. */
export function payProblem(p: PayInfo, somethingPaid: boolean, isSale: boolean): "bad_payment" | "upi_needs_confirmation" | null {
  if (!["cash", "upi", "udhaar"].includes(p.method)) return "bad_payment";
  if (p.method === "udhaar") return !isSale || somethingPaid ? "bad_payment" : null;
  if (!somethingPaid) return "bad_payment";
  if (p.method === "upi" && !p.source) return "upi_needs_confirmation";
  if (p.method === "cash" && p.source) return "bad_payment";
  return null;
}
export type Fail = { ok: false; problem: Problem; detail?: string };
export type Ok<T = object> = { ok: true; events: Ev[] } & T;
export const fail = (problem: Problem, detail?: string): Fail => ({ ok: false, problem, detail });

export const coreSink = (c: { ident: { role: Role }; book: Projection; create: (d: EventData, o?: { opId?: string; reason?: string; at?: number }) => Ev }): Sink => ({ get role() { return c.ident.role; }, get book() { return c.book; }, create: (d, o) => c.create(d, o) });

// ---------- barcode lookup ----------
export type ScanInput = { text: string; format: string; /** zxing symbologyIdentifier, e.g. "]d2" */ symbologyId?: string };
export type Lookup =
  | { status: "invalid"; reason: GtinProblem | "unsupported_payload"; raw: string }
  | { status: "restricted"; gtin14: string; note: string }
  | { status: "shop"; gtin14: string; productId: string; origin: string; publicHint: PublicProduct | null }
  | { status: "conflict"; gtin14: string; productIds: string[] }
  | { status: "public"; gtin14: string; suggestion: PublicProduct; needsConfirmation: true }
  | { status: "unknown"; gtin14: string };
export type ScanResolution = { symbology: Symbology; lookup: Lookup; gs1?: Gs1; /** dates read from the code: UNVERIFIED, source "barcode" */ dates?: ReturnType<typeof toDateRecs>; lot?: string; warnings: string[] };

export async function resolveScan(book: Projection, cat: CatalogueStore | null, s: ScanInput): Promise<ScanResolution> {
  const sym = symbologyOf(s.format), warnings: string[] = [];
  const isMatrix = sym === "QR" || sym === "DATAMATRIX", looksGs1 = /^\(\d{2}\)|^0[12]\d{14}|^https?:\/\//i.test(s.text) || /^\](?:d2|C1|Q3)/.test(s.symbologyId ?? "");
  if (isMatrix || looksGs1) {
    const g = interpretText(s.text);
    if (!g?.gtin14) return { symbology: sym, lookup: { status: "invalid", reason: "unsupported_payload", raw: s.text.slice(0, 80) }, warnings: [...(g?.warnings ?? []), "NOT_A_PRODUCT_CODE"] };
    const n = normaliseGtin(g.gtin14, "UNKNOWN");
    if (!n.ok) return { symbology: sym, gs1: g, lookup: { status: "invalid", reason: n.problem, raw: g.gtin14 }, warnings: g.warnings };
    return { symbology: sym, gs1: g, lot: g.lot, dates: toDateRecs(g), lookup: await lookupGtin(book, cat, n.gtin14, n.restricted), warnings: [...g.warnings, ...(g.expiry || g.bestBefore ? ["DATES_FROM_CODE_NEED_CHECKING"] : [])] };
  }
  const n = normaliseGtin(s.text, sym);
  if (!n.ok) return { symbology: sym, lookup: { status: "invalid", reason: n.problem, raw: s.text.slice(0, 40) }, warnings };
  return { symbology: n.symbology, lookup: await lookupGtin(book, cat, n.gtin14, n.restricted), warnings };
}

export async function lookupGtin(book: Projection, cat: CatalogueStore | null, gtin14: string, restricted = false): Promise<Lookup> {
  // 1. the shop's own confirmed link is authoritative for this shop
  const link = barcodeIndex(book).byGtin.get(gtin14);
  if (link) {
    if (link.conflict) return { status: "conflict", gtin14, productIds: link.conflict };
    if (book.products.has(link.productId)) return { status: "shop", gtin14, productId: link.productId, origin: link.origin, publicHint: cat ? await cat.get(gtin14) : null };
  }
  // 2. in-store / restricted-circulation numbers mean different things in different shops: never match the public catalogue
  if (restricted) return { status: "restricted", gtin14, note: "This number is for in-store use; it can mean different things in different shops. Add it as your own item." };
  const pub = cat ? await cat.get(gtin14) : null;
  return pub ? { status: "public", gtin14, suggestion: pub, needsConfirmation: true } : { status: "unknown", gtin14 };
}

// ---------- helpers ----------
const ID = (p: string, draft: string) => `${p}_${draft}`;
const okDraft = (d: string) => /^[A-Za-z0-9_-]{6,48}$/.test(d);
const dayOf = (at: number, tz: number) => new Date(at + tz * 60_000).toISOString().slice(0, 10);

export type DateIn = { raw: string; source?: DateRec["source"]; verified?: boolean };
const rec = (d: DateIn | undefined, kind: DateRec["kind"]): DateRec | undefined => (d ? { kind, raw: d.raw.trim(), source: d.source ?? "manual", verified: d.verified ?? false } : undefined);
const badDate = (r: DateRec | undefined) => (r ? parseBatchDate(r.raw, r.kind, r.source, r.verified).verification === "invalid" : false);

export class ShopCommands {
  constructor(private sink: Sink, private cat: CatalogueStore | null = null, private o: { tzOffsetMin?: number; now?: () => number } = {}) {}
  private get tz() { return this.o.tzOffsetMin ?? 330; }
  private get book() { return this.sink.book; }
  private get now() { return (this.o.now ?? Date.now)(); }
  batches(viewer: Role = this.sink.role): BatchBook { return projectBatches(this.book, { viewer, tzOffsetMin: this.tz }); }
  today() { return dayOf(this.now, this.tz); }
  scan(s: ScanInput) { return resolveScan(this.book, this.cat, s); }

  // ----- new product (from a public suggestion or from scratch). Every detail was confirmed by the caller. -----
  async setupProduct(i: { draftId: string; name: string; nameHi?: string; baseUnit: BaseUnit; unitLabel: string; ratePaise: number; rateBase: number; lowStockBase?: number; gtin14?: string; symbology?: string;
    origin?: "catalogue" | "manual" | "scan"; catalogueRef?: string; category?: string; shelfLifeDays?: number; expiryTracked?: boolean; aliases?: string[]; costPaise?: number }): Promise<Ok<{ productId: string }> | Fail> {
    if (!okDraft(i.draftId)) return fail("draft_needed");
    if (!i.name.trim()) return fail("name_needed");
    if (!Number.isInteger(i.ratePaise) || i.ratePaise < 0 || !Number.isInteger(i.rateBase) || i.rateBase < 1) return fail("bad_rate");
    if (i.costPaise !== undefined && this.sink.role !== "owner") return fail("owner_only", "cost is owner-only");
    if (i.gtin14) {
      const n = normaliseGtin(i.gtin14); if (!n.ok) return fail("barcode_invalid", n.problem);
      const taken = barcodeIndex(this.book).byGtin.get(n.gtin14); if (taken && this.book.products.has(taken.productId) && taken.productId !== ID("p", i.draftId)) return fail("barcode_taken", taken.productId);
    }
    const productId = ID("p", i.draftId), events: Ev[] = [];
    events.push(await this.sink.create({ k: "PRODUCT_SAVED", productId, name: i.name.trim(), nameHi: i.nameHi, aliases: i.aliases ?? [i.name.trim().toLowerCase()], baseUnit: i.baseUnit, unitLabel: i.unitLabel, ratePaise: i.ratePaise, rateBase: i.rateBase,
      lowStockBase: i.lowStockBase ?? 0, costPaise: i.costPaise, isNew: true, openingBase: 0, category: i.category, shelfLifeDays: i.shelfLifeDays, expiryTracked: i.expiryTracked }, { opId: ID("op-prod", i.draftId) }));
    if (i.gtin14) events.push(await this.sink.create({ k: "BARCODE_LINKED", gtin14: normaliseGtin(i.gtin14).ok ? (normaliseGtin(i.gtin14) as { gtin14: string }).gtin14 : i.gtin14, productId, symbology: i.symbology, origin: i.origin ?? "manual", catalogueRef: i.catalogueRef }, { opId: ID("op-link", i.draftId) }));
    return { ok: true, events, productId };
  }
  async linkBarcode(i: { draftId: string; productId: string; gtin14: string; symbology?: string; origin?: "catalogue" | "manual" | "scan"; catalogueRef?: string }): Promise<Ok | Fail> {
    if (!okDraft(i.draftId)) return fail("draft_needed");
    if (!this.book.products.has(i.productId)) return fail("unknown_product");
    const n = normaliseGtin(i.gtin14); if (!n.ok) return fail("barcode_invalid", n.problem);
    const taken = barcodeIndex(this.book).byGtin.get(n.gtin14); if (taken && taken.productId !== i.productId && this.book.products.has(taken.productId)) return fail("barcode_taken", taken.productId);
    return { ok: true, events: [await this.sink.create({ k: "BARCODE_LINKED", gtin14: n.gtin14, productId: i.productId, symbology: i.symbology, origin: i.origin ?? "manual", catalogueRef: i.catalogueRef }, { opId: ID("op-link", i.draftId) })] };
  }

  // ----- stock receipt -----
  async receive(i: { draftId: string; productId: string; qtyBase: number; costPaise?: number; supplier?: string;
    batch?: { mode: "existing"; batchId: string } | { mode: "new"; lot?: string; expiry?: DateIn; bestBefore?: DateIn; manufactured?: DateIn; noDate?: boolean; receivedOn?: string } | { mode: "none" } }): Promise<Ok<{ batchId?: string; needsVerification: string[] }> | Fail> {
    if (!okDraft(i.draftId)) return fail("draft_needed");
    const p = this.book.products.get(i.productId); if (!p) return fail("unknown_product");
    if (!Number.isInteger(i.qtyBase) || i.qtyBase <= 0) return fail("bad_qty");
    if (i.costPaise !== undefined && this.sink.role !== "owner") return fail("owner_only", "cost is owner-only");
    const b = i.batch ?? { mode: "none" as const }, needsVerification: string[] = [];
    let meta: Extract<EventData, { k: "STOCK_IN" }>["batch"];
    if (b.mode === "existing") {
      const v = this.batches().batches.get(b.batchId); if (!v || isUnbatched(b.batchId)) return fail("unknown_batch");
      if (v.productId !== i.productId) return fail("batch_belongs_to_other_product");
      meta = { batchId: b.batchId };
    } else if (b.mode === "new") {
      const expiry = rec(b.expiry, "expiry"), bestBefore = rec(b.bestBefore, "best_before"), manufactured = rec(b.manufactured, "manufacture");
      for (const r of [expiry, bestBefore, manufactured]) if (badDate(r)) return fail("invalid_date", r!.raw);
      if (!expiry && !bestBefore && !b.noDate) return fail("new_batch_needs_choice", "give an expiry / best-before date, or say the pack has none");
      for (const [n, r] of [["expiry", expiry], ["best_before", bestBefore]] as const) if (r && !r.verified) needsVerification.push(n);
      meta = { batchId: ID("bt", i.draftId), lot: b.lot?.trim() || undefined, expiry, bestBefore, manufactured, noDate: b.noDate && !expiry && !bestBefore ? true : undefined, receivedOn: b.receivedOn };
    }
    const ev = await this.sink.create({ k: "STOCK_IN", productId: i.productId, qtyBase: i.qtyBase, costPaise: i.costPaise, supplier: i.supplier, ...(meta ? { batch: meta } : {}) }, { opId: ID("op-in", i.draftId) });
    return { ok: true, events: [ev], batchId: meta?.batchId, needsVerification };
  }

  // ----- sale -----
  previewSale(lines: { productId: string; qtyBase: number }[]): { ok: true; lines: (SaleLine & { name: string; fefo: FefoSuggestion; tracked: boolean })[]; totalPaise: number } | Fail {
    if (!lines.length) return fail("no_lines");
    const bb = this.batches(), today = this.today(), merged = new Map<string, number>();
    for (const l of lines) { if (!Number.isInteger(l.qtyBase) || l.qtyBase <= 0) return fail("bad_qty"); if (!this.book.products.has(l.productId)) return fail("unknown_product"); merged.set(l.productId, (merged.get(l.productId) ?? 0) + l.qtyBase); }
    const out = [...merged].map(([productId, qtyBase]) => {
      const p = this.book.products.get(productId)!, list = bb.byProduct.get(productId) ?? [];
      return { productId, qtyBase, ratePaise: p.ratePaise, rateBase: p.rateBase, linePaise: lineTotal(qtyBase, p.ratePaise, p.rateBase), name: p.name, fefo: suggestAllocation(list, qtyBase, today), tracked: list.some((b) => !b.unbatched) };
    });
    return { ok: true, lines: out, totalPaise: out.reduce((a, l) => a + l.linePaise, 0) };
  }

  /** `saleId` is the operation id: confirming twice (double tap, replay after a crash) returns the first sale. */
  async completeSale(i: { saleId: string; customerId?: string; paid: "full" | "none" | number; lines: { productId: string; qtyBase: number; alloc?: BatchAlloc[] }[]; /** units the person says came from stock with no batch record */ allowUnbatched?: boolean; /** batches the person confirms are fine to sell although flagged (e.g. past a best-before date) */ overrideBatchIds?: string[]; reason?: string; /** how the paid part was settled (cash or UPI) or "udhaar" for a sale with nothing paid. Left out by older callers: the sale is then unlabelled, as before. */ pay?: PayInfo }): Promise<Ok<{ totalPaise: number; creditPaise: number }> | Fail> {
    if (!okDraft(i.saleId)) return fail("draft_needed");
    if (!i.lines.length) return fail("no_lines");
    if (i.customerId && !this.book.customers.has(i.customerId)) return fail("unknown_customer");
    const bb = this.batches(), today = this.today(), lines = new Map<string, { qty: number; alloc: Map<string, number> }>();
    for (const l of i.lines) {
      if (!Number.isInteger(l.qtyBase) || l.qtyBase <= 0) return fail("bad_qty");
      if (!this.book.products.has(l.productId)) return fail("unknown_product");
      const m = lines.get(l.productId) ?? lines.set(l.productId, { qty: 0, alloc: new Map() }).get(l.productId)!;
      m.qty += l.qtyBase; for (const a of l.alloc ?? []) { if (!Number.isInteger(a.qty) || a.qty <= 0) return fail("bad_qty"); m.alloc.set(a.batchId, (m.alloc.get(a.batchId) ?? 0) + a.qty); }
    }
    const out: SaleLine[] = [];
    for (const [productId, m] of lines) {
      const p = this.book.products.get(productId)!, list = bb.byProduct.get(productId) ?? [];
      let allocated = 0;
      for (const [batchId, q] of m.alloc) {
        const b = bb.batches.get(batchId); if (!b) return fail("unknown_batch", batchId);
        if (b.productId !== productId) return fail("batch_belongs_to_other_product", batchId);
        if (isUnbatched(batchId)) return fail("unknown_batch", "unbatched stock is not allocated to a batch");
        if (q > Math.max(0, b.qtyRemainingRaw) - Math.max(0, b.qtyReserved)) return fail("batch_not_enough", `${batchId}: ${Math.max(0, b.qtyRemainingRaw) - Math.max(0, b.qtyReserved)} available`);
        const sug = suggestAllocation([b], 1, today);
        const blocked = sug.excluded.find((e) => e.batchId === batchId && e.reason !== "RESERVED");
        if (blocked && !(i.overrideBatchIds ?? []).includes(batchId)) return fail("batch_not_sellable", `${batchId}: ${blocked.reason}`);
        if (blocked && !i.reason) return fail("batch_not_sellable", `${batchId}: ${blocked.reason} (a reason is needed to override)`);
        allocated += q;
      }
      if (allocated > m.qty) return fail("allocation_too_big");
      const rest = m.qty - allocated;
      if (rest > 0 && list.some((b) => !b.unbatched) && !i.allowUnbatched) return fail("allocation_incomplete", `${productId}: ${rest} not allocated to a batch`);
      if (rest > 0 && i.allowUnbatched) { const ub = bb.batches.get(UNBATCHED(productId)); if (!ub || ub.qtyRemainingRaw < rest) { if (list.some((b) => !b.unbatched)) return fail("batch_not_enough", `only ${ub?.qtyRemainingRaw ?? 0} unbatched units`); } }
      const alloc = [...m.alloc].map(([batchId, qty]) => ({ batchId, qty }));
      out.push({ productId, qtyBase: m.qty, ratePaise: p.ratePaise, rateBase: p.rateBase, linePaise: lineTotal(m.qty, p.ratePaise, p.rateBase), ...(alloc.length ? { alloc } : {}) });
    }
    const total = out.reduce((a, l) => a + l.linePaise, 0), paid = i.paid === "full" ? total : i.paid === "none" ? 0 : i.paid;
    if (!Number.isInteger(paid) || paid < 0) return fail("bad_amount");
    if (paid > total) return fail("paid_too_much");
    if (paid < total && !i.customerId) return fail("credit_needs_customer");
    if (i.pay) {
      const bad = payProblem(i.pay, paid > 0, true); if (bad) return fail(bad);
      if (i.pay.method === "udhaar" && !i.customerId) return fail("customer_needed", "udhaar needs a verified customer");
    }
    const ev = await this.sink.create({ k: "SALE", customerId: i.customerId, lines: out, totalPaise: total, paidPaise: paid, ...(i.pay ? { pay: i.pay } : {}) }, { opId: i.saleId, reason: i.reason });
    return { ok: true, events: [ev], totalPaise: total, creditPaise: total - paid };
  }

  // ----- returns -----
  /** The one calculation behind a return: used by the preview a person reads and by the write that follows, so the two can never differ. */
  private refundPlan(i: { returnId: string; saleEventId: string; returns: { productId: string; qtyBase: number }[] }) {
    const sale = this.book.byId.get(i.saleEventId);
    if (!sale || sale.data.k !== "SALE") return fail("sale_not_found");
    const by = this.book.reversedBy.get(sale.id), prior = by ? this.book.byId.get(by) : undefined;
    // the same return again (a retry, or the app closed after the first of its two entries): allowed, so the kept bill is never lost
    if (by && !(okDraft(i.returnId) && prior?.opId === ID("op-rev", i.returnId))) return fail("sale_already_reversed");
    const s = sale.data, back = new Map<string, number>();
    for (const r of i.returns) { if (!Number.isInteger(r.qtyBase) || r.qtyBase <= 0) return fail("bad_qty"); back.set(r.productId, (back.get(r.productId) ?? 0) + r.qtyBase); }
    if (!back.size) return fail("no_lines");
    for (const [pid, q] of back) { const l = s.lines.find((x) => x.productId === pid); if (!l) return fail("unknown_product", pid); if (q > l.qtyBase) return fail("return_too_big", pid); }
    const keep: SaleLine[] = [], restock: { productId: string; qtyBase: number; batches: BatchAlloc[] }[] = [];
    for (const l of s.lines) {
      const q = back.get(l.productId) ?? 0, left = l.qtyBase - q;
      let drop = q; const alloc: BatchAlloc[] = [], into: BatchAlloc[] = [];
      for (const a of [...(l.alloc ?? [])].reverse()) { const d = Math.min(drop, a.qty); drop -= d; if (d > 0) into.push({ batchId: a.batchId, qty: d }); if (a.qty - d > 0) alloc.unshift({ batchId: a.batchId, qty: a.qty - d }); }
      if (q > 0) restock.push({ productId: l.productId, qtyBase: q, batches: into });
      if (left > 0) keep.push({ productId: l.productId, qtyBase: left, ratePaise: l.ratePaise, rateBase: l.rateBase, linePaise: lineTotal(left, l.ratePaise, l.rateBase), qtyLabel: l.qtyLabel, ...(alloc.length ? { alloc } : {}) });
    }
    const newTotal = keep.reduce((a, l) => a + l.linePaise, 0), newPaid = Math.min(s.paidPaise, newTotal), refund = s.paidPaise - newPaid;
    const oldDue = s.customerId ? s.totalPaise - s.paidPaise : 0, newDue = s.customerId ? newTotal - newPaid : 0;
    const rec: RefundRec = { amountPaise: refund, method: refund > 0 ? "cash" : "none", dueChangePaise: newDue - oldDue, originalTotalPaise: s.totalPaise, originalPaidPaise: s.paidPaise, keptTotalPaise: newTotal, keptPaidPaise: newPaid,
      lines: [...back].map(([productId, qtyBase]) => ({ productId, qtyBase })), ...(keep.length ? { keptSaleOpId: ID("op-keep", i.returnId) } : {}) };
    const blocked = refundBlockedLocally(this.book, this.sink.role, { k: "REVERSAL", targetId: sale.id, refund: rec });
    return { ok: true as const, sale, s, keep, restock, rec, blocked };
  }
  /** Read-only: what a return would do. `blocked` is set when this person may not give the money back (the owner's helper-refund rule). */
  previewRefund(i: { returnId: string; saleEventId: string; returns: { productId: string; qtyBase: number }[] }): { ok: true; rec: RefundRec; restock: { productId: string; qtyBase: number; batches: BatchAlloc[] }[]; blocked: string | null } | Fail {
    const p = this.refundPlan(i); return p.ok ? { ok: true, rec: p.rec, restock: p.restock, blocked: p.blocked } : p;
  }
  /** Customer brings packs back and money goes back: the original sale is reversed and, if some items stay sold, re-recorded at the ORIGINAL prices,
   *  on the ORIGINAL day (it is the same sale, smaller) and with the ORIGINAL payment label, so no report counts it as a new sale and a UPI bill stays a UPI bill.
   *  `refundVia` / `note` are kept in the reason text, which phones on an older version also accept; read it back with `refundVia(ev)` in returns.ts. */
  async refundSale(i: { returnId: string; saleEventId: string; returns: { productId: string; qtyBase: number }[]; refundVia?: "cash" | "upi"; note?: string }): Promise<Ok<{ refundPaise: number; dueChangePaise: number; keptSaleId?: string }> | Fail> {
    if (!okDraft(i.returnId)) return fail("draft_needed");
    const p = this.refundPlan(i); if (!p.ok) return p;
    if (p.blocked) return fail("refund_not_allowed", p.blocked);
    const { sale, s, keep, rec } = p;
    const reason = [`return of sale ${sale.id.slice(0, 8)}; refund ${rec.amountPaise} paise`, rec.amountPaise > 0 && i.refundVia ? (i.refundVia === "upi" ? "given back by UPI" : "given back in cash") : "", i.note?.trim().slice(0, 160) ?? ""].filter(Boolean).join("; ");
    const events: Ev[] = [await this.sink.create({ k: "REVERSAL", targetId: sale.id, refund: rec }, { opId: ID("op-rev", i.returnId), reason })];
    let keptSaleId: string | undefined;
    if (keep.length) {
      const pay = s.pay && (s.pay.method === "udhaar") === (rec.keptPaidPaise === 0) ? s.pay : undefined;
      const ev = await this.sink.create({ k: "SALE", customerId: s.customerId, lines: keep, totalPaise: rec.keptTotalPaise, paidPaise: rec.keptPaidPaise, ...(pay ? { pay } : {}) }, { opId: ID("op-keep", i.returnId), reason, at: sale.at }); events.push(ev); keptSaleId = ev.id;
    }
    return { ok: true, events, refundPaise: rec.amountPaise, dueChangePaise: rec.dueChangePaise, keptSaleId };
  }
  /** packs come back and nothing else changes (exchange, or a return the shop does not refund in cash) */
  async returnToStock(i: { returnId: string; productId: string; qtyBase: number; batchId?: string }): Promise<Ok | Fail> {
    if (!okDraft(i.returnId)) return fail("draft_needed");
    if (!this.book.products.has(i.productId)) return fail("unknown_product"); if (!Number.isInteger(i.qtyBase) || i.qtyBase <= 0) return fail("bad_qty");
    if (i.batchId) { const b = this.batches().batches.get(i.batchId); if (!b || isUnbatched(i.batchId)) return fail("unknown_batch"); if (b.productId !== i.productId) return fail("batch_belongs_to_other_product"); }
    return { ok: true, events: [await this.sink.create({ k: "STOCK_ADJUST", productId: i.productId, deltaBase: i.qtyBase, why: "return", batchId: i.batchId }, { opId: ID("op-ret", i.returnId) })] };
  }

  // ----- counts, losses, dates, holds -----
  async recountProduct(i: { countId: string; productId: string; countedBase: number }): Promise<Ok | Fail> {
    if (!okDraft(i.countId)) return fail("draft_needed"); if (!this.book.products.has(i.productId)) return fail("unknown_product");
    if (!Number.isInteger(i.countedBase) || i.countedBase < 0) return fail("bad_qty");
    return { ok: true, events: [await this.sink.create({ k: "STOCK_COUNT", productId: i.productId, countedBase: i.countedBase }, { opId: ID("op-cnt", i.countId) })] };
  }
  /** count each batch; the differences are recorded as batch-tagged adjustments (movements), so two phones counting never fight over an absolute */
  async recountBatches(i: { countId: string; productId: string; counts: { batchId: string; counted: number }[] }): Promise<Ok<{ deltas: { batchId: string; delta: number }[] }> | Fail> {
    if (!okDraft(i.countId)) return fail("draft_needed"); if (!this.book.products.has(i.productId)) return fail("unknown_product");
    const bb = this.batches(), events: Ev[] = [], deltas: { batchId: string; delta: number }[] = [];
    for (const c of i.counts) {
      if (!Number.isInteger(c.counted) || c.counted < 0) return fail("bad_qty");
      const b = bb.batches.get(c.batchId); if (!b || isUnbatched(c.batchId)) return fail("unknown_batch", c.batchId); if (b.productId !== i.productId) return fail("batch_belongs_to_other_product");
      const d = c.counted - b.qtyRemainingRaw; if (!d) continue; deltas.push({ batchId: c.batchId, delta: d });
      events.push(await this.sink.create({ k: "STOCK_ADJUST", productId: i.productId, deltaBase: d, why: "other", batchId: c.batchId }, { opId: `${ID("op-bcnt", i.countId)}_${c.batchId}`.slice(0, 64), reason: "batch recount" }));
    }
    return { ok: true, events, deltas };
  }
  async writeOff(i: { opId: string; productId: string; batchId: string; qtyBase: number; why: "write_off" | "expired" | "damaged"; reason?: string }): Promise<Ok | Fail> {
    if (!okDraft(i.opId)) return fail("draft_needed");
    const b = this.batches().batches.get(i.batchId); if (!b || isUnbatched(i.batchId)) return fail("unknown_batch"); if (b.productId !== i.productId) return fail("batch_belongs_to_other_product");
    if (!Number.isInteger(i.qtyBase) || i.qtyBase <= 0 || i.qtyBase > Math.max(0, b.qtyRemainingRaw)) return fail("bad_qty");
    return { ok: true, events: [await this.sink.create({ k: "STOCK_ADJUST", productId: i.productId, deltaBase: -i.qtyBase, why: i.why, batchId: i.batchId }, { opId: ID("op-wo", i.opId), reason: i.reason })] };
  }
  async correctDate(i: { opId: string; productId: string; batchId: string; which: "expiry" | "best_before" | "manufacture"; date: DateIn | null; reason?: string }): Promise<Ok<{ needsVerification: boolean }> | Fail> {
    if (!okDraft(i.opId)) return fail("draft_needed");
    const b = this.batches().batches.get(i.batchId); if (!b || isUnbatched(i.batchId)) return fail("unknown_batch"); if (b.productId !== i.productId) return fail("batch_belongs_to_other_product");
    const r: DateRec | null = i.date ? rec(i.date, i.which === "manufacture" ? "manufacture" : i.which === "best_before" ? "best_before" : "expiry")! : null;
    if (r && badDate(r)) return fail("invalid_date", r.raw);
    return { ok: true, events: [await this.sink.create({ k: "BATCH_DATE_SET", productId: i.productId, batchId: i.batchId, which: i.which, date: r }, { opId: ID("op-date", i.opId), reason: i.reason })], needsVerification: !!r && !r.verified };
  }
  async reserve(i: { opId: string; productId: string; batchId: string; qty: number; ref?: string }): Promise<Ok | Fail> {
    if (!okDraft(i.opId)) return fail("draft_needed");
    const b = this.batches().batches.get(i.batchId); if (!b || isUnbatched(i.batchId)) return fail("unknown_batch"); if (b.productId !== i.productId) return fail("batch_belongs_to_other_product");
    if (!Number.isInteger(i.qty) || i.qty === 0) return fail("bad_qty"); if (i.qty > 0 && i.qty > Math.max(0, b.qtyRemainingRaw) - b.qtyReserved) return fail("batch_not_enough");
    return { ok: true, events: [await this.sink.create({ k: "BATCH_RESERVE", productId: i.productId, batchId: i.batchId, qty: i.qty, ref: i.ref }, { opId: ID("op-rsv", i.opId) })] };
  }
  async setBatchStatus(i: { opId: string; productId: string; batchId: string; status: "available" | "quarantined" | "damaged" | "written_off" }): Promise<Ok | Fail> {
    if (!okDraft(i.opId)) return fail("draft_needed");
    const b = this.batches().batches.get(i.batchId); if (!b || isUnbatched(i.batchId)) return fail("unknown_batch"); if (b.productId !== i.productId) return fail("batch_belongs_to_other_product");
    return { ok: true, events: [await this.sink.create({ k: "BATCH_STATUS", productId: i.productId, batchId: i.batchId, status: i.status }, { opId: ID("op-bst", i.opId) })] };
  }

  // ----- migration from unbatched inventory -----
  /** What would change: one opening lot per product that has stock and no batch yet. It moves NO stock; `stockBefore` equals `stockAfter` by construction. */
  /** Owner only. Helpers may not give cash refunds unless the owner turns this on, and then only up to `maxPaise` per bill. */
  async setRefundPolicy(i: { opId: string; enabled: boolean; maxPaise?: number }): Promise<Ok<{ policy: { enabled: boolean; maxPaise: number } }> | Fail> {
    if (!okDraft(i.opId)) return fail("draft_needed");
    if (this.sink.role !== "owner") return fail("owner_only");
    const max = i.enabled ? i.maxPaise : 0;
    if (max === undefined || !Number.isInteger(max) || max < 0 || max > 1_000_000_000_000 || (i.enabled && max === 0)) return fail("bad_amount", "turn it on with a limit above zero");
    const ev = await this.sink.create({ k: "POLICY_SET", helperRefund: { enabled: i.enabled, maxPaise: max } }, { opId: ID("op-pol", i.opId) });
    return { ok: true, events: [ev], policy: { enabled: i.enabled, maxPaise: max } };
  }

  /**
   * Owner only. Adds or removes an owner-verified alternative name (English, Hindi or Roman Hindi) for a customer. An alias is never guessed or learned: only this command creates one.
   * The same alias on two customers is allowed but reported (`collidesWith`); it will then always be asked about, never auto-resolved. Works offline; syncs as an ordinary event.
   */
  async setCustomerAlias(i: { opId: string; customerId: string; alias: string; remove?: boolean }): Promise<Ok<{ alias: string; collidesWith: string[] }> | Fail> {
    if (!okDraft(i.opId)) return fail("draft_needed");
    if (this.sink.role !== "owner") return fail("owner_only");
    const c = this.book.customers.get(i.customerId); if (!c) return fail("alias_unknown_customer");
    const key = aliasKey(i.alias); if (!key) return fail("alias_invalid", "an alias needs letters and at most 40 characters");
    const mine = (c.aliases ?? []).some((a) => aliasKey(a) === key);
    if (!i.remove && aliasKey(c.name) === key) return fail("alias_invalid", "that is already this customer's name");
    if (!i.remove && mine) return { ok: true, events: [], alias: i.alias.trim(), collidesWith: [] }; // already set: repeating the command changes nothing
    if (i.remove && !mine) return { ok: true, events: [], alias: i.alias.trim(), collidesWith: [] };
    const collidesWith = i.remove ? [] : [...this.book.customers.values()].filter((o) => o.customerId !== c.customerId && (aliasKey(o.name) === key || (o.aliases ?? []).some((a) => aliasKey(a) === key))).map((o) => o.customerId);
    const ev = await this.sink.create({ k: "CUSTOMER_ALIAS", customerId: i.customerId, alias: i.alias.trim().slice(0, 40), op: i.remove ? "remove" : "add" }, { opId: ID("op-als", i.opId) });
    return { ok: true, events: [ev], alias: i.alias.trim(), collidesWith };
  }

  /** Owner only. Records that a UPI payment was (or was not) found in the bank. Moves no stock and no balance; a failed one is corrected with a return/cancel. */
  async reconcilePayment(i: { opId: string; targetId: string; status: "matched" | "failed"; ref?: string; note?: string }): Promise<Ok<{ status: "matched" | "failed" }> | Fail> {
    if (!okDraft(i.opId)) return fail("draft_needed");
    if (this.sink.role !== "owner") return fail("owner_only");
    const t = this.book.byId.get(i.targetId);
    if (!t || (t.data.k !== "SALE" && t.data.k !== "PAYMENT")) return fail("sale_not_found", "no such sale or payment");
    if (t.data.pay?.method !== "upi") return fail("not_a_upi_payment", "only a payment recorded as UPI is reconciled");
    if (this.book.reversedBy.has(t.id)) return fail("sale_already_reversed");
    const ev = await this.sink.create({ k: "PAY_RECONCILE", targetId: i.targetId, status: i.status, ref: i.ref, note: i.note }, { opId: ID("op-rec", i.opId) });
    return { ok: true, events: [ev], status: i.status };
  }

  planOpeningLots(): { lots: { productId: string; batchId: string; qtyBase: number }[]; skipped: { productId: string; reason: "stock_disputed" | "already_has_batches" | "no_stock" }[] } {
    const bb = this.batches(), lots: { productId: string; batchId: string; qtyBase: number }[] = [], skipped: { productId: string; reason: "stock_disputed" | "already_has_batches" | "no_stock" }[] = [];
    for (const [productId] of this.book.products) {
      const st = this.book.stock.get(productId), has = (bb.byProduct.get(productId) ?? []).some((b) => !b.unbatched);
      if (!st || st.value <= 0) { skipped.push({ productId, reason: "no_stock" }); continue; }
      if (st.disputed) { skipped.push({ productId, reason: "stock_disputed" }); continue; }
      if (has) { skipped.push({ productId, reason: "already_has_batches" }); continue; }
      lots.push({ productId, batchId: `open-${productId}`.slice(0, 64), qtyBase: st.value });
    }
    return { lots, skipped };
  }
  async applyOpeningLots(): Promise<Ok<{ opened: number }> | Fail> {
    if (this.sink.role !== "owner") return fail("owner_only");
    const plan = this.planOpeningLots(); if (!plan.lots.length) return fail("nothing_to_open");
    const events: Ev[] = [];
    for (const l of plan.lots) events.push(await this.sink.create({ k: "BATCH_OPEN", productId: l.productId, batchId: l.batchId, qtyBase: l.qtyBase, meta: { noDate: true }, note: "opening lot: date unknown" }, { opId: `opening_${l.productId}`.slice(0, 64), reason: "migration from unbatched stock" }));
    return { ok: true, events, opened: events.length };
  }
}
