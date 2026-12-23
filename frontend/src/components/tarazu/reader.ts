// Reads barcodes from the camera picture, on this phone, with no internet.
// Chrome on Android has a reader built in. iPhone and Windows do not, so they use the small one in public/barcode (zxing-wasm, MIT).
import { LINE_FORMATS, SQUARE_FORMATS, type RawRead } from "@/core/shop/scan-read";
type Found = { rawValue: string; format: string };
type Detector = { detect(i: HTMLCanvasElement): Promise<Found[]> };
type Zx = {
  prepareZXingModule(o: { overrides: { locateFile: (p: string) => string }; fireImmediately: true }): Promise<unknown>;
  readBarcodes(i: ImageData, o: object): Promise<{ text: string; format: string; isValid: boolean }[]>;
};
/** every code in one picture, with its kind. `square` also looks for the small square codes (slower). What a code means is decided in core/shop/scan-read. */
export type Read = (c: HTMLCanvasElement, square: boolean) => Promise<RawRead[]>;

const KINDS = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39", "itf", "data_matrix", "qr_code"];
let made: Promise<Read> | null = null;

async function own(): Promise<Read> {
  const w = window as unknown as { ZXingWASM?: Zx };
  if (!w.ZXingWASM) await new Promise<void>((ok, no) => {
    const s = document.createElement("script"); s.src = "/barcode/zxing.js"; s.onload = () => ok(); s.onerror = () => { s.remove(); no(new Error("reader")); }; document.head.append(s);
  });
  const z = w.ZXingWASM!;
  await z.prepareZXingModule({ overrides: { locateFile: (p) => "/barcode/" + p }, fireImmediately: true });
  return async (c, square) => {
    const d = c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height);
    const r = await z.readBarcodes(d, { formats: square ? [...LINE_FORMATS, ...SQUARE_FORMATS] : [...LINE_FORMATS], tryHarder: true, tryRotate: true, maxNumberOfSymbols: 4 });
    return r.filter((x) => x.isValid).map((x) => ({ text: x.text, format: x.format }));
  };
}

async function builtIn(): Promise<Read | null> {
  const D = (window as unknown as { BarcodeDetector?: { new (o: { formats: string[] }): Detector; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;
  if (!D) return null;
  try {
    const have = await D.getSupportedFormats(), use = KINDS.filter((k) => have.includes(k));
    if (!use.includes("ean_13")) return null;
    const det = new D({ formats: use }); let other: Read | null = null, bad = 0;
    return async (c, square) => {
      if (other) return other(c, square);
      try { const r = await det.detect(c); bad = 0; return r.map((x) => ({ text: x.rawValue, format: x.format })); }
      catch { if (++bad >= 3) other = await own(); return []; } // some phones list the built-in reader but cannot run it
    };
  } catch { return null; }
}

export const getReader = () => (made ??= builtIn().then((r) => r ?? own()).catch((e) => { made = null; throw e; }));

/** A short beep, made on the phone. */
let audio: AudioContext | null = null;
export function beep(good = true) {
  try {
    audio ??= new AudioContext(); void audio.resume();
    const o = audio.createOscillator(), g = audio.createGain(), n = audio.currentTime;
    o.frequency.value = good ? 1320 : 330; g.gain.setValueAtTime(0.0001, n); g.gain.exponentialRampToValueAtTime(0.14, n + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, n + (good ? 0.12 : 0.28));
    o.connect(g).connect(audio.destination); o.start(n); o.stop(n + 0.3);
  } catch { /* no sound here */ }
  try { navigator.vibrate?.(good ? 40 : [60, 50, 60]); } catch { /* cannot buzz */ }
}
