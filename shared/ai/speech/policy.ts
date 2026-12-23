// B3.6.1: fail-closed speech policy. The default, and the answer to any unknown or malformed setting, is OFFLINE ONLY.
// In offline-only mode no code path may use a recogniser that could send audio to a cloud service (the browser Web Speech API on Chrome is such a path),
// and the choice below never "falls back" to it. This module is pure: it neither imports the UI nor changes it. See docs/B3_6_1_CLOUD_SPEECH_AUDIT.md for the exact UI call sites that must consult it.
export type SpeechMode = "offline_only" | "browser_assisted";
export type SpeechPolicy = { mode: SpeechMode; /** true only when a person explicitly chose browser_assisted */ cloudRecogniserPermitted: boolean };

/** Only the exact string "browser_assisted" relaxes the policy. Anything else (missing, empty, typo, wrong case, array) is offline_only. */
export function resolveSpeechPolicy(setting: unknown): SpeechPolicy {
  return setting === "browser_assisted" ? { mode: "browser_assisted", cloudRecogniserPermitted: true } : { mode: "offline_only", cloudRecogniserPermitted: false };
}
export type RecogniserChoice =
  | { kind: "offline"; reason: "offline_runtime_ready" }
  | { kind: "none"; reason: "offline_runtime_unavailable" }
  | { kind: "browser"; reason: "browser_assisted_chosen"; mustWarn: "audio_may_leave_this_device" };
/** Never returns "browser" unless the policy was explicitly relaxed AND no offline runtime is ready. */
export function chooseRecogniser(policy: SpeechPolicy, offlineReady: boolean): RecogniserChoice {
  if (offlineReady) return { kind: "offline", reason: "offline_runtime_ready" };
  if (policy.mode === "browser_assisted" && policy.cloudRecogniserPermitted) return { kind: "browser", reason: "browser_assisted_chosen", mustWarn: "audio_may_leave_this_device" };
  return { kind: "none", reason: "offline_runtime_unavailable" };
}

type Obj = Record<string, unknown>;
export type CloudSurface = { recognisers: string[]; remoteVoices: number; localVoices: number };
/** What this environment exposes that could be cloud-backed. Read-only. */
export function auditSpeechSurface(g: Obj): CloudSurface {
  const recognisers = ["SpeechRecognition", "webkitSpeechRecognition"].filter((k) => typeof g[k] === "function");
  const ss = g.speechSynthesis as { getVoices?: () => { localService?: boolean }[] } | undefined; const voices = ss?.getVoices?.() ?? [];
  return { recognisers, remoteVoices: voices.filter((v) => v.localService === false).length, localVoices: voices.filter((v) => v.localService === true).length };
}
/** Replace every browser recogniser constructor with one that throws, so code that does `new SpeechRecognition()` fails closed instead of reaching a cloud service. Returns what it blocked. */
export function blockCloudRecognisers(g: Obj): string[] {
  const blocked: string[] = [];
  for (const k of ["SpeechRecognition", "webkitSpeechRecognition"]) if (k in g) {
    const stub = function () { throw new Error("cloud speech recognition is disabled: Tarazu is in offline-only speech mode"); };
    try { Object.defineProperty(g, k, { value: stub, writable: false, configurable: false }); blocked.push(k); } catch { try { g[k] = stub; blocked.push(k); } catch { /* cannot be replaced: report it */ } }
  }
  return blocked;
}
/** Text-to-speech voices that run on the device. Chrome "Google …" voices have localService=false and send the text to a server. */
export const onlyLocalVoices = <T extends { localService?: boolean }>(voices: readonly T[]): T[] => voices.filter((v) => v.localService === true);
