// Payment-mode reporting. The three shopkeeper-facing modes are CASH, UPI and UDHAAR; nothing else is a mode.
// Reads only. Old events carry no `pay` label: they are reported as "unlabelled" and never guessed into a mode.
// Two different questions, two answers:
//  - paymentSummary: how the SALES that still stand were settled (a returned part is already gone from its bill).
//  - moneyFlow:      what CASH and UPI actually came in and went back out. Every screen and Tara take their cash and UPI totals from here.
import type { Projection } from "../ledger/project";
import type { Ev } from "../ledger/types";
import { refundVia } from "./returns";

export type ModeTotals = { cashPaise: number; upiPaise: number; udhaarGivenPaise: number; unlabelledPaidPaise: number; repaidCashPaise: number; repaidUpiPaise: number; unlabelledRepaidPaise: number; bills: number; repayments: number; /** UPI money the owner could not find in the bank: never counted as received */ upiNotReceivedPaise: number };
/** How standing bills and repayments in [from, to) were settled. NOT a cash count: a refund may go back another way than the sale was paid. For cash and UPI in hand use `moneyFlow`. */
export function paymentSummary(book: Projection, from = 0, to = Number.MAX_SAFE_INTEGER): ModeTotals {
  const t: ModeTotals = { cashPaise: 0, upiPaise: 0, udhaarGivenPaise: 0, unlabelledPaidPaise: 0, repaidCashPaise: 0, repaidUpiPaise: 0, unlabelledRepaidPaise: 0, bills: 0, repayments: 0, upiNotReceivedPaise: 0 };
  const notReceived = new Set(upiReconciliation(book).filter((u) => u.status === "failed" || u.status === "conflicting").map((u) => u.eventId));
  for (const e of book.events) {
    if (e.at < from || e.at >= to || book.reversedBy.has(e.id)) continue;
    const x = e.data;
    if (x.k === "SALE") { t.bills++; t.udhaarGivenPaise += x.totalPaise - x.paidPaise; if (!x.paidPaise) continue; if (x.pay?.method === "cash") t.cashPaise += x.paidPaise; else if (x.pay?.method === "upi") { if (notReceived.has(e.id)) t.upiNotReceivedPaise += x.paidPaise; else t.upiPaise += x.paidPaise; } else t.unlabelledPaidPaise += x.paidPaise; }
    else if (x.k === "PAYMENT") { t.repayments++; if (x.pay?.method === "cash") t.repaidCashPaise += x.amountPaise; else if (x.pay?.method === "upi") { if (notReceived.has(e.id)) t.upiNotReceivedPaise += x.amountPaise; else t.repaidUpiPaise += x.amountPaise; } else t.unlabelledRepaidPaise += x.amountPaise; }
  }
  return t;
}
export type UpiItem = { eventId: string; kind: "SALE" | "PAYMENT"; amountPaise: number; source: string; status: "unreconciled" | "matched" | "failed" | "conflicting"; at: number };
/** The bill that a kept (smaller) bill replaced: kept bill's opId -> the return that made it. */
const keptBy = (book: Projection) => { const m = new Map<string, Ev>(); for (const e of book.events) if (e.data.k === "REVERSAL" && e.data.refund?.keptSaleOpId) m.set(e.data.refund.keptSaleOpId, e); return m; };
/** The owner's bank check for a UPI entry. A bill made smaller by a return is still the same one payment, so an answer given on the first bill or
 *  on any smaller one that followed it counts for all of them: a payment that never arrived did not arrive for the returned part either. */
function verdicts(book: Projection): (e: Ev) => UpiItem["status"] {
  const by = new Map<string, Set<string>>(), kept = keptBy(book);
  const first = (e: Ev): string => { const seen = new Set<string>(); let cur = e; for (;;) { seen.add(cur.id); const r = cur.data.k === "SALE" ? kept.get(cur.opId) : undefined, b = r?.data.k === "REVERSAL" ? book.byId.get(r.data.targetId) : undefined; if (!b || seen.has(b.id)) return cur.id; cur = b; } };
  for (const e of book.events) if (e.data.k === "PAY_RECONCILE" && e.actorRole === "owner") { const t = book.byId.get(e.data.targetId), k = t ? first(t) : e.data.targetId; (by.get(k) ?? by.set(k, new Set()).get(k)!).add(e.data.status); }
  return (e) => { const said = by.get(first(e)); return !said?.size ? "unreconciled" : said.size > 1 ? "conflicting" : said.has("matched") ? "matched" : "failed"; };
}
/** Every UPI record and where it stands. A recorded UPI payment is the shopkeeper's word until a PAY_RECONCILE says matched; two different verdicts are shown as conflicting, never merged. */
export function upiReconciliation(book: Projection): UpiItem[] {
  const verdict = verdicts(book);
  const out: UpiItem[] = [];
  for (const e of book.events as Ev[]) {
    const x = e.data; if ((x.k !== "SALE" && x.k !== "PAYMENT") || x.pay?.method !== "upi" || book.reversedBy.has(e.id)) continue;
    const status = verdict(e);
    out.push({ eventId: e.id, kind: x.k, amountPaise: x.k === "SALE" ? x.paidPaise : x.amountPaise, source: x.pay.source ?? "", status, at: e.at });
  }
  return out;
}

export type Way = "cash" | "upi" | "notWritten";
/** One real movement of money. `paise` is negative when it went back to a customer. */
export type Move = { at: number; way: Way; paise: number; what: "sale" | "repaid" | "refund"; /** UPI the owner did not find in the bank: listed, never added up */ notReceived: boolean };
/** Every movement of customers' money, in the order of the book.
 *  - A bill counts with all that was paid on it, on its own day and in its own way, also after a part of it was returned.
 *  - A return is money going OUT, on the day it was given back and in the way it was given back.
 *  - A bill or payment that was CANCELLED (no return) counts as if it never happened, as everywhere else in the app. */
export function moneyMoves(book: Projection): Move[] {
  const out: Move[] = [], kept = keptBy(book), verdict = verdicts(book), written = new Set<string>();
  for (const e of book.events) if (e.data.k === "SALE") written.add(e.opId);
  const stands = (r: Ev) => r.data.k === "REVERSAL" && book.reversedBy.get(r.data.targetId) === r.id;
  const wayOf = (e: Ev): Way => { const m = e.data.k === "SALE" || e.data.k === "PAYMENT" ? e.data.pay?.method : undefined; return m === "cash" || m === "upi" ? m : "notWritten"; };
  const lost = (e: Ev) => { if (wayOf(e) !== "upi") return false; const v = verdict(e); return v === "failed" || v === "conflicting"; };
  for (const e of book.events) {
    const x = e.data;
    if (x.k === "SALE" && !book.reversedBy.has(e.id)) {
      const r = kept.get(e.opId); if (r && !stands(r)) continue; // two phones returned the same bill: the second kept bill is not new money
      if (x.paidPaise) out.push({ at: e.at, way: wayOf(e), paise: x.paidPaise, what: "sale", notReceived: lost(e) });
    } else if (x.k === "PAYMENT" && !book.reversedBy.has(e.id)) out.push({ at: e.at, way: wayOf(e), paise: x.amountPaise, what: "repaid", notReceived: lost(e) });
    else if (x.k === "REVERSAL" && x.refund && stands(e)) {
      const bill = book.byId.get(x.targetId); if (!bill || bill.data.k !== "SALE") continue;
      // what was given back had first come in with the bill; the rest is on the kept bill, or still here if the app closed before writing it
      const came = x.refund.amountPaise + (x.refund.keptSaleOpId && !written.has(x.refund.keptSaleOpId) ? x.refund.keptPaidPaise : 0);
      if (came) out.push({ at: bill.at, way: wayOf(bill), paise: came, what: "sale", notReceived: lost(bill) });
      const via = refundVia(e); if (x.refund.amountPaise) out.push({ at: e.at, way: via === "cash" || via === "upi" ? via : "notWritten", paise: -x.refund.amountPaise, what: "refund", notReceived: false });
    }
  }
  return out;
}
/** received = fromSales + repaid; net = received - refunded (negative when more went back than came in). */
export type Moved = { fromSalesPaise: number; repaidPaise: number; receivedPaise: number; refundedPaise: number; netPaise: number };
export type MoneyFlow = {
  /** bills dated in the range as first written, the part of those bills that came back later, and what still stands (= every other sales figure) */
  grossSalesPaise: number; returnedGoodsPaise: number; netSalesPaise: number; bills: number;
  cash: Moved; upi: Moved; notWritten: Moved; total: Moved; upiNotReceivedPaise: number;
};
export function moneyFlow(book: Projection, from = -Infinity, to = Infinity): MoneyFlow {
  const zero = (): Moved => ({ fromSalesPaise: 0, repaidPaise: 0, receivedPaise: 0, refundedPaise: 0, netPaise: 0 }), inside = (at: number) => at >= from && at < to;
  const f: MoneyFlow = { grossSalesPaise: 0, returnedGoodsPaise: 0, netSalesPaise: 0, bills: 0, cash: zero(), upi: zero(), notWritten: zero(), total: zero(), upiNotReceivedPaise: 0 };
  for (const m of moneyMoves(book)) {
    if (!inside(m.at)) continue; if (m.notReceived) { f.upiNotReceivedPaise += m.paise; continue; }
    for (const b of [f[m.way], f.total]) { if (m.what === "refund") b.refundedPaise -= m.paise; else { b.receivedPaise += m.paise; if (m.what === "sale") b.fromSalesPaise += m.paise; else b.repaidPaise += m.paise; } b.netPaise += m.paise; }
  }
  for (const e of book.events) {
    if (e.data.k === "SALE" && inside(e.at) && !book.reversedBy.has(e.id)) { f.netSalesPaise += e.data.totalPaise; f.bills++; }
    else if (e.data.k === "REVERSAL" && e.data.refund && book.reversedBy.get(e.data.targetId) === e.id) { const b = book.byId.get(e.data.targetId); if (b && inside(b.at)) f.returnedGoodsPaise += e.data.refund.originalTotalPaise - e.data.refund.keptTotalPaise; }
  }
  f.grossSalesPaise = f.netSalesPaise + f.returnedGoodsPaise;
  return f;
}
