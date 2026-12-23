// B3.4.6 contextual ASR biasing policy: OFF unless a developer turns it on explicitly, for an unvalidated model/runtime pair.
//
// Evidence (B3.4.5, Colab, real audio, specialised Hinglish models, faster-whisper hotwords): the hint made recognition catastrophically worse.
//   Tiny  WER 46.067% -> 103.371%      Base  WER 40.449% -> 878.652%
//   with unrelated output, lost information and severe repetition loops.
// That experiment is NOT an evaluation of `buildVocabulary` (B3.4.4), which is still untested on audio; it is the reason nothing is enabled by default.
//
// What this module guarantees (tested in tests/retail/context-policy.test.ts):
//   - the default and the validated list are both empty: no model/runtime pair is cleared for contextual biasing;
//   - enabling needs an explicit `{ mode: "experimental_development" }` object handed in by code, never read from a language pack, a manifest, the ledger or a catalogue update;
//   - an engine without a biasing hook (CTC) never receives a hint;
//   - the result says WHY a hint was or was not used, so a report can never claim biasing that did not happen.
import type { Projection } from "@/core/ledger/project";
import { buildVocabulary, CONTEXT_SUPPORT, type VocabOptions } from "./vocab";

export type ContextualBiasingConfig = { mode: "off" } | { mode: "experimental_development"; acknowledgeUnvalidated: true; vocabulary?: VocabOptions };
export const DEFAULT_CONTEXT_CONFIG: ContextualBiasingConfig = Object.freeze({ mode: "off" }) as ContextualBiasingConfig;

/** engine + model pairs cleared by an independent evaluation on real audio. Empty on purpose; adding to it needs that evaluation's report. */
export const VALIDATED_CONTEXT_CONFIGS: readonly string[] = Object.freeze([]);

/** recorded failures, so the reason survives in code and in reports */
export const CONTEXT_FAILURES: readonly { config: string; evidence: string; baselineWerPct: number; hintedWerPct: number }[] = Object.freeze([
  { config: "faster_whisper:hinglish-tiny-int8", evidence: "B3.4.5 Colab", baselineWerPct: 46.067, hintedWerPct: 103.371 },
  { config: "faster_whisper:hinglish-base-int8", evidence: "B3.4.5 Colab", baselineWerPct: 40.449, hintedWerPct: 878.652 },
]);

export type ContextDecision = { context: string | undefined; applied: boolean; reason: "off_by_default" | "engine_unsupported" | "experimental_development" | "validated_configuration" | "no_vocabulary" };

/** The ONLY place a hint is produced. `config` must come from code that a developer wrote; there is no setting that a pack, a manifest or a data change can flip. */
export function resolveBiasingContext(config: ContextualBiasingConfig | undefined, runtime: { engine: string; modelId: string }, book: Projection): ContextDecision {
  const key = `${runtime.engine}:${runtime.modelId}`, validated = VALIDATED_CONTEXT_CONFIGS.includes(key);
  const experimental = config?.mode === "experimental_development" && config.acknowledgeUnvalidated === true;
  if (!experimental && !validated) return { context: undefined, applied: false, reason: "off_by_default" };
  if (!CONTEXT_SUPPORT[runtime.engine]?.supported) return { context: undefined, applied: false, reason: "engine_unsupported" };
  const v = buildVocabulary(book, config?.mode === "experimental_development" ? config.vocabulary : undefined);
  if (!v.hotwords) return { context: undefined, applied: false, reason: "no_vocabulary" };
  return { context: v.hotwords, applied: true, reason: validated ? "validated_configuration" : "experimental_development" };
}
