// Adapter between the CURRENT ledger (one stock number per product, no batches) and the batch contract.
// It reads the projection and writes nothing. Unbatched stock becomes ONE "legacy" batch with unknown expiry, flagged for review.
import { mulDiv } from "../../../../shared/core/ledger/money";
import type { Projection } from "../../../../shared/core/ledger/project";
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";
import { BATCH_SCHEMA, type BatchRecordV1, type Issue } from "./contract";
import { validateBatch } from "./classify";

export interface MigrationActor { id: string; role: "owner" | "helper"; deviceId?: string; at: number }

export function legacyBatch(shopId: string, productId: string, qty: number, asOf: DateKey, actor: MigrationActor, totalCostPaise = 0): BatchRecordV1 {
  return { schema: BATCH_SCHEMA, shopId, productId, batchId: `legacy:${productId}`, receiptDate: asOf, qtyReceived: Math.max(0, qty), qtyRemaining: qty, qtyReserved: 0, costPaise: totalCostPaise, status: "available",
    modified: { at: actor.at, byActorId: actor.id, byRole: actor.role, deviceId: actor.deviceId, reason: "migration: unbatched stock; receipt date and expiry unknown", rev: 1 } };
}

/** One legacy batch per product that has stock. Cost only when the caller is the owner. */
export function migrateUnbatched(book: Projection, shopId: string, asOf: DateKey, actor: MigrationActor): { batches: BatchRecordV1[]; negative: { productId: string; stock: number }[]; disputed: string[] } {
  const batches: BatchRecordV1[] = [], negative: { productId: string; stock: number }[] = [], disputed: string[] = [];
  for (const p of [...book.products.values()].sort((a, b) => (a.productId < b.productId ? -1 : 1))) {
    const st = book.stock.get(p.productId), qty = st ? st.value : p.openingBase ?? 0;
    if (st?.disputed) disputed.push(p.productId);
    if (qty < 0) { negative.push({ productId: p.productId, stock: qty }); batches.push(legacyBatch(shopId, p.productId, qty, asOf, actor)); continue; }
    if (qty === 0) continue;
    const cost = actor.role === "owner" && p.costPaise !== undefined && p.rateBase > 0 ? mulDiv(qty, p.costPaise, p.rateBase) : 0;
    batches.push(legacyBatch(shopId, p.productId, qty, asOf, actor, cost));
  }
  return { batches, negative, disputed };
}

/** The batches must add up to the ledger's stock figure. A difference is reported, never absorbed. */
export function reconcileWithLedgerStock(batches: BatchRecordV1[], ledgerStock: number): { match: boolean; batchTotal: number; ledgerStock: number; difference: number; issue?: Issue } {
  const batchTotal = batches.reduce((a, b) => a + (Number.isSafeInteger(b.qtyRemaining) ? b.qtyRemaining : 0), 0), difference = batchTotal - ledgerStock;
  return { match: difference === 0, batchTotal, ledgerStock, difference, issue: difference === 0 ? undefined : { code: "BATCHES_DISAGREE_WITH_LEDGER", severity: "error", message: `Batches add up to ${batchTotal} but the ledger says ${ledgerStock}. Count the stock; neither figure was changed.` } };
}

/** Versioned read. An unknown version or a malformed record is rejected with reasons, never guessed. */
export function parseBatchRecord(raw: unknown): { ok: true; record: BatchRecordV1; issues: Issue[] } | { ok: false; issues: Issue[] } {
  if (!raw || typeof raw !== "object") return { ok: false, issues: [{ code: "NOT_AN_OBJECT", severity: "error", message: "A batch record must be an object." }] };
  const r = raw as BatchRecordV1;
  if (r.schema !== BATCH_SCHEMA) return { ok: false, issues: [{ code: "SCHEMA_VERSION", severity: "error", message: `Unsupported batch schema "${String((raw as { schema?: unknown }).schema)}".` }] };
  const issues = validateBatch(r);
  return issues.some((i) => i.severity === "error") ? { ok: false, issues } : { ok: true, record: r, issues };
}
