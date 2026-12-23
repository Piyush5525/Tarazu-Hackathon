// The phone's speech Web Worker. Loaded only when the person opens voice settings or presses the microphone with a pack installed.
// It holds at most one voice model in memory and never opens a connection except the same-origin pack download the person started.
/// <reference lib="webworker" />
import * as ort from "onnxruntime-web/wasm";
import { SpeechError } from "../contract";
import { OpfsPackStorage } from "./opfs-storage";
import { SpeechHost, clipFrom } from "./host";
import type { FromSpeech, ToSpeech } from "./protocol";
import type { OrtEnvModule } from "./ort-provider";

const scope = self as unknown as DedicatedWorkerGlobalScope;
const host = new SpeechHost({
  storage: new OpfsPackStorage(), ort: ort as unknown as OrtEnvModule,
  // navigator.deviceMemory is a coarse hint (GB, rounded); without it the engine's memory check is skipped and a failed load reports low_memory
  memory: async () => { const gb = (navigator as Navigator & { deviceMemory?: number }).deviceMemory; return typeof gb === "number" ? gb * 2 ** 30 * 0.5 : null; },
});
const post = (m: FromSpeech, transfer: Transferable[] = []) => scope.postMessage(m, transfer);

scope.onmessage = async (e: MessageEvent<ToSpeech>) => {
  const m = e.data, progress = (p: { phase: "download" | "verify" | "load" | "transcribe"; done: number; total: number }) => post({ id: m.id, t: "progress", ...p });
  try {
    let data: unknown = null;
    switch (m.t) {
      case "packs": data = await host.list(m.base); break;
      case "install": await host.install(m.packId, m.packVersion, progress); break;
      case "cancel": host.cancel(); break;
      case "remove": await host.remove(m.packId, m.packVersion); break;
      case "verify": data = await host.verify(m.packId, m.packVersion); break;
      case "availability": data = await host.availability(m.lang); break;
      case "load": data = await host.load(m.lang, progress); break;
      case "unload": await host.unload(); break;
      case "transcribe": data = await host.transcribe(clipFrom(m.samples, m.durationMs, m.stats, m.hitRecordingLimit), m.lang, m.timeoutMs); break;
    }
    post({ id: m.id, t: "ok", data });
  } catch (x) {
    const err = x instanceof SpeechError ? { code: x.code, detail: x.detail } : { code: "worker_failed" as const, detail: String((x as Error)?.message ?? x).slice(0, 300) };
    post({ id: m.id, t: "error", error: err });
  }
};
