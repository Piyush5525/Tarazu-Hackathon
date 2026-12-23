// Messages between the app and its speech Web Worker. Audio crosses this boundary as a transferred Float32Array and is wiped after use.
import type { Availability, AudioStats, SpeechErrorCode, SpeechLang, TranscriptResult } from "../contract";
import type { Manifest } from "../packs";

export type PackView = {
  id: string; packVersion: string; lang: SpeechLang; family: string; runtime: string; quantization: string; sourceRevision?: string;
  totalBytes: number; status: "not_installed" | "partial" | "installed" | "corrupt";
  /** bytes already on the phone for a partial download, and what is still needed */
  downloadedBytes: number; remainingBytes: number; freeBytes: number; enoughSpace: boolean;
  license: Manifest["license"]; approvedForProduction: false;
  /** false when only the copy on this phone is known (the server's list could not be read) */
  onServer: boolean;
};
export type ToSpeech =
  | { id: number; t: "packs"; base: string }
  | { id: number; t: "install"; packId: string; packVersion: string }
  | { id: number; t: "cancel" }
  | { id: number; t: "remove"; packId: string; packVersion: string }
  | { id: number; t: "verify"; packId: string; packVersion: string }
  | { id: number; t: "availability"; lang: SpeechLang }
  | { id: number; t: "load"; lang: SpeechLang }
  | { id: number; t: "unload" }
  | { id: number; t: "transcribe"; lang: SpeechLang; samples: Float32Array; durationMs: number; stats: AudioStats; hitRecordingLimit: boolean; timeoutMs?: number };
export type SpeechFailure = { code: SpeechErrorCode | "worker_failed"; detail: string };
export type FromSpeech =
  | { id: number; t: "ok"; data: unknown }
  | { id: number; t: "error"; error: SpeechFailure }
  | { id: number; t: "progress"; phase: "download" | "verify" | "load" | "transcribe"; done: number; total: number };
export type PacksReply = { packs: PackView[]; serverReachable: boolean };
/** loadMs: the runtime creating the model session; totalMs: everything, including re-checking every file of the pack (0 when it was already loaded) */
export type LoadReply = { lang: SpeechLang; loadMs: number | null; totalMs: number; threads: number | null; alreadyLoaded: boolean };
export type TranscribeReply = TranscriptResult;
export type AvailabilityReply = Availability;
