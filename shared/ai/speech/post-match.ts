// B3.4.6 post-transcription catalogue matching. The speech model is never told the vocabulary (see context-policy.ts); instead the transcript is read AFTER recognition against the local ledger.
// Three things are kept strictly apart, and none of them rewrites the transcript by itself:
//   raw         exactly what the model wrote; never modified
//   verified    mentions that resolve uniquely by exact local name or an owner-verified alias (informational: the gateway re-derives them itself)
//   candidates  uncertain mentions (fuzzy / several products / several customers) with the options a person may choose from
// A correction exists only when a person picks an option; it replaces ONE product/customer phrase (never a number, quantity, negation, payment word or amount), and the corrected text
// is judged again by TaraGateway from scratch, like any typed sentence.
import type { Projection } from "@/core/ledger/project";
import { findEntities } from "@/ai/tara/b2/entities";

export type Option = { id: string; label: string };
export type Verified = { kind: "product" | "customer"; text: string; id: string; label: string; via: string };
export type Candidate = { kind: "product" | "customer"; text: string; options: Option[]; why: "fuzzy" | "several_matches" | "not_in_book" };
export type MatchSuggestions = { raw: string; verified: Verified[]; candidates: Candidate[] };

const PRODUCT_VIA_VERIFIED = new Set(["id", "barcode", "shop_alias", "local_name"]);
const label = (c: { name: string; variant?: string; packHint?: string }) => [c.name, c.variant, c.packHint].filter(Boolean).join(" ");

export function suggestFromTranscript(book: Projection, raw: string): MatchSuggestions {
  const f = findEntities(raw, book, {}), verified: Verified[] = [], candidates: Candidate[] = [];
  for (const p of f.products) {
    const local = p.candidates.filter((c) => c.local);
    if (p.resolution === "exact" && p.chosen?.local && PRODUCT_VIA_VERIFIED.has(p.chosen.via)) verified.push({ kind: "product", text: p.span.text, id: p.chosen.productId, label: label(p.chosen), via: p.chosen.via });
    else if (local.length) candidates.push({ kind: "product", text: p.span.text, options: local.map((c) => ({ id: c.productId, label: label(c) })), why: local.some((c) => c.via === "fuzzy") ? "fuzzy" : "several_matches" });
    else candidates.push({ kind: "product", text: p.span.text, options: [], why: "not_in_book" });
  }
  for (const c of f.customers) {
    if (c.resolution === "exact" && c.chosen && c.chosen.via !== "fuzzy") verified.push({ kind: "customer", text: c.span.text, id: c.chosen.customerId, label: c.chosen.name, via: c.chosen.via });
    else if (c.candidates.length) candidates.push({ kind: "customer", text: c.span.text, options: c.candidates.map((x) => ({ id: x.customerId, label: x.name })), why: c.candidates.some((x) => x.via === "fuzzy") ? "fuzzy" : "several_matches" });
  }
  return { raw, verified, candidates };
}

export type Applied = { ok: true; text: string; replaced: { from: string; to: string } } | { ok: false; reason: "option_not_offered" | "phrase_not_unique" | "phrase_has_digits" | "no_options" };
/** The person chose `optionId` for `candidate`. Returns the corrected text for the person to read and submit; it changes only that phrase. */
export function applySelection(raw: string, candidate: Candidate, optionId: string): Applied {
  if (!candidate.options.length) return { ok: false, reason: "no_options" };
  const opt = candidate.options.find((o) => o.id === optionId); if (!opt) return { ok: false, reason: "option_not_offered" };
  if (/[0-9\u0966-\u096F\u09E6-\u09EF]/.test(candidate.text)) return { ok: false, reason: "phrase_has_digits" }; // "Atta 5kg" mixes a quantity into the phrase: choose the variant by answering the question instead
  const lower = raw.toLowerCase(), needle = candidate.text.toLowerCase(), at = lower.indexOf(needle);
  if (!needle || at < 0 || lower.indexOf(needle, at + 1) >= 0) return { ok: false, reason: "phrase_not_unique" };
  return { ok: true, text: raw.slice(0, at) + opt.label + raw.slice(at + needle.length), replaced: { from: raw.slice(at, at + needle.length), to: opt.label } };
}
