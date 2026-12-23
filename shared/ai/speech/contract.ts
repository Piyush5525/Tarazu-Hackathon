// System B3.5: offline speech contract. Versioned, typed, and INDEPENDENT of the ledger: nothing in this folder except `flow.ts` knows what a sale is,
// and `flow.ts` only ever calls TaraGateway.handle (never run / confirm). No model, runtime or confidence number is claimed here; a provider reports what it has.
export const SPEECH_API_VERSION = "tarazu.speech/1";
export const LANGPACK_VERSION = "tarazu.langpack/1";

export type SpeechLang = "hi" | "bn" | "en" | "hinglish";
export const SPEECH_LANGS: readonly SpeechLang[] = ["hi", "bn", "en", "hinglish"];

/** Where inference could run. Only the status column below is a fact about THIS repository. */
export type RuntimeKind = "native_android" | "browser_wasm" | "shop_server" | "local_worker" | "test_double";
export const RUNTIME_STATUS: Record<RuntimeKind, "implemented" | "experimental_dev_only" | "proposed" | "test_double"> = {
  native_android: "proposed",   // no Android project exists in this repository
  browser_wasm: "experimental_dev_only", // shared/ai/speech/browser: IndicConformer (hi, bn) on onnxruntime-web WASM in a Web Worker, packs in OPFS.
                                         // Verified in desktop Chrome (e2e/voice.mjs); not yet measured on an Android phone, licences not reviewed
  shop_server: "proposed",      // the shop server only SERVES voice packs (backend/speech-packs.mjs); it runs no recognition itself
  local_worker: "experimental_dev_only", // B3.6.1: a persistent local Python worker (faster-whisper / onnxruntime) on a desktop or shop machine; never a mobile runtime
  test_double: "test_double",   // tests/speech/mock-provider.ts: scripted text, NOT speech recognition
};

export type SpeechErrorCode =
  | "unsupported_language" | "model_missing" | "model_corrupt" | "model_not_loaded" | "low_memory" | "license_not_reviewed" | "manifest_invalid" | "storage_full" | "download_interrupted" | "network_unavailable"
  | "invalid_audio" | "audio_silent" | "audio_clipped" | "audio_too_short" | "audio_too_long" | "permission_denied" | "recording_cancelled"
  | "cancelled" | "timeout" | "busy" | "transcription_failed" | "runtime_unavailable" | "review_required" | "review_expired" | "review_used" | "text_invalid" | "correction_required";
export class SpeechError extends Error {
  constructor(public readonly code: SpeechErrorCode, public readonly detail: string = "") { super(`${code}${detail ? ": " + detail : ""}`); this.name = "SpeechError"; }
}

/** 16 kHz mono float samples in [-1, 1], with what was measured about them. Audio is never stored: callers `wipe` it after use. */
export type AudioStats = { rms: number; peak: number; clippedRatio: number; speechMs: number; silenceRatio: number };
export type AudioClip = { version: typeof SPEECH_API_VERSION; sampleRate: 16000; samples: Float32Array; durationMs: number; stats: AudioStats; hitRecordingLimit: boolean };

export type Progress = { phase: "download" | "verify" | "load" | "transcribe"; done: number; total: number };
export type ModelRef = { packId: string; packVersion: string; lang: SpeechLang; dir: string; files: { path: string; bytes: number; sha256?: string }[] };
/** What a provider returns. `providerScore` is whatever the runtime itself reported (e.g. average log-probability) and is passed through unchanged; it is not a calibrated confidence. */
export type RawTranscript = { text: string; providerScore?: { name: string; value: number } };

export interface SpeechProvider {
  readonly id: string;
  readonly kind: RuntimeKind;
  /** can this runtime run this language at all (independent of whether a pack is installed) */
  supports(lang: SpeechLang): boolean;
  /** is the runtime itself present (native library linked, wasm instantiated, server reachable) */
  available(): Promise<boolean>;
  /** bytes of RAM the loaded model is expected to need; the engine refuses to load when free memory is below this plus a margin */
  estimatedMemoryBytes(model: ModelRef): number;
  /** true when load() itself checks the SHA-256 of every file against the ModelRef, on the exact bytes it uses, before the model is opened.
   *  The engine then skips its own full re-hash (a second read of the whole pack) and checks only that every file is present with its size. */
  readonly verifiesFiles?: boolean;
  load(model: ModelRef, o: { signal?: AbortSignal; onProgress?: (p: Progress) => void }): Promise<void>;
  unload(): Promise<void>;
  transcribe(clip: AudioClip, o: { lang: SpeechLang; signal?: AbortSignal; onProgress?: (p: Progress) => void; context?: string }): Promise<RawTranscript>;
}

export type Availability = { lang: SpeechLang; usable: boolean; reason: SpeechErrorCode | null; pack: "not_configured" | "not_installed" | "partial" | "installed" | "corrupt"; runtimeAvailable: boolean; loaded: boolean };
export type TranscriptResult = {
  version: typeof SPEECH_API_VERSION; lang: SpeechLang; text: string; experimental: true;
  runtime: { id: string; kind: RuntimeKind }; pack: { id: string; version: string };
  timing: { totalMs: number; audioMs: number; realtimeFactor: number }; providerScore?: { name: string; value: number };
};
export interface MemoryProbe { availableBytes(): Promise<number | null> }
