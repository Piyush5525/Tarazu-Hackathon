// Minimal, scoped conversation state for an unfinished request. A draft belongs to ONE shop, ONE device and ONE person; it expires; it holds only what was understood so far.
// A draft is never an authorisation: a "yes" or "kar do" cannot confirm anything. Confirmation is the preview hash from the command layer, on the exact current preview.
import { B2_VERSION, type PendingDraft } from "./contract";

export type DraftSlots = {
  intent?: string; customerId?: string; lines?: { productId: string; baseQty?: number }[]; mode?: "cash" | "upi" | "udhaar" | "split"; paidVia?: "cash" | "upi"; upiSource?: "shopkeeper_attested"; amountPaise?: number; paidPaise?: number;
  /** what the last question offered, so "pehla" / "1" / a name can pick from it */
  options?: { id: string; label: string }[];
  /** B3.4.4: a quantity already verified for the line, held while the person picks the variant it belongs to */
  pendingQty?: number;
  /** B3.4.4/B3.4.6: the sale is to be paid by UPI and the only open question is whether the money has actually arrived. It holds `upiBind(slots)` of the exact transaction the question was
   *  asked about; a "yes" counts only while the draft still matches it. It is the shopkeeper's statement about THIS draft, never bank verification and never permission to execute. */
  awaitUpi?: string;
};
/** identity of what a UPI question was asked about: intent, customer, products, quantities, amount. Any change to these voids an earlier "yes". */
export const upiBind = (s: DraftSlots): string => JSON.stringify([s.intent ?? null, s.customerId ?? null, (s.lines ?? []).map((l) => [l.productId, l.baseQty ?? null]), s.amountPaise ?? null]);
export type DraftScope = { shopId: string; deviceId: string; actorId: string };
const keyOf = (s: DraftScope) => `${s.shopId}|${s.deviceId}|${s.actorId}`;
export const DEFAULT_TTL_MS = 5 * 60_000, MAX_DRAFTS = 200;

export class DraftStore {
  private m = new Map<string, PendingDraft>(); private n = 0;
  /** the live draft for this scope, or why there is none. A draft of another scope is never returned. */
  get(scope: DraftScope, now: number): { draft: PendingDraft } | { expired: true } | { none: true } {
    const d = this.m.get(keyOf(scope)); if (!d) return { none: true };
    if (d.shopId !== scope.shopId || d.deviceId !== scope.deviceId || d.actorId !== scope.actorId) return { none: true };
    if (now >= d.expiresAt) { this.m.delete(keyOf(scope)); return { expired: true }; }
    return { draft: d };
  }
  put(scope: DraftScope, now: number, slots: DraftSlots, asked: string | null, utterance: string, ttl = DEFAULT_TTL_MS): PendingDraft {
    const prev = this.m.get(keyOf(scope));
    const d: PendingDraft = { version: B2_VERSION, draftId: prev?.draftId ?? `d${now.toString(36)}${(++this.n).toString(36)}`, ...scope, createdAt: prev?.createdAt ?? now, expiresAt: now + ttl, seq: (prev?.seq ?? 0) + 1,
      intent: slots.intent ?? null, slots: slots as Record<string, unknown>, asked, utterances: [...(prev?.utterances ?? []), utterance.slice(0, 200)].slice(-6) };
    this.m.delete(keyOf(scope)); this.m.set(keyOf(scope), d);
    if (this.m.size > MAX_DRAFTS) this.m.delete(this.m.keys().next().value as string);
    return d;
  }
  delete(scope: DraftScope) { this.m.delete(keyOf(scope)); }
  size() { return this.m.size; }
}
