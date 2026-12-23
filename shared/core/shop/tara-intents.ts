// System B1 intent categories -> backend commands. B1 only PROPOSES an intent and slots from a sentence. Nothing in this file decides
// anything for the person: unknown, unsupported, negated, ambiguous or incomplete proposals are refused without touching the shop, and
// every write goes through TaraCommands (role check, entity check, preview, confirmation hash, idempotency key).
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils";
import type { Projection } from "../ledger/project";
import { COMMANDS, TaraCommands, type CommandName, type Reply, type Request } from "./tara-commands";

export const B1_INTENTS = ["CREATE_SALE", "CREDIT_SALE", "RECORD_PAYMENT", "GET_BALANCE", "GET_STOCK", "GET_SALES", "GET_EXPIRY", "GET_REORDER", "GET_PRODUCT_PERFORMANCE",
  "LOOKUP_PRODUCT", "SEND_REMINDER", "GET_PROFIT", "GET_SYNC", "RETURN_SALE", "HELP", "CANCEL", "UNKNOWN", "ADD_STOCK"] as const;
export type B1Intent = (typeof B1_INTENTS)[number];

/** The complete mapping. `command: null` means the intent never reaches the shop's data. */
export const INTENT_MAP: Record<B1Intent, { command: CommandName | null; writes: boolean; note: string }> = {
  ADD_STOCK: { command: "stock.receive", writes: true, note: "product + quantity in base units; cost is owner-only" },
  CREATE_SALE: { command: "sale.cash", writes: true, note: "lines; a customer is optional" },
  CREDIT_SALE: { command: "sale.credit", writes: true, note: "customer + lines (+ paid part)" },
  RECORD_PAYMENT: { command: "payment.record", writes: true, note: "customer + amount in paise; paying more than due needs allowAdvance" },
  GET_BALANCE: { command: "customer.balance", writes: false, note: "one customer, or who owes most" },
  GET_STOCK: { command: "stock.report", writes: false, note: "one product, or the low-stock list" },
  GET_SALES: { command: "report.sales", writes: false, note: "date range; defaults to today" },
  GET_EXPIRY: { command: "alerts.expiry", writes: false, note: "from System A" },
  GET_REORDER: { command: "reorder.recommend", writes: false, note: "from System A; cost hidden from helpers" },
  GET_PRODUCT_PERFORMANCE: { command: "product.performance", writes: false, note: "best sellers and unsold stock; defaults to the last 30 days" },
  LOOKUP_PRODUCT: { command: "product.lookup", writes: false, note: "by name or barcode" },
  SEND_REMINDER: { command: "reminder.draft", writes: false, note: "writes a DRAFT only. Tara never sends a message; the owner sends it" },
  GET_PROFIT: { command: "report.profit", writes: false, note: "owner only" },
  GET_SYNC: { command: "sync.status", writes: false, note: "state, pending, rejected, conflicts" },
  RETURN_SALE: { command: "sale.return", writes: true, note: "needs the exact bill id; a spoken description alone is never enough" },
  HELP: { command: "help", writes: false, note: "lists what this person may do" },
  CANCEL: { command: "cancel", writes: false, note: "drops the pending proposal; nothing is changed" },
  UNKNOWN: { command: null, writes: false, note: "refused: unsupported_intent" },
};

/** Proof that a request came out of the independent safety layer (B1.1/B2). The nonce exists only in this process, so a client that never ran the layer cannot forge it. */
const NONCE = bytesToHex(randomBytes(16));
const canonJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
export const issueSafetyProof = (intent: string, slots: unknown): string => bytesToHex(sha256(utf8ToBytes(NONCE + canonJson({ intent, slots: slots ?? {} }))));

export type Slots = {
  /** how the sale / payment was settled. cash or UPI only; UPI must name who confirmed it */
  payMethod?: "cash" | "upi"; upiSource?: "shopkeeper_attested" | "customer_screen_seen" | "app_notification_seen" | "bank_statement"; upiRef?: string;
  product?: string; productId?: string; customer?: string; customerId?: string;
  lines?: { product?: string; productId?: string; qtyBase: number }[]; qtyBase?: number;
  amountPaise?: number; paidPaise?: number; costPaise?: number; allowAdvance?: boolean; allowUnbatched?: boolean;
  from?: string; to?: string; lang?: "en" | "hi" | "bn"; barcode?: { text: string; format?: string }; saleEventId?: string; lowOnly?: boolean; query?: string; maxRows?: number;
};
export type IntentRequest = {
  intent: string; slots?: Slots; idempotencyKey?: string; confirmation?: { previewHash: string };
  /** from the parser: the sentence said "do NOT ...", or it could be read more than one way */
  negated?: boolean; ambiguous?: boolean;
  /** issued by the safety layer for exactly this intent and these slots. Required when the TaraIntents instance was built with `requireSafetyProof`. */
  safetyProof?: string;
};
type Hit = { ok: true; id: string } | { ok: false; reply: "not_found" | "ambiguous"; candidates: { id: string; name: string }[] };

function pick(book: Projection, kind: "product" | "customer", text: string): Hit {
  const s = text.trim().toLowerCase(), c: { id: string; name: string; score: number }[] = [];
  if (kind === "product") for (const p of book.products.values()) { const names = [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases].map((x) => x.toLowerCase()).filter(Boolean); const score = names.includes(s) ? 1 : names.some((n) => n.startsWith(s)) ? 0.8 : names.some((n) => n.includes(s)) ? 0.6 : 0; if (score) c.push({ id: p.productId, name: p.name, score }); }
  else for (const u of book.customers.values()) { const n = u.name.toLowerCase(), score = n === s ? 1 : n.startsWith(s) ? 0.8 : n.includes(s) ? 0.6 : 0; if (score) c.push({ id: u.customerId, name: u.name, score }); }
  c.sort((a, b) => b.score - a.score);
  if (!c.length) return { ok: false, reply: "not_found", candidates: [] };
  // a single clear best match only; two equally good matches (Ram / Ramesh) are the person's choice, never ours
  if (c.length > 1 && c[1].score === c[0].score) return { ok: false, reply: "ambiguous", candidates: c.slice(0, 5).map(({ id, name }) => ({ id, name })) };
  return { ok: true, id: c[0].id };
}
const payIn = (S: Slots) => (S.payMethod === "upi" ? { payment: { method: "upi" as const, source: S.upiSource as never, ...(S.upiRef ? { ref: S.upiRef } : {}) } } : S.payMethod === "cash" ? { payment: { method: "cash" as const } } : {});
const dayKey = (t: number, tz: number) => new Date(t + tz * 60_000).toISOString().slice(0, 10);

export class TaraIntents {
  readonly commands: TaraCommands;
  constructor(private env: ConstructorParameters<typeof TaraCommands>[0], private opts: { requireSafetyProof?: boolean } = {}) { this.commands = new TaraCommands(env); }
  private refuse(command: string, code: string, detail?: string, extra: Record<string, unknown> = {}): Reply { return { status: "refused", command, code, detail, ...extra } as Reply; }

  async execute(r: IntentRequest): Promise<Reply> {
    if (!(B1_INTENTS as readonly string[]).includes(r.intent)) return this.refuse("intent:" + String(r.intent).slice(0, 40), "unsupported_intent", "not one of the 18 known intents");
    const intent = r.intent as B1Intent, m = INTENT_MAP[intent];
    if (!m.command) return this.refuse("intent:" + intent, "unsupported_intent", "Tara did not understand; nothing was changed");
    if (r.negated) return this.refuse("intent:" + intent, "negated", "the sentence said not to do this; nothing was changed");
    if (this.opts.requireSafetyProof && m.writes && r.safetyProof !== issueSafetyProof(r.intent, r.slots)) return this.refuse("intent:" + intent, "safety_required", "this request did not come through the safety layer; nothing was changed");
    if (r.ambiguous) return this.refuse("intent:" + intent, "ambiguous", "the sentence can be read more than one way; ask the person which one", { candidates: [] });
    const book = this.env.sink.book, S = r.slots ?? {}, tz = this.env.tzOffsetMin ?? 330, now = (this.env.now ?? Date.now)();
    const bad = (code: string, detail: string, cand: { id: string; name: string }[] = []) => this.refuse(m.command!, code, detail, { candidates: cand });
    const prod = (text?: string, idv?: string): string | Reply => { if (idv) return idv; if (!text) return bad("missing_slot", "which item?"); const h = pick(book, "product", text); return h.ok ? h.id : bad(h.reply, `item "${text}"`, h.candidates); };
    const cust = (text?: string, idv?: string): string | Reply => { if (idv) return idv; if (!text) return bad("missing_slot", "which customer?"); const h = pick(book, "customer", text); return h.ok ? h.id : bad(h.reply, `customer "${text}"`, h.candidates); };
    const lines = (): { productId: string; qtyBase: number }[] | Reply => {
      if (!S.lines?.length) return bad("missing_slot", "which items and how many?");
      const out: { productId: string; qtyBase: number }[] = [];
      for (const l of S.lines) { const p = prod(l.product, l.productId); if (typeof p !== "string") return p; out.push({ productId: p, qtyBase: l.qtyBase }); }
      return out;
    };
    const today = dayKey(now, tz), ago = dayKey(now - 29 * 86_400_000, tz);
    let input: Record<string, unknown> = {};
    switch (intent) {
      case "ADD_STOCK": { const p = prod(S.product, S.productId); if (typeof p !== "string") return p; if (S.qtyBase === undefined) return bad("missing_slot", "how many?"); input = { productId: p, qtyBase: S.qtyBase, ...(S.costPaise !== undefined ? { costPaise: S.costPaise } : {}) }; break; }
      case "CREATE_SALE": { const l = lines(); if (!Array.isArray(l)) return l; input = { lines: l, ...(S.allowUnbatched ? { allowUnbatched: true } : {}), ...payIn(S) }; if (S.customer || S.customerId) { const c = cust(S.customer, S.customerId); if (typeof c !== "string") return c; input.customerId = c; } break; }
      case "CREDIT_SALE": { const c = cust(S.customer, S.customerId); if (typeof c !== "string") return c; const l = lines(); if (!Array.isArray(l)) return l; input = { customerId: c, lines: l, paidPaise: S.paidPaise ?? 0, ...(S.allowUnbatched ? { allowUnbatched: true } : {}), ...((S.paidPaise ?? 0) > 0 && payIn(S).payment ? { paidVia: payIn(S).payment } : {}) }; break; }
      case "RECORD_PAYMENT": { const c = cust(S.customer, S.customerId); if (typeof c !== "string") return c; if (S.amountPaise === undefined) return bad("missing_slot", "how much?"); input = { customerId: c, amountPaise: S.amountPaise, ...(S.allowAdvance ? { allowAdvance: true } : {}), ...payIn(S) }; break; }
      case "GET_BALANCE": if (S.customer || S.customerId) { const c = cust(S.customer, S.customerId); if (typeof c !== "string") return c; input = { customerId: c }; } break;
      case "GET_STOCK": if (S.product || S.productId) { const p = prod(S.product, S.productId); if (typeof p !== "string") return p; input = { productId: p }; } else input = { lowOnly: S.lowOnly ?? true }; break;
      case "GET_SALES": case "GET_PROFIT": input = { from: S.from ?? today, to: S.to ?? today }; break;
      case "GET_PRODUCT_PERFORMANCE": input = { from: S.from ?? ago, to: S.to ?? today }; break;
      case "LOOKUP_PRODUCT": if (S.barcode) input = { barcode: { text: S.barcode.text, format: S.barcode.format ?? "EAN13" } }; else if (S.productId) input = { productId: S.productId }; else if (S.query || S.product) input = { query: S.query ?? S.product }; else return bad("missing_slot", "which item?"); break;
      case "SEND_REMINDER": input = { lang: S.lang ?? "en" }; if (S.customer || S.customerId) { const c = cust(S.customer, S.customerId); if (typeof c !== "string") return c; input.customerId = c; } break;
      case "RETURN_SALE": { if (!S.saleEventId) return bad("missing_slot", "which bill? a return needs the bill itself"); const l = lines(); if (!Array.isArray(l)) return l; input = { saleEventId: S.saleEventId, returns: l, ...(S.payMethod ? { refundVia: S.payMethod } : {}) }; break; }
      case "GET_EXPIRY": case "GET_REORDER": input = S.maxRows ? { maxRows: S.maxRows } : {}; break;
      default: input = {}; // GET_SYNC, HELP, CANCEL
    }
    const req: Request = { command: m.command, input, idempotencyKey: r.idempotencyKey, confirmation: r.confirmation };
    return this.commands.execute(req);
  }
}
export const UNMAPPED_COMMANDS = COMMANDS.filter((c) => !Object.values(INTENT_MAP).some((m) => m.command === c)); // commands no intent reaches (should be only the owner's settings command)
