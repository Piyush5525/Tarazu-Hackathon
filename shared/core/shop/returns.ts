// What has already come back on a bill, and whether a return was cut short. Reads only.
// A part return replaces the bill with a smaller one (same prices, same day), so a bill can be a link in a chain: first bill -> return -> kept bill -> return ...
import type { Projection } from "../ledger/project";
import type { Ev, RefundRec } from "../ledger/types";

type Step = { reversal: Ev; rec: RefundRec; bill: Ev };
/** Returns made earlier on this bill, oldest first (empty for a bill nobody returned anything from). */
export function earlierReturns(book: Projection, saleId: string): Step[] {
  const out: Step[] = [], seen = new Set<string>();
  let cur = book.byId.get(saleId);
  while (cur && cur.data.k === "SALE" && !seen.has(cur.id)) {
    seen.add(cur.id);
    const op: string = cur.opId, rev: Ev | undefined = op.startsWith("op-keep_") ? book.events.find((e) => e.data.k === "REVERSAL" && e.data.refund?.keptSaleOpId === op) : undefined;
    if (!rev || rev.data.k !== "REVERSAL" || !rev.data.refund) break;
    const bill = book.byId.get(rev.data.targetId); if (!bill) break;
    out.unshift({ reversal: rev, rec: rev.data.refund, bill }); cur = bill;
  }
  return out;
}
/** Units of each product returned earlier on this bill. */
export function returnedBefore(book: Projection, saleId: string): Map<string, number> {
  const m = new Map<string, number>();
  for (const s of earlierReturns(book, saleId)) for (const l of s.rec.lines) m.set(l.productId, (m.get(l.productId) ?? 0) + l.qtyBase);
  return m;
}
/** The smaller bill that replaced this one, if a part of it was returned. */
export function keptBill(book: Projection, saleId: string): Ev | undefined {
  const r = book.reversedBy.get(saleId), rev = r ? book.byId.get(r) : undefined;
  const op = rev?.data.k === "REVERSAL" ? rev.data.refund?.keptSaleOpId : undefined;
  return op ? book.events.find((e) => e.opId === op && e.data.k === "SALE") : undefined;
}
/** A return this device started but whose kept bill was never written (the app closed between the two entries). Finishing it re-runs the same return id. */
export function unfinishedReturns(book: Projection, deviceId: string): { returnId: string; saleEventId: string; returns: { productId: string; qtyBase: number }[]; at: number }[] {
  const ops = new Set(book.events.filter((e) => e.data.k === "SALE").map((e) => e.opId)), out: ReturnType<typeof unfinishedReturns> = [];
  for (const e of book.events) {
    if (e.data.k !== "REVERSAL" || e.deviceId !== deviceId || !e.data.refund?.keptSaleOpId || ops.has(e.data.refund.keptSaleOpId) || book.reversedBy.get(e.data.targetId) !== e.id) continue;
    out.push({ returnId: e.data.refund.keptSaleOpId.slice("op-keep_".length), saleEventId: e.data.targetId, returns: e.data.refund.lines, at: e.at });
  }
  return out;
}
/** How money went back, as the shopkeeper said. "not_written": an older entry, or one made where nobody was asked; it is not turned into cash. */
export type RefundVia = "cash" | "upi" | "none" | "not_written";
export function refundVia(e: Ev): RefundVia {
  if (e.data.k !== "REVERSAL" || !e.data.refund) return "not_written"; const r = e.data.refund;
  if (r.amountPaise === 0) return "none"; if (r.method === "upi") return "upi";
  const said = /^return of sale [^;]*; refund \d+ paise; given back (by UPI|in cash)(;|$)/.exec(e.reason ?? "")?.[1]; // the fixed place only: a note cannot fake it
  return said === "by UPI" ? "upi" : said === "in cash" ? "cash" : "not_written";
}
export const refundWentByUpi = (e: Ev) => refundVia(e) === "upi";
