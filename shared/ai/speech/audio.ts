// B3.5 audio: validation and preprocessing, pure and synchronous. WAV parsing, mono, 16 kHz, silence, clipping, limits. Nothing leaves the device.
import { SPEECH_API_VERSION, SpeechError, type AudioClip, type AudioStats } from "./contract";

export const TARGET_RATE = 16000;
export type AudioLimits = { maxMs: number; minSpeechMs: number; minRms: number; maxClippedRatio: number; frameMs: number; speechFrameRms: number };
export const DEFAULT_LIMITS: AudioLimits = { maxMs: 30_000, minSpeechMs: 250, minRms: 0.003, maxClippedRatio: 0.01, frameMs: 20, speechFrameRms: 0.01 };

export type RawAudio = { samples: Float32Array; sampleRate: number; channels: number }; // interleaved when channels > 1

/** RIFF/WAVE, PCM 16-bit or IEEE float 32-bit, 1..2 channels. Anything else is `invalid_audio` with a reason (never a guess). */
export function parseWav(bytes: Uint8Array): RawAudio {
  const bad = (d: string): never => { throw new SpeechError("invalid_audio", d); };
  if (bytes.length < 44) bad("too short to be a WAV file");
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), tag = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") bad("not a RIFF/WAVE file");
  let pos = 12, fmt: { format: number; channels: number; rate: number; bits: number } | null = null, data: [number, number] | null = null;
  while (pos + 8 <= bytes.length) {
    const id = tag(pos), len = dv.getUint32(pos + 4, true), body = pos + 8;
    if (id === "fmt ") { if (len < 16 || body + 16 > bytes.length) bad("bad fmt chunk"); fmt = { format: dv.getUint16(body, true), channels: dv.getUint16(body + 2, true), rate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) }; }
    else if (id === "data") { data = [body, Math.min(len, bytes.length - body)]; break; }
    pos = body + len + (len & 1);
  }
  if (!fmt) bad("no fmt chunk"); if (!data) bad("no data chunk");
  const f = fmt!, [off, len] = data!;
  if (f.channels < 1 || f.channels > 2) bad(`${f.channels} channels is not supported`);
  if (f.rate < 8000 || f.rate > 96000) bad(`sample rate ${f.rate} is not supported`);
  const out = (n: number) => new Float32Array(n);
  if (f.format === 1 && f.bits === 16) { const n = Math.floor(len / 2), s = out(n); for (let i = 0; i < n; i++) s[i] = dv.getInt16(off + i * 2, true) / 32768; return { samples: s, sampleRate: f.rate, channels: f.channels }; }
  if (f.format === 3 && f.bits === 32) { const n = Math.floor(len / 4), s = out(n); for (let i = 0; i < n; i++) s[i] = dv.getFloat32(off + i * 4, true); return { samples: s, sampleRate: f.rate, channels: f.channels }; }
  return bad(`format ${f.format} with ${f.bits} bits is not supported (PCM16 or float32 only)`);
}

export function toMono(a: RawAudio): Float32Array {
  if (a.channels === 1) return a.samples;
  const n = Math.floor(a.samples.length / a.channels), m = new Float32Array(n);
  for (let i = 0; i < n; i++) { let s = 0; for (let c = 0; c < a.channels; c++) s += a.samples[i * a.channels + c]; m[i] = s / a.channels; }
  return m;
}

/** Linear resampling; downsampling averages the source window first so high frequencies do not alias into the speech band. */
export function resample(x: Float32Array, from: number, to: number = TARGET_RATE): Float32Array {
  if (from === to) return x;
  const n = Math.max(1, Math.floor((x.length * to) / from)), y = new Float32Array(n), ratio = from / to;
  for (let i = 0; i < n; i++) {
    const a = i * ratio, b = Math.min(x.length, (i + 1) * ratio);
    if (ratio > 1) { const s = Math.floor(a), e = Math.max(s + 1, Math.ceil(b)); let t = 0, k = 0; for (let j = s; j < e && j < x.length; j++) { t += x[j]; k++; } y[i] = k ? t / k : 0; }
    else { const s = Math.floor(a), f = a - s, p = x[s] ?? 0, q = x[Math.min(s + 1, x.length - 1)] ?? p; y[i] = p + (q - p) * f; }
  }
  return y;
}

export function analyse(x: Float32Array, rate: number = TARGET_RATE, lim: AudioLimits = DEFAULT_LIMITS): AudioStats {
  let sum = 0, peak = 0, clipped = 0;
  for (let i = 0; i < x.length; i++) { const v = Math.abs(x[i]); sum += v * v; if (v > peak) peak = v; if (v >= 0.999) clipped++; }
  const frame = Math.max(1, Math.round((rate * lim.frameMs) / 1000)); let frames = 0, speech = 0;
  for (let s = 0; s + frame <= x.length; s += frame) { let e = 0; for (let i = s; i < s + frame; i++) e += x[i] * x[i]; frames++; if (Math.sqrt(e / frame) >= lim.speechFrameRms) speech++; }
  return { rms: x.length ? Math.sqrt(sum / x.length) : 0, peak, clippedRatio: x.length ? clipped / x.length : 0, speechMs: Math.round(speech * lim.frameMs), silenceRatio: frames ? 1 - speech / frames : 1 };
}

/** Raw audio → a checked 16 kHz mono clip, or a SpeechError that says why not. `hitRecordingLimit` is set by the recorder when it stopped the recording at the maximum. */
export function prepareClip(a: RawAudio, o: { limits?: Partial<AudioLimits>; hitRecordingLimit?: boolean } = {}): AudioClip {
  const lim = { ...DEFAULT_LIMITS, ...o.limits };
  if (!(a.sampleRate >= 8000 && a.sampleRate <= 96000) || !Number.isFinite(a.sampleRate)) throw new SpeechError("invalid_audio", "bad sample rate");
  if (!a.samples.length) throw new SpeechError("invalid_audio", "no samples");
  for (let i = 0; i < a.samples.length; i++) if (!Number.isFinite(a.samples[i])) throw new SpeechError("invalid_audio", "NaN or infinite sample");
  const durationMs = Math.round((a.samples.length / a.channels / a.sampleRate) * 1000);
  if (durationMs > lim.maxMs && !o.hitRecordingLimit) throw new SpeechError("audio_too_long", `${durationMs} ms is over ${lim.maxMs} ms`);
  const mono = toMono(a), x = resample(mono, a.sampleRate, TARGET_RATE).slice(0, Math.floor((lim.maxMs * TARGET_RATE) / 1000));
  const stats = analyse(x, TARGET_RATE, lim);
  if (stats.rms < lim.minRms || stats.speechMs === 0) throw new SpeechError("audio_silent", "no speech level found");
  if (stats.clippedRatio > lim.maxClippedRatio) throw new SpeechError("audio_clipped", `${(stats.clippedRatio * 100).toFixed(1)}% of samples are at full scale`);
  if (stats.speechMs < lim.minSpeechMs) throw new SpeechError("audio_too_short", `${stats.speechMs} ms of speech`);
  return { version: SPEECH_API_VERSION, sampleRate: TARGET_RATE, samples: x, durationMs: Math.round((x.length / TARGET_RATE) * 1000), stats, hitRecordingLimit: !!o.hitRecordingLimit };
}

/** Audio is never kept: zero the buffer as soon as it has been used. */
export const wipe = (c: { samples: Float32Array }) => c.samples.fill(0);
