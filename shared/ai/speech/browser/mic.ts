// The phone's microphone as an AudioSource for the push-to-talk recorder (shared/ai/speech/recorder.ts).
// The microphone is opened ONLY between begin() and end()/cancel(), every track is stopped and the audio graph closed on release(),
// and samples stay in memory on this phone. Nothing is recorded to a file and nothing is uploaded.
import type { AudioSource } from "../recorder";

// A tiny AudioWorklet that hands raw blocks to the page. Loaded from a Blob URL (same origin), so no file has to be served for it.
const WORKLET = `class TarazuTap extends AudioWorkletProcessor { process(inputs) { const ch = inputs[0]; if (ch && ch.length) { const n = ch[0].length, k = ch.length, out = new Float32Array(n); for (let c = 0; c < k; c++) { const x = ch[c]; for (let i = 0; i < n; i++) out[i] += x[i] / k; } this.port.postMessage(out, [out.buffer]); } return true; } } registerProcessor("tarazu-tap", TarazuTap);`;

export class BrowserMic implements AudioSource {
  private stream: MediaStream | null = null; private ctx: AudioContext | null = null; private node: AudioNode | null = null; private src: MediaStreamAudioSourceNode | null = null; private url: string | null = null;
  async requestPermission(): Promise<"granted" | "denied"> {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) return "denied";
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
      return "granted";
    } catch { return "denied"; }
  }
  async start(onChunk: (samples: Float32Array, sampleRate: number, channels: number) => void): Promise<void> {
    if (!this.stream) throw new Error("no microphone");
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = (this.ctx = new AC()); if (ctx.state === "suspended") await ctx.resume();
    this.src = ctx.createMediaStreamSource(this.stream); const rate = ctx.sampleRate;
    if (ctx.audioWorklet) {
      this.url = URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(this.url);
      const n = new AudioWorkletNode(ctx, "tarazu-tap", { numberOfInputs: 1, numberOfOutputs: 0 });
      n.port.onmessage = (e: MessageEvent<Float32Array>) => onChunk(e.data, rate, 1);
      this.src.connect(n); this.node = n;
    } else {
      // older WebViews: the deprecated ScriptProcessor still works everywhere
      const sp = ctx.createScriptProcessor(4096, 1, 1);
      sp.onaudioprocess = (e) => onChunk(Float32Array.from(e.inputBuffer.getChannelData(0)), rate, 1);
      this.src.connect(sp); sp.connect(ctx.destination); this.node = sp;
    }
  }
  async stop(): Promise<void> { try { this.src?.disconnect(); this.node?.disconnect(); } catch { /* already gone */ } }
  release(): void {
    try { this.src?.disconnect(); this.node?.disconnect(); } catch { /* ignore */ }
    for (const t of this.stream?.getTracks() ?? []) t.stop();
    void this.ctx?.close().catch(() => undefined);
    if (this.url) URL.revokeObjectURL(this.url);
    this.stream = null; this.ctx = null; this.node = null; this.src = null; this.url = null;
  }
}
