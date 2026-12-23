// Accounting review helpers: structured refund rows and an independent re-computation of what customers owe and what is on the shelf.
// The audit does NOT call the projection's own walk; it re-adds the effective events, so a bug in either shows up as a mismatch.
import type { Projection } from "../ledger/project";
import type { RefundRec } from "../ledger/types";
import { refundVia, type RefundVia } from "./returns";

export type RefundRow = { reversalId: string; saleId: string; at: number; by: string; customerId?: string; structured: boolean; via: RefundVia; rec?: RefundRec; consistent: boolean; problems: string[] };

/** Every cancelled bill. `structured:false` rows are older reversals recorded before refunds had their own fields: nothing is guessed for them. */
export function refundsOf(book: Projection): RefundRow[] {
  const rows: RefundRow[] = [];
  for (const e of book.events) {
    if (e.data.k !== "REVERSAL") continue;
    const sale = book.byId.get(e.data.targetId);
    if (!sale || sale.data.k !== "SALE" || book.reversedBy.get(sale.id) !== e.id) continue;
    const s = sale.data, rec = e.data.refund, problems: string[] = [];
    if (rec) {
      if (rec.originalTotalPaise !== s.totalPaise) problems.push("ORIGINAL_TOTAL_DIFFERS");
      if (rec.originalPaidPaise !== s.paidPaise) problems.push("ORIGINAL_PAID_DIFFERS");
      const expectDue = s.customerId ? (rec.keptTotalPaise - rec.keptPaidPaise) - (s.totalPaise - s.paidPaise) : 0;
      if (rec.dueChangePaise !== expectDue) problems.push("DUE_CHANGE_DIFFERS");
      for (const l of rec.lines) { const o = s.lines.find((x) => x.productId === l.productId); if (!o || l.qtyBase > o.qtyBase) problems.push("RETURNED_MORE_THAN_SOLD:" + l.productId); }
      const kept = rec.keptSaleOpId ? book.events.find((x) => x.opId === rec.keptSaleOpId && x.data.k === "SALE") : undefined;
      if (rec.keptSaleOpId) {
        if (!kept) problems.push("KEPT_BILL_MISSING");
        else { const k = kept.data as typeof s; if (k.totalPaise !== rec.keptTotalPaise || k.paidPaise !== rec.keptPaidPaise) problems.push("KEPT_BILL_DIFFERS"); if (k.customerId !== s.customerId) problems.push("KEPT_BILL_CUSTOMER_DIFFERS"); }
      } else if (rec.keptTotalPaise !== 0 || rec.keptPaidPaise !== 0) problems.push("KEPT_AMOUNT_WITHOUT_BILL");
    }
    rows.push({ reversalId: e.id, saleId: sale.id, at: e.at, by: e.actorName, customerId: s.customerId, structured: !!rec, via: refundVia(e), rec, consistent: problems.length === 0, problems });
  }
  return rows;
}

export type AuditIssue = { code: "DUE_MISMATCH" | "STOCK_MISMATCH" | "REFUND_INCONSISTENT" | "SALE_PAID_OVER_TOTAL"; entity?: string; expected?: number; got?: number; detail?: string };
/** Entities that carry a count, a balance set or a resolution are skipped: their value is a decision, not a sum. Disputed entities are skipped and counted. */
export function auditAccounts(book: Projection): { issues: AuditIssue[]; checked: { customers: number; products: number; refunds: number }; skipped: { decided: number; disputed: number }; legacyReversals: number } {
  const issues: AuditIssue[] = [], due = new Map<string, number>(), stock = new Map<string, number>(), decided = new Set<string>();
  const live = (id: string) => !book.reversedBy.has(id);
  const seenCust = new Set<string>(), seenProd = new Set<string>();
  for (const e of book.events) {
    const x = e.data;
    if (x.k === "STOCK_COUNT") decided.add("stock:" + x.productId);
    else if (x.k === "BALANCE_SET") decided.add("due:" + x.customerId);
    else if (x.k === "RESOLUTION") decided.add(x.entity);
    else if (x.k === "PRODUCT_SAVED") { if (seenProd.has(x.productId)) continue; seenProd.add(x.productId); if (x.isNew && x.openingBase) stock.set(x.productId, (stock.get(x.productId) ?? 0) + x.openingBase); else if (!stock.has(x.productId)) stock.set(x.productId, 0); }
    else if (x.k === "CUSTOMER_SAVED") { if (seenCust.has(x.customerId)) continue; seenCust.add(x.customerId); if (x.isNew && x.openingDuePaise) due.set(x.customerId, (due.get(x.customerId) ?? 0) + x.openingDuePaise); else if (!due.has(x.customerId)) due.set(x.customerId, 0); } // the opening balance counts from the first save only
    else if (!live(e.id)) continue;
    else if (x.k === "SALE") {
      if (x.paidPaise > x.totalPaise) issues.push({ code: "SALE_PAID_OVER_TOTAL", entity: e.id, expected: x.totalPaise, got: x.paidPaise });
      for (const l of x.lines) stock.set(l.productId, (stock.get(l.productId) ?? 0) - l.qtyBase);
      if (x.customerId) due.set(x.customerId, (due.get(x.customerId) ?? 0) + x.totalPaise - x.paidPaise);
    } else if (x.k === "STOCK_IN") stock.set(x.productId, (stock.get(x.productId) ?? 0) + x.qtyBase);
    else if (x.k === "STOCK_ADJUST") stock.set(x.productId, (stock.get(x.productId) ?? 0) + x.deltaBase);
    else if (x.k === "CREDIT_GIVEN") due.set(x.customerId, (due.get(x.customerId) ?? 0) + x.amountPaise);
    else if (x.k === "PAYMENT") due.set(x.customerId, (due.get(x.customerId) ?? 0) - x.amountPaise);
  }
  let dc = 0, dp = 0, sd = 0, ss = 0;
  for (const [cid, exp] of due) { const s = book.due.get(cid), ent = "due:" + cid; if (decided.has(ent)) { sd++; continue; } if (s?.disputed) { ss++; continue; } dc++; if ((s?.value ?? 0) !== exp) issues.push({ code: "DUE_MISMATCH", entity: ent, expected: exp, got: s?.value ?? 0 }); }
  for (const [pid, exp] of stock) { const s = book.stock.get(pid), ent = "stock:" + pid; if (decided.has(ent)) { sd++; continue; } if (s?.disputed) { ss++; continue; } dp++; if ((s?.value ?? 0) !== exp) issues.push({ code: "STOCK_MISMATCH", entity: ent, expected: exp, got: s?.value ?? 0 }); }
  const refunds = refundsOf(book);
  for (const r of refunds) if (!r.consistent) issues.push({ code: "REFUND_INCONSISTENT", entity: r.reversalId, detail: r.problems.join(",") });
  return { issues, checked: { customers: dc, products: dp, refunds: refunds.filter((r) => r.structured).length }, skipped: { decided: sd, disputed: ss }, legacyReversals: refunds.filter((r) => !r.structured).length };
}
