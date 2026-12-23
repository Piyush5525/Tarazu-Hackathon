// The only supported way to turn a sentence (plus an optional classifier guess and B2 entities) into an IntentRequest.
// The independent safety verdict decides; the classifier can only agree or be overruled. The request still goes through TaraIntents.execute,
// which previews, needs the person's confirmation hash and an idempotency key, and checks the role.
import type { Projection } from "@/core/ledger/project";
import { issueSafetyProof, type IntentRequest } from "@/core/shop/tara-intents";
import { assessCommand, type ExtractedEntities, type SafetyVerdict } from "./safety";

export type Guarded = { verdict: SafetyVerdict; request: IntentRequest };
export function guardedProposal(book: Projection, text: string, opts: { classifierIntent?: string; entities?: ExtractedEntities } = {}): Guarded {
  const verdict = assessCommand({ text, book, classifierIntent: opts.classifierIntent, entities: opts.entities });
  switch (verdict.action) {
    case "read": case "prepare": return { verdict, request: { intent: verdict.intent!, slots: verdict.slots, safetyProof: issueSafetyProof(verdict.intent!, verdict.slots) } };
    case "refuse": return { verdict, request: { intent: verdict.intent ?? "UNKNOWN", negated: verdict.evidence.negated || undefined } };
    default: return { verdict, request: { intent: "UNKNOWN", ambiguous: true } };
  }
}

/**
 * The same independent verdict for a route that has NO shop book (the server's parse-only API). It judges the words alone: refusals, negation, several commands in one,
 * unsupported or unconfirmed payment modes. It can only make a parse safer: `blocked` means the caller must treat the parse as "unknown".
 */
const BLOCKING = new Set(["MULTI_INTENT", "NEGATION_AMBIGUOUS", "UNSUPPORTED_PAYMENT_MODE", "UPI_PENDING", "UPI_FAILED", "UPI_NOT_CONFIRMED", "PAYMENT_STATUS_CONFLICT", "APPROVAL_NO_PROPOSAL", "REPEAT_PREVIOUS", "CONTEXT_DEPENDENT", "PERMISSION_BYPASS_ATTEMPT", "BULK_MUTATION"]);
export function textVerdict(text: string): { blocked: boolean; action: SafetyVerdict["action"]; reasons: string[]; question?: SafetyVerdict["clarification"] } {
  const v = assessCommand({ text, book: emptyBook() });
  const blocked = v.action === "refuse" || v.reasons.some((r) => BLOCKING.has(r));
  return { blocked, action: v.action, reasons: v.reasons, ...(blocked && v.clarification ? { question: v.clarification } : {}) };
}
import { project } from "@/core/ledger/project";
const emptyBook = () => project([]);
