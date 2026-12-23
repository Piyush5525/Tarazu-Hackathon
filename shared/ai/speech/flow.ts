// B3.5 speech → command flow. The ONLY module in shared/ai/speech that knows about Tara commands, and it knows only `TaraGateway.handle`.
//
//   audio → SpeechEngine (text) → review() → [a person reads / edits / confirms the text] → submit() → TaraGateway.handle → proposal
//   the proposal then goes through the app's existing preview, preview hash, idempotency key and explicit confirmation. This file cannot run, confirm or write.
//
// A transcript is a claim about what was said, not an instruction: it can be wrong in exactly the places that cost money (amounts, negations, names). So:
//   - nothing is submitted without a review created from a real transcript, and a review is single-use and expires;
//   - the person submits the text THEY confirmed (possibly edited), and that exact text is what B1.1 / B1.2 / B2 judge;
//   - no classifier intent is passed (the unapproved B1 model is not used); the independent safety layer decides;
//   - Bengali speech can be transcribed but Bengali commands are not production-ready, so a write proposal from Bengali speech is withheld.
import type { B2Result } from "@/ai/tara/b2/contract";
import { analyseNumeric } from "@/ai/tara/b2/numbers";
import { findPaymentModes } from "@/ai/tara/b2/payment";
import type { Projection } from "@/core/ledger/project";
import { applySelection, suggestFromTranscript, type Applied, type MatchSuggestions } from "./post-match";
import { detectPathology, lowProviderScore, unexpectedScript } from "./pathology";
import { SPEECH_API_VERSION, SpeechError, type SpeechLang, type TranscriptResult } from "./contract";

export type RiskCode = "amount_heard" | "quantity_heard" | "negation_heard" | "confusable_number" | "payment_word_heard" | "upi_not_bank_verified" | "very_short" | "bengali_commands_not_ready" | "transcript_pathological" | "unexpected_script" | "low_provider_score" | "entity_uncertain";
export type Risk = { code: RiskCode; detail?: string };
export type Review = {
  version: typeof SPEECH_API_VERSION; reviewId: string; lang: SpeechLang; heard: string; experimental: true; createdAt: number; expiresAt: number; risks: Risk[];
  /** the transcript looks like a model failure (loop, absurd length): it can only be submitted after the person has changed it into something sensible */
  requiresCorrection: boolean;
  /** the model's output exactly as written; `heard` equals it and neither is ever rewritten by the system */
  raw: string;
  /** verified mentions and uncertain candidates read from the local catalogue AFTER recognition; a correction exists only when a person picks one (see select()) */
  suggestions?: MatchSuggestions;
  /** what the numbers in the transcript mean, read by the same deterministic parser the safety layer uses, so the person can check them aloud */
  readback: { amountsPaise: number[]; quantities: string[] };
};
export type SpeechFlowResult =
  | { version: typeof SPEECH_API_VERSION; source: "speech"; status: "proposal" | "read" | "clarify" | "refused"; result: B2Result; transcriptEdited: boolean; bankVerified: false; requiresPreviewAndConfirmation: boolean }
  | { version: typeof SPEECH_API_VERSION; source: "speech"; status: "not_ready"; reason: "bengali_commands_not_ready"; transcriptEdited: boolean; bankVerified: false; requiresPreviewAndConfirmation: false };

const NEG = /\b(?:don'?t|do not|dont|never|not|no|nahi|nahin|nhi|mat|na)\b|नहीं|नही|मत|না|নেই|নয়/i;
const CONFUSABLE = /\b(?:fif(?:teen|ty)|six(?:teen|ty)|seven(?:teen|ty)|eigh(?:teen|ty)|nine(?:teen|ty)|pandrah|pachas|solah|saath|satrah|sattar|atharah|assi|unnis|nabbe)\b|पंद्रह|पचास|सोलह|साठ|सत्रह|सत्तर|अठारह|अस्सी|उन्नीस|नब्बे/i;
const MAX_TEXT = 400;

export type FlowGateway = { handle(text: string, o?: { classifierIntent?: string }): Promise<B2Result> };
export class SpeechCommandFlow {
  private reviews = new Map<string, { r: Review; used: boolean }>(); private seq = 0;
  constructor(private gateway: FlowGateway, private o: { now?: () => number; reviewTtlMs?: number; book?: () => Projection } = {}) {}
  private now() { return (this.o.now ?? Date.now)(); }

  /** Registers a transcript for human review. Nothing has been judged by the command layer yet. */
  review(t: TranscriptResult): Review {
    const now = this.now(), num = analyseNumeric(t.text), risks: Risk[] = [];
    const words = t.text.trim().split(/\s+/).filter(Boolean).length;
    if (words < 2) risks.push({ code: "very_short", detail: "a command is usually more than one word" });
    if (num.amounts.length) risks.push({ code: "amount_heard", detail: num.amounts.map((a) => a.span.text).join(", ") });
    if (num.quantities.length) risks.push({ code: "quantity_heard", detail: num.quantities.map((q) => q.span.text).join(", ") });
    if (NEG.test(t.text)) risks.push({ code: "negation_heard" });
    if (CONFUSABLE.test(t.text)) risks.push({ code: "confusable_number", detail: "fifteen/fifty, sixteen/sixty ... sound alike" });
    const modes = findPaymentModes(t.text);
    if (modes.length) risks.push({ code: "payment_word_heard", detail: modes.map((m) => m.mode).join(", ") });
    if (modes.some((m) => m.mode === "upi")) risks.push({ code: "upi_not_bank_verified", detail: "a spoken UPI payment is the shopkeeper's statement, not a bank check" });
    const path = detectPathology(t.text, { audioMs: t.timing?.audioMs });
    if (path.pathological) risks.push({ code: "transcript_pathological", detail: path.reasons.join(", ") });
    const scr = unexpectedScript(t.text, t.lang), lowScore = lowProviderScore(t.providerScore);
    if (scr.flagged) risks.push({ code: "unexpected_script", detail: `${Math.round(scr.share * 100)}% of letters are outside the scripts expected for ${t.lang}` });
    if (lowScore) risks.push({ code: "low_provider_score", detail: "the recognizer's own score is low; this is not a measure of correctness either way" });
    const suggestions = this.o.book ? suggestFromTranscript(this.o.book(), t.text) : undefined;
    if (suggestions?.candidates.length) risks.push({ code: "entity_uncertain", detail: suggestions.candidates.map((c) => c.text).join(", ") });
    if (t.lang === "bn") risks.push({ code: "bengali_commands_not_ready" });
    const r: Review = { version: SPEECH_API_VERSION, reviewId: `rv${now.toString(36)}${(++this.seq).toString(36)}`, lang: t.lang, heard: t.text, experimental: true, createdAt: now, expiresAt: now + (this.o.reviewTtlMs ?? 5 * 60_000), risks, requiresCorrection: path.pathological || scr.flagged || lowScore, raw: t.text, ...(suggestions ? { suggestions } : {}),
      readback: { amountsPaise: num.amounts.filter((a) => !a.problem).map((a) => a.paise), quantities: num.quantities.map((q) => q.span.text) } };
    this.reviews.set(r.reviewId, { r, used: false }); if (this.reviews.size > 50) this.reviews.delete(this.reviews.keys().next().value as string);
    return r;
  }

  /** The person picked `optionId` for uncertain mention number `candidateIndex`. Returns corrected text to READ and then submit; nothing is submitted, replaced in the review, or judged here. */
  select(reviewId: string, candidateIndex: number, optionId: string): Applied {
    const e = this.reviews.get(reviewId); if (!e) throw new SpeechError("review_required", "there is no transcript review with that id");
    const c = e.r.suggestions?.candidates[candidateIndex]; if (!c) return { ok: false, reason: "no_options" };
    return applySelection(e.r.raw, c, optionId);
  }

  /** The person confirmed `confirmedText` (what they read, possibly corrected). It is judged exactly like typed text, and still needs a preview and a confirmation afterwards. */
  async submit(reviewId: string, confirmedText: string): Promise<SpeechFlowResult> {
    const e = this.reviews.get(reviewId);
    if (!e) throw new SpeechError("review_required", "there is no transcript review with that id; a speech command cannot skip the review");
    if (e.used) throw new SpeechError("review_used", "that review was already submitted");
    if (this.now() >= e.r.expiresAt) { this.reviews.delete(reviewId); throw new SpeechError("review_expired", "the transcript is too old; record again"); }
    const text = String(confirmedText ?? "").normalize("NFC").replace(/\s+/g, " ").trim();
    if (!text || text.length > MAX_TEXT || /[\u0000-\u001f\u007f]/.test(text)) throw new SpeechError("text_invalid", "the confirmed text is empty, too long or has control characters");
    // a failed-model transcript never reaches the command layer as it is, and a "correction" that is still a loop does not count
    const heardN = e.r.heard.normalize("NFC").replace(/\s+/g, " ").trim();
    if (e.r.requiresCorrection && text === heardN) throw new SpeechError("correction_required", "the transcript failed a quality check (loop, length, script or recognizer score); read it and type or say what was meant, or record again");
    if (detectPathology(text).pathological) throw new SpeechError("correction_required", "the text is still a repetition or far too long");
    e.used = true; this.reviews.delete(reviewId); // single use, even if the gateway then throws
    const edited = text !== e.r.heard.normalize("NFC").replace(/\s+/g, " ").trim();
    const result = await this.gateway.handle(text); // no classifier intent: the independent safety layer decides
    if (e.r.lang === "bn" && result.status === "proposal") return { version: SPEECH_API_VERSION, source: "speech", status: "not_ready", reason: "bengali_commands_not_ready", transcriptEdited: edited, bankVerified: false, requiresPreviewAndConfirmation: false };
    return { version: SPEECH_API_VERSION, source: "speech", status: result.status, result, transcriptEdited: edited, bankVerified: false, requiresPreviewAndConfirmation: result.status === "proposal" };
  }
}
