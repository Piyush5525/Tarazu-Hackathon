// B3.4.4 contextual ASR vocabulary. Builds a short list of THIS shop's own product and customer names to hint a local ASR engine that supports it (faster-whisper `hotwords`).
// Rules, all enforced here and tested:
//  - only names that already exist in the local ledger; nothing is invented, nothing leaves the device (the list goes to the local worker process only);
//  - never a number, an amount, a unit of money or a payment word (cash, UPI, udhaar, paid...), so the engine is never nudged toward a monetary value or a payment status;
//  - a hint is NOT evidence: whatever the engine writes still goes through transcript review, B1.1 safety, entity resolution and confirmation. ASR confidence never authorizes anything.
import type { Projection } from "@/core/ledger/project";
import { findEntities } from "@/ai/tara/b2/entities";

/** words that must never be offered as a hint: payment modes and status, money, quantities, units, confirmations */
const FORBIDDEN = /(?:^|[\s\-])(?:cash|nakad|nakd|नकद|upi|gpay|phonepe|paytm|card|udhaar|udhar|उधार|credit|debit|paid|received|pending|failed|rupee|rupees|rupaye|rupaya|rs|inr|paise|paisa|रुपये|रुपया|पैसे|payment|baki|baaki|due|haan|nahi|yes|no|ek|do|teen|char|paanch|dhai|aadha|sawa|dozen|kilo|kg|gram|litre|packet|piece)(?:$|[\s\-])/i;
const HAS_DIGIT = /[0-9\u0966-\u096F\u09E6-\u09EF]/;

export type VocabOptions = { maxTerms?: number; maxChars?: number; includeCustomers?: boolean };
export type Vocabulary = { terms: string[]; hotwords: string; rejected: { term: string; why: "number" | "payment_or_money_word" | "too_short" | "duplicate" | "over_limit" }[] };

export function buildVocabulary(book: Projection, o: VocabOptions = {}): Vocabulary {
  const maxTerms = o.maxTerms ?? 40, maxChars = o.maxChars ?? 400, seen = new Set<string>(), terms: string[] = [], rejected: Vocabulary["rejected"] = [];
  const offer = (raw: string | undefined) => {
    const t = (raw ?? "").normalize("NFC").replace(/\s+/g, " ").trim(); if (!t) return;
    if (t.length < 3) return void rejected.push({ term: t, why: "too_short" });
    if (HAS_DIGIT.test(t)) return void rejected.push({ term: t, why: "number" }); // "Atta 5kg" would bias a quantity: the bare name is offered by its own alias or name instead
    if (FORBIDDEN.test(t)) return void rejected.push({ term: t, why: "payment_or_money_word" });
    const k = t.toLowerCase(); if (seen.has(k)) return void rejected.push({ term: t, why: "duplicate" });
    if (terms.length >= maxTerms || [...terms, t].join(", ").length > maxChars) return void rejected.push({ term: t, why: "over_limit" });
    seen.add(k); terms.push(t);
  };
  for (const p of [...book.products.values()].sort((a, b) => a.productId.localeCompare(b.productId))) { offer(p.name); offer(p.nameHi); for (const a of p.aliases) offer(a); }
  if (o.includeCustomers !== false) for (const c of [...book.customers.values()].sort((a, b) => a.customerId.localeCompare(b.customerId))) { offer(c.name); for (const a of c.aliases ?? []) offer(a); }
  return { terms, hotwords: terms.join(", "), rejected };
}

/** Which engines can really use a hint. Anything else is reported as unsupported: it is never simulated.
 *  "supported" means the engine has the hook, NOT that using it helps: B3.4.5 measured it making specialised Hinglish models far worse, so see context-policy.ts (off by default). */
export const CONTEXT_SUPPORT: Record<string, { supported: boolean; how: string }> = {
  faster_whisper: { supported: true, how: "WhisperModel.transcribe(hotwords=...); no effect if a prefix is set; tokens are truncated to half of the model context" },
  ort_ctc: { supported: false, how: "plain greedy CTC decoding has no biasing hook; would need a language-model / lexicon-constrained decoder, which is not implemented" },
};

export type MentionCount = { products: number; customers: number };
const mentions = (book: Projection, text: string): MentionCount => { const f = findEntities(text, book); return { products: f.products.length, customers: f.customers.length }; };

/** Measures whether a hint makes UNRELATED speech start to mention shop items. Pass transcripts of the same clips with and without the hint.
 *  A "false mention" is a product/customer mention present in the hinted transcript and absent in the plain one. Pure function: the real measurement needs real audio and an engine. */
export function measureFalseMentions(book: Projection, pairs: { id: string; plain: string; hinted: string }[]) {
  let added = 0, removed = 0; const items: { id: string; plain: MentionCount; hinted: MentionCount; added: number }[] = [];
  for (const p of pairs) {
    const a = mentions(book, p.plain), b = mentions(book, p.hinted), d = b.products + b.customers - (a.products + a.customers);
    if (d > 0) added += d; else removed += -d; items.push({ id: p.id, plain: a, hinted: b, added: Math.max(0, d) });
  }
  return { clips: pairs.length, clipsWithFalseMentions: items.filter((i) => i.added > 0).length, falseMentionsAdded: added, mentionsRemoved: removed, items };
}
