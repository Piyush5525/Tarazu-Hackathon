"use client";
// Offline voice on this phone: the client side of the speech Web Worker (shared/ai/speech/browser/worker-entry.ts).
//   - language packs: list / install (resumable) / cancel / verify / delete, all in the worker, stored in the browser's private storage;
//   - push-to-talk: the microphone is open only while recording; the clip is checked (silence, clipping, length) here, then transferred
//     to the worker, transcribed on the phone, and the samples are wiped on both sides.
// Nothing is installed by itself, no audio leaves the phone, and if anything fails the person simply types.
import { create } from "zustand";
import { SpeechError, type SpeechLang, type TranscriptResult } from "@/ai/speech/contract";
import { PushToTalk } from "@/ai/speech/recorder";
import { DEFAULT_LIMITS, prepareClip } from "@/ai/speech/audio";
import { BrowserMic } from "@/ai/speech/browser/mic";
import type { FromSpeech, LoadReply, PackView, PacksReply, SpeechFailure, ToSpeech } from "@/ai/speech/browser/protocol";

type Busy = { kind: "install"; key: string; done: number; total: number; phase: string } | { kind: "load"; lang: SpeechLang } | null;
export type VoiceState = {
  packs: PackView[]; serverReachable: boolean; listed: boolean; busy: Busy; error: SpeechFailure | null;
  /** languages with an installed pack on this phone */
  ready: SpeechLang[];
};
export const useVoice = create<VoiceState>(() => ({ packs: [], serverReachable: false, listed: false, busy: null, error: null, ready: [] }));

let worker: Worker | null = null, seq = 1;
const waiting = new Map<number, { ok: (v: unknown) => void; no: (e: SpeechError) => void; progress?: (p: { phase: string; done: number; total: number }) => void }>();

export const voiceSupported = () => typeof window !== "undefined" && typeof Worker !== "undefined" && typeof WebAssembly === "object" && !!navigator.storage?.getDirectory && !!navigator.mediaDevices?.getUserMedia;

function failAll(code: SpeechFailure["code"], detail: string) { for (const w of waiting.values()) w.no(new SpeechError(code === "worker_failed" ? "runtime_unavailable" : code, detail)); waiting.clear(); }
function ensure(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../../../shared/ai/speech/browser/worker-entry.ts", import.meta.url), { type: "module", name: "tarazu-speech" });
  worker.onmessage = (e: MessageEvent<FromSpeech>) => {
    const m = e.data, w = waiting.get(m.id); if (!w) return;
    if (m.t === "progress") { w.progress?.(m); return; }
    waiting.delete(m.id);
    if (m.t === "ok") w.ok(m.data); else w.no(new SpeechError(m.error.code === "worker_failed" ? "runtime_unavailable" : m.error.code, m.error.detail));
  };
  worker.onerror = (e) => { e.preventDefault?.(); const w = worker; worker = null; w?.terminate(); failAll("worker_failed", e.message || "the voice engine stopped"); };
  return worker;
}
type Body<T> = T extends { id: number } ? Omit<T, "id"> : never;
function call<T>(msg: Body<ToSpeech>, o: { transfer?: Transferable[]; progress?: (p: { phase: string; done: number; total: number }) => void } = {}): Promise<T> {
  const w = ensure(), id = seq++;
  return new Promise<T>((ok, no) => { waiting.set(id, { ok: ok as (v: unknown) => void, no, progress: o.progress }); w.postMessage({ ...msg, id } as ToSpeech, o.transfer ?? []); });
}
/** end the worker at once (hard cancel of a running transcription, or freeing the model's memory). The next call starts a fresh one. */
export function stopVoiceEngine() { const w = worker; worker = null; w?.terminate(); failAll("cancelled", "stopped"); }

const readyOf = (p: PackView[]) => [...new Set(p.filter((x) => x.status === "installed").map((x) => x.lang))];
/** keepError: the refresh that follows a failed install or delete keeps that failure on screen (it is what the person must read) */
export async function refreshPacks(o: { keepError?: boolean } = {}): Promise<PacksReply | null> {
  if (!voiceSupported()) return null;
  try { const r = await call<PacksReply>({ t: "packs", base: location.origin }); useVoice.setState({ packs: r.packs, serverReachable: r.serverReachable, listed: true, ready: readyOf(r.packs), ...(o.keepError ? {} : { error: null }) }); return r; }
  catch (e) { useVoice.setState({ listed: true, error: { code: (e as SpeechError).code ?? "worker_failed", detail: (e as Error).message } }); return null; }
}
export async function installPack(p: PackView): Promise<void> {
  const k = `${p.id}@${p.packVersion}`; useVoice.setState({ busy: { kind: "install", key: k, done: p.downloadedBytes, total: p.totalBytes, phase: "download" }, error: null });
  // ask the browser to keep this site's storage under storage pressure (a 200 MB pack is the first thing a browser would evict otherwise).
  // The browser decides silently; if it says no, an evicted pack simply shows as not installed and can be installed again.
  try { await navigator.storage?.persist?.(); } catch { /* not supported: nothing to do */ }
  try { await call({ t: "install", packId: p.id, packVersion: p.packVersion }, { progress: (x) => useVoice.setState({ busy: { kind: "install", key: k, done: x.done, total: x.total, phase: x.phase } }) }); }
  catch (e) { useVoice.setState({ error: { code: (e as SpeechError).code, detail: (e as SpeechError).detail } }); }
  finally { useVoice.setState({ busy: null }); await refreshPacks({ keepError: true }); }
}
export async function cancelInstall() { try { await call({ t: "cancel" }); } catch { /* the install call reports */ } }
export async function removePack(p: PackView) { try { await call({ t: "remove", packId: p.id, packVersion: p.packVersion }); } catch (e) { useVoice.setState({ error: { code: (e as SpeechError).code, detail: (e as SpeechError).detail } }); } await refreshPacks({ keepError: true }); }
export async function verifyPack(p: PackView): Promise<string> { try { const s = await call<string>({ t: "verify", packId: p.id, packVersion: p.packVersion }); await refreshPacks(); return s; } catch (e) { return (e as SpeechError).code; } }
export async function loadVoice(lang: SpeechLang): Promise<LoadReply> {
  useVoice.setState({ busy: { kind: "load", lang } });
  try { return await call<LoadReply>({ t: "load", lang }); } finally { useVoice.setState({ busy: null }); idleLater(); }
}
/** drop the loaded model (the worker stays) */
export async function unloadVoice(): Promise<void> { if (worker) await call({ t: "unload" }); }

// A loaded model holds about half a gigabyte. When voice has not been used for a while the worker is ended, which returns all of it to the
// phone; the next press of the microphone loads the model again while the person speaks. Never while a pack is installing or anything runs.
export const VOICE_IDLE_MS = 3 * 60_000;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
function idleLater() {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => { idleTimer = null; if (worker && !waiting.size && !useVoice.getState().busy && !ptt) stopVoiceEngine(); else if (worker) idleLater(); }, VOICE_IDLE_MS);
}

/** A deterministic, speech-like test signal (voiced harmonics with a syllable rhythm). Used only to time the engine on this phone:
 *  no microphone, no recording, and its words mean nothing. */
export function testSignal(seconds: number): Float32Array {
  const n = Math.round(16000 * seconds), x = new Float32Array(n); let seed = 12345; const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 2 ** 32) - 0.5;
  for (let i = 0; i < n; i++) { const t = i / 16000, f0 = 130 + 25 * Math.sin(2 * Math.PI * 0.7 * t), env = 0.55 + 0.45 * Math.sin(2 * Math.PI * 4 * t);
    let v = 0; for (let h = 1; h <= 12; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h; x[i] = 0.12 * env * v + 0.01 * rnd(); }
  return x;
}
export type SelfTest = { lang: SpeechLang; audioMs: number; load: LoadReply; runsMs: number[]; realtimeFactor: number };
/** load the model and transcribe the test signal `runs` times: how fast is THIS phone. The transcript is thrown away. */
export async function voiceSelfTest(lang: SpeechLang, o: { seconds?: number; runs?: number } = {}): Promise<SelfTest> {
  const seconds = o.seconds ?? 5, runs = o.runs ?? 3, load = await loadVoice(lang), runsMs: number[] = [];
  for (let i = 0; i < runs; i++) {
    const clip = prepareClip({ samples: testSignal(seconds), sampleRate: 16000, channels: 1 }, { limits: VOICE_LIMITS }), t0 = performance.now();
    await call<TranscriptResult>({ t: "transcribe", lang, samples: clip.samples, durationMs: clip.durationMs, stats: clip.stats, hitRecordingLimit: false, timeoutMs: 60_000 }, { transfer: [clip.samples.buffer] });
    runsMs.push(Math.round(performance.now() - t0));
  }
  idleLater();
  const med = [...runsMs].sort((a, b) => a - b)[Math.floor(runsMs.length / 2)];
  return { lang, audioMs: seconds * 1000, load, runsMs, realtimeFactor: +(med / (seconds * 1000)).toFixed(3) };
}

// ---- push-to-talk ----
export const VOICE_LIMITS = { ...DEFAULT_LIMITS, maxMs: 15_000 };
let ptt: PushToTalk | null = null;
const onHide = () => { if (document.visibilityState === "hidden") void cancelRecording(); };
/** opens the microphone; throws SpeechError(permission_denied) when the person (or the phone) said no */
export async function startRecording(): Promise<void> {
  if (ptt?.recording) throw new SpeechError("busy");
  ptt = new PushToTalk(new BrowserMic(), VOICE_LIMITS);
  document.addEventListener("visibilitychange", onHide); // the app went to the background: stop listening at once
  try { await ptt.begin(); } catch (e) { document.removeEventListener("visibilitychange", onHide); ptt = null; throw e; }
}
export const isRecording = () => !!ptt?.recording;
export async function cancelRecording() { document.removeEventListener("visibilitychange", onHide); const p = ptt; ptt = null; await p?.cancel(); }
/** stop the microphone, check the clip, transcribe it on this phone. The audio is wiped afterwards. */
export async function stopAndTranscribe(lang: SpeechLang, o: { timeoutMs?: number } = {}): Promise<TranscriptResult> {
  document.removeEventListener("visibilitychange", onHide);
  const p = ptt; ptt = null; if (!p) throw new SpeechError("recording_cancelled");
  const clip = await p.end(); // audio_silent / audio_clipped / audio_too_short / invalid_audio
  const samples = clip.samples;
  try { return await call<TranscriptResult>({ t: "transcribe", lang, samples, durationMs: clip.durationMs, stats: clip.stats, hitRecordingLimit: clip.hitRecordingLimit, timeoutMs: o.timeoutMs ?? 45_000 }, { transfer: [samples.buffer] }); }
  finally { try { samples.fill(0); } catch { /* transferred: the worker owns and wipes it */ } idleLater(); }
}
