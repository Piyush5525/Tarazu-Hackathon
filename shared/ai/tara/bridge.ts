// Bridge from the rules parser (and, later, a B1 model proposal) to the typed command layer. It only builds a PROPOSAL. It never writes:
// the proposal goes through TaraIntents, which previews, asks for confirmation and checks permissions.
import type { Projection } from "@/core/ledger/project";
import { issueSafetyProof, type IntentRequest } from "@/core/shop/tara-intents";
import { assessCommand, type SafetyVerdict } from "./safety";
import { parseRules } from "./rules";
import type { Parsed } from "./schema";

const WRITE_INTENTS = new Set<Parsed["intent"]>(["sale", "credit_sale", "payment_received", "stock_in"]);
/** "don't", "mat", "nahi", "rehne do"... Deliberately wide: a wrongly refused sentence costs one repeat; a wrongly executed one costs money. */
export const NEGATION = new RegExp([
  String.raw`\b(?:don'?t|do not|dont|never|no need|not to|shouldn'?t|should not|forget (?:it|that)|stop|leave it|not now|no)\b`,
  String.raw`(?:^|\s)(?:मत|नहीं|नही|ना|रहने दो|छोड़ो|छोड़ दो|रुको|मत करो)(?=\s|$)`,
  String.raw`\b(?:mat|nahi|nahin|nhi|na karo|na likho|na becho|rehne do|rahne do|rehne de|chhod do|chod do|chodo|ruko|ruk jao)\b`,
].join("|"), "i");

export type Proposal = { request: IntentRequest | null; note: string; parsed: Parsed; verdict?: SafetyVerdict };
/**
 * Text -> proposal. Every sentence goes through the independent safety layer FIRST and its verdict is final (B1.1). The older rules parser is kept only to report what it
 * understood (`parsed`) and is never used to decide a write. A write comes back only when the safety layer verified every name, quantity, amount and payment mode.
 */
export function proposalFromText(book: Projection, text: string): Proposal {
  const { parsed } = parseRules(text), v = assessCommand({ text, book });
  const base = { parsed, verdict: v };
  if (v.action === "refuse") return { request: { intent: v.intent ?? "UNKNOWN", negated: v.evidence.negated || undefined }, note: v.evidence.negated ? "negated" : v.reasons[0] ?? "refused", ...base };
  if (v.action === "clarify") return { request: { intent: v.kind === "write" && v.intent ? v.intent : "UNKNOWN", ambiguous: v.kind === "write" ? true : undefined }, note: "ask:" + (v.clarification?.code ?? "unclear"), ...base };
  return { request: { intent: v.intent!, slots: v.slots, safetyProof: issueSafetyProof(v.intent!, v.slots) }, note: "ok", ...base };
}
