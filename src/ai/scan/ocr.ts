"use client";
// Offline text reading from a photo. Engine: Tesseract (WebAssembly) served from this shop computer's /ocr folder.
// Honest limit: it reads printed or neat block writing well; joined-up handwriting is hit and miss, so the user always reviews.
export type ScanLang = "eng" | "hin+eng" | "ben+eng";
const CACHE = "tarazu-ocr-v1";
type TessWorker = { setParameters: (p: Record<string, string>) => Promise<unknown>; recognize: (img: Blob | HTMLCanvasElement) => Promise<{ data: { text: string; confidence: number } }>; terminate: () => Promise<unknown> };
type TessLib = { createWorker: (langs: string, oem?: number, opts?: Record<string, unknown>) => Promise<TessWorker> };

const simd = () => { try { return WebAssembly.validate(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11])); } catch { return false; } };
const corePath = () => (simd() ? "/ocr/core-simd.wasm.js" : "/ocr/core-basic.wasm.js");
const parts = (l: ScanLang) => l.split("+");
const filesFor = (l: ScanLang) => ["/ocr/tesseract.min.js", "/ocr/worker.min.js", corePath(), ...parts(l).map((x) => `/ocr/lang/${x}.traineddata.gz`)];

/** Which files are already on this phone (so the scanner works with no internet). */
export async function scannerStatus(l: ScanLang): Promise<{ ready: boolean; missing: string[] }> {
  try {
    const c = await caches.open(CACHE), missing: string[] = [];
    for (const f of filesFor(l)) if (!(await c.match(f))) missing.push(f);
    return { ready: missing.length === 0, missing };
  } catch { return { ready: false, missing: filesFor(l) }; }
}

/** Downloads the scanner (about 7 MB) from the shop computer into the phone. Safe to repeat. */
export async function getScanner(l: ScanLang, onProgress?: (done: number, total: number) => void): Promise<void> {
  const c = await caches.open(CACHE), list = filesFor(l);
  let done = 0;
  for (const f of list) {
    if (!(await c.match(f))) { const r = await fetch(f, { cache: "no-store" }); if (!r.ok) throw new Error("scanner download failed: " + f); await c.put(f, r); }
    onProgress?.(++done, list.length);
  }
}

let lib: Promise<TessLib> | null = null;
function loadLib(): Promise<TessLib> {
  const w = window as unknown as { Tesseract?: TessLib };
  if (w.Tesseract) return Promise.resolve(w.Tesseract);
  return (lib ??= new Promise<TessLib>((res, rej) => {
    const s = document.createElement("script"); s.src = "/ocr/tesseract.min.js"; s.async = true;
    s.onload = () => (w.Tesseract ? res(w.Tesseract) : rej(new Error("scanner failed to start")));
    s.onerror = () => { lib = null; rej(new Error("scanner files are not on this phone yet")); };
    document.head.appendChild(s);
  }));
}

/** Shrinks and straightens contrast so a phone photo reads better and faster. Returns a canvas (no upload anywhere). */
export async function prepare(file: Blob, maxSide = 1800, stretch = true): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  const k = Math.min(2, maxSide / Math.max(bmp.width, bmp.height)); // shrink big photos, enlarge small ones (up to 2x): the reader likes letters about 30 px tall
  const cv = document.createElement("canvas"); cv.width = Math.max(1, Math.round(bmp.width * k)); cv.height = Math.max(1, Math.round(bmp.height * k));
  const g = cv.getContext("2d", { willReadFrequently: true })!; g.drawImage(bmp, 0, 0, cv.width, cv.height); bmp.close?.();
  if (!stretch) return cv;
  const img = g.getImageData(0, 0, cv.width, cv.height), d = img.data, hist = new Uint32Array(256);
  for (let i = 0; i < d.length; i += 4) { const y = (d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0; d[i] = d[i + 1] = d[i + 2] = y; hist[y]++; }
  // paper is the bright majority: make its typical brightness white, and the darkest ink black (sparse text must not move the black point)
  const n = d.length / 4; let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.0005) { lo = v; break; } }
  acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= n * 0.6) { hi = v; break; } }
  const span = Math.max(40, hi - lo);
  for (let i = 0; i < d.length; i += 4) { const y = Math.max(0, Math.min(255, ((d[i] - lo) * 255) / span)) | 0; d[i] = d[i + 1] = d[i + 2] = y; }
  g.putImageData(img, 0, 0);
  return cv;
}

export async function readText(image: Blob, l: ScanLang, onProgress?: (p: number, stage: string) => void): Promise<{ text: string; confidence: number }> {
  const T = await loadLib();
  onProgress?.(0.02, "prepare");
  const [cv, plain] = [await prepare(image), await prepare(image, 1800, false)];
  const w = await T.createWorker(parts(l).join("+"), 1, {
    workerPath: "/ocr/worker.min.js", corePath: corePath(), langPath: "/ocr/lang", gzip: true, workerBlobURL: false, cacheMethod: "none",
    logger: (m: { status: string; progress: number }) => { if (m.status === "recognizing text") onProgress?.(0.15 + m.progress * 0.85, "read"); else onProgress?.(0.08, "load"); },
  });
  try { await w.setParameters({ tessedit_pageseg_mode: "6", preserve_interword_spaces: "1" }); /* 6 = one uniform block of lines, which is how shop lists are written */ const a = await w.recognize(cv); onProgress?.(0.6, "read"); const b = await w.recognize(plain); /* two looks at the same photo; keep the one the reader is more sure about */ const r = b.data.confidence > a.data.confidence ? b : a; return { text: r.data.text, confidence: Math.round(r.data.confidence) }; } finally { await w.terminate(); }
}
