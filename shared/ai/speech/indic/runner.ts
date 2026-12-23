// One IndicConformer CTC model, loaded once, transcribing 16 kHz mono clips: features (frontend.ts) -> ONNX Runtime -> greedy CTC.
// The ONNX Runtime module is passed in (onnxruntime-web in the phone's worker, the same package in Node tests), so this file never imports a
// runtime, never touches the network, and the bytes it receives were already checked by the pack manager.
import { features, frameCount, greedyCtc, FRONTEND_ID, N_MELS } from "./frontend";

/** tarazu.ctc-contract/1, the same file tools/asr/worker.py reads (see tools/asr/README.md) */
export type CtcContract = { schema: "tarazu.ctc-contract/1"; model: string; vocab: string; sampleRate: 16000; frontend: { type: string }; input: string; lengthInput: string; output: string; blank: number };

export function checkContract(c: unknown, vocabSize: number): CtcContract {
  const x = c as Partial<CtcContract>;
  if (!x || x.schema !== "tarazu.ctc-contract/1") throw new Error("contract.json is not tarazu.ctc-contract/1");
  if (x.sampleRate !== 16000) throw new Error("contract sampleRate must be 16000");
  if (x.frontend?.type !== FRONTEND_ID) throw new Error(`front end ${x.frontend?.type} is not supported here (only ${FRONTEND_ID})`);
  if (x.blank !== vocabSize) throw new Error(`contract blank ${x.blank} must equal the vocabulary size ${vocabSize}`);
  for (const k of ["model", "vocab", "input", "lengthInput", "output"] as const) if (typeof x[k] !== "string" || !x[k]) throw new Error(`contract.${k} missing`);
  return x as CtcContract;
}

/** the parts of onnxruntime-web this file uses */
export type OrtTensor = { data: unknown; dims: readonly number[]; dispose?: () => void };
export type OrtSession = { inputNames: readonly string[]; outputNames: readonly string[]; run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>; release?: () => Promise<void> };
export type OrtModule = {
  InferenceSession: { create(model: Uint8Array, options?: Record<string, unknown>): Promise<OrtSession> };
  Tensor: new (type: string, data: Float32Array | BigInt64Array, dims: readonly number[]) => OrtTensor;
};

export type RunTiming = { preprocessMs: number; inferMs: number; decodeMs: number };
export type RunOutput = { text: string; rawText: string; frameIds: Int32Array; frames: number; timing: RunTiming; /** only with keepLogits (parity tests) */ logits?: Float32Array };

export class IndicCtcRunner {
  private constructor(private ort: OrtModule, private session: OrtSession, private vocab: readonly string[], readonly contract: CtcContract, private now: () => number) {}

  static async create(ort: OrtModule, model: Uint8Array, vocab: readonly string[], contract: unknown, o: { now?: () => number; sessionOptions?: Record<string, unknown> } = {}): Promise<IndicCtcRunner> {
    if (!Array.isArray(vocab) || vocab.some((v) => typeof v !== "string")) throw new Error("vocabulary must be a JSON list of strings");
    const c = checkContract(contract, vocab.length);
    const s = await ort.InferenceSession.create(model, { executionProviders: ["wasm"], graphOptimizationLevel: "all", ...o.sessionOptions });
    for (const n of [c.input, c.lengthInput]) if (!s.inputNames.includes(n)) { await s.release?.(); throw new Error(`model has no input "${n}"`); }
    if (!s.outputNames.includes(c.output)) { await s.release?.(); throw new Error(`model has no output "${c.output}"`); }
    return new IndicCtcRunner(ort, s, vocab, c, o.now ?? (() => performance.now()));
  }

  /** features computed here (the normal path) */
  async transcribe(samples: Float32Array, o: { keepLogits?: boolean } = {}): Promise<RunOutput> {
    const t0 = this.now(); const f = features(samples); const t1 = this.now();
    return this.fromFeatures(f.data, f.frames, t1 - t0, o);
  }

  /** [80, T] features supplied by the caller (parity tests feed the reference features to isolate the model from the front end) */
  async fromFeatures(data: Float32Array, frames: number, preprocessMs = 0, o: { keepLogits?: boolean } = {}): Promise<RunOutput> {
    if (data.length !== N_MELS * frames) throw new Error("features must be [80, T]");
    const c = this.contract, t1 = this.now();
    const x = new this.ort.Tensor("float32", data, [1, N_MELS, frames]), len = new this.ort.Tensor("int64", BigInt64Array.from([BigInt(frames)]), [1]);
    let out: Record<string, OrtTensor> | null = null;
    try {
      out = await this.session.run({ [c.input]: x, [c.lengthInput]: len });
      const lg = out[c.output]; const t2 = this.now();
      const dims = lg.dims, V = this.vocab.length + 1;
      if (dims.length !== 3 || dims[0] !== 1 || dims[2] !== V) throw new Error(`model output ${JSON.stringify(dims)} is not [1, T', ${V}]`);
      const d = greedyCtc(lg.data as Float32Array, dims[1], this.vocab, c.blank); const t3 = this.now();
      return { text: d.text, rawText: d.raw, frameIds: d.ids, frames: dims[1], timing: { preprocessMs: preprocessMs, inferMs: t2 - t1, decodeMs: t3 - t2 }, ...(o.keepLogits ? { logits: Float32Array.from(lg.data as Float32Array) } : {}) };
    } finally { x.dispose?.(); len.dispose?.(); if (out) for (const v of Object.values(out)) v.dispose?.(); }
  }

  async release(): Promise<void> { await this.session.release?.(); }
}

export { frameCount };
