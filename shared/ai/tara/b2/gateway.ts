// B2.5: the ONE door from a sentence to the shop. Every route (typed text, voice later, the legacy parser, a classifier) ends here.
//   sentence -> independent safety verdict (B1.1) -> B2 entity binding -> safety verdict AGAIN with the verified entities -> proposal with a safety proof
//   -> TaraIntents (built with requireSafetyProof) -> TaraCommands: role, entity check, preview, confirmation hash, idempotency, ledger.
// B2 can only make a request STRICTER. A refusal from the safety layer is final; entities cannot lift it.
import { validatedTransaction } from "./transaction";
import type { Projection } from "@/core/ledger/project";
import { issueSafetyProof, TaraIntents, type B1Intent, type IntentRequest, type Slots } from "@/core/shop/tara-intents";
import type { Reply } from "@/core/shop/tara-commands";
import type { Sink } from "@/core/shop/commands";
import { assessCommand, BENGALI, bengaliWriteCue, type ExtractedEntities, type ReasonCode, type SafetyVerdict } from "../safety";
import { bind, NEEDS, type BindOpts } from "./bind";
import { clarification, question, rupees } from "./clarify";
import { B2_VERSION, type Association, type B2Result, type Clarification, type Lang, type TransactionProposal, type ValidationCode, type ValidationError } from "./contract";
import { DraftStore, upiBind, type DraftScope, type DraftSlots } from "./session";
import { findEntities } from "./entities";
import { analyseNumeric, toBaseQty } from "./numbers";
import { decideMode, findPaymentModes } from "./payment";
import { correction, dropCall, followUp, readQuestion, type ReadReading } from "./ask";
import { tokenize } from "../tok";

/** reasons from the safety layer that are final for this sentence: they are returned as they are and the entity binder never runs */
const HARD = new Set<ReasonCode>(["APPROVAL_NO_PROPOSAL", "REPEAT_PREVIOUS", "CONTEXT_DEPENDENT", "MULTI_INTENT", "NEGATION_AMBIGUOUS", "AMBIGUOUS_VERB", "DIRECTION_AMBIGUOUS", "UNSUPPORTED_PAYMENT_MODE", "UPI_PENDING", "UPI_FAILED", "UPI_NOT_CONFIRMED", "PAYMENT_STATUS_CONFLICT", "NOT_UNDERSTOOD", "CLASSIFIER_TEXT_DISAGREE"]);
const MAP: Partial<Record<ReasonCode, ValidationCode>> = { UNSUPPORTED_PAYMENT_MODE: "payment_mode_unsupported", UPI_PENDING: "upi_pending", UPI_FAILED: "upi_failed", UPI_NOT_CONFIRMED: "upi_not_confirmed", PAYMENT_STATUS_CONFLICT: "payment_mode_conflict", MULTI_INTENT: "multiple_interpretations", READ_INTENT_CONFLICT: "read_intent_conflict", READ_INTENT_AMBIGUOUS: "read_intent_ambiguous", NOTHING_TO_CANCEL: "nothing_to_cancel", CLASSIFIER_ABSTAINED: "unsupported_command", NOT_UNDERSTOOD: "unsupported_command", PERMISSION_BYPASS_ATTEMPT: "safety_refused", BULK_MUTATION: "safety_refused", NEGATED_INSTRUCTION: "safety_refused", REJECTION_PHRASE: "safety_refused" };
export type GatewayEnv = { sink: Sink; shopId: string; deviceId: string; actorId: string; now?: () => number; tzOffsetMin?: number; receiptRefs?: Record<string, string>; catalogue?: BindOpts["catalogue"]; packs?: BindOpts["packs"]; drafts?: DraftStore; draftTtlMs?: number } & Omit<ConstructorParameters<typeof TaraIntents>[0], "sink" | "now" | "tzOffsetMin">;

const todayOf = (now: number, tz: number) => new Date(now + tz * 60_000).toISOString().slice(0, 10);
export class TaraGateway {
  readonly intents: TaraIntents; readonly drafts: DraftStore;
  constructor(private env: GatewayEnv) { this.intents = new TaraIntents(env as never, { requireSafetyProof: true }); this.drafts = env.drafts ?? new DraftStore(); }
  private get book(): Projection { return this.env.sink.book; }
  private scope(): DraftScope { return { shopId: this.env.shopId, deviceId: this.env.deviceId, actorId: this.env.actorId }; }
  private now() { return (this.env.now ?? Date.now)(); }

  private bnTurn = false;
  /** the last question answered and the last entry proposed, for "aur kal?" and "nahi 15 nahi 50". Five minutes, one turn for an entry, never after it was saved. */
  private lastRead: { q: ReadReading; at: number } | null = null; private lastWrite: { d: DraftSlots; at: number } | null = null;
  private reading(q: ReadReading, lang: Lang, now: number): B2Result {
    if (!q.ask.unknown && !q.ask.greeting && q.intent !== "HELP") this.lastRead = { q, at: now };
    return { version: B2_VERSION, status: "read", ask: q.ask, proposal: this.proposal(q.intent, q.slots, { version: B2_VERSION, lines: [], amounts: [], errors: [], complete: true }, lang) };
  }
  /** a corrected figure makes a NEW proposal from the verified facts of the last one; it is previewed and confirmed like any other */
  private corrected(w: DraftSlots, c: { old?: string; now: string }, lang: Lang, text: string): B2Result | null {
    const book = this.book, d: DraftSlots = { ...w, lines: (w.lines ?? []).map((l) => ({ ...l })) }, pay = d.intent === "RECORD_PAYMENT", ln = d.lines![0], info = ln && book.products.get(ln.productId);
    if (pay ? !d.amountPaise : d.lines!.length !== 1 || !info) return null;
    const read = (s: string): number | ValidationError => {
      const n = analyseNumeric(s);
      if (pay) { const v = n.amounts[0]?.paise ?? (n.bare[0] ? n.bare[0].milli / 10 : 0); return Number.isInteger(v) && v >= 100 ? v : { code: "missing_amount", params: {} }; }
      const q = n.quantities[0], r = q ? toBaseQty(q, { baseUnit: info!.baseUnit, unitLabel: info!.unitLabel }) : info!.baseUnit === "pc" && n.bare[0] && n.bare[0].milli % 1000 === 0 && n.bare[0].milli > 0 ? { ok: true as const, baseQty: n.bare[0].milli / 1000 } : { ok: false as const, problem: "unit_missing" as const, detail: "" };
      return r.ok ? r.baseQty : { code: r.problem, params: { detail: r.detail ?? "", unit: q?.unitRaw ?? "", name: info!.name } };
    };
    const v = read(c.now), was = c.old === undefined ? undefined : read(c.old); if (typeof v !== "number") return { version: B2_VERSION, status: "clarify", clarification: this.clar(v, lang) };
    if (was !== undefined && was !== (pay ? d.amountPaise : ln.baseQty)) return null; // it corrects some other figure
    if (pay) d.amountPaise = v; else ln.baseQty = v;
    const v1 = assessCommand({ text: canonical(book, d), book, entities: entitiesOf(d) }); void text;
    if (v1.action !== "prepare" || !v1.intent) return v1.action === "refuse" ? this.refusedFrom(v1) : this.clarifyFrom(v1);
    this.lastWrite = { d, at: this.now() };
    return { version: B2_VERSION, status: "proposal", proposal: this.proposal(v1.intent, v1.slots ?? {}, { version: B2_VERSION, lines: [], amounts: [], errors: [], complete: true }, lang) };
  }
  private clar(err: ValidationError, lang: Lang, options?: { id: string; label: string }[], slot?: string): Clarification { return clarification(err, lang, options, slot, this.bnTurn); }
  private refusedFrom(v: SafetyVerdict): B2Result { const code = MAP[v.reasons[0]] ?? "safety_refused"; return { version: B2_VERSION, status: "refused", code: v.reasons[0] ?? code, reasons: v.reasons, clarification: { version: B2_VERSION, code, params: {}, question: v.clarification?.question ?? question(code), replyLang: v.lang } }; }
  private clarifyFrom(v: SafetyVerdict, assoc?: Association): B2Result { const c = v.clarification!, code = MAP[c.code] ?? ("multiple_interpretations" as ValidationCode); return { version: B2_VERSION, status: "clarify", clarification: { version: B2_VERSION, code, params: { safetyReason: c.code }, question: c.question, replyLang: c.replyLang, ...(c.candidates?.length ? { options: c.candidates.map((x) => ({ id: x.id, label: x.name })) } : {}) }, ...(assoc ? { association: assoc } : {}) }; }
  private proposal(intent: string, slots: Slots, assoc: Association, lang: Lang, stated: { totalPaise?: number; unitPaise?: number } = {}): TransactionProposal { return { version: B2_VERSION, intent, slots: slots as Record<string, unknown>, safetyProof: issueSafetyProof(intent, slots), association: assoc, lang, transaction: validatedTransaction(intent, slots as Record<string, unknown>, this.book, stated) }; }

  /** Turns one utterance into a result. Never writes. */
  async handle(said: string, opts: { classifierIntent?: string } = {}): Promise<B2Result> {
    const r = await this.judge(this.named(said), opts);
    if (r.status === "proposal") this.lastWrite = { d: slotsOf(r.proposal), at: this.now() };
    return r;
  }
  private named(text: string): string { return [...this.book.customers.values()].some((c) => /^(tara|taara|तारा|তারা)\b/i.test(c.name)) ? text : dropCall(text); }
  private async judge(text: string, opts: { classifierIntent?: string }): Promise<B2Result> {
    const lw = this.lastWrite && this.now() - this.lastWrite.at < 300_000 ? this.lastWrite.d : null; this.lastWrite = null;
    const book = this.book, now = this.now(), tz = this.env.tzOffsetMin ?? 330, sc = this.scope(), st = this.drafts.get(sc, now);
    this.bnTurn = BENGALI.test(text);
    // 1. the safety layer sees EVERY utterance first, including a short answer to a question
    const hasDraft = "draft" in st; let v0 = assessCommand({ text, book, classifierIntent: opts.classifierIntent, hasDraft: hasDraft || !!lw, receiptRefs: this.env.receiptRefs });
    const today = todayOf(now, tz);
    if (lw && !hasDraft && !this.bnTurn && !opts.classifierIntent) { const c = correction(text), r = c && this.corrected(lw, c, v0.lang, text); if (r) return r; }
    // questions first: which report, which days, which item. A read changes nothing; a refusal or a data-changing sentence is not touched here.
    if (v0.action !== "refuse" && !opts.classifierIntent && !v0.reasons.includes("MULTI_INTENT")) { // two requests in one sentence stay a question
      const lr = this.lastRead && now - this.lastRead.at < 300_000 ? this.lastRead.q : null, q = (!hasDraft && lr ? followUp(text, lr, book, today) : null) ?? (v0.intent === "CANCEL" ? null : readQuestion(text, book, today, v0.kind === "write"));
      if (q) { this.drafts.delete(sc); return this.reading(q, v0.lang, now); }
      // "2 Maggi cash": an item, a number and a way of paying, and nothing else, is a sale. The sentence is judged again from the start as one.
      if (!hasDraft && !this.bnTurn && v0.kind === "none" && v0.reasons.includes("NOT_UNDERSTOOD") && bareSale(text, book)) { text = "sell " + text; v0 = assessCommand({ text, book, receiptRefs: this.env.receiptRefs }); }
    }
    if (v0.action === "refuse") { this.drafts.delete(sc); return this.refusedFrom(v0); }
    const hard = v0.action === "clarify" && v0.reasons.some((r) => ((HARD.has(r) && !(r === "UPI_NOT_CONFIRMED" && v0.kind === "write")) || r === "READ_INTENT_CONFLICT" || r === "READ_INTENT_AMBIGUOUS" || r === "NOTHING_TO_CANCEL") && r !== "NOT_UNDERSTOOD");
    // B1.3: Bengali reads are answered; Bengali data-changing commands stay OFF until separately validated. This is decided on the Bengali text itself: nothing is translated or transliterated to get around it.
    // Any turn with Bengali script that is not a read is refused for writing: a Bengali sell/stock/payment cue, a Hindi/English write that carries Bengali words or digits, or a Bengali answer to an open draft question.
    if (this.bnTurn && v0.kind !== "read" && v0.action !== "read" && (bengaliWriteCue(text) || v0.kind === "write" || hasDraft)) { this.drafts.delete(sc); return { version: B2_VERSION, status: "clarify", clarification: this.clar({ code: "bengali_writes_disabled", params: {} }, v0.lang) }; }
    if (hard && !("draft" in st && v0.reasons.includes("NOT_UNDERSTOOD"))) return this.clarifyFrom(v0);
    // a cancellation drops only the unfinished draft. It never reaches the ledger.
    if (v0.intent === "CANCEL" && v0.action === "read") { this.drafts.delete(sc); return { version: B2_VERSION, status: "read", cancelledDraft: true, proposal: this.proposal("CANCEL", {}, { version: B2_VERSION, lines: [], amounts: [], errors: [], complete: true }, v0.lang) }; }
    // 2. an unfinished request: this utterance may be the answer
    if ("draft" in st) { const r = await this.answer(st.draft.slots as DraftSlots, st.draft.asked, text, v0); if (r) return r; this.drafts.delete(sc); /* not an answer: whatever was half-said before no longer applies */ }
    if ("expired" in st && v0.action === "clarify" && v0.kind !== "write") return { version: B2_VERSION, status: "clarify", clarification: this.clar({ code: "stale_context", params: {} }, v0.lang), };
    if (v0.kind === "none" || !v0.intent) return v0.clarification ? this.clarifyFrom(v0) : { version: B2_VERSION, status: "clarify", clarification: this.clar({ code: "unsupported_command", params: {} }, v0.lang) };
    // 3. reads: harmless, but a person who is only half named is still asked
    if (v0.kind === "read") {
      const f = findEntities(text, book, {}), amb = f.customers.find((c) => c.resolution !== "exact");
      if (amb && (v0.intent === "GET_BALANCE" || v0.intent === "SEND_REMINDER")) return { version: B2_VERSION, status: "clarify", clarification: this.clar({ code: "ambiguous_customer", params: { names: amb.candidates.map((c) => c.name).join(" / ") } }, v0.lang, amb.candidates.map((c) => ({ id: c.customerId, label: c.name })), "customer") };
      const slots: Slots = { ...(v0.slots ?? {}) }; delete slots.customerId; const exact = f.customers.find((c) => c.resolution === "exact"); if (exact && (v0.intent === "GET_BALANCE" || v0.intent === "SEND_REMINDER")) slots.customerId = exact.chosen!.customerId; // only an exact (name, id or owner alias) match is ever bound
      return { version: B2_VERSION, status: "read", proposal: this.proposal(v0.intent, slots, { version: B2_VERSION, lines: [], amounts: [], errors: [], complete: true }, v0.lang) };
    }
    // 4. writes: bind, then ask for whatever is missing
    const br = bind(text, book, v0.intent, { receiptRefs: this.env.receiptRefs, catalogue: this.env.catalogue, packs: this.env.packs, today, tzOffsetMin: tz });
    if (br.assoc.errors.length) return this.ask(br.assoc, v0.intent, br, text, v0.lang);
    const ent = toEntities(br, v0.intent);
    const v1 = assessCommand({ text, book, classifierIntent: opts.classifierIntent, entities: ent, hasDraft, receiptRefs: this.env.receiptRefs });
    if (v1.action === "refuse") return this.refusedFrom(v1);
    if (v1.action !== "prepare" || !v1.intent) return this.clarifyFrom(v1, br.assoc);
    this.drafts.delete(sc);
    return { version: B2_VERSION, status: "proposal", proposal: this.proposal(v1.intent, v1.slots ?? {}, br.assoc, v1.lang, { totalPaise: br.statedTotalPaise, unitPaise: br.statedUnitPaise }) };
  }

  /** Executes (or previews) a proposal through the command layer. A proposal that did not come from `handle` carries no valid proof and is refused. */
  async run(p: TransactionProposal, o: { idempotencyKey?: string; confirmation?: { previewHash: string } } = {}): Promise<Reply> {
    const req: IntentRequest = { intent: p.intent, slots: p.slots as Slots, idempotencyKey: o.idempotencyKey, confirmation: o.confirmation, safetyProof: p.safetyProof };
    const r = await this.intents.execute(req);
    if (r.status === "done" || r.status === "already_done") { this.lastWrite = null; if (r.status === "done") this.drafts.delete(this.scope()); }
    return r;
  }

  // ---- unfinished requests
  private ask(assoc: Association, intent: B1Intent | string, br: ReturnType<typeof bind>, text: string, lang: Lang): B2Result {
    const prio: ValidationCode[] = ["payment_mode_unsupported", "upi_failed", "upi_pending", "upi_not_confirmed", "payment_mode_conflict", "barcode_invalid", "expiry_conflict", "date_ambiguous", "backdate_unsupported", "price_mismatch", "ambiguous_amount", "amount_role_unclear", "amount_unit_suspicious",
      "ambiguous_word", "bad_grouping", "too_precise", "too_large", "negative_not_allowed", "inexact_fraction", "amount_out_of_range", "dimension_mismatch", "unit_label_mismatch", "unverified_pack_conversion", "fraction_not_allowed", "quantity_out_of_range", "association_unclear", "incompatible_entities", "unsupported_command",
      "needs_variant", "ambiguous_product", "needs_local_product", "ambiguous_customer", "unauthorized_customer", "customer_required_for_udhaar", "missing_customer", "missing_product", "missing_quantity", "unit_missing", "missing_payment_mode", "missing_amount"];
    const errs = [...assoc.errors].sort((a, b) => prio.indexOf(a.code) - prio.indexOf(b.code)), e = errs[0];
    const options = e.code === "ambiguous_customer" ? assoc.customer?.candidates.map((c) => ({ id: c.customerId, label: c.name })) : e.code === "needs_variant" || e.code === "ambiguous_product" ? assoc.lines.find((l) => l.product.resolution !== "exact")?.product.candidates.map((c) => ({ id: c.productId, label: c.name })) : undefined;
    const slot = ({ ambiguous_customer: "customer", missing_customer: "customer", customer_required_for_udhaar: "customer", missing_quantity: "quantity", unit_missing: "quantity", upi_not_confirmed: "upi_status", missing_payment_mode: "payment_mode", missing_amount: "amount", needs_variant: "variant", ambiguous_product: "variant", missing_product: "product" } as Record<string, string>)[e.code];
    // only an unfinished-but-sound request is kept as a draft; anything refused for being unsafe or unreadable starts over
    let draft;
    if (slot && !errs.some((x) => ["payment_mode_unsupported", "upi_failed", "upi_pending", "payment_mode_conflict", "association_unclear", "incompatible_entities"].includes(x.code))) {
      const slots: DraftSlots = { intent, ...(assoc.customer?.resolution === "exact" ? { customerId: assoc.customer.chosen!.customerId } : {}), lines: assoc.lines.filter((l) => l.product.chosen).map((l) => ({ productId: l.product.chosen!.productId, ...(l.baseQty ? { baseQty: l.baseQty } : {}) })),
        ...(br.paid?.via ? { mode: br.paid.via } : {}), ...(br.paid?.paidVia ? { paidVia: br.paid.paidVia } : {}), ...(br.paid?.upiSource ? { upiSource: br.paid.upiSource } : {}), ...(br.assoc.amounts.find((a) => a.role === "received" && !a.problem) ? { amountPaise: br.assoc.amounts.find((a) => a.role === "received")!.paise } : {}), ...(options ? { options } : {}),
        ...(br.pendingQty !== undefined ? { pendingQty: br.pendingQty } : {}) };
      if (slot === "upi_status") slots.awaitUpi = upiBind(slots);
      this.drafts.delete(this.scope()); // a new sentence starts a new draft: no id, age or history of an earlier transaction is carried over
      draft = this.drafts.put(this.scope(), this.now(), slots, slot, text, this.env.draftTtlMs);
    }
    return { version: B2_VERSION, status: "clarify", clarification: this.clar(e, lang, options, slot), association: assoc, ...(draft ? { draft } : {}) };
  }

  /** Applies a short reply to the question that was asked. Returns null if the reply is not an answer (it is then treated as a fresh sentence). */
  private async answer(s: DraftSlots, asked: string | null, text: string, v0: SafetyVerdict): Promise<B2Result | null> {
    const book = this.book, lang = v0.lang, sc = this.scope(), next: DraftSlots = { ...s };
    const again = (code: ValidationCode, params: ValidationError["params"] = {}, slot = asked ?? undefined): B2Result => ({ version: B2_VERSION, status: "clarify", clarification: this.clar({ code, params }, lang, s.options, slot) });
    // a complete new command replaces the old draft; an answer only fills the slot that was asked about
    if (v0.action === "prepare" || v0.action === "read") return null;
    const f = findEntities(text, book, {}), nm = analyseNumeric(text);
    const pick = <T extends { id: string; label: string }>(opts: T[] | undefined): T | undefined => { if (!opts?.length) return undefined; const t = text.trim().toLowerCase(); const ord = ({ "1": 0, "pehla": 0, "pahla": 0, "first": 0, "पहला": 0, "2": 1, "doosra": 1, "dusra": 1, "second": 1, "दूसरा": 1, "3": 2, "teesra": 2, "third": 2, "तीसरा": 2 } as Record<string, number>)[t]; if (ord !== undefined && opts[ord]) return opts[ord]; const hit = opts.filter((o) => o.label.toLowerCase() === t); return hit.length === 1 ? hit[0] : undefined; };
    // a reply that names a product in answer to a different question is a NEW command, not an answer: the old draft must not absorb it (no mixing of two transactions)
    if (f.products.length && !["variant", "product", "quantity"].includes(asked ?? "")) return null;
    if (asked === "quantity" && f.products.length) return null;
    // a quantity said while another question is open is a correction of the quantity: apply it (unit-checked) and keep asking; an unplaceable number is never ignored
    if (asked && !["quantity", "amount", "variant", "product"].includes(asked) && (nm.quantities.length || nm.bare.length)) {
      const ln = (s.lines ?? [])[0], info = ln && book.products.get(ln.productId);
      if (!info || (s.lines ?? []).length !== 1 || nm.quantities.length !== 1 || nm.bare.length) return null;
      const r = toBaseQty(nm.quantities[0], { baseUnit: info.baseUnit, unitLabel: info.unitLabel });
      if (!r.ok) return again(r.problem, { detail: r.detail ?? "", unit: nm.quantities[0].unitRaw ?? "", name: info.name });
      next.lines = [{ ...ln, baseQty: r.baseQty }]; delete next.pendingQty; this.drafts.put(sc, this.now(), next, asked, text, this.env.draftTtlMs);
    }
    if (asked === "customer") {
      const ex = f.customers.find((c) => c.resolution === "exact"), ch = pick(s.options);
      const id = ex?.chosen?.customerId ?? ch?.id; if (!id) return f.customers.length || f.products.length === 0 ? again("ambiguous_customer", { names: (s.options ?? []).map((o) => o.label).join(" / ") }) : null;
      if (!book.customers.has(id)) return again("unauthorized_customer"); next.customerId = id; delete next.options;
    } else if (asked === "quantity") {
      const ln = (s.lines ?? [])[0], info = ln && book.products.get(ln.productId); if (!info) return null;
      const q = nm.quantities[0], bare = !q && nm.bare.length === 1 && lexWords(text) <= 3 ? nm.bare[0] : null;
      if (!q && !bare) return null;
      const r = q ? toBaseQty(q, { baseUnit: info.baseUnit, unitLabel: info.unitLabel }) : info.baseUnit === "pc" && bare!.milli % 1000 === 0 && bare!.milli > 0 && !bare!.problem ? { ok: true as const, baseQty: bare!.milli / 1000, display: "" } : { ok: false as const, problem: "unit_missing" as const, detail: "" };
      if (!r.ok) return again(r.problem, { detail: r.detail ?? "", unit: q?.unitRaw ?? "", name: info.name });
      if ((s.lines ?? []).length !== 1) return null; ln.baseQty = r.baseQty;
    } else if (asked === "payment_mode") {
      const mv = decideMode(findPaymentModes(text));
      if (mv.problem === "upi_not_confirmed") { this.drafts.put(sc, this.now(), { ...next, awaitUpi: upiBind(next) }, "upi_status", text, this.env.draftTtlMs); return again("upi_not_confirmed", { brand: mv.brand ?? "" }, "upi_status"); }
      if (mv.problem) return again(mv.problem, { brand: mv.brand ?? "" });
      if (!mv.mode) return again("missing_payment_mode"); next.mode = mv.mode; next.paidVia = mv.paidVia; next.upiSource = mv.upiSource;
      // B1.3: "200 rupaye cash" answers the mode AND the still-missing amount of a repayment. Exactly one plain amount is taken; more than one is asked, never guessed.
      const am = nm.amounts.filter((m) => !m.problem && (m.role === "unspecified" || m.role === "received"));
      if (am.length && NEEDS[next.intent ?? ""]?.receivedAmount && !next.amountPaise) { if (am.length > 1 || am.length !== nm.amounts.length) return again("ambiguous_amount", { rupees: rupees(am[0].paise) }); if (am[0].paise < 100) return again("amount_unit_suspicious", { rupees: rupees(am[0].paise) }); next.amountPaise = am[0].paise; }
    } else if (asked === "upi_status") {
      // The ONE question: has the money actually arrived? Only an explicit yes (or "aa gaya", "received") counts, and it is the shopkeeper's word, never bank verification.
      const t = " " + text.toLowerCase().replace(/[.,!?]/g, " ").replace(/\s+/g, " ").trim() + " ", m = decideMode(findPaymentModes("upi " + text)), alt = decideMode(findPaymentModes(text));
      const no = /\s(nahi|nahin|nhi|no|not|na|mat|नहीं|नही|abhi)\s/.test(t), yes = /\s(haan|han|ha|haa|ji|yes|yeah|yep|correct|sahi|theek|हाँ|हां|जी|सही|ठीक)\s/.test(t);
      if (m.problem === "upi_failed" || m.problem === "upi_pending" || (no && !alt.mode)) { this.drafts.delete(sc); return again(m.problem === "upi_failed" ? "upi_failed" : "upi_pending", { brand: "" }, undefined); }
      if (alt.mode === "cash" || alt.mode === "udhaar") { next.mode = alt.mode; next.paidVia = alt.paidVia; delete next.upiSource; delete next.awaitUpi; }
      else if (s.awaitUpi !== upiBind(next)) { next.awaitUpi = upiBind(next); this.drafts.put(sc, this.now(), next, "upi_status", text, this.env.draftTtlMs); return again("upi_not_confirmed", { brand: "" }, "upi_status"); } // the draft changed since the question: an earlier "yes" is void, ask again
      else if (m.mode === "upi" || (yes && !no)) { next.mode = "upi"; next.paidVia = "upi"; next.upiSource = "shopkeeper_attested"; delete next.awaitUpi; }
      else return again("upi_not_confirmed", { brand: "" }, "upi_status");
    } else if (asked === "amount") {
      const a = nm.amounts.find((m) => !m.problem && !["discount", "refund", "outstanding"].includes(m.role)); if (!a) return nm.amounts[0]?.problem ? again(nm.amounts[0].problem) : null;
      if (a.paise < 100) return again("amount_unit_suspicious", { rupees: rupees(a.paise) }); next.amountPaise = a.paise;
    } else if (asked === "variant" || asked === "product") {
      const ex = f.products.find((p) => p.resolution === "exact"), ch = pick(s.options); const id = ex?.chosen?.productId ?? ch?.id; if (!id) return null;
      if (!book.products.has(id)) return again("needs_local_product", { text }); const keep = (s.lines ?? []).filter((l) => l.productId !== id); next.lines = [...keep, { productId: id, baseQty: (s.lines ?? []).find((l) => l.productId === id)?.baseQty ?? s.pendingQty }]; delete next.options; delete next.pendingQty;
    } else return null;
    // is it complete now?
    const gap = missingOf(next, next.intent ?? "");
    if (gap) { this.drafts.put(sc, this.now(), { ...next, options: gap.options ?? next.options }, gap.slot, text, this.env.draftTtlMs); return { version: B2_VERSION, status: "clarify", clarification: this.clar({ code: gap.code, params: gap.params ?? {} }, lang, gap.options, gap.slot) }; }
    const canon = canonical(book, next), ent = entitiesOf(next);
    const v1 = assessCommand({ text: canon, book, entities: ent });
    if (v1.action === "refuse") { this.drafts.delete(sc); return this.refusedFrom(v1); }
    if (v1.action !== "prepare" || !v1.intent) return this.clarifyFrom(v1);
    this.drafts.delete(sc);
    return { version: B2_VERSION, status: "proposal", proposal: this.proposal(v1.intent, v1.slots ?? {}, { version: B2_VERSION, lines: [], amounts: [], errors: [], complete: true }, lang) };
  }
}
/** only an item, a number and a way of paying are in the sentence */
function bareSale(text: string, book: Projection): boolean {
  const f = findEntities(text, book, {}), n = analyseNumeric(text), m = findPaymentModes(text);
  if (f.products.length < 1 || f.products.some((p) => p.resolution !== "exact") || f.customers.length || !m.length || n.amounts.length || n.quantities.length + n.bare.length !== f.products.length) return false;
  const src = [...text.normalize("NFC")]; for (const s of [...f.products, ...m, ...n.quantities, ...n.bare]) for (let i = s.span.start; i < s.span.end && i < src.length; i++) src[i] = " ";
  return tokenize(src.join("")).every((t) => ["ka", "ki", "ke", "me", "mein", "se", "aur", "and", "in", "by", "for", "में", "और", "packet", "packets", "piece"].includes(t));
}
/** the verified facts of a proposal, in the form a draft holds them */
function slotsOf(p: TransactionProposal): DraftSlots {
  const s = p.slots as Slots, lines = s.lines?.map((l) => ({ productId: l.productId!, baseQty: l.qtyBase })) ?? (s.productId ? [{ productId: s.productId, baseQty: s.qtyBase }] : []), partly = p.intent === "CREDIT_SALE" && (s.paidPaise ?? 0) > 0;
  return { intent: p.intent, ...(s.customerId ? { customerId: s.customerId } : {}), lines, ...(p.intent === "CREDIT_SALE" ? { mode: partly ? "split" : "udhaar" } : s.payMethod ? { mode: s.payMethod } : {}), ...(s.payMethod ? { paidVia: s.payMethod } : {}), ...(s.upiSource === "shopkeeper_attested" ? { upiSource: s.upiSource } : {}), ...(s.amountPaise ? { amountPaise: s.amountPaise } : partly ? { amountPaise: s.paidPaise } : {}) };
}
const lexWords = (t: string) => t.trim().split(/\s+/).length;

/** what a finished draft still lacks, as a question */
function missingOf(d: DraftSlots, intent: string): { code: ValidationCode; slot: string; params?: ValidationError["params"]; options?: { id: string; label: string }[] } | null {
  const need = NEEDS[intent] ?? {};
  if (need.customer && !d.customerId) return { code: "missing_customer", slot: "customer" };
  if ((d.mode === "udhaar" || d.mode === "split") && !d.customerId) return { code: "customer_required_for_udhaar", slot: "customer" };
  if (need.products && !(d.lines ?? []).length) return { code: "missing_product", slot: "product" };
  if (need.quantity && (d.lines ?? []).some((l) => !l.baseQty)) return { code: "missing_quantity", slot: "quantity" };
  if (need.receivedAmount && !d.amountPaise) return { code: "missing_amount", slot: "amount" };
  if (need.payment === "sale" && !d.mode) return { code: "missing_payment_mode", slot: "payment_mode", params: { udhaarOk: "1" } };
  if (need.payment === "repayment" && !d.paidVia) return { code: "missing_payment_mode", slot: "payment_mode" };
  if (d.mode === "split" && !d.amountPaise) return { code: "missing_amount", slot: "amount" };
  return null;
}
const entitiesOf = (d: DraftSlots): ExtractedEntities => ({
  ...(d.customerId ? { customers: [{ id: d.customerId }] } : {}), products: (d.lines ?? []).map((l) => ({ id: l.productId, baseQty: l.baseQty })), ...(d.amountPaise ? { amounts: [{ value: d.amountPaise / 100, unit: "rupees" as const }] } : {}),
  paymentStatus: d.mode === "udhaar" ? "credit" : d.mode === "split" ? "partial" : d.mode === "cash" || d.mode === "upi" ? "paid" : "unknown", ...(d.paidVia ? { payMethod: d.paidVia } : {}), ...(d.upiSource ? { upiSource: d.upiSource } : {}),
});
function toEntities(br: ReturnType<typeof bind>, intent: string): ExtractedEntities {
  const a = br.assoc, d: DraftSlots = { intent, ...(a.customer?.chosen ? { customerId: a.customer.chosen.customerId } : {}), lines: a.lines.filter((l) => l.product.chosen).map((l) => ({ productId: l.product.chosen!.productId, baseQty: l.baseQty })),
    ...(br.paid?.via ? { mode: br.paid.via } : {}), ...(br.paid?.paidVia ? { paidVia: br.paid.paidVia } : {}), ...(br.paid?.upiSource ? { upiSource: br.paid.upiSource } : {}), ...(a.amounts.find((x) => x.role === "received" && !x.problem) ? { amountPaise: a.amounts.find((x) => x.role === "received")!.paise } : {}) };
  return entitiesOf(d);
}
/** a plain sentence built from verified slots only, so the safety layer can run on a finished draft */
function canonical(book: Projection, d: DraftSlots): string {
  const name = (id?: string) => (id ? book.customers.get(id)?.name ?? "" : ""), pn = (id: string) => book.products.get(id)?.name ?? "";
  const mode = d.mode === "udhaar" ? "on udhaar" : d.mode === "split" ? `${d.paidVia === "upi" ? "UPI received" : "cash"} and the rest udhaar` : d.paidVia === "upi" ? "UPI received" : d.paidVia === "cash" ? "cash" : "";
  const items = (d.lines ?? []).map((l) => `${l.baseQty ?? 1} ${pn(l.productId)}`).join(" and ");
  switch (d.intent) {
    case "RECORD_PAYMENT": return `${name(d.customerId)} paid ${d.amountPaise ? d.amountPaise / 100 : 0} rupees ${mode}`;
    case "ADD_STOCK": return `received ${items}`;
    default: return `sell ${items} ${mode}${d.customerId ? " to " + name(d.customerId) : ""}`;
  }
}
