// B3.4.6 transcript pathology detection. A speech model can fail loudly: B3.4.5 measured hinted Hinglish models producing repetition loops and output many times longer than the reference.
// Such a transcript is not "a command with an error in it"; it carries no trustworthy information at all. This module only DETECTS; the review flow refuses to submit it unedited.
// Deterministic, local, no model. The thresholds are deliberately conservative toward flagging: a flagged transcript costs the person one correction, a missed one could reach a preview.
export type PathologyCode = "repetition_loop" | "implausible_length" | "too_long" | "no_words";
export type Pathology = { pathological: boolean; reasons: PathologyCode[]; words: number };
export const PATHOLOGY_LIMITS = {
  /** a spoken shop command is a few words; a long list of items is still far below this */
  maxWords: 60, maxChars: 400,
  /** ordinary speech is about 2-4 words per second; anything above is not speech */
  maxWordsPerSecond: 7, minWordsForRate: 10,
  sameWordRun: 4, phraseRepeats: 3, longestPhrase: 6, minWordsForUniqueness: 12, minUniqueRatio: 0.35, sameCharRun: 12,
};

const words = (t: string) => (t.normalize("NFC").toLowerCase().match(/[\p{L}\p{N}\p{M}]+/gu) ?? []);

export function detectPathology(text: string, o: { audioMs?: number } = {}): Pathology {
  const L = PATHOLOGY_LIMITS, w = words(text), reasons = new Set<PathologyCode>();
  if (!w.length) return { pathological: true, reasons: ["no_words"], words: 0 };
  if (w.length > L.maxWords || text.length > L.maxChars) reasons.add("too_long");
  if (o.audioMs && o.audioMs > 0 && w.length >= L.minWordsForRate && w.length / (o.audioMs / 1000) > L.maxWordsPerSecond) reasons.add("implausible_length");
  // the same word again and again
  let run = 1; for (let i = 1; i < w.length; i++) { run = w[i] === w[i - 1] ? run + 1 : 1; if (run >= L.sameWordRun) { reasons.add("repetition_loop"); break; } }
  // the same phrase (2..6 words) again and again
  for (let n = 2; n <= L.longestPhrase && !reasons.has("repetition_loop"); n++) {
    for (let i = 0; i + n * L.phraseRepeats <= w.length; i++) {
      let ok = true; for (let r = 1; r < L.phraseRepeats && ok; r++) for (let k = 0; k < n; k++) if (w[i + k] !== w[i + r * n + k]) { ok = false; break; }
      if (ok) { reasons.add("repetition_loop"); break; }
    }
  }
  if (w.length >= L.minWordsForUniqueness && new Set(w).size / w.length < L.minUniqueRatio) reasons.add("repetition_loop");
  if (new RegExp(`(.)\\1{${L.sameCharRun - 1},}`, "u").test(text)) reasons.add("repetition_loop");
  return { pathological: reasons.size > 0, reasons: [...reasons], words: w.length };
}

/** Which writing systems a model of this language is expected to produce. Anything else in quantity is a sign of a wrong-language or garbage decode. */
const ALLOWED: Record<string, RegExp> = {
  en: /[\p{Script=Latin}]/u, hinglish: /[\p{Script=Latin}\p{Script=Devanagari}]/u, hi: /[\p{Script=Latin}\p{Script=Devanagari}]/u, bn: /[\p{Script=Latin}\p{Script=Bengali}]/u,
};
/** share of letters outside the expected scripts; flagged above 20%. Digits, spaces and punctuation are ignored. */
export function unexpectedScript(text: string, lang: string): { flagged: boolean; share: number } {
  const letters = [...text.normalize("NFC")].filter((ch) => /\p{L}/u.test(ch)); if (!letters.length) return { flagged: false, share: 0 };
  const ok = ALLOWED[lang] ?? ALLOWED.hinglish, bad = letters.filter((ch) => !ok.test(ch)).length, share = bad / letters.length;
  return { flagged: share > 0.2, share };
}
/** Whisper's own failure heuristic: a mean segment log-probability below -1.0 means the decode is unreliable. It can only REQUIRE a correction, never approve anything. */
export const LOW_SCORE_LOGPROB = -1.0;
export const lowProviderScore = (s?: { name: string; value: number }) => !!s && s.name === "mean_segment_avg_logprob" && s.value < LOW_SCORE_LOGPROB;
