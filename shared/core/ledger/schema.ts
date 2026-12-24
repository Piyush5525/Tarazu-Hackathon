// Strict validation of every event, used by the server before storing and by restore/import on the phone.
import { z } from "zod";
import { permissionCheck } from "./permissions";
import type { Ev, Role } from "./types";
import { canSee, type Policy } from "./permissions";
import { cleanBarcode } from "./barcode";
import { CUSTOMER_FIELDS, FIELD_MAX, editSetProblem } from "./customer";

const int = z.number().int().safe();
const nn = int.min(0).max(1_000_000_000_000);
const str = (n = 120) => z.string().trim().min(1).max(n);
const opt = (n = 200) => z.string().max(n).optional();
const id = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);

const bid = z.string().min(4).max(64).regex(/^[A-Za-z0-9_:.-]+$/);
const dateRec = z.object({ kind: z.enum(["expiry", "use_by", "best_before", "manufacture"]), raw: str(32), source: z.enum(["manual", "scan", "barcode", "supplier", "migration"]), verified: z.boolean() }).strict();
const batchMeta = z.object({ batchId: bid, lot: opt(40), expiry: dateRec.optional(), bestBefore: dateRec.optional(), manufactured: dateRec.optional(), noDate: z.boolean().optional(), receivedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }).strict();
const line = z.object({ productId: id, qtyBase: int.min(1).max(1_000_000_000), ratePaise: nn, rateBase: int.min(1).max(1_000_000), linePaise: nn, qtyLabel: opt(40),
  alloc: z.array(z.object({ batchId: bid, qty: int.min(1).max(1_000_000_000) }).strict()).max(20).optional() }).strict()
  .refine((l) => !l.alloc || (new Set(l.alloc.map((a) => a.batchId)).size === l.alloc.length && l.alloc.reduce((s, a) => s + a.qty, 0) <= l.qtyBase), "batch allocation cannot exceed the quantity sold, or repeat a batch");
const product = z.object({
  k: z.literal("PRODUCT_SAVED"), productId: id, name: str(80), nameHi: opt(80), sku: opt(40), aliases: z.array(str(60)).max(30),
  baseUnit: z.enum(["pc", "g", "ml"]), unitLabel: str(20), ratePaise: nn, rateBase: int.min(1).max(1_000_000), lowStockBase: nn,
  costPaise: nn.optional(), isNew: z.boolean().optional(), openingBase: nn.optional(),
  categoryId: id.optional(), variantOf: id.optional(), variantLabel: opt(40),
  category: opt(40), shelfLifeDays: int.min(1).max(3650).optional(), expiryTracked: z.boolean().optional(),
}).strict();
export const kinds = ["PRODUCT_SAVED", "CUSTOMER_SAVED", "SALE", "STOCK_IN", "STOCK_ADJUST", "CREDIT_GIVEN", "PAYMENT", "STOCK_COUNT", "BALANCE_SET", "REVERSAL", "RESOLUTION", "SUPPLIER_SAVED", "PURCHASE", "SUPPLIER_PAYMENT", "CATEGORY_SAVED", "UNIT_CONVERSION", "BARCODE_SET", "WITHHELD", "BARCODE_LINKED", "BATCH_OPEN", "BATCH_DATE_SET", "BATCH_RESERVE", "BATCH_STATUS", "POLICY_SET", "PAY_RECONCILE", "CUSTOMER_ALIAS", "CUSTOMER_EDIT"] as const;
const pline = z.object({ productId: id, qtyBase: int.min(1).max(1_000_000_000), unit: opt(20), unitQty: int.min(1).max(1_000_000).optional(), lineCostPaise: nn.optional() }).strict();

// customer profile values: `set` must already be in the stored form (customer.ts); `was` is what the author saw, possibly an old free-text value
const custVals = (strictName: boolean) => z.object({
  name: (strictName ? z.string().max(FIELD_MAX.name) : z.string().max(FIELD_MAX.name).nullable()).optional(),
  phone: z.string().max(FIELD_MAX.phone).nullable().optional(), altPhone: z.string().max(FIELD_MAX.altPhone).nullable().optional(),
  address: z.string().max(FIELD_MAX.address).nullable().optional(), note: z.string().max(FIELD_MAX.note).nullable().optional(),
}).strict();
const customerEdit = z.object({ k: z.literal("CUSTOMER_EDIT"), ver: z.literal(1), customerId: id, set: custVals(true), was: custVals(false) }).strict()
  .superRefine((d, ctx) => { const p = editSetProblem(d.set); if (p) ctx.addIssue({ code: "custom", message: p }); })
  .refine((d) => Object.keys(d.was).every((k) => k in d.set) && Object.keys(d.set).every((k) => k in d.was), "every changed field says what it was before")
  .refine((d) => Object.keys(d.set).every((k) => (CUSTOMER_FIELDS as readonly string[]).includes(k)), "only profile fields can be edited");

const payInfo = z.object({ method: z.enum(["cash", "upi", "udhaar"]), source: z.enum(["shopkeeper_attested", "customer_screen_seen", "app_notification_seen", "bank_statement"]).optional(), ref: opt(60) }).strict()
  .refine((p) => p.method !== "upi" || !!p.source, "a UPI payment needs to say who confirmed it")
  .refine((p) => p.method === "upi" || !p.source, "only UPI has a confirmation source");

export const DataSchema = z.discriminatedUnion("k", [
  product,
  z.object({ k: z.literal("CUSTOMER_SAVED"), customerId: id, name: str(80), phone: opt(20), note: opt(120), isNew: z.boolean().optional(), openingDuePaise: nn.optional() }).strict(),
  z.object({ k: z.literal("SALE"), customerId: id.optional(), lines: z.array(line).min(1).max(60), totalPaise: nn, paidPaise: nn, pay: payInfo.optional() }).strict()
    .refine((s) => !s.pay || (s.pay.method === "udhaar") === (s.paidPaise === 0), "udhaar means nothing was paid; cash or UPI means something was")
    .refine((s) => s.pay?.method !== "udhaar" || !!s.customerId, "udhaar needs a customer")
    .refine((s) => s.lines.reduce((a, l) => a + l.linePaise, 0) === s.totalPaise, "total must equal the sum of lines")
    .refine((s) => s.paidPaise <= s.totalPaise, "paid cannot exceed total")
    .refine((s) => s.paidPaise === s.totalPaise || !!s.customerId, "credit needs a customer"),
  z.object({ k: z.literal("STOCK_IN"), productId: id, qtyBase: int.min(1).max(1_000_000_000), costPaise: nn.optional(), supplier: opt(80), batch: batchMeta.optional() }).strict(),
  z.object({ k: z.literal("STOCK_ADJUST"), productId: id, deltaBase: int.min(-1_000_000_000).max(1_000_000_000).refine((n) => n !== 0), why: z.enum(["return", "damaged", "other", "write_off", "expired"]), batchId: bid.optional() }).strict(),
  z.object({ k: z.literal("CREDIT_GIVEN"), customerId: id, amountPaise: nn.refine((n) => n > 0), note: opt(80) }).strict(),
  z.object({ k: z.literal("PAYMENT"), customerId: id, amountPaise: nn.refine((n) => n > 0), ref: opt(60), pay: payInfo.refine((p) => p.method !== "udhaar", "a repayment is cash or UPI").optional() }).strict(),
  z.object({ k: z.literal("STOCK_COUNT"), productId: id, countedBase: nn }).strict(),
  z.object({ k: z.literal("BALANCE_SET"), customerId: id, duePaise: int.min(-1_000_000_000_000).max(1_000_000_000_000) }).strict(),
  z.object({ k: z.literal("SUPPLIER_SAVED"), supplierId: id, name: str(80), phone: opt(20), note: opt(120), isNew: z.boolean().optional() }).strict(),
  z.object({ k: z.literal("PURCHASE"), supplierId: id, lines: z.array(pline).min(1).max(60), totalPaise: nn.optional(), paidPaise: nn.optional(), invoiceRef: opt(40) }).strict()
    .refine((p) => p.paidPaise === undefined || p.totalPaise === undefined || p.paidPaise <= p.totalPaise, "paid cannot exceed total")
    .refine((p) => p.totalPaise === undefined || !p.lines.every((l) => l.lineCostPaise !== undefined) || p.lines.reduce((a, l) => a + (l.lineCostPaise ?? 0), 0) === p.totalPaise, "total must equal the sum of line costs"),
  z.object({ k: z.literal("SUPPLIER_PAYMENT"), supplierId: id, amountPaise: nn.refine((n) => n > 0), ref: opt(60) }).strict(),
  z.object({ k: z.literal("CATEGORY_SAVED"), categoryId: id, name: str(60), parentId: id.optional() }).strict(),
  z.object({ k: z.literal("UNIT_CONVERSION"), productId: id, unit: str(20), baseQty: int.min(1).max(1_000_000) }).strict(),
  z.object({ k: z.literal("BARCODE_SET"), productId: id, code: z.string().max(48).refine((c) => cleanBarcode(c) === c, "not a barcode"), off: z.boolean().optional() }).strict(),
  z.object({ k: z.literal("WITHHELD"), was: z.enum(kinds) }).strict(),
  z.object({ k: z.literal("REVERSAL"), targetId: z.string().min(8).max(64), refund: z.object({
    amountPaise: nn, method: z.enum(["cash", "upi", "none"]), dueChangePaise: int.min(-1_000_000_000_000).max(1_000_000_000_000),
    originalTotalPaise: nn, originalPaidPaise: nn, keptTotalPaise: nn, keptPaidPaise: nn,
    lines: z.array(z.object({ productId: id, qtyBase: int.min(1).max(1_000_000_000) }).strict()).min(1).max(60), keptSaleOpId: z.string().max(80).optional(),
  }).strict()
    .refine((r) => r.originalPaidPaise <= r.originalTotalPaise && r.keptPaidPaise <= r.keptTotalPaise, "paid cannot exceed total")
    .refine((r) => r.amountPaise === r.originalPaidPaise - r.keptPaidPaise, "refund must equal what was paid minus what is still paid")
    .refine((r) => (r.amountPaise > 0) === (r.method !== "none"), "method must match the amount").optional() }).strict(),
  z.object({ k: z.literal("RESOLUTION"), entity: z.string().min(3).max(80), decision: z.enum(["value", "keep_both", "ack"]), value: int.optional(), resolves: z.array(z.string().max(64)).max(40) }).strict(),
  z.object({ k: z.literal("BARCODE_LINKED"), gtin14: z.string().regex(/^\d{14}$/), productId: id, symbology: opt(24), origin: z.enum(["catalogue", "manual", "scan"]), catalogueRef: opt(80) }).strict(),
  z.object({ k: z.literal("BATCH_OPEN"), productId: id, batchId: bid, qtyBase: int.min(1).max(1_000_000_000), meta: batchMeta.omit({ batchId: true }).optional(), note: opt(120) }).strict(),
  z.object({ k: z.literal("BATCH_DATE_SET"), productId: id, batchId: bid, which: z.enum(["expiry", "best_before", "manufacture"]), date: dateRec.nullable() }).strict(),
  z.object({ k: z.literal("BATCH_RESERVE"), productId: id, batchId: bid, qty: int.min(-1_000_000_000).max(1_000_000_000).refine((n) => n !== 0), ref: opt(60) }).strict(),
  z.object({ k: z.literal("POLICY_SET"), helperRefund: z.object({ enabled: z.boolean(), maxPaise: nn }).strict().refine((r) => r.enabled || r.maxPaise === 0, "a disabled policy has no limit") }).strict(),
  z.object({ k: z.literal("CUSTOMER_ALIAS"), customerId: id, alias: str(40), op: z.enum(["add", "remove"]) }).strict(),
  customerEdit,
  z.object({ k: z.literal("PAY_RECONCILE"), targetId: z.string().min(8).max(64), status: z.enum(["matched", "failed"]), ref: opt(60), note: opt(120) }).strict(),
  z.object({ k: z.literal("BATCH_STATUS"), productId: id, batchId: bid, status: z.enum(["available", "quarantined", "damaged", "written_off"]) }).strict(),
]);

export const EvSchema = z.object({
  v: z.literal(1), id: z.string().min(8).max(64), opId: z.string().min(8).max(64), deviceId: z.string().min(4).max(64), seq: int.min(1),
  actorId: z.string().min(4).max(64), actorName: str(60), actorRole: z.enum(["owner", "helper"]), deviceName: str(60),
  at: int.min(0), vv: z.record(z.string().max(64), int.min(0)), reason: opt(300), data: DataSchema,
  /** Ed25519 signature of the event (see shared/core/sync/crypto.ts). sig covers the view a helper may hold; sigx covers the full event when it holds owner-only data. */
  sig: z.string().regex(/^[0-9a-f]{128}$/).optional(), sigx: z.string().regex(/^[0-9a-f]{128}$/).optional(),
}).strict().refine((e) => e.vv[e.deviceId] === e.seq, "vv must contain own seq");

export const parseEv = (x: unknown): { ok: true; ev: Ev } | { ok: false; error: string } => {
  const r = EvSchema.safeParse(x);
  return r.success ? { ok: true, ev: r.data as Ev } : { ok: false, error: r.error.issues.slice(0, 2).map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
};

/** What each role may write. Final dispute decisions, supplier payments and cost data are owner-only. */
export function allowed(role: Role, ev: Ev, denied: readonly string[] = []): string | null {
  const d = ev.data;
  if (d.k === "WITHHELD") return "a placeholder is never a writable entry";
  const p = permissionCheck(role, denied, d.k); if (p) return p;
  if (d.k === "RESOLUTION" && role !== "owner") return "only the owner can decide a dispute";
  if (d.k === "POLICY_SET" && role !== "owner") return "only the owner can change shop rules";
  if (d.k === "CUSTOMER_ALIAS" && role !== "owner") return "only the owner can add or remove a customer alias";
  if (d.k === "CUSTOMER_EDIT" && role !== "owner" && denied.includes("view_customers")) return "this person may not see customers, so cannot edit them";
  if (d.k === "PAY_RECONCILE" && role !== "owner") return "only the owner can reconcile payments";
  if (d.k === "BATCH_OPEN" && role !== "owner") return "only the owner can open lots from existing stock";
  if (role === "helper") {
    if (d.k === "SUPPLIER_PAYMENT") return "only the owner can pay a supplier";
    if (d.k === "PRODUCT_SAVED" && d.costPaise !== undefined) return "cost price is owner-only";
    if (d.k === "STOCK_IN" && d.costPaise !== undefined) return "cost price is owner-only";
    if (d.k === "PURCHASE" && (d.totalPaise !== undefined || d.paidPaise !== undefined || d.lines.some((l) => l.lineCostPaise !== undefined))) return "purchase cost and payment are owner-only";
  }
  return null;
}

/** The view a helper may hold by default: cost data removed, supplier payments replaced by a placeholder. The device signature `sig` covers exactly this view. */
export function redactFor(role: Role, ev: Ev): Ev {
  if (role === "owner") return ev;
  const d = ev.data;
  // the signature over the full entry goes too: whoever holds it could try out costs until one fits
  const { sigx: _x, ...open } = ev;
  if ((d.k === "PRODUCT_SAVED" || d.k === "STOCK_IN") && d.costPaise !== undefined) { const { costPaise: _c, ...rest } = d; return { ...open, data: rest as typeof d }; }
  if (d.k === "PURCHASE" && (d.totalPaise !== undefined || d.paidPaise !== undefined || d.lines.some((l) => l.lineCostPaise !== undefined))) {
    const { totalPaise: _t, paidPaise: _p, ...rest } = d;
    return { ...open, data: { ...rest, lines: d.lines.map(({ lineCostPaise: _l, ...l }) => l) } };
  }
  if (d.k === "SUPPLIER_PAYMENT") return { ...open, data: { k: "WITHHELD", was: "SUPPLIER_PAYMENT" } };
  return ev;
}

/** Per-person view: the default helper redaction, relaxed when the owner granted "view_costs". null = this person must not be sent the entry at all
 *  (it concerns customers / balances / stock they are not allowed to see). Used on every path that hands entries to a helper. */
export function viewFor(role: Role, policy: Policy, ev: Ev): Ev | null {
  if (role === "owner") return ev;
  const k = ev.data.k;
  if (!canSee(role, policy, "view_customers") && (k === "CUSTOMER_SAVED" || k === "CUSTOMER_ALIAS" || k === "CUSTOMER_EDIT")) return null;
  if (!canSee(role, policy, "view_balances") && (k === "CREDIT_GIVEN" || k === "PAYMENT" || k === "BALANCE_SET" || k === "PAY_RECONCILE" || (k === "RESOLUTION" && ev.data.entity.startsWith("due:")))) return null;
  if (!canSee(role, policy, "view_inventory") && (k === "STOCK_COUNT" || k === "STOCK_ADJUST" || k === "STOCK_IN" || k === "PURCHASE" || k === "SUPPLIER_SAVED" || k === "UNIT_CONVERSION" || k === "BATCH_OPEN" || k === "BATCH_DATE_SET" || k === "BATCH_RESERVE" || k === "BATCH_STATUS" || (k === "RESOLUTION" && ev.data.entity.startsWith("stock:")))) return null;
  return canSee(role, policy, "view_costs") ? ev : redactFor(role, ev);
}
