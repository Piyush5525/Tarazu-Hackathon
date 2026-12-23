// B3.5 push-to-talk recorder. It records ONLY between an explicit begin() and end()/cancel(): there is no always-listening mode, no background capture and no upload.
// The platform microphone is behind `AudioSource` (Android native, a browser MediaStream wrapper, ...); this file is the policy around it.
import { SpeechError, type AudioClip } from "./contract";
import { DEFAULT_LIMITS, prepareClip, type AudioLimits } from "./audio";

export interface AudioSource {
  requestPermission(): Promise<"granted" | "denied">;
  /** begin capture; chunks are interleaved float samples at the device's own rate and channel count */
  start(onChunk: (samples: Float32Array, sampleRate: number, channels: number) => void): Promise<void>;
  stop(): Promise<void>;
  /** release the microphone and every buffer, always */
  release(): void;
}
export type Timers = { set(fn: () => void, ms: number): unknown; clear(h: unknown): void };
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>) };

type State = "idle" | "starting" | "recording" | "stopped";
export class PushToTalk {
  private state: State = "idle"; private chunks: Float32Array[] = []; private rate = 0; private ch = 1; private frames = 0; private limitHit = false; private timer: unknown = null; private starting: Promise<void> | null = null;
  constructor(private source: AudioSource, private limits: AudioLimits = DEFAULT_LIMITS, private timers: Timers = realTimers) {}
  get recording() { return this.state === "recording" || this.state === "starting"; }

  /** press */
  async begin(): Promise<void> {
    if (this.state !== "idle") throw new SpeechError("busy", "a recording is already in progress");
    this.state = "starting"; this.chunks = []; this.frames = 0; this.limitHit = false;
    try {
      if ((await this.source.requestPermission()) !== "granted") throw new SpeechError("permission_denied", "microphone permission was not granted");
      this.starting = this.source.start((s, rate, ch) => this.onChunk(s, rate, ch)); await this.starting;
      if (this.state !== "starting") { try { await this.source.stop(); } catch { /* ignore */ } this.source.release(); throw new SpeechError("recording_cancelled", "cancelled while the microphone was opening"); }
      this.state = "recording"; this.timer = this.timers.set(() => { void this.autoStop(); }, this.limits.maxMs);
    } catch (e) { await this.cleanup(); throw e; }
  }
  private onChunk(s: Float32Array, rate: number, ch: number) {
    if (this.state !== "recording" && this.state !== "starting") return;
    this.rate = rate; this.ch = ch; const room = Math.floor((this.limits.maxMs / 1000) * rate) * ch - this.frames;
    if (room <= 0) { this.limitHit = true; return; }
    const take = s.length > room ? s.subarray(0, room) : s; if (s.length > room) this.limitHit = true;
    this.chunks.push(Float32Array.from(take)); this.frames += take.length; // copy: the platform may reuse its buffer
  }
  private async autoStop() { if (this.state !== "recording") return; this.limitHit = true; await this.stopSource(); }
  private async stopSource() { this.timers.clear(this.timer); this.timer = null; this.state = "stopped"; try { await this.source.stop(); } catch { /* the microphone is released below */ } }

  /** release: returns a checked clip, or throws why the recording cannot be used. The microphone is always released. */
  async end(): Promise<AudioClip> {
    if (this.state !== "recording" && this.state !== "stopped") { await this.cleanup(); throw new SpeechError("recording_cancelled", "no recording to finish"); }
    if (this.state === "recording") await this.stopSource();
    try {
      const total = this.chunks.reduce((n, c) => n + c.length, 0), all = new Float32Array(total); let o = 0; for (const c of this.chunks) { all.set(c, o); o += c.length; }
      return prepareClip({ samples: all, sampleRate: this.rate || 16000, channels: this.ch || 1 }, { limits: this.limits, hitRecordingLimit: this.limitHit });
    } finally { await this.cleanup(); }
  }
  /** drop everything; nothing is returned or kept */
  async cancel(): Promise<void> { await this.cleanup(); }
  private async cleanup() {
    this.timers.clear(this.timer); this.timer = null;
    if (this.state === "recording" || this.state === "starting") { try { await this.source.stop(); } catch { /* ignore */ } }
    for (const c of this.chunks) c.fill(0); this.chunks = []; this.frames = 0; this.state = "idle"; this.source.release();
  }
}
