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
  // the checker runs once; each assertion below is its own test so that a strict failure does not hide the other results
  let report: { summary: Record<string, number | boolean | string>; rows: { case_id: string; frame_token_agreement?: number }[] } | null = null;
  const run = () => {
    if (report) return report;
    const dir = process.env.B3_PARITY_DIR!, out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-parity-")), "report.json");
    const args = [path.join(ROOT, "tools/asr/parity_check.py"), "--vectors", path.join(dir, "vectors"), "--vocab", path.join(dir, "vocab.json"), "--out", out, ...(process.env.B3_PARITY_MODELS ? ["--models", process.env.B3_PARITY_MODELS] : [])];
    execFileSync(python, args, { encoding: "utf8", env: { ...process.env, PYTHONDONTWRITEBYTECODE: "1" } });
    return (report = JSON.parse(fs.readFileSync(out, "utf8")));
  };
  it("features 8/8 allclose (1e-5) and greedy decoding of the reference logits 8/8 exact", () => {
    const s = run()!.summary;
    expect(s.cases).toBe(8);
    expect(s.feature_shape_matches).toBe(8);
    expect(s.feature_allclose).toBe(8);
    expect(s.decode_frame_ids_match).toBe(8);
    expect(s.decode_transcript_exact).toBe(8);
    expect(s.production_approval).toBe(false);
  });
  // STRICT, the original acceptance, unchanged: the model run on our features from RAW audio gives the reference transcript exactly, 8/8.
  // Measured 2026-12-23 with the real INT8 weights: 6/8 (synthetic-hi-07, synthetic-bn-07 differ). This test is EXPECTED TO FAIL until that is
  // resolved; the cause and the effect on Tara are in docs/OFFLINE_VOICE_RELEASE_REPORT.md ("Parity"). It is kept failing on purpose, not relaxed.
  it.runIf(process.env.B3_PARITY_MODELS)("STRICT: raw-audio transcripts 8/8 exact (original acceptance)", () => {
    const s = run()!.summary;
    expect(s.logits_cases_run).toBe(8);
    expect(s.model_transcript_exact).toBe(8);
  });
  // ADDITIONAL measurement (added 2026-12-23), separate from the strict test above: it does not replace it.
  it.runIf(process.env.B3_PARITY_MODELS)("ADDITIONAL: the model on the reference features is exact 8/8; on raw audio every case keeps >= 90 % frame agreement", () => {
    const r = run()!, s = r.summary;
    expect(s.logits_cases_run).toBe(8);
    expect(s.reffeat_logits_allclose).toBe(8); expect(s.reffeat_frame_ids_match).toBe(8); expect(s.reffeat_transcript_exact).toBe(8);
    for (const row of r.rows) expect(row.frame_token_agreement, row.case_id).toBeGreaterThanOrEqual(0.9);
  });
});
