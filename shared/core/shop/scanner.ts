// Offline barcode decoding, two stages, with frame gating. Headless: it takes pixels and returns decoded text. It never touches the DOM,
// the camera, the ledger or the network. The decoder (zxing-cpp compiled to WebAssembly, MIT) is bundled, loaded lazily, and runs
// from a local .wasm file, so a phone with no signal scans exactly like one with signal.
export type Frame = { data: Uint8ClampedArray; width: number; height: number };
export type Decoded = { text: string; format: string; symbologyId?: string; valid: boolean };
export type EngineOptions = { tryHarder: boolean; tryRotate: boolean; tryInvert: boolean; maxSymbols: number };
export interface Engine { read(frame: Frame, o: EngineOptions): Promise<Decoded[]> }

/** Formats this build is asked for. Everything else a decoder might also see is ignored and reported as unsupported by the caller. */
export const SUPPORTED_FORMATS = ["EAN13", "EAN8", "UPCA", "UPCE", "QRCode", "DataMatrix"] as const;

type Zx = { readBarcodes(i: { data: Uint8ClampedArray; width: number; height: number; colorSpace?: string }, o: Record<string, unknown>): Promise<{ text: string; format: string; symbologyIdentifier?: string; isValid: boolean }[]>; prepareZXingModule(o: unknown): unknown };
/** `wasm` is either the bytes (Node, tests, or fetched from the shop's own origin) or a URL on the same origin. Nothing is fetched from a CDN. */
export function zxingEngine(load: () => Promise<Zx>, wasm: { binary?: ArrayBuffer; url?: string }): Engine {
  let ready: Promise<Zx> | null = null;
  const get = () => (ready ??= load().then((z) => { z.prepareZXingModule({ overrides: wasm.binary ? { wasmBinary: wasm.binary } : { locateFile: (p: string) => (p.endsWith(".wasm") && wasm.url ? wasm.url : p) } }); return z; }));
  return {
    async read(f, o) {
      const z = await get();
      const r = await z.readBarcodes({ data: f.data, width: f.width, height: f.height, colorSpace: "srgb" }, { formats: [...SUPPORTED_FORMATS], tryHarder: o.tryHarder, tryRotate: o.tryRotate, tryInvert: o.tryInvert, tryDownscale: true, textMode: "Plain", maxNumberOfSymbols: o.maxSymbols, returnErrors: false });
      return r.map((x) => ({ text: x.text, format: x.format, symbologyId: x.symbologyIdentifier, valid: x.isValid }));
    },
  };
}

/** Box-average downscale of RGBA to at most `maxSide` pixels on the longer side. Pure; integer arithmetic. */
export function downscale(f: Frame, maxSide: number): Frame {
  const m = Math.max(f.width, f.height);
  if (m <= maxSide) return f;
  const k = m / maxSide, w = Math.max(1, Math.floor(f.width / k)), h = Math.max(1, Math.floor(f.height / k)), out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * f.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * f.height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * f.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * f.width) / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { const i = (yy * f.width + xx) * 4; r += f.data[i]; g += f.data[i + 1]; b += f.data[i + 2]; n++; }
      const o = (y * w + x) * 4; out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = 255;
    }
  }
  return { data: out, width: w, height: h };
}

/** 64-sample luma signature: identical (static) frames are skipped without decoding. */
export function frameSignature(f: Frame): string {
  let h = 2166136261;
  const sx = Math.max(1, Math.floor(f.width / 8)), sy = Math.max(1, Math.floor(f.height / 8));
  for (let y = sy >> 1; y < f.height; y += sy) for (let x = sx >> 1; x < f.width; x += sx) { const i = (y * f.width + x) * 4, l = (f.data[i] * 77 + f.data[i + 1] * 150 + f.data[i + 2] * 29) >> 12; h = Math.imul(h ^ l, 16777619); }
  return (h >>> 0).toString(36);
}

export type ScanConfig = {
  previewSide: number; minIntervalMs: number; retryEveryMs: number; maxRetriesPerAttempt: number; maxRetryPixels: number; maxSymbols: number;
};
export const DEFAULT_SCAN: ScanConfig = { previewSide: 640, minIntervalMs: 120, retryEveryMs: 1200, maxRetriesPerAttempt: 2, maxRetryPixels: 16_000_000, maxSymbols: 4 };
export type FrameOutcome = { skipped?: "too_soon" | "busy" | "same_frame" | "retry_budget"; stage: 0 | 1 | 2; codes: Decoded[]; ms: number };
export type ScannerStats = { frames: number; decoded: number; skippedTooSoon: number; skippedBusy: number; skippedSame: number; stage1Hits: number; stage2Tries: number; stage2Hits: number; stage1Ms: number; stage2Ms: number };

export class Scanner {
  stats: ScannerStats = { frames: 0, decoded: 0, skippedTooSoon: 0, skippedBusy: 0, skippedSame: 0, stage1Hits: 0, stage2Tries: 0, stage2Hits: 0, stage1Ms: 0, stage2Ms: 0 };
  private busy = false; private lastAt = -Infinity; private lastSig = ""; private lastRetryAt = -Infinity; private misses = 0;
  constructor(private engine: Engine, private cfg: ScanConfig = DEFAULT_SCAN, private clock: () => number = () => performance.now()) {}
  /** a new attempt (the person aimed at a new pack) resets the retry allowance */
  newAttempt() { this.misses = 0; this.lastSig = ""; }

  async scanFrame(f: Frame): Promise<FrameOutcome> {
    const now = this.clock(); this.stats.frames++;
    if (this.busy) { this.stats.skippedBusy++; return { skipped: "busy", stage: 0, codes: [], ms: 0 }; }
    if (now - this.lastAt < this.cfg.minIntervalMs) { this.stats.skippedTooSoon++; return { skipped: "too_soon", stage: 0, codes: [], ms: 0 }; }
    const sig = frameSignature(f);
    if (sig === this.lastSig) { this.stats.skippedSame++; return { skipped: "same_frame", stage: 0, codes: [], ms: 0 }; }
    this.busy = true; this.lastAt = now; this.lastSig = sig;
    try {
      const t0 = this.clock(), small = downscale(f, this.cfg.previewSide);
      const r1 = await this.engine.read(small, { tryHarder: false, tryRotate: false, tryInvert: false, maxSymbols: this.cfg.maxSymbols });
      const ms1 = this.clock() - t0; this.stats.stage1Ms += ms1;
      const good1 = r1.filter((c) => c.valid);
      if (good1.length) { this.misses = 0; this.stats.stage1Hits++; this.stats.decoded += good1.length; return { stage: 1, codes: good1, ms: ms1 }; }
      // stage 2: bounded retry at full resolution. Rate-limited, capped per attempt, and never on huge frames.
      const big = f.width * f.height;
      if (small === f || big > this.cfg.maxRetryPixels || this.misses >= this.cfg.maxRetriesPerAttempt || now - this.lastRetryAt < this.cfg.retryEveryMs) return { skipped: small === f ? undefined : "retry_budget", stage: 1, codes: [], ms: ms1 };
      this.lastRetryAt = now; this.misses++; this.stats.stage2Tries++;
      const t1 = this.clock(), r2 = await this.engine.read(f, { tryHarder: true, tryRotate: true, tryInvert: true, maxSymbols: this.cfg.maxSymbols });
      const ms2 = this.clock() - t1; this.stats.stage2Ms += ms2;
      const good2 = r2.filter((c) => c.valid);
      if (good2.length) { this.misses = 0; this.stats.stage2Hits++; this.stats.decoded += good2.length; }
      return { stage: 2, codes: good2, ms: ms1 + ms2 };
    } finally { this.busy = false; }
  }
}
