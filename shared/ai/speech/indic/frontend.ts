// IndicConformer front end and greedy CTC decoder in TypeScript: a port of tools/asr/indic_frontend.py (FRONTEND_ID indicconformer_logmel_v1),
// which itself reproduces the recovered Colab notebook (librosa 0.11 melspectrogram). Pure, synchronous, no dependencies: it runs in a
// Web Worker on the phone, in Node for tests, and nowhere else. Any change to a step needs a NEW id; never silently edit this one.
//
//   16 kHz mono float32 -> pre-emphasis 0.97 (first sample kept) -> centred STFT (n_fft 512, win 400, hop 160, periodic Hann centred in 512,
//   zero padding of 256 at both ends) -> power 2 -> 80 Slaney mel filters (Slaney area norm, 0..8000 Hz) -> ln(mel + 2^-24)
//   -> per-channel mean / sample std (ddof 1) + 1e-5 -> float32 [80, T], T = 1 + floor(len / 160).
//
// Arithmetic: the FFT and the reductions run in float64 and are rounded to float32 where numpy keeps float32, so results agree with the
// Python reference to about 1e-5 (measured, see tests/speech/indic-frontend.test.ts). They are not bit-identical, and nothing claims they are.
export const FRONTEND_ID = "indicconformer_logmel_v1";
export const SR = 16000, N_FFT = 512, WIN = 400, HOP = 160, N_MELS = 80, N_BINS = N_FFT / 2 + 1;
const FMIN = 0, FMAX = 8000, LOG_EPS = 2 ** -24, STD_EPS = 1e-5, PREEMPH = Math.fround(0.97);
const f32 = Math.fround;

// ---- Slaney mel scale (librosa htk=False) ----
const F_SP = 200 / 3, MIN_LOG_HZ = 1000, MIN_LOG_MEL = MIN_LOG_HZ / F_SP, LOGSTEP = Math.log(6.4) / 27;
const hzToMel = (f: number) => (f >= MIN_LOG_HZ ? MIN_LOG_MEL + Math.log(Math.max(f, MIN_LOG_HZ) / MIN_LOG_HZ) / LOGSTEP : f / F_SP);
const melToHz = (m: number) => (m >= MIN_LOG_MEL ? MIN_LOG_HZ * Math.exp(LOGSTEP * (m - MIN_LOG_MEL)) : F_SP * m);

let MEL: Float32Array | null = null; // [80 * 257], row-major
/** librosa.filters.mel(sr=16000, n_fft=512, n_mels=80, fmin=0, fmax=8000, htk=False, norm="slaney") as float32 */
export function melFilters(): Float32Array {
  if (MEL) return MEL;
  const fft = Array.from({ length: N_BINS }, (_, k) => (k * SR) / N_FFT);
  const lo = hzToMel(FMIN), hi = hzToMel(FMAX), melF = Array.from({ length: N_MELS + 2 }, (_, i) => melToHz(lo + ((hi - lo) * i) / (N_MELS + 1)));
  const w = new Float32Array(N_MELS * N_BINS);
  for (let i = 0; i < N_MELS; i++) {
    const d0 = melF[i + 1] - melF[i], d1 = melF[i + 2] - melF[i + 1], enorm = 2 / (melF[i + 2] - melF[i]);
    for (let k = 0; k < N_BINS; k++) {
      const lower = -(melF[i] - fft[k]) / d0, upper = (melF[i + 2] - fft[k]) / d1;
      // numpy keeps the triangle in float32 and then multiplies by the float64 norm, storing float32
      w[i * N_BINS + k] = f32(f32(Math.max(0, Math.min(lower, upper))) * enorm);
    }
  }
  return (MEL = w);
}

/** periodic Hann of length 400 (float32) centred in 512 with zeros, as librosa pads the window */
let WINDOW: Float32Array | null = null;
function windowFn(): Float32Array {
  if (WINDOW) return WINDOW;
  const w = new Float32Array(N_FFT), lpad = (N_FFT - WIN) >> 1;
  for (let n = 0; n < WIN; n++) w[lpad + n] = f32(0.5 - 0.5 * Math.cos((2 * Math.PI * n) / WIN));
  return (WINDOW = w);
}

// ---- 512-point FFT (iterative radix-2, float64) ----
let TW: { cos: Float64Array; sin: Float64Array; rev: Uint16Array } | null = null;
function twiddles() {
  if (TW) return TW;
  const cos = new Float64Array(N_FFT / 2), sin = new Float64Array(N_FFT / 2), rev = new Uint16Array(N_FFT), bits = Math.log2(N_FFT);
  for (let i = 0; i < N_FFT / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N_FFT); sin[i] = -Math.sin((2 * Math.PI * i) / N_FFT); }
  for (let i = 0; i < N_FFT; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  return (TW = { cos, sin, rev });
}
function fftInPlace(re: Float64Array, im: Float64Array) {
  const { cos, sin, rev } = twiddles();
  for (let i = 0; i < N_FFT; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let size = 2; size <= N_FFT; size <<= 1) {
    const half = size >> 1, step = N_FFT / size;
    for (let s = 0; s < N_FFT; s += size) for (let k = 0; k < half; k++) {
      const wr = cos[k * step], wi = sin[k * step], a = s + k, b = a + half;
      const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr;
      re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
    }
  }
}

/** number of feature frames for `n` samples */
export const frameCount = (n: number) => 1 + Math.floor(n / HOP);

/** float32 [80, T] (row-major: channel c, frame t at c*T + t), exactly the reference recipe. Throws on empty or non-finite input. */
export function features(audio: Float32Array): { data: Float32Array; frames: number } {
  const n = audio.length;
  if (!n) throw new Error("audio must be non-empty mono float32");
  const y = new Float32Array(n); y[0] = audio[0];
  for (let i = 1; i < n; i++) y[i] = f32(audio[i] - f32(PREEMPH * audio[i - 1]));
  const pad = N_FFT >> 1, T = frameCount(n), win = windowFn(), mel = melFilters();
  const re = new Float64Array(N_FFT), im = new Float64Array(N_FFT), power = new Float32Array(N_BINS), out = new Float32Array(N_MELS * T);
  for (let t = 0; t < T; t++) {
    const start = t * HOP - pad;
    for (let k = 0; k < N_FFT; k++) { const j = start + k; re[k] = j >= 0 && j < n ? f32(y[j] * win[k]) : 0; im[k] = 0; }
    fftInPlace(re, im);
    for (let k = 0; k < N_BINS; k++) power[k] = f32(re[k] * re[k] + im[k] * im[k]);
    for (let c = 0; c < N_MELS; c++) {
      let s = 0; const row = c * N_BINS;
      for (let k = 0; k < N_BINS; k++) s += power[k] * mel[row + k];
      out[c * T + t] = f32(Math.log(f32(f32(s) + LOG_EPS)));
    }
  }
  for (let c = 0; c < N_MELS; c++) {
    const o = c * T; let sum = 0;
    for (let t = 0; t < T; t++) sum += out[o + t];
    const mean = f32(sum / T); let ss = 0;
    for (let t = 0; t < T; t++) { const d = out[o + t] - mean; ss += d * d; }
    // T == 1: numpy gives NaN for ddof=1; the reference would fail the same way, so refuse instead of inventing a value
    if (T < 2) throw new Error("audio is too short for per-channel normalisation (needs at least 2 frames)");
    const std = f32(f32(Math.sqrt(ss / (T - 1))) + STD_EPS);
    for (let t = 0; t < T; t++) out[o + t] = f32(f32(out[o + t] - mean) / std);
  }
  for (let i = 0; i < out.length; i++) if (!Number.isFinite(out[i])) throw new Error("non-finite feature value (invalid audio)");
  return { data: out, frames: T };
}

/** Greedy CTC over logits [T', V] (row-major). Argmax per frame, collapse repeats, drop blank (= vocab.length), join, U+2581 -> space, trim.
 *  `raw` is exactly that; `text` is NFC with single spaces. */
export function greedyCtc(logits: Float32Array, frames: number, vocab: readonly string[], blank = vocab.length): { ids: Int32Array; raw: string; text: string } {
  const V = vocab.length + 1;
  if (blank !== vocab.length) throw new Error(`blank ${blank} must equal the vocabulary size ${vocab.length}`);
  if (logits.length !== frames * V) throw new Error(`logits size ${logits.length} is not frames ${frames} x (vocab ${vocab.length} + 1)`);
  const ids = new Int32Array(frames), toks: string[] = []; let prev = -1;
  for (let t = 0; t < frames; t++) {
    const o = t * V; let best = 0, bv = logits[o];
    for (let v = 1; v < V; v++) if (logits[o + v] > bv) { bv = logits[o + v]; best = v; } // first maximum wins, as numpy.argmax
    ids[t] = best;
    if (best !== prev && best !== blank) toks.push(vocab[best]);
    prev = best;
  }
  const raw = toks.join("").replace(/\u2581/g, " ").trim();
  return { ids, raw, text: raw.normalize("NFC").split(/\s+/).filter(Boolean).join(" ") };
}
