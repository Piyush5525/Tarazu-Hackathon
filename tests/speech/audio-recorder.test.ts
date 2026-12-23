// B3.5 audio contracts and push-to-talk. Synthetic signals only; nothing here is speech recognition.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { DEFAULT_LIMITS, parseWav, prepareClip, resample, toMono, wipe } from "@/ai/speech/audio";
import { SpeechError } from "@/ai/speech/contract";
import { PushToTalk, type AudioSource, type Timers } from "@/ai/speech/recorder";
import { tone, wav16 } from "./mock-provider";

const code = (f: () => unknown) => { try { f(); return "none"; } catch (e) { return e instanceof SpeechError ? e.code : "other:" + String(e); } };

describe("WAV parsing and format rejection", () => {
  it("accepts PCM16 mono and stereo, converts to mono 16 kHz", () => {
    const a = parseWav(wav16(tone(1000, 44100), 44100)); expect(a.sampleRate).toBe(44100); const clip = prepareClip(a); expect(clip.sampleRate).toBe(16000); expect(Math.abs(clip.durationMs - 1000)).toBeLessThan(5);
    const st = new Float32Array(32000); for (let i = 0; i < 16000; i++) { st[2 * i] = 0.3 * Math.sin(i / 10); st[2 * i + 1] = 0.3 * Math.sin(i / 10); } expect(prepareClip({ samples: st, sampleRate: 16000, channels: 2 }, { limits: { minRms: 0 } }).samples.length).toBeGreaterThan(0);
  });
  it("rejects what is not audio, with a reason", () => {
    for (const [name, bytes] of [["empty", new Uint8Array(0)], ["text", new TextEncoder().encode("hello this is not a wav file at all, just text of some length............")], ["mp3 header", Uint8Array.from([0x49, 0x44, 0x33, ...new Array(60).fill(7)])]] as const) expect(code(() => parseWav(bytes)), name).toBe("invalid_audio");
    const w = wav16(tone(500)); const bits8 = w.slice(); bits8[34] = 8; expect(code(() => parseWav(bits8)), "8-bit").toBe("invalid_audio");
    const ch6 = w.slice(); ch6[22] = 6; expect(code(() => parseWav(ch6)), "6 channels").toBe("invalid_audio");
    const trunc = w.slice(0, 30); expect(code(() => parseWav(trunc)), "truncated").toBe("invalid_audio");
  });
  it("rejects NaN, infinity, empty and silent audio", () => {
    const bad = tone(500); bad[10] = NaN; expect(code(() => prepareClip({ samples: bad, sampleRate: 16000, channels: 1 }))).toBe("invalid_audio");
    expect(code(() => prepareClip({ samples: new Float32Array(0), sampleRate: 16000, channels: 1 }))).toBe("invalid_audio");
    expect(code(() => prepareClip({ samples: new Float32Array(16000), sampleRate: 16000, channels: 1 }))).toBe("audio_silent");
    expect(code(() => prepareClip({ samples: tone(1000, 16000, 0.001), sampleRate: 16000, channels: 1 }))).toBe("audio_silent");
    expect(code(() => prepareClip({ samples: tone(500), sampleRate: 100, channels: 1 }))).toBe("invalid_audio");
  });
  it("rejects clipped, too short and too long recordings", () => {
    expect(code(() => prepareClip({ samples: tone(1000, 16000, 1.5).map((v) => Math.max(-1, Math.min(1, v))), sampleRate: 16000, channels: 1 }))).toBe("audio_clipped");
    expect(code(() => prepareClip({ samples: tone(100), sampleRate: 16000, channels: 1 }))).toBe("audio_too_short");
    expect(code(() => prepareClip({ samples: tone(31_000), sampleRate: 16000, channels: 1 }))).toBe("audio_too_long");
  });
  it("a quiet-but-voiced clip with a long silent tail still passes; speech ms is measured", () => {
    const x = new Float32Array(16000 * 3); x.set(tone(800), 8000); const c = prepareClip({ samples: x, sampleRate: 16000, channels: 1 }, { limits: { minRms: 0.001 } }); expect(c.stats.speechMs).toBeGreaterThan(700); expect(c.stats.silenceRatio).toBeGreaterThan(0.5);
  });
  it("resampling keeps duration; property: output length matches the rate ratio and values stay bounded", () => {
    fc.assert(fc.property(fc.constantFrom(8000, 11025, 22050, 44100, 48000), fc.integer({ min: 200, max: 3000 }), (rate, ms) => { const x = tone(ms, rate, 0.5), y = resample(x, rate, 16000); expect(Math.abs(y.length - (x.length * 16000) / rate)).toBeLessThanOrEqual(1); expect(Math.max(...y.map(Math.abs))).toBeLessThanOrEqual(0.5001); }), { numRuns: 60 });
    expect(toMono({ samples: Float32Array.from([1, -1, 0.5, 0.5]), sampleRate: 16000, channels: 2 })).toEqual(Float32Array.from([0, 0.5]));
  });
  it("wipe zeroes the buffer", () => { const c = prepareClip({ samples: tone(600), sampleRate: 16000, channels: 1 }); wipe(c); expect(c.samples.every((v) => v === 0)).toBe(true); });
});

class FakeSource implements AudioSource {
  perm: "granted" | "denied" = "granted"; started = false; stopped = 0; released = 0; push: ((s: Float32Array, r: number, c: number) => void) | null = null; openDelay: Promise<void> | null = null;
  async requestPermission() { return this.perm; } async start(cb: (s: Float32Array, r: number, c: number) => void) { if (this.openDelay) await this.openDelay; this.started = true; this.push = cb; } async stop() { this.stopped++; this.started = false; } release() { this.released++; }
}
class FakeTimers implements Timers { fns: (() => void)[] = []; set(fn: () => void) { this.fns.push(fn); return this.fns.length; } clear() { } fire() { this.fns.splice(0).forEach((f) => f()); } }

describe("push-to-talk recorder", () => {
  it("records only between begin and end, returns a checked clip and releases the microphone", async () => {
    const src = new FakeSource(), p = new PushToTalk(src); await p.begin(); expect(src.started).toBe(true); src.push!(tone(1000), 16000, 1); const clip = await p.end(); expect(clip.durationMs).toBeGreaterThan(900); expect(src.started).toBe(false); expect(src.released).toBe(1); expect(p.recording).toBe(false);
  });
  it("permission denied: nothing starts and the source is released", async () => { const src = new FakeSource(); src.perm = "denied"; const p = new PushToTalk(src); await expect(p.begin()).rejects.toMatchObject({ code: "permission_denied" }); expect(src.started).toBe(false); expect(src.released).toBe(1); });
  it("a cancelled recording returns nothing and frees everything", async () => {
    const src = new FakeSource(), p = new PushToTalk(src); await p.begin(); src.push!(tone(500), 16000, 1); await p.cancel(); expect(src.stopped).toBeGreaterThan(0); expect(src.released).toBe(1); await expect(p.end()).rejects.toMatchObject({ code: "recording_cancelled" });
  });
  it("cancel while the microphone is still opening stops it and releases", async () => {
    const src = new FakeSource(); let open!: () => void; src.openDelay = new Promise((r) => (open = r)); const p = new PushToTalk(src); const b = p.begin(); await p.cancel(); open(); await expect(b).rejects.toMatchObject({ code: "recording_cancelled" }); expect(src.started).toBe(false);
  });
  it("the maximum duration stops the recording by itself and caps the clip", async () => {
    const src = new FakeSource(), t = new FakeTimers(), p = new PushToTalk(src, { ...DEFAULT_LIMITS, maxMs: 2000 }, t); await p.begin(); src.push!(tone(1500), 16000, 1); src.push!(tone(1500), 16000, 1); t.fire(); const clip = await p.end(); expect(clip.durationMs).toBeLessThanOrEqual(2000); expect(clip.hitRecordingLimit).toBe(true); expect(src.released).toBe(1);
  });
  it("a second begin while recording is refused; a silent recording is rejected and still releases the microphone", async () => {
    const src = new FakeSource(), p = new PushToTalk(src); await p.begin(); await expect(p.begin()).rejects.toMatchObject({ code: "busy" }); src.push!(new Float32Array(16000), 16000, 1); await expect(p.end()).rejects.toMatchObject({ code: "audio_silent" }); expect(src.released).toBeGreaterThan(0);
  });
  it("there is no always-listening mode: a fresh recorder holds no source activity", () => { const src = new FakeSource(); new PushToTalk(src); expect(src.started).toBe(false); expect(src.released).toBe(0); });
});
