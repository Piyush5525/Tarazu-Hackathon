// Owner-set shop rules that every device AND the server must agree on. Today: may a helper hand back cash, and up to how much.
// The rule travels as an owner-only event (POLICY_SET) so it syncs like everything else. Default: helpers cannot give cash refunds.
// Which policy applies to a given refund is decided by what its author had SEEN (vector clock), so every device and the server reach
// the same answer whatever order events arrive in.
import { byOrder, covers, type Projection } from "../ledger/project";
import type { Ev } from "../ledger/types";

export type RefundPolicy = { enabled: boolean; maxPaise: number };
export const DEFAULT_REFUND_POLICY: RefundPolicy = { enabled: false, maxPaise: 0 };

/** Policy in force for an event: the latest owner POLICY_SET that the event's author had seen, else the default (off). */
export function policyFor(at: Ev, policies: Iterable<Ev>): RefundPolicy {
  let best: Ev | null = null;
  for (const p of policies) {
    if (p.data.k !== "POLICY_SET" || p.actorRole !== "owner" || !covers(at, p)) continue;
    if (!best || byOrder(best, p) < 0) best = p;
  }
  return best && best.data.k === "POLICY_SET" ? best.data.helperRefund : DEFAULT_REFUND_POLICY;
}
/** Policy a NEW local event would be created under: everything this device knows. */
export function currentPolicy(book: Projection): RefundPolicy {
  let best: Ev | null = null;
  for (const p of book.events) if (p.data.k === "POLICY_SET" && p.actorRole === "owner" && (!best || byOrder(best, p) < 0)) best = p;
  return best && best.data.k === "POLICY_SET" ? best.data.helperRefund : DEFAULT_REFUND_POLICY;
}

/** Cash a cancelled bill hands back. A cancellation with no refund record is treated as handing back everything that was paid:
 *  the old "cancel" button has no refund fields, and an unstructured cancel must not become a way round the rule. */
export function cashBack(ev: Ev, target: Ev | undefined): { amount: number; problem?: string } {
  if (ev.data.k !== "REVERSAL" || !target || target.data.k !== "SALE") return { amount: 0 };
  const sale = target.data, rec = ev.data.refund;
  if (!rec) return { amount: sale.paidPaise };
  if (rec.originalPaidPaise !== sale.paidPaise || rec.originalTotalPaise !== sale.totalPaise) return { amount: sale.paidPaise, problem: "the refund record does not match the bill" };
  return { amount: Math.max(sale.paidPaise - rec.keptPaidPaise, rec.amountPaise) };
}

/** Why this event may not be accepted under the shop's refund rule, or null. Only helpers are limited; the owner may always refund. */
export function refundProblem(ev: Ev, lookup: (id: string) => Ev | undefined, policies: Iterable<Ev>): string | null {
  if (ev.data.k !== "REVERSAL" || ev.actorRole !== "helper") return null;
  const target = lookup(ev.data.targetId);
  if (!target) return "cannot check the refund: the bill is not known here";
  if (target.data.k !== "SALE") return null;
  const { amount, problem } = cashBack(ev, target);
  if (problem) return problem;
  if (amount === 0) return null;
  const pol = policyFor(ev, policies);
  if (!pol.enabled) return "helpers cannot give cash refunds; ask the owner";
  if (amount > pol.maxPaise) return `this refund is above the limit the owner set for helpers (${pol.maxPaise} paise)`;
  return null;
}

/** Events already in a book that break the rule (a device that holds them, whatever way they arrived). Reported, never deleted. */
export function policyViolations(book: Projection): { eventId: string; by: string; problem: string }[] {
  const pol = book.events.filter((e) => e.data.k === "POLICY_SET"), out: { eventId: string; by: string; problem: string }[] = [];
  for (const e of book.events) { const p = refundProblem(e, (id) => book.byId.get(id), pol); if (p) out.push({ eventId: e.id, by: e.actorName, problem: p }); }
  return out;
}

/** The same check for a refund this device is about to write, from a book alone (used by the shop commands). */
export function refundBlockedLocally(book: Projection, role: "owner" | "helper", data: Ev["data"]): string | null {
  if (data.k !== "REVERSAL" || role !== "helper") return null;
  const vv: Record<string, number> = {};
  for (const e of book.events) vv[e.deviceId] = Math.max(vv[e.deviceId] ?? 0, e.seq);
  const probe = { data, actorRole: role, vv } as unknown as Ev;
  return refundProblem(probe, (id) => book.byId.get(id), book.events.filter((e) => e.data.k === "POLICY_SET"));
}
