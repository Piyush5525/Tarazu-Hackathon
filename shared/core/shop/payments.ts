// Payment-mode reporting. The three shopkeeper-facing modes are CASH, UPI and UDHAAR; nothing else is a mode.
// Reads only. Old events carry no `pay` label: they are reported as "unlabelled" and never guessed into a mode.
import type { Projection } from "../ledger/project";
import type { Ev } from "../ledger/types";

export type ModeTotals = { cashPaise: number; upiPaise: number; udhaarGivenPaise: number; unlabelledPaidPaise: number; repaidCashPaise: number; repaidUpiPaise: number; unlabelledRepaidPaise: number; bills: number; repayments: number; /** UPI money the owner could not find in the bank: never counted as received */ upiNotReceivedPaise: number };
/** Money by mode over non-reversed events in [from, to). Cash collections = cash sales + cash repayments. */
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
/** Every UPI record and where it stands. A recorded UPI payment is the shopkeeper's word until a PAY_RECONCILE says matched; two different verdicts are shown as conflicting, never merged. */
export function upiReconciliation(book: Projection): UpiItem[] {
  const by = new Map<string, Set<string>>();
  for (const e of book.events) if (e.data.k === "PAY_RECONCILE" && e.actorRole === "owner") (by.get(e.data.targetId) ?? by.set(e.data.targetId, new Set()).get(e.data.targetId)!).add(e.data.status);
  const out: UpiItem[] = [];
  for (const e of book.events as Ev[]) {
    const x = e.data; if ((x.k !== "SALE" && x.k !== "PAYMENT") || x.pay?.method !== "upi" || book.reversedBy.has(e.id)) continue;
    const v = by.get(e.id), status = !v ? "unreconciled" : v.size > 1 ? "conflicting" : v.has("matched") ? "matched" : "failed";
    out.push({ eventId: e.id, kind: x.k, amountPaise: x.k === "SALE" ? x.paidPaise : x.amountPaise, source: x.pay.source ?? "", status, at: e.at });
  }
  return out;
}
