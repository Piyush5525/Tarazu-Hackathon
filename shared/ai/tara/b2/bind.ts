// B2.4: associates what was found (people, items, quantities, amounts, payment mode, dates) into one structure, or says exactly what is missing.
// Nothing is bound by position alone: a quantity belongs to an item only if it sits right next to it in one consistent style and nothing else stands between.
import { lineTotal } from "@/core/ledger/money";
import type { Projection } from "@/core/ledger/project";
import { B2_VERSION, type Association, type CustomerMention, type LineBinding, type MoneyEntity, type PaymentEntity, type ProductMention, type QuantityEntity, type ValidationError } from "./contract";
import { findBatch, findDates, findExpiry, findGs1, type Ctx } from "./dates";
import { findEntities, type PublicSuggester } from "./entities";
import { analyseNumeric, lex, toBaseQty, type VerifiedPack } from "./numbers";
import { decideMode, findPaymentModes } from "./payment";
import { rupees } from "./clarify";

export type Need = { customer?: boolean; products?: boolean; quantity?: boolean; payment?: "sale" | "repayment" | "none"; receivedAmount?: boolean };
export const NEEDS: Record<string, Need> = {
  CREATE_SALE: { products: true, quantity: true, payment: "sale" }, CREDIT_SALE: { customer: true, products: true, quantity: true, payment: "sale" },
  RECORD_PAYMENT: { customer: true, payment: "repayment", receivedAmount: true }, ADD_STOCK: { products: true, quantity: true, payment: "none" }, RETURN_SALE: { products: true, quantity: true, payment: "none" },
};
export type BindOpts = { receiptRefs?: Record<string, string>; catalogue?: PublicSuggester; packs?: Record<string, VerifiedPack[]>; today?: string; tzOffsetMin?: number };
export type BindResult = { /** B2.6: an amount the person said that was validated as the exact total / per-unit price the book will charge */ statedTotalPaise?: number; statedUnitPaise?: number; /** a quantity already verified for a product the person has not yet chosen (variants), valid for every candidate */ pendingQty?: number; assoc: Association; paid?: { via: "cash" | "upi" | "udhaar" | "split"; paidVia?: "cash" | "upi"; upiSource?: "shopkeeper_attested"; brand?: string }; paidPaise?: number; modes: PaymentEntity[] };

const err = (code: ValidationError["code"], params: ValidationError["params"] = {}): ValidationError => ({ code, params });

/** Quantity i goes with product i only if (a) the counts match, (b) one style - "qty then item" or "item then qty" - holds for ALL pairs, (c) the gap is at most three words and
 *  (d) no other entity stands between. A single item with a single quantity is paired whatever the order. */
function pair(products: ProductMention[], quantities: QuantityEntity[], others: { start: number; end: number }[], tokAt: (cp: number) => number): { lines: LineBinding[]; ok: boolean } {
  if (products.length === 1 && quantities.length === 1) return { ok: true, lines: [{ product: products[0], quantity: quantities[0], how: "single_product_single_quantity" }] };
  if (!products.length || products.length !== quantities.length) return { ok: false, lines: products.map((p) => ({ product: p, how: "adjacent_pair" as const })) };
  const P = [...products].sort((a, b) => a.span.start - b.span.start), Q = [...quantities].sort((a, b) => a.span.start - b.span.start);
  const style = (first: "q" | "p") => P.every((p, i) => {
    const q = Q[i], a = first === "q" ? q.span : p.span, b = first === "q" ? p.span : q.span;
    if (a.end > b.start) return false;
    if (tokAt(b.start) - tokAt(a.end) > 3) return false;
    return !others.some((o) => o.start >= a.end && o.end <= b.start) && !P.some((x, k) => k !== i && x.span.start >= a.end && x.span.end <= b.start) && !Q.some((x, k) => k !== i && x.span.start >= a.end && x.span.end <= b.start);
  });
  const qf = style("q"), pf = style("p");
  if (qf === pf) return { ok: false, lines: P.map((p) => ({ product: p, how: "adjacent_pair" as const })) };
  return { ok: true, lines: P.map((p, i) => ({ product: p, quantity: Q[i], how: "adjacent_pair" as const })) };
}

/** a receipt reference the caller knows ("DEV-1") is an identifier: blank it (same length, so offsets hold) before ANY entity or number is read, so "DEV" is not a customer and "1" is not a quantity */
const blankRefs = (text: string, refs?: Record<string, string>) => { let t = text; for (const ref of Object.keys(refs ?? {})) { const r = ref.toLowerCase(); for (let at = t.toLowerCase().indexOf(r); at >= 0; at = t.toLowerCase().indexOf(r, at + r.length)) t = t.slice(0, at) + " ".repeat(r.length) + t.slice(at + r.length); } return t; };
export function bind(rawText: string, book: Projection, intent: string | null, opts: BindOpts = {}): BindResult {
  const text = blankRefs(rawText, opts.receiptRefs);
  const need = (intent && NEEDS[intent]) || {}, errors: ValidationError[] = [], ctx: Ctx | null = opts.today ? { today: opts.today, tzOffsetMin: opts.tzOffsetMin } : null;
  const src = [...text.normalize("NFC").slice(0, 2000)], found = findEntities(text, book, { catalogue: opts.catalogue });
  const batch = findBatch(text), expiries = ctx ? findExpiry(text, ctx) : [], dates = ctx ? findDates(text, ctx) : [], gs1 = findGs1(text);
  // blank out names, barcodes, batch ids and dates so their digits are never read as quantities or money (offsets stay the same)
  const mask = (sp: { start: number; end: number }) => { for (let i = sp.start; i < Math.min(sp.end, src.length); i++) src[i] = " "; };
  [...found.products, ...found.customers, ...found.barcodes, ...batch, ...expiries.map((e) => e.date), ...dates].forEach((e) => mask(e.span));
  const num = analyseNumeric(src.join("")), modes = findPaymentModes(text), mv = decideMode(modes);
  // "Ramesh ne 500 diye cash": in a repayment with no goods in it, the one plain number is the money that was paid. It is read back in rupees before anything is saved.
  if (need.receivedAmount && !num.amounts.length && !num.quantities.length && num.bare.length === 1 && !found.products.length && !dates.some((d) => !d.relative)) {
    const b = num.bare[0]; if (!b.problem && b.milli >= 1000 && b.milli % 10 === 0) { num.amounts.push({ type: "MONEY", span: b.span, paise: b.milli / 10, role: "received", resolution: "deterministic" }); num.bare.length = 0; }
  }
  const toks = lex(src.join("")).toks, tokAt = (cp: number) => { let lo = 0, hi = toks.length; while (lo < hi) { const m = (lo + hi) >>> 1; if (toks[m].s < cp) lo = m + 1; else hi = m; } return lo; };
  const assoc: Association = { version: B2_VERSION, lines: [], amounts: num.amounts, errors, complete: false, ...(batch[0] ? { batch: batch[0] } : {}), ...(expiries[0] ? { expiry: expiries[0] } : {}), ...(found.barcodes[0] ? { barcode: found.barcodes[0] } : {}) };
  const d0 = dates.find((d) => !d.relative || d.relative !== "today") ?? dates[0]; if (d0) assoc.date = d0;

  // ---- numbers that could not be read: reported, never skipped
  for (const n of num.numbers) if (n.problem) errors.push(err(n.problem, { text: n.span.text }));
  for (const q of num.quantities) if (q.problem && !num.numbers.some((n) => n.problem && n.span.start === q.span.start)) errors.push(err(q.problem, { text: q.span.text }));
  for (const m of num.amounts) if (m.problem && !errors.some((e) => e.code === m.problem)) errors.push(err(m.problem, { text: m.span.text }));
  // ---- barcodes: an invalid one is never "close enough"
  for (const b of found.barcodes) if (!b.valid) errors.push(err("barcode_invalid", { text: b.digits, problem: b.problem ?? "" }));
  // ---- dates: only meaningful ones are kept, and a "kal" that could be either way is asked
  if (dates.some((d) => d.ambiguous && d.reasons.includes("KAL_YESTERDAY_OR_TOMORROW"))) errors.push(err("date_ambiguous"));
  if (expiries.some((e) => e.date.precision === "conflicting")) errors.push(err("expiry_conflict"));
  if (need.payment && need.payment !== "none" && dates.some((d) => d.relative && d.relative !== "today" && !d.ambiguous)) errors.push(err("backdate_unsupported"));
  void gs1;

  // ---- customer: exactly one, exactly resolved
  const custs = found.customers;
  if (custs.length > 1) { const ids = new Set(custs.flatMap((c) => c.candidates.map((x) => x.customerId))); if (ids.size > 1 || custs.some((c) => c.resolution !== "exact")) errors.push(err("incompatible_entities", { what: "more than one customer" })); }
  const cm: CustomerMention | undefined = custs[0];
  if (cm) { assoc.customer = cm; if (cm.resolution !== "exact") errors.push(err("ambiguous_customer", { names: cm.candidates.map((c) => c.name).slice(0, 5).join(" / "), text: cm.span.text })); else if (!book.customers.has(cm.chosen!.customerId)) errors.push(err("unauthorized_customer")); }
  else if (need.customer || mv.mode === "udhaar" || mv.mode === "split") errors.push(err(mv.mode === "udhaar" || mv.mode === "split" ? "customer_required_for_udhaar" : "missing_customer"));

  // ---- products and quantities
  const prods = found.products.filter((p) => !(p.resolution === "unresolved" && !p.candidates.length && !p.needsLocalProduct));
  for (const p of prods) {
    if (p.needsLocalProduct) errors.push(err("needs_local_product", { text: p.span.text, suggestions: p.candidates.map((c) => c.name).slice(0, 3).join(" / ") }));
    else if (p.resolution !== "exact") { const names = p.candidates.map((c) => c.name).slice(0, 6).join(" / "); errors.push(err(p.candidates.length > 1 ? "needs_variant" : "ambiguous_product", { names, text: p.span.text })); }
  }
  if (need.products && !prods.length) errors.push(err("missing_product"));
  // B3.4.4: "2 Parle-G becho cash". A bare whole number written directly beside a piece-counted product is that many pieces, but ONLY when every bare number in the sentence is
  // attached this way to its own product, every candidate of that product is a local piece-counted item, and the number is a plain integer. Otherwise it stays "unit_missing".
  if (need.quantity && prods.length && num.bare.length) {
    const plain = [...text.normalize("NFC")], gap = (a: number, b: number) => /^[\s]*$/.test(plain.slice(a, b).join("")), taken = new Set<ProductMention>(), made: { b: (typeof num.bare)[number]; q: QuantityEntity }[] = [];
    const countable = (p: ProductMention) => !p.needsLocalProduct && p.resolution !== "unresolved" && p.candidates.length > 0 && p.candidates.every((c) => c.local && book.products.get(c.productId)?.baseUnit === "pc");
    for (const b of num.bare) {
      if (b.problem || b.milli < 1000 || b.milli > 9_999_000 || b.milli % 1000 !== 0) break;
      const near = prods.filter((p) => countable(p) && !taken.has(p) && ((p.span.start >= b.span.end && gap(b.span.end, p.span.start)) || (b.span.start >= p.span.end && gap(p.span.end, b.span.start))));
      if (near.length !== 1) break; // none, or the number could belong to two items: never guess
      taken.add(near[0]); made.push({ b, q: { type: "QUANTITY", span: b.span, milli: b.milli, unit: "piece", dimension: "count", resolution: "deterministic", implicitUnit: "piece" } });
    }
    if (made.length === num.bare.length) { num.quantities.push(...made.map((m) => m.q)); num.quantities.sort((x, y) => x.span.start - y.span.start); num.bare.length = 0; }
  }
  const others = [...found.customers.map((c) => c.span), ...num.amounts.map((a) => a.span), ...modes.map((m) => m.span)];
  const pr = pair(prods, num.quantities, others, tokAt);
  assoc.lines = pr.lines;
  if (prods.length && num.quantities.length && !pr.ok) errors.push(err("association_unclear"));
  if (need.quantity && prods.length && !num.quantities.length) { for (const p of prods) errors.push(err(num.bare.length ? "unit_missing" : "missing_quantity", { name: p.chosen?.name ?? p.span.text })); }
  // a number with no unit left over beside bound quantities ("2 kg basmati rice and 3") is never dropped or guessed: it is asked about
  if (need.quantity && prods.length && num.quantities.length && num.bare.length) errors.push(err("unit_missing", { text: num.bare[0].span.text }));
  if (!prods.length && num.quantities.length && need.products) { /* quantity with no item: missing_product already reported */ }
  for (const l of assoc.lines) {
    if (!l.quantity || !l.product.chosen) continue;
    const info = book.products.get(l.product.chosen.productId); if (!info) { errors.push(err("ambiguous_product", { text: l.product.span.text })); continue; }
    const r = l.quantity.implicitUnit ? (info.baseUnit === "pc" ? { ok: true as const, baseQty: l.quantity.milli / 1000 } : { ok: false as const, problem: "unit_missing" as const, detail: "" }) : toBaseQty(l.quantity, { baseUnit: info.baseUnit, unitLabel: info.unitLabel }, opts.packs?.[info.productId] ?? []);
    if (r.ok) l.baseQty = r.baseQty; else errors.push(err(r.problem, { detail: r.detail ?? "", unit: l.quantity.unitRaw ?? "", name: info.name }));
  }

  let pendingQty: number | undefined;
  if (assoc.lines.length === 1 && !assoc.lines[0].product.chosen && assoc.lines[0].quantity && assoc.lines[0].product.candidates.length > 1 && assoc.lines[0].product.candidates.every((c) => c.local)) {
    const q = assoc.lines[0].quantity, rs = assoc.lines[0].product.candidates.map((c) => { const i = book.products.get(c.productId); return !i ? null : q.implicitUnit ? (i.baseUnit === "pc" ? q.milli / 1000 : null) : (() => { const t = toBaseQty(q, { baseUnit: i.baseUnit, unitLabel: i.unitLabel }, opts.packs?.[i.productId] ?? []); return t.ok ? t.baseQty : null; })(); });
    if (rs.every((x) => x !== null && x === rs[0])) pendingQty = rs[0] as number;
  }
  // ---- amounts: a role is never assumed
  const lineTotalOf = (l: LineBinding) => { const p = l.product.chosen && book.products.get(l.product.chosen.productId); return p && l.baseQty ? lineTotal(l.baseQty, p.ratePaise, p.rateBase) : null; };
  let paidPaise: number | undefined, boundTotal: number | undefined, boundUnit: number | undefined; const sale = need.payment === "sale";
  for (const a of num.amounts) {
    if (a.problem) continue;
    if (a.paise < 100 && (sale || need.payment === "repayment")) { errors.push(err("amount_unit_suspicious", { rupees: rupees(a.paise) })); continue; }
    const r = a.role;
    if (r === "refund" || r === "discount") { errors.push(err("unsupported_command", { reason: r })); continue; }
    if (r === "outstanding" && need.payment) { errors.push(err("amount_role_unclear", { rupees: rupees(a.paise) })); continue; }
    if (sale) {
      if (r === "received") { paidPaise = a.paise; continue; }
      if (r === "total") { const sum = assoc.lines.map(lineTotalOf); if (sum.every((x) => x !== null)) { const comp = (sum as number[]).reduce((x, y) => x + y, 0); if (comp !== a.paise) errors.push(err("price_mismatch", { said: rupees(a.paise), computed: rupees(comp) })); else boundTotal = a.paise; } else errors.push(err("ambiguous_amount", { rupees: rupees(a.paise) })); continue; }
      if (r === "unit_price") {
        // B2.6: a per-unit price must equal the shop's own rate for that unit (per piece, or per kg for a weighed item). It is never silently replaced; several lines make "each" unclear.
        if (assoc.lines.length !== 1) { errors.push(err("ambiguous_amount", { rupees: rupees(a.paise) })); continue; }
        const l = assoc.lines[0], p = l.product.chosen && book.products.get(l.product.chosen.productId); if (!p) continue;
        const sameBasis = p.baseUnit === "pc" ? p.rateBase === 1 : p.rateBase === 1000;
        if (sameBasis && p.ratePaise === a.paise) boundUnit = a.paise; else errors.push(err("price_mismatch", { said: rupees(a.paise), computed: rupees(p.ratePaise) }));
        continue;
      }
      // price_or_total, unspecified, conflicting: only a single count-item with quantity exactly 1 makes the two readings the same number
      const one = assoc.lines.length === 1 && assoc.lines[0].baseQty === 1 && (book.products.get(assoc.lines[0].product.chosen?.productId ?? "")?.baseUnit === "pc");
      if (r === "price_or_total" && one) { const p = book.products.get(assoc.lines[0].product.chosen!.productId)!; if (p.ratePaise !== a.paise) errors.push(err("price_mismatch", { said: rupees(a.paise), computed: rupees(p.ratePaise) })); continue; }
      // B2.6: "2 Parle-G for 20 rupees". The ledger charges the shop's own price, so the only reading that can be accepted is "this is the total the book will charge".
      // Accepted only when the stated amount EQUALS the computed total of every line. If it equals the per-unit price instead (and differs from the total) the person may mean a
      // discount, so it is asked. Anything else is a price mismatch. An explicit price is never replaced by the catalogue price.
      if (r === "price_or_total") {
        const sum = assoc.lines.map(lineTotalOf); if (sum.some((x) => x === null)) { errors.push(err("ambiguous_amount", { rupees: rupees(a.paise) })); continue; }
        const comp = (sum as number[]).reduce((x, y) => x + y, 0); if (comp === a.paise) { boundTotal = a.paise; continue; }
        const unitHit = assoc.lines.length === 1 && (() => { const p = book.products.get(assoc.lines[0].product.chosen!.productId)!; return lineTotal(p.rateBase, p.ratePaise, p.rateBase) === a.paise; })();
        errors.push(err(unitHit ? "ambiguous_amount" : "price_mismatch", { said: rupees(a.paise), computed: rupees(comp), rupees: rupees(a.paise) })); continue;
      }
      errors.push(err("ambiguous_amount", { rupees: rupees(a.paise) }));
    } else if (need.payment === "repayment") {
      if (r === "received") { if (prods.length || num.quantities.length) errors.push(err("incompatible_entities", { detail: "a repayment does not include goods; is this a new sale?" })); continue; }
      errors.push(err("amount_role_unclear", { rupees: rupees(a.paise) }));
    }
  }
  if (need.receivedAmount) { const got = num.amounts.filter((a) => !a.problem && a.role === "received"); if (!got.length && !errors.some((e) => e.code === "amount_role_unclear" || e.code === "amount_unit_suspicious")) errors.push(err(num.amounts.length ? "amount_role_unclear" : "missing_amount", { rupees: num.amounts[0] ? rupees(num.amounts[0].paise) : "" })); if (got.length > 1) errors.push(err("ambiguous_amount", { rupees: rupees(got[0].paise) })); }

  // ---- payment mode: CASH, UPI or UDHAAR; UPI only when the shopkeeper says the money is in
  const mp = modes.find((m) => m.mode !== "unsupported") ?? modes[0]; if (mp) assoc.payment = mp;
  if (need.payment && need.payment !== "none") {
    if (mv.problem) errors.push(err(mv.problem, { brand: mv.brand ?? "" }));
    else if (!mv.mode) errors.push(err("missing_payment_mode", { udhaarOk: need.payment === "sale" ? "1" : "" }));
    else if (need.payment === "repayment" && (mv.mode === "udhaar" || mv.mode === "split")) errors.push(err("incompatible_entities", { what: "a repayment cannot be udhaar" }));
    else if (sale && mv.mode === "split" && paidPaise === undefined) errors.push(err("missing_amount", { rupees: "" }));
    else if (sale && (mv.mode === "cash" || mv.mode === "upi") && paidPaise !== undefined) { /* "received" amount with a fully paid sale: it must equal the total (checked by the command preview) */ }
  }
  assoc.complete = errors.length === 0;
  return { assoc, ...(boundTotal !== undefined ? { statedTotalPaise: boundTotal } : {}), ...(boundUnit !== undefined ? { statedUnitPaise: boundUnit } : {}), ...(pendingQty !== undefined ? { pendingQty } : {}), modes, paid: mv.mode ? { via: mv.mode, paidVia: mv.paidVia, upiSource: mv.upiSource, brand: mv.brand } : undefined, paidPaise };
}
export type { MoneyEntity };
