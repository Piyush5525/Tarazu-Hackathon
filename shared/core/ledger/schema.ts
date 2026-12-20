// Strict validation of every event, used by the server before storing and by restore/import on the phone.
import { z } from "zod";
import { permissionCheck } from "./permissions";
import type { Ev, Role } from "./types";

const int = z.number().int().safe();
const nn = int.min(0).max(1_000_000_000_000);
const str = (n = 120) => z.string().trim().min(1).max(n);
const opt = (n = 200) => z.string().max(n).optional();
const id = z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/);

const line = z.object({ productId: id, qtyBase: int.min(1).max(1_000_000_000), ratePaise: nn, rateBase: int.min(1).max(1_000_000), linePaise: nn, qtyLabel: opt(40) }).strict();
const product = z.object({
  k: z.literal("PRODUCT_SAVED"), productId: id, name: str(80), nameHi: opt(80), sku: opt(40), aliases: z.array(str(60)).max(30),
  baseUnit: z.enum(["pc", "g", "ml"]), unitLabel: str(20), ratePaise: nn, rateBase: int.min(1).max(1_000_000), lowStockBase: nn,
  costPaise: nn.optional(), isNew: z.boolean().optional(), openingBase: nn.optional(),
}).strict();

export const DataSchema = z.discriminatedUnion("k", [
  product,
  z.object({ k: z.literal("CUSTOMER_SAVED"), customerId: id, name: str(80), phone: opt(20), note: opt(120), isNew: z.boolean().optional(), openingDuePaise: nn.optional() }).strict(),
  z.object({ k: z.literal("SALE"), customerId: id.optional(), lines: z.array(line).min(1).max(60), totalPaise: nn, paidPaise: nn }).strict()
    .refine((s) => s.lines.reduce((a, l) => a + l.linePaise, 0) === s.totalPaise, "total must equal the sum of lines")
    .refine((s) => s.paidPaise <= s.totalPaise, "paid cannot exceed total")
    .refine((s) => s.paidPaise === s.totalPaise || !!s.customerId, "credit needs a customer"),
  z.object({ k: z.literal("STOCK_IN"), productId: id, qtyBase: int.min(1).max(1_000_000_000), costPaise: nn.optional(), supplier: opt(80) }).strict(),
  z.object({ k: z.literal("STOCK_ADJUST"), productId: id, deltaBase: int.min(-1_000_000_000).max(1_000_000_000).refine((n) => n !== 0), why: z.enum(["return", "damaged", "other"]) }).strict(),
  z.object({ k: z.literal("CREDIT_GIVEN"), customerId: id, amountPaise: nn.refine((n) => n > 0), note: opt(80) }).strict(),
  z.object({ k: z.literal("PAYMENT"), customerId: id, amountPaise: nn.refine((n) => n > 0), ref: opt(60) }).strict(),
  z.object({ k: z.literal("STOCK_COUNT"), productId: id, countedBase: nn }).strict(),
  z.object({ k: z.literal("BALANCE_SET"), customerId: id, duePaise: int.min(-1_000_000_000_000).max(1_000_000_000_000) }).strict(),
  z.object({ k: z.literal("REVERSAL"), targetId: z.string().min(8).max(64) }).strict(),
  z.object({ k: z.literal("RESOLUTION"), entity: z.string().min(3).max(80), decision: z.enum(["value", "keep_both", "ack"]), value: int.optional(), resolves: z.array(z.string().max(64)).max(40) }).strict(),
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

/** What each role may write. Final dispute decisions and cost data are owner-only. */
export function allowed(role: Role, ev: Ev, denied: readonly string[] = []): string | null {
  const d = ev.data;
  const p = permissionCheck(role, denied, d.k); if (p) return p;
  if (d.k === "RESOLUTION" && role !== "owner") return "only the owner can decide a dispute";
  if (role === "helper") {
    if (d.k === "PRODUCT_SAVED" && d.costPaise !== undefined) return "cost price is owner-only";
    if (d.k === "STOCK_IN" && d.costPaise !== undefined) return "cost price is owner-only";
  }
  return null;
}

/** Strip owner-only data from what a helper's phone is allowed to hold. */
export function redactFor(role: Role, ev: Ev): Ev {
  if (role === "owner") return ev;
  const d = ev.data;
  if ((d.k === "PRODUCT_SAVED" || d.k === "STOCK_IN") && d.costPaise !== undefined) { const { costPaise: _c, ...rest } = d; return { ...ev, data: rest as typeof d }; }
  return ev;
}
