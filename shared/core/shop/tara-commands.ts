// The typed command interface Tara (and any other assistant) uses to act on the shop. It is a thin layer over the existing business modules:
// it adds no accounting of its own. Rules that hold for every command:
//   * input is validated by a strict schema; unknown fields are refused
//   * the caller's ROLE decides what is allowed and what is visible (a helper never receives cost data)
//   * a WRITE is two-step: the first call returns a preview (all numbers computed by the ledger) and a hash of it. Only a call that carries
//     that same hash (the person pressed yes on exactly that preview) writes. If the shop changed in between, the hash differs and nothing is written.
//   * a write needs an idempotency key; repeating a key never writes twice
//   * disputes are reported, never resolved here: there is no command that writes a RESOLUTION
//   * nothing here is sent anywhere: reminders are drafts of text
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { z } from "zod";
import { mulDiv, inr } from "../ledger/money";
import { summarize, type Projection } from "../ledger/project";
import type { PayInfo, Role } from "../ledger/types";
import { auditAccounts, refundsOf } from "./accounting";
import { moneyFlow } from "./payments";
import { isUnbatched, projectBatches } from "./batches";
import { currentPolicy, policyViolations, refundBlockedLocally } from "./policy";
import type { CatalogueStore } from "./catalogue";
import { ShopCommands, type Fail, type Sink } from "./commands";

export type SyncSnapshot = { state: "idle" | "syncing" | "ok" | "offline" | "revoked" | "auth" | "error" | "unknown"; lastOkAt: number | null; pending: number; rejected: number; serverReachable: boolean | null; online: boolean; detail?: string };
export type ExpiryRow = { productId: string; name: string; batchId: string; severity: string; daysLeft: number | null; qty: number; reasonCode: string; needsReview: boolean; exactDate: boolean };
export type ReorderRow = { productId: string; name: string; recommendedQty: number; packs: number; priority: string; stockStatus: string; daysOfStockRemaining: number | null; currentStock: number; explanation: string; estimatedCostPaise: number | null; dataQuality: string[] };
/** Implemented over System A (`Tarazu_ML/System_A/live/port.ts`). Owner-only fields must already be redacted for a helper by the implementation; this layer removes them again as a second guard. */
export interface AnalyticsPort { expiry(viewer: Role): ExpiryRow[] | Promise<ExpiryRow[]>; reorder(viewer: Role): ReorderRow[] | Promise<ReorderRow[]> }
export type TaraEnv = {
  sink: Sink; catalogue?: CatalogueStore | null; now?: () => number; tzOffsetMin?: number; shopName?: string;
  sync?: () => SyncSnapshot; analytics?: AnalyticsPort;
};

export type ErrorCode = "idempotency_conflict" | "partial_transaction" | "unsupported_intent" | "missing_slot" | "negated" | "not_confirmed_by_parser" | "unknown_command" | "invalid_input" | "not_allowed" | "idempotency_key_required" | "confirmation_required" | "stale_preview" | "analytics_unavailable" | "not_found" | "ambiguous" | "refused";
export type Preview = { title: string; numbers: Record<string, number | string | boolean | null>; lines?: Record<string, unknown>[]; warnings: string[]; blocking: string[] };
export type Reply =
  | { status: "ok"; command: string; data: unknown }
  | { status: "needs_confirmation"; command: string; preview: Preview; previewHash: string }
  | { status: "done"; command: string; eventIds: string[]; result: Record<string, unknown> }
  | { status: "already_done"; command: string; eventIds: string[] }
  | { status: "refused"; command: string; code: ErrorCode | string; detail?: string; preview?: Preview; previewHash?: string };
export type Request = { command: string; input: unknown; idempotencyKey?: string; confirmation?: { previewHash: string } };

const id = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);
const qty = z.number().int().positive().max(1_000_000_000);
const paise = z.number().int().positive().max(1_000_000_000_000);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dateIn = z.object({ raw: z.string().min(1).max(40), source: z.enum(["manual", "ocr", "barcode", "migration"]).optional(), verified: z.boolean().optional() }).strict();
const lineIn = z.object({ productId: id, qtyBase: qty }).strict();
/** How money arrived. Exactly cash or UPI (Google Pay, PhonePe, Paytm, BHIM are all UPI). UPI must say who confirmed it: a link or QR shown to a customer is never a confirmation. */
const payIn = z.discriminatedUnion("method", [z.object({ method: z.literal("cash") }).strict(), z.object({ method: z.literal("upi"), source: z.enum(["shopkeeper_attested", "customer_screen_seen", "app_notification_seen", "bank_statement"]), ref: z.string().max(60).optional() }).strict()]);
const SCHEMAS = {
  "product.lookup": z.object({ query: z.string().min(1).max(80).optional(), barcode: z.object({ text: z.string().min(1).max(300), format: z.string().max(20).default("EAN13") }).strict().optional(), productId: id.optional() }).strict().refine((v) => !!(v.query || v.barcode || v.productId), "give query, barcode or productId"),
  "stock.receive": z.object({ productId: id, qtyBase: qty, costPaise: z.number().int().min(0).max(1_000_000_000_000).optional(), supplier: z.string().max(80).optional(),
    batch: z.union([z.object({ mode: z.literal("existing"), batchId: id }).strict(), z.object({ mode: z.literal("new"), lot: z.string().max(40).optional(), expiry: dateIn.optional(), bestBefore: dateIn.optional(), manufactured: dateIn.optional(), noDate: z.boolean().optional() }).strict(), z.object({ mode: z.literal("none") }).strict()]).optional() }).strict(),
  "sale.cash": z.object({ payment: payIn.optional(), customerId: id.optional(), lines: z.array(lineIn).min(1).max(60), allowUnbatched: z.boolean().optional(), overrideBatchIds: z.array(id).max(20).optional(), reason: z.string().max(120).optional() }).strict(),
  "sale.credit": z.object({ paidVia: payIn.optional(), customerId: id, lines: z.array(lineIn).min(1).max(60), paidPaise: z.number().int().min(0).max(1_000_000_000_000).default(0), allowUnbatched: z.boolean().optional(), overrideBatchIds: z.array(id).max(20).optional(), reason: z.string().max(120).optional() }).strict(),
  "payment.record": z.object({ payment: payIn.optional(), customerId: id, amountPaise: paise, allowAdvance: z.boolean().optional(), note: z.string().max(60).optional() }).strict(),
  "payment.reconcile": z.object({ targetId: z.string().min(8).max(64), status: z.enum(["matched", "failed"]), ref: z.string().max(60).optional(), note: z.string().max(120).optional() }).strict(),
  "customer.balance": z.object({ customerId: id.optional(), query: z.string().min(1).max(80).optional(), top: z.number().int().min(1).max(50).optional() }).strict(),
  "sale.return": z.object({ saleEventId: z.string().min(8).max(64), returns: z.array(lineIn).min(1).max(60), refundVia: z.enum(["cash", "upi"]).optional() }).strict(),
  "alerts.expiry": z.object({ maxRows: z.number().int().min(1).max(200).optional() }).strict(),
  "reorder.recommend": z.object({ maxRows: z.number().int().min(1).max(200).optional() }).strict(),
  "report.sales": z.object({ from: day, to: day, by: z.enum(["total", "day"]).default("total") }).strict(),
  "report.profit": z.object({ from: day, to: day }).strict(),
  "stock.report": z.object({ productId: id.optional(), lowOnly: z.boolean().optional(), maxRows: z.number().int().min(1).max(200).optional() }).strict(),
  "product.performance": z.object({ from: day, to: day, maxRows: z.number().int().min(1).max(100).optional() }).strict(),
  "help": z.object({}).strict(),
  "cancel": z.object({}).strict(),
  "policy.helper_refund": z.object({ enabled: z.boolean(), maxPaise: z.number().int().min(1).max(1_000_000_000_000).optional() }).strict().refine((v) => !v.enabled || v.maxPaise !== undefined, "turning it on needs a limit"),
  "sync.status": z.object({}).strict(),
  "reminder.draft": z.object({ customerId: id.optional(), minDuePaise: z.number().int().min(1).optional(), top: z.number().int().min(1).max(30).optional(), lang: z.enum(["en", "hi", "bn"]).default("en") }).strict(),
} as const;
export type CommandName = keyof typeof SCHEMAS;
export const COMMANDS = Object.keys(SCHEMAS) as CommandName[];
const WRITES = new Set<CommandName>(["stock.receive", "sale.cash", "sale.credit", "payment.record", "sale.return", "policy.helper_refund", "payment.reconcile"]);
/** who may call what. Visibility of cost is handled inside each command. */
export const ROLES: Record<CommandName, Role[]> = {
  "product.lookup": ["owner", "helper"], "stock.receive": ["owner", "helper"], "sale.cash": ["owner", "helper"], "sale.credit": ["owner", "helper"], "payment.record": ["owner", "helper"],
  "customer.balance": ["owner", "helper"], "sale.return": ["owner", "helper"], "alerts.expiry": ["owner", "helper"], "reorder.recommend": ["owner", "helper"],
  "report.sales": ["owner", "helper"], "report.profit": ["owner"], "stock.report": ["owner", "helper"], "product.performance": ["owner", "helper"], help: ["owner", "helper"], cancel: ["owner", "helper"], "policy.helper_refund": ["owner"], "payment.reconcile": ["owner"], "sync.status": ["owner", "helper"], "reminder.draft": ["owner", "helper"],
};
export type InputOf<C extends CommandName> = z.input<(typeof SCHEMAS)[C]>;

const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
const hash = (v: unknown) => bytesToHex(sha256(utf8ToBytes(canon(v)))).slice(0, 32);
const KEY = /^[A-Za-z0-9_-]{6,48}$/;
const refuse = (command: string, code: string, detail?: string, extra: Partial<Extract<Reply, { status: "refused" }>> = {}): Reply => ({ status: "refused", command, code, detail, ...extra });
/** opIds a write command uses, derived from its key alone (so a replay can be recognised before anything is planned). */
const opIdsOf = (name: CommandName, key: string): string[] =>
  name === "stock.receive" ? ["op-in_" + key] : name === "sale.cash" || name === "sale.credit" ? [key] : name === "payment.record" ? ["op-pay_" + key]
  : name === "sale.return" ? ["op-rev_" + key, "op-keep_" + key] : name === "policy.helper_refund" ? ["op-pol_" + key] : name === "payment.reconcile" ? ["op-rec_" + key] : [];
const MARK = /\[tara:([0-9a-f]{16})\]/;
/** Same key, same request: replay (safe). Same key, different request: explicit conflict, nothing written. */
function idemCheck(book: Projection, name: CommandName, key: string, fp: string): Reply | null {
  const ops = opIdsOf(name, key), found = book.events.filter((e) => ops.includes(e.opId));
  if (!found.length) return null;
  const marks = new Set(found.map((e) => MARK.exec(e.reason ?? "")?.[1] ?? "unmarked"));
  if (marks.size !== 1 || !marks.has(fp)) return refuse(name, "idempotency_conflict", "this key was already used for a different request; nothing was written. Use a new key for a new request.");
  if (name === "sale.return") { // the reversal and the replacement bill are two events: a crash between them must be visible, not hidden
    const rev = found.find((e) => e.data.k === "REVERSAL"), keptOp = rev && rev.data.k === "REVERSAL" ? rev.data.refund?.keptSaleOpId : undefined;
    if (keptOp && !found.some((e) => e.opId === keptOp)) return refuse(name, "partial_transaction", "the bill was cancelled but the replacement bill for the kept items was not saved. Ask the owner to review this bill.");
  }
  return { status: "already_done", command: name, eventIds: found.map((e) => e.id) };
}
const dayOf = (at: number, tz: number) => new Date(at + tz * 60_000).toISOString().slice(0, 10);

type Plan = { preview: Preview; run?: () => Promise<{ events: { id: string }[]; result?: Record<string, unknown> } | Fail>; opIds?: string[] };
type Ctx = { env: TaraEnv; sink: Sink; role: Role; cmd: ShopCommands; book: Projection; key: string; now: number; tz: number };

export class TaraCommands {
  constructor(private env: TaraEnv) {}
  private get role(): Role { return this.env.sink.role; }

  async execute(req: Request): Promise<Reply> {
    const name = req.command as CommandName;
    if (!(name in SCHEMAS)) return refuse(req.command, "unknown_command");
    if (!ROLES[name].includes(this.role)) return refuse(name, "not_allowed", `${name} is not available to a ${this.role}`);
    const parsed = SCHEMAS[name].safeParse(req.input);
    if (!parsed.success) return refuse(name, "invalid_input", parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; "));
    const input = parsed.data as never;
    const write = WRITES.has(name);
    if (write && !(req.idempotencyKey && KEY.test(req.idempotencyKey))) return refuse(name, "idempotency_key_required", "writes need a key of 6-48 letters, digits, - or _");
    const env = this.env, tz = env.tzOffsetMin ?? 330, now = (env.now ?? Date.now)();
    // every event a Tara write creates carries a fingerprint of the request that made it, so a repeated key can be told apart from a reused key
    const fp = hash({ command: name, input }).slice(0, 16), real = env.sink;
    const sink: Sink = { get role() { return real.role; }, get book() { return real.book; }, create: (d, o) => real.create(d, { ...o, reason: `${(o?.reason ?? "").slice(0, 270)} [tara:${fp}]`.trim() }) };
    if (write) {
      const same = idemCheck(sink.book, name, req.idempotencyKey!, fp);
      if (same) return same;
    }
    const ctx: Ctx = { env, sink, role: this.role, cmd: new ShopCommands(sink, env.catalogue ?? null, { tzOffsetMin: tz, now: env.now }), book: sink.book, key: req.idempotencyKey ?? "", now, tz };
    let plan: Plan | Reply;
    try { plan = await (HANDLERS[name] as (c: Ctx, i: unknown) => Promise<Plan | Reply>)(ctx, input); } catch (e) { return refuse(name, "refused", String((e as Error).message)); }
    if ("status" in plan) return plan;
    if (!write) return { status: "ok", command: name, data: plan.preview };
    const previewHash = hash({ name, role: this.role, input, preview: plan.preview });
    if (plan.preview.blocking.length) return refuse(name, plan.preview.blocking[0], "cannot be done as asked", { preview: plan.preview, previewHash });
    if (!req.confirmation) return { status: "needs_confirmation", command: name, preview: plan.preview, previewHash };
    if (req.confirmation.previewHash !== previewHash) return refuse(name, "stale_preview", "what was shown is no longer what would happen; ask the person again", { preview: plan.preview, previewHash });
    const out = await plan.run!();
    if ("problem" in out) return refuse(name, out.problem, out.detail, { preview: plan.preview, previewHash });
    return { status: "done", command: name, eventIds: out.events.map((e) => e.id), result: out.result ?? {} };
  }
}

// ---------------- handlers ----------------
const money = (n: number) => inr(n);
function conflictsOf(book: Projection, entity: string) { return book.conflicts.filter((c) => c.entity === entity && c.open); }
function findProducts(book: Projection, q: string) {
  const s = q.trim().toLowerCase(), out: { productId: string; name: string; score: number }[] = [];
  for (const p of book.products.values()) {
    const names = [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases].map((x) => x.toLowerCase()).filter(Boolean);
    const score = names.some((n) => n === s) ? 1 : names.some((n) => n.startsWith(s)) ? 0.8 : names.some((n) => n.includes(s)) ? 0.6 : 0;
    if (score) out.push({ productId: p.productId, name: p.name, score });
  }
  return out.sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1)).slice(0, 5);
}
function findCustomers(book: Projection, q: string) {
  const s = q.trim().toLowerCase();
  return [...book.customers.values()].filter((c) => c.name.toLowerCase().includes(s)).map((c) => ({ customerId: c.customerId, name: c.name })).slice(0, 5);
}
const productView = (c: Ctx, pid: string) => {
  const p = c.book.products.get(pid)!, st = c.book.stock.get(pid), bb = projectBatches(c.book, { viewer: c.role, tzOffsetMin: c.tz });
  return { productId: pid, name: p.name, baseUnit: p.baseUnit, unitLabel: p.unitLabel, ratePaise: p.ratePaise, rateBase: p.rateBase, stockBase: st?.value ?? 0, stockDisputed: !!st?.disputed,
    batches: (bb.byProduct.get(pid) ?? []).map((b) => ({ batchId: b.batchId, remaining: b.qtyRemainingRaw, status: b.status, unbatched: b.unbatched, expiry: b.expiry?.earliest ?? null, issues: b.issues.map((i) => i.code) })),
    ...(c.role === "owner" && p.costPaise !== undefined ? { costPaise: p.costPaise } : {}) };
};

const HANDLERS: { [K in CommandName]: (c: Ctx, i: z.output<(typeof SCHEMAS)[K]>) => Promise<Plan | Reply> } = {
  async "product.lookup"(c, i) {
    const out: Record<string, unknown> = {};
    if (i.productId) { if (!c.book.products.has(i.productId)) return refuse("product.lookup", "not_found", "no such item"); out.product = productView(c, i.productId); }
    if (i.query) out.matches = findProducts(c.book, i.query).map((m) => ({ ...m, ...productView(c, m.productId) }));
    if (i.barcode) { const r = await c.cmd.scan({ text: i.barcode.text, format: i.barcode.format }); out.scan = { symbology: r.symbology, lookup: r.lookup, warnings: r.warnings, dates: r.dates, lot: r.lot, ...(r.lookup.status === "shop" ? { product: productView(c, r.lookup.productId) } : {}) }; }
    return { preview: { title: "lookup", numbers: out as never, warnings: [], blocking: [] } };
  },
  async "customer.balance"(c, i) {
    // one pass over the entries, not one per customer
    const lastPay = new Map<string, number>(), lastSale = new Map<string, number>();
    for (const e of c.book.events) { const x = e.data; if ((x.k !== "PAYMENT" && x.k !== "SALE") || !x.customerId || c.book.reversedBy.has(e.id)) continue; (x.k === "PAYMENT" ? lastPay : lastSale).set(x.customerId, e.at); }
    const row = (cid: string) => { const cu = c.book.customers.get(cid)!, d = c.book.due.get(cid); return { customerId: cid, name: cu.name, duePaise: d?.value ?? 0, advancePaise: Math.max(0, -(d?.value ?? 0)), disputed: !!d?.disputed, lastPaymentAt: lastPay.get(cid) ?? null, lastSaleAt: lastSale.get(cid) ?? null }; };
    if (i.customerId) { if (!c.book.customers.has(i.customerId)) return refuse("customer.balance", "not_found"); return { preview: { title: "balance", numbers: { customer: row(i.customerId) } as never, warnings: [], blocking: [] } }; }
    if (i.query) { const m = findCustomers(c.book, i.query); return { preview: { title: "balance", numbers: { matches: m.map((x) => row(x.customerId)) } as never, warnings: m.length > 1 ? ["AMBIGUOUS"] : [], blocking: [] } }; }
    // the total is over EVERY customer who owes; only the list is cut short
    const owe = [...c.book.customers.keys()].map((id) => ({ id, due: c.book.due.get(id)?.value ?? 0 })).filter((r) => r.due > 0).sort((a, b) => b.due - a.due), rows = owe.slice(0, i.top ?? 10).map((r) => row(r.id));
    return { preview: { title: "who owes", numbers: { owing: rows, totalDuePaise: owe.reduce((a, r) => a + r.due, 0), owingCount: owe.length } as never, warnings: [], blocking: [] } };
  },
  async "stock.receive"(c, i) {
    const p = c.book.products.get(i.productId); if (!p) return refuse("stock.receive", "not_found", "no such item");
    if (i.costPaise !== undefined && c.role !== "owner") return refuse("stock.receive", "not_allowed", "cost is owner-only");
    const st = c.book.stock.get(i.productId), warnings: string[] = st?.disputed ? ["STOCK_DISPUTED"] : [];
    const preview: Preview = { title: `receive ${p.name}`, numbers: { productId: i.productId, qtyBase: i.qtyBase, stockBefore: st?.value ?? 0, stockAfter: (st?.value ?? 0) + i.qtyBase, ...(c.role === "owner" && i.costPaise !== undefined ? { costPaise: i.costPaise } : {}) }, warnings, blocking: [] };
    return { preview, opIds: ["op-in_" + c.key], run: async () => { const r = await c.cmd.receive({ draftId: c.key, productId: i.productId, qtyBase: i.qtyBase, costPaise: i.costPaise, supplier: i.supplier, batch: i.batch as never }); return r.ok ? { events: r.events, result: { batchId: r.batchId ?? null, needsVerification: r.needsVerification } } : r; } };
  },
  async "sale.cash"(c, i) { return salePlan(c, i, i.customerId, "full"); },
  async "sale.credit"(c, i) { return salePlan(c, i, i.customerId, i.paidPaise); },
  async "payment.record"(c, i) {
    const cu = c.book.customers.get(i.customerId); if (!cu) return refuse("payment.record", "not_found", "no such customer");
    const d = c.book.due.get(i.customerId), before = d?.value ?? 0, after = before - i.amountPaise, warnings: string[] = [], blocking: string[] = [];
    if (d?.disputed) warnings.push("DUE_DISPUTED");
    if (after < 0) { warnings.push("PAYMENT_EXCEEDS_DUE"); if (!i.allowAdvance) blocking.push("payment_exceeds_due"); }
    // a payment equal to one just recorded is flagged by the ledger as a possible duplicate; say so before it happens
    const recent = c.book.events.filter((e) => e.data.k === "PAYMENT" && e.data.customerId === i.customerId && e.data.amountPaise === i.amountPaise && Math.abs(e.at - c.now) < 10 * 60_000 && !c.book.reversedBy.has(e.id));
    if (recent.length) warnings.push("SAME_PAYMENT_JUST_RECORDED");
    const pay = payOf(i.payment); if (pay.method === "upi") warnings.push("UPI_NOT_BANK_VERIFIED");
    // a repayment of old udhaar: the balance falls, and no sale and no stock movement is recorded
    return { preview: { title: `${pay.method === "upi" ? "UPI " : "cash "}payment from ${cu.name}`, numbers: { customerId: i.customerId, amountPaise: i.amountPaise, payMethod: pay.method, payConfirmedBy: pay.source ?? null, dueBeforePaise: before, dueAfterPaise: after }, warnings, blocking }, opIds: ["op-pay_" + c.key],
      run: async () => { const ev = await c.sink.create({ k: "PAYMENT", customerId: i.customerId, amountPaise: i.amountPaise, ref: i.note, pay }, { opId: "op-pay_" + c.key }); return { events: [ev], result: { dueAfterPaise: after } }; } };
  },
  async "payment.reconcile"(c, i) {
    const t = c.book.byId.get(i.targetId); if (!t || (t.data.k !== "SALE" && t.data.k !== "PAYMENT")) return refuse("payment.reconcile", "not_found", "no such sale or payment");
    const blocking: string[] = []; if (t.data.pay?.method !== "upi") blocking.push("not_a_upi_payment"); if (c.book.reversedBy.has(t.id)) blocking.push("already_reversed");
    const done = c.book.events.filter((e) => e.data.k === "PAY_RECONCILE" && e.data.targetId === t.id).length;
    return { preview: { title: i.status === "matched" ? "UPI payment found in the bank" : "UPI payment NOT received", numbers: { targetId: t.id, status: i.status, amountPaise: t.data.k === "SALE" ? t.data.paidPaise : t.data.amountPaise, earlierChecks: done }, warnings: i.status === "failed" ? ["PAYMENT_FAILED_CORRECT_THE_BILL"] : [], blocking }, opIds: ["op-rec_" + c.key],
      run: async () => { const r = await c.cmd.reconcilePayment({ opId: c.key, targetId: i.targetId, status: i.status, ref: i.ref, note: i.note }); return r.ok ? { events: r.events, result: { status: r.status } } : r; } };
  },
  async "sale.return"(c, i) {
    const sale = c.book.byId.get(i.saleEventId);
    if (!sale || sale.data.k !== "SALE") return refuse("sale.return", "not_found", "no such bill");
    if (c.book.reversedBy.has(sale.id)) return refuse("sale.return", "refused", "sale_already_reversed");
    const s = sale.data, back = new Map<string, number>(); for (const r of i.returns) back.set(r.productId, (back.get(r.productId) ?? 0) + r.qtyBase);
    const blocking: string[] = [];
    let keptTotal = 0;
    for (const l of s.lines) { const q = back.get(l.productId) ?? 0; if (q > l.qtyBase) blocking.push("return_too_big"); keptTotal += l.qtyBase - q > 0 ? mulDiv(l.qtyBase - q, l.ratePaise, l.rateBase) : 0; }
    for (const pid of back.keys()) if (!s.lines.some((l) => l.productId === pid)) blocking.push("unknown_product");
    const keptPaid = Math.min(s.paidPaise, keptTotal), refund = s.paidPaise - keptPaid;
    const dueChange = s.customerId ? (keptTotal - keptPaid) - (s.totalPaise - s.paidPaise) : 0, warnings: string[] = [];
    const rec = { amountPaise: refund, method: refund > 0 ? "cash" as const : "none" as const, dueChangePaise: dueChange, originalTotalPaise: s.totalPaise, originalPaidPaise: s.paidPaise, keptTotalPaise: keptTotal, keptPaidPaise: keptPaid, lines: [...back].map(([productId, qtyBase]) => ({ productId, qtyBase })) };
    if (refundBlockedLocally(c.book, c.role, { k: "REVERSAL", targetId: sale.id, refund: rec })) blocking.push("refund_not_allowed");
    if (refund > 0 && !i.refundVia) blocking.push("refund_way_needed"); // how the money goes back is the shopkeeper's answer, never a default
    if (s.customerId && c.book.due.get(s.customerId)?.disputed) warnings.push("DUE_DISPUTED");
    return { preview: { title: "return", numbers: { saleEventId: sale.id, originalTotalPaise: s.totalPaise, originalPaidPaise: s.paidPaise, keptTotalPaise: keptTotal, keptPaidPaise: keptPaid, refundPaise: refund, refundMethod: refund > 0 ? i.refundVia ?? "not_said" : "none", dueChangePaise: dueChange }, warnings, blocking: [...new Set(blocking)] },
      opIds: ["op-rev_" + c.key], run: async () => { const r = await c.cmd.refundSale({ returnId: c.key, saleEventId: i.saleEventId, returns: i.returns, refundVia: i.refundVia }); return r.ok ? { events: r.events, result: { refundPaise: r.refundPaise, dueChangePaise: r.dueChangePaise, keptSaleId: r.keptSaleId ?? null } } : r; } };
  },
  async "alerts.expiry"(c, i) {
    if (!c.env.analytics) return refuse("alerts.expiry", "analytics_unavailable", "System A is not running");
    const rows = (await c.env.analytics.expiry(c.role)).slice(0, i.maxRows ?? 50);
    return { preview: { title: "expiry alerts", numbers: { count: rows.length }, lines: rows as never, warnings: [], blocking: [] } };
  },
  async "reorder.recommend"(c, i) {
    if (!c.env.analytics) return refuse("reorder.recommend", "analytics_unavailable", "System A is not running");
    const rows = (await c.env.analytics.reorder(c.role)).slice(0, i.maxRows ?? 50).map((r) => (c.role === "owner" ? r : { ...r, estimatedCostPaise: null })); // second guard: a helper never gets cost
    return { preview: { title: "reorder", numbers: { count: rows.length }, lines: rows as never, warnings: ["Suggestions from past sales; the person decides what to order."], blocking: [] } };
  },
  async "report.sales"(c, i) {
    const a = rangeOf(i.from, i.to, c.tz); if (!a) return refuse("report.sales", "invalid_input", "from must not be after to");
    const out: Record<string, unknown> = { ...pick(summarize(c.book, a.from, a.to)) };
    const refunds = refundsOf(c.book).filter((r) => r.at >= a.from && r.at < a.to && r.structured);
    out.refundsPaise = refunds.reduce((s, r) => s + (r.rec?.amountPaise ?? 0), 0); out.refundCount = refunds.length;
    // cash and UPI in and out: the one shared count, so Tara, Reports and the first screen can never disagree
    const m = moneyFlow(c.book, a.from, a.to); let udhaarBills = 0, udhaarPaise = 0;
    for (const e of c.book.events) if (e.data.k === "SALE" && e.at >= a.from && e.at < a.to && !c.book.reversedBy.has(e.id) && e.data.totalPaise > e.data.paidPaise) { udhaarBills++; udhaarPaise += e.data.totalPaise - e.data.paidPaise; }
    Object.assign(out, { grossSalesPaise: m.grossSalesPaise, returnedGoodsPaise: m.returnedGoodsPaise, cashInPaise: m.total.receivedPaise, collectedPaise: m.total.repaidPaise, moneyBackPaise: m.total.refundedPaise, netMoneyPaise: m.total.netPaise,
      receivedCashPaise: m.cash.receivedPaise, refundedCashPaise: m.cash.refundedPaise, netCashPaise: m.cash.netPaise, receivedUpiPaise: m.upi.receivedPaise, refundedUpiPaise: m.upi.refundedPaise, netUpiPaise: m.upi.netPaise,
      receivedNotWrittenPaise: m.notWritten.receivedPaise, refundedNotWrittenPaise: m.notWritten.refundedPaise, upiNotReceivedPaise: m.upiNotReceivedPaise, udhaarSalesPaise: udhaarPaise, udhaarBills });
    if (i.by === "day") { const days: Record<string, { salesPaise: number; bills: number }> = {}; for (const e of c.book.events) if (e.data.k === "SALE" && !c.book.reversedBy.has(e.id) && e.at >= a.from && e.at < a.to) { const d = (days[dayOf(e.at, c.tz)] ??= { salesPaise: 0, bills: 0 }); d.salesPaise += e.data.totalPaise; d.bills++; } out.days = days; }
    return { preview: { title: "sales report", numbers: out as never, warnings: c.book.conflicts.some((x) => x.open) ? ["OPEN_CONFLICTS_EXIST"] : [], blocking: [] } };
  },
  async "report.profit"(c, i) {
    const a = rangeOf(i.from, i.to, c.tz); if (!a) return refuse("report.profit", "invalid_input", "from must not be after to");
    // unit cost per product: the shop's average over every costed receipt (total cost / total quantity), else the saved cost per rateBase. No guess beyond that.
    const pool = new Map<string, { q: number; v: number }>();
    for (const e of c.book.events) if (e.data.k === "STOCK_IN" && e.data.costPaise !== undefined && !c.book.reversedBy.has(e.id)) { const p = pool.get(e.data.productId) ?? { q: 0, v: 0 }; p.q += e.data.qtyBase; p.v += e.data.costPaise; pool.set(e.data.productId, p); }
    let revenue = 0, costed = 0, uncosted = 0, cost = 0, unknownLines = 0;
    for (const e of c.book.events) {
      if (e.data.k !== "SALE" || c.book.reversedBy.has(e.id) || e.at < a.from || e.at >= a.to) continue;
      for (const l of e.data.lines) {
        revenue += l.linePaise; const pl = pool.get(l.productId), pr = c.book.products.get(l.productId);
        const lc = pl && pl.q > 0 ? mulDiv(l.qtyBase, pl.v, pl.q) : pr?.costPaise !== undefined ? mulDiv(l.qtyBase, pr.costPaise, pr.rateBase) : null;
        if (lc === null) { unknownLines++; uncosted += l.linePaise; } else { costed += l.linePaise; cost += lc; }
      }
    }
    return { preview: { title: "profit report", numbers: { revenuePaise: revenue, costedRevenuePaise: costed, costOfGoodsPaise: cost, profitOnCostedPaise: costed - cost, uncostedRevenuePaise: uncosted, uncostedLines: unknownLines }, warnings: unknownLines ? ["SOME_SALES_HAVE_NO_KNOWN_COST_AND_ARE_NOT_IN_THE_PROFIT"] : [], blocking: [] } };
  },
  async "stock.report"(c, i) {
    if (i.productId && !c.book.products.has(i.productId)) return refuse("stock.report", "not_found", "no such item");
    const rows = [...c.book.products.values()].filter((p) => !i.productId || p.productId === i.productId).map((p) => { const st = c.book.stock.get(p.productId); return { productId: p.productId, name: p.name, stockBase: st?.value ?? 0, lowStockBase: p.lowStockBase, low: (st?.value ?? 0) <= p.lowStockBase, disputed: !!st?.disputed, unitLabel: p.unitLabel }; })
      .filter((r) => !i.lowOnly || r.low).sort((a, b) => a.stockBase - b.stockBase || (a.name < b.name ? -1 : 1)).slice(0, i.maxRows ?? 50);
    return { preview: { title: "stock", numbers: { count: rows.length }, lines: rows, warnings: rows.some((r) => r.disputed) ? ["STOCK_DISPUTED_FOR_SOME_ITEMS"] : [], blocking: [] } };
  },
  async "product.performance"(c, i) {
    const a = rangeOf(i.from, i.to, c.tz); if (!a) return refuse("product.performance", "invalid_input", "from must not be after to");
    const by = new Map<string, { qty: number; paise: number; last: number }>();
    for (const e of c.book.events) if (e.data.k === "SALE" && !c.book.reversedBy.has(e.id) && e.at >= a.from && e.at < a.to) for (const l of e.data.lines) { const r = by.get(l.productId) ?? { qty: 0, paise: 0, last: 0 }; r.qty += l.qtyBase; r.paise += l.linePaise; r.last = Math.max(r.last, e.at); by.set(l.productId, r); }
    const nm = (id: string) => c.book.products.get(id)?.name ?? id, rank = [...by].sort((x, y) => y[1].paise - x[1].paise || (x[0] < y[0] ? -1 : 1));
    const n = i.maxRows ?? 10, top = rank.slice(0, n).map(([productId, r]) => ({ productId, name: nm(productId), qtyBase: r.qty, revenuePaise: r.paise, lastSoldAt: r.last }));
    const slow = [...c.book.products.keys()].filter((id) => !by.has(id) && (c.book.stock.get(id)?.value ?? 0) > 0).slice(0, n).map((productId) => ({ productId, name: nm(productId), stockBase: c.book.stock.get(productId)!.value }));
    return { preview: { title: "product performance (from sales in the range; no cost is used)", numbers: { productsSold: by.size }, lines: [...top.map((t) => ({ kind: "top", ...t })), ...slow.map((t) => ({ kind: "not_sold", ...t }))], warnings: [], blocking: [] } };
  },
  async help(c) {
    return { preview: { title: "what Tara can do for you", numbers: { commands: COMMANDS.filter((n) => ROLES[n].includes(c.role)) as never, canChangeData: COMMANDS.filter((n) => WRITES.has(n) && ROLES[n].includes(c.role)) as never }, warnings: ["Every change is shown first and needs a yes from you."], blocking: [] } };
  },
  async cancel() {
    return { preview: { title: "cancelled", numbers: { cancelled: true }, warnings: ["Nothing was changed."], blocking: [] } };
  },
  async "policy.helper_refund"(c, i) {
    const now = currentPolicy(c.book), next = i.enabled ? { enabled: true, maxPaise: i.maxPaise! } : { enabled: false, maxPaise: 0 };
    return { preview: { title: "helper cash refunds", numbers: { nowEnabled: now.enabled, nowMaxPaise: now.maxPaise, newEnabled: next.enabled, newMaxPaise: next.maxPaise }, warnings: next.enabled ? ["Helpers will be able to hand back cash up to this amount per bill."] : [], blocking: [] },
      opIds: ["op-pol_" + c.key], run: async () => { const r = await c.cmd.setRefundPolicy({ opId: c.key, enabled: i.enabled, maxPaise: i.maxPaise }); return r.ok ? { events: r.events, result: { policy: r.policy } } : r; } };
  },
  async "sync.status"(c) {
    const s = c.env.sync?.() ?? { state: "unknown" as const, lastOkAt: null, pending: 0, rejected: 0, serverReachable: null, online: true };
    const bb = projectBatches(c.book, { viewer: c.role, tzOffsetMin: c.tz }), open = c.book.conflicts.filter((x) => x.open).length + bb.conflicts.filter((x) => x.open).length;
    const seen = new Map<string, number>(); for (const e of c.book.events) seen.set(e.opId, (seen.get(e.opId) ?? 0) + 1);
    const dupOps = [...seen.values()].filter((n) => n > 1).length, viol = policyViolations(c.book).length, pol = currentPolicy(c.book);
    return { preview: { title: "sync", numbers: { ...s, openConflicts: open, events: c.book.events.length, duplicateOperationKeys: dupOps, refundPolicyViolations: viol, helperRefundsEnabled: pol.enabled, helperRefundMaxPaise: pol.maxPaise } as never,
      warnings: [...(s.rejected ? ["REJECTED_EVENTS"] : []), ...(open ? ["OPEN_CONFLICTS"] : []), ...(dupOps ? ["DUPLICATE_OPERATION_KEY"] : []), ...(viol ? ["REFUND_POLICY_VIOLATION"] : []), ...(s.state === "unknown" ? ["SYNC_STATE_NOT_PROVIDED"] : [])], blocking: [] } };
  },
  async "reminder.draft"(c, i) {
    const ids = i.customerId ? [i.customerId] : [...c.book.due].filter(([, d]) => d.value >= (i.minDuePaise ?? 1) && !d.disputed).sort((a, b) => b[1].value - a[1].value).slice(0, i.top ?? 10).map(([k]) => k);
    const drafts = ids.flatMap((cid) => {
      const cu = c.book.customers.get(cid), d = c.book.due.get(cid); if (!cu || !d || d.value <= 0) return [];
      const amt = money(d.value), shop = c.env.shopName ? ` - ${c.env.shopName}` : "";
      const text = i.lang === "hi" ? `नमस्ते ${cu.name}, आपका ${amt} बाकी है। जब सुविधा हो दे दीजिए। धन्यवाद${shop}` : i.lang === "bn" ? `নমস্কার ${cu.name}, আপনার ${amt} বাকি আছে। সুবিধামতো দিয়ে দেবেন। ধন্যবাদ${shop}` : `Hello ${cu.name}, ${amt} is pending on your account. Please pay when convenient. Thank you${shop}`;
      return [{ customerId: cid, name: cu.name, duePaise: d.value, text, sent: false }];
    });
    const skipped = ids.filter((cid) => c.book.due.get(cid)?.disputed).length;
    return { preview: { title: "reminder drafts (nothing is sent)", numbers: { count: drafts.length, skippedBecauseDisputed: skipped }, lines: drafts, warnings: i.customerId && c.book.due.get(i.customerId)?.disputed ? ["DUE_DISPUTED"] : [], blocking: [] } };
  },
};

const payOf = (p: { method: "cash" } | { method: "upi"; source: NonNullable<PayInfo["source"]>; ref?: string } | undefined): PayInfo => (p ? (p.method === "upi" ? { method: "upi", source: p.source, ...(p.ref ? { ref: p.ref } : {}) } : { method: "cash" }) : { method: "cash" });
async function salePlan(c: Ctx, i: { payment?: Parameters<typeof payOf>[0]; paidVia?: Parameters<typeof payOf>[0]; lines: { productId: string; qtyBase: number }[]; allowUnbatched?: boolean; overrideBatchIds?: string[]; reason?: string }, customerId: string | undefined, paid: "full" | number): Promise<Plan | Reply> {
  const name = paid === "full" ? "sale.cash" : "sale.credit";
  if (customerId && !c.book.customers.has(customerId)) return refuse(name, "not_found", "no such customer");
  const pv = c.cmd.previewSale(i.lines); if (!pv.ok) return refuse(name, pv.problem, pv.detail);
  const paidPaise = paid === "full" ? pv.totalPaise : paid, blocking: string[] = [], warnings: string[] = [];
  if (paidPaise > pv.totalPaise) blocking.push("paid_too_much");
  if (paidPaise < pv.totalPaise && !customerId) blocking.push("credit_needs_customer");
  if (name === "sale.credit" && paidPaise >= pv.totalPaise) warnings.push("NOT_ACTUALLY_CREDIT");
  const alloc = new Map<string, { batchId: string; qty: number }[]>();
  const lines = pv.lines.map((l) => {
    // the pseudo batch "unbatched:<id>" is stock with no batch record: it is never written as an allocation
    const real = l.fefo.suggested.filter((x) => !isUnbatched(x.batchId)), covered = real.reduce((a, x) => a + x.qty, 0), noRecord = l.qtyBase - covered;
    alloc.set(l.productId, real.map((x) => ({ batchId: x.batchId, qty: x.qty })));
    if (l.tracked && noRecord > 0 && !i.allowUnbatched) blocking.push("allocation_incomplete");
    if (l.tracked && noRecord > 0) warnings.push(`${l.productId}:${noRecord}_UNITS_FROM_STOCK_WITH_NO_BATCH_RECORD`);
    for (const w of l.fefo.warnings) warnings.push(`${l.productId}:${w}`);
    if (c.book.stock.get(l.productId)?.disputed) warnings.push(`${l.productId}:STOCK_DISPUTED`);
    return { productId: l.productId, name: l.name, qtyBase: l.qtyBase, linePaise: l.linePaise, tracked: l.tracked, batches: real.map((x) => ({ batchId: x.batchId, qty: x.qty, dateKnown: x.dateKnown })), noBatchRecord: l.tracked ? noRecord : 0 };
  });
  const dueBefore = customerId ? c.book.due.get(customerId)?.value ?? 0 : null;
  if (customerId && c.book.due.get(customerId)?.disputed) warnings.push("DUE_DISPUTED");
  const pay: PayInfo = paidPaise === 0 ? { method: "udhaar" } : payOf(paid === "full" ? i.payment : i.paidVia);
  if (pay.method === "upi") warnings.push("UPI_NOT_BANK_VERIFIED");
  if (pay.method === "udhaar" && !customerId) blocking.push("udhaar_needs_verified_customer");
  const preview: Preview = { title: paid === "full" ? (pay.method === "upi" ? "UPI sale" : "cash sale") : "credit sale", numbers: { /* the name is part of what the person approves: if the customer is renamed before Yes, the preview no longer matches and is refused as stale */ customerName: customerId ? c.book.customers.get(customerId)!.name : null, payMethod: pay.method, payConfirmedBy: pay.source ?? null, totalPaise: pv.totalPaise, paidPaise, creditPaise: Math.max(0, pv.totalPaise - paidPaise), dueBeforePaise: dueBefore, dueAfterPaise: dueBefore === null ? null : dueBefore + Math.max(0, pv.totalPaise - paidPaise) }, lines, warnings: [...new Set(warnings)], blocking: [...new Set(blocking)] };
  return { preview, opIds: [c.key], run: async () => {
    const r = await c.cmd.completeSale({ saleId: c.key, customerId, paid: paid === "full" ? "full" : paidPaise === 0 ? "none" : paidPaise, allowUnbatched: i.allowUnbatched, overrideBatchIds: i.overrideBatchIds, reason: i.reason,
      pay, lines: pv.lines.map((l) => ({ productId: l.productId, qtyBase: l.qtyBase, ...(l.tracked ? { alloc: alloc.get(l.productId)! } : {}) })) });
    return r.ok ? { events: r.events, result: { totalPaise: r.totalPaise, creditPaise: r.creditPaise } } : r;
  } };
}
function rangeOf(from: string, to: string, tz: number): { from: number; to: number } | null {
  const a = Date.parse(from + "T00:00:00Z") - tz * 60_000, b = Date.parse(to + "T00:00:00Z") + 86_400_000 - tz * 60_000;
  return Number.isFinite(a) && Number.isFinite(b) && a < b ? { from: a, to: b } : null;
}
const pick = (s: ReturnType<typeof summarize>) => ({ salesPaise: s.salesPaise, cashSalesPaise: s.cashSalesPaise, newCreditPaise: s.newCreditPaise, collectedPaise: s.collectedPaise, cashInPaise: s.cashInPaise, bills: s.saleCount, payments: s.paymentCount, outstandingPaise: s.outstandingPaise, advancePaise: s.advancePaise, openConflicts: s.openConflicts });
