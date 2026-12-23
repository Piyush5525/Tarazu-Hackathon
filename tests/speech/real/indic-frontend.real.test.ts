// B3.7.1 IndicConformer front end. OPT-IN:
//   B3_REAL_ASR=1 B3_PYTHON=<venv python>                        -> real worker engine + onnxruntime on a SYNTHETIC model (plumbing, not ASR)
//   B3_PARITY_DIR=<dir with vectors/ and vocab.json> B3_PYTHON=.. -> parity against the eight reference vectors (kept outside git)
//      vectors: Tarazu_B3_IndicConformer_Parity_Vectors (extracted); vocab: indicconformer_vocab.json from Tarazu_B3_Runtime_Parity_Export
//      optional B3_PARITY_MODELS=<dir with hi.onnx, bn.onnx> adds the logits stage (hash-checked); without it logits parity stays PENDING.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../../.."), python = process.env.B3_PYTHON ?? (process.platform === "win32" ? "python" : "python3");

describe.runIf(process.env.B3_REAL_ASR)("indicconformer_logmel_v1 inside the real worker engine (synthetic model)", { timeout: 120_000 }, () => {
  it("selects the front end, feeds [1,80,T] + length, decodes with blank = len(vocab), keeps raw text, refuses a bad blank", () => {
    // importing worker.py moves print() to stderr (stdout is the protocol channel), so both streams are read
    const r = spawnSync(python, [path.join(ROOT, "tools/asr/test_indic_frontend.py")], { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout + r.stderr).toContain("PASS");
  });
});

describe.runIf(process.env.B3_PARITY_DIR)("indicconformer_logmel_v1 parity against the eight reference vectors", { timeout: 300_000 }, () => {
  it("features 8/8 allclose (1e-5) and greedy decoding of the reference logits 8/8 exact", () => {
    const dir = process.env.B3_PARITY_DIR!, out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-parity-")), "report.json");
    const args = [path.join(ROOT, "tools/asr/parity_check.py"), "--vectors", path.join(dir, "vectors"), "--vocab", path.join(dir, "vocab.json"), "--out", out, ...(process.env.B3_PARITY_MODELS ? ["--models", process.env.B3_PARITY_MODELS] : [])];
    execFileSync(python, args, { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    const s = JSON.parse(fs.readFileSync(out, "utf8")).summary;
    expect(s.cases).toBe(8);
    expect(s.feature_shape_matches).toBe(8);
    expect(s.feature_allclose).toBe(8);
    expect(s.decode_frame_ids_match).toBe(8);
    expect(s.decode_transcript_exact).toBe(8);
    if (process.env.B3_PARITY_MODELS) { expect(s.logits_cases_run).toBe(8); expect(s.model_transcript_exact).toBe(8); }
    expect(s.production_approval).toBe(false);
  });
});
