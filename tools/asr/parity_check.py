"""B3.7.1 runtime parity harness for the IndicConformer front end (tools/asr/indic_frontend.py).

Usage (isolated venv, see tools/asr/env/README.md):
  python -I tools/asr/parity_check.py --vectors DIR --vocab indicconformer_vocab.json [--models DIR] [--out report.json]

DIR holds the eight synthetic-*.npz vectors and reference_results.json (Tarazu_B3_IndicConformer_Parity_Vectors.zip,
kept OUTSIDE git). --models, if given, must contain hi.onnx / bn.onnx (or <lang>/model.onnx) whose SHA-256 must equal
the recorded hashes; only then is ONNX inference run and logits parity measured. Without real weights the logits
stage is reported as "not_run" - it is never simulated.

Tolerances are the reference package's proposed DIAGNOSTIC starting points (features atol=rtol=1e-5, logits 1e-3),
not validated acceptance thresholds. Every metric is reported independently.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import indic_frontend as fe  # noqa: E402

HASHES = {
    "hi": "9ed9e7b0c0176dcb80401a89718add429093bdc44c36b2ecd3755c27dc92268a",
    "bn": "b729c25426291a477dd4dac13a0c4628f19b76519b1b22607c407eca13b64179",
}


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def find_model(models, lang):
    for p in (os.path.join(models, f"{lang}.onnx"), os.path.join(models, lang, "model.onnx")):
        if os.path.isfile(p):
            return p
    return None


def norm_text(t):
    """Unicode NFC, whitespace collapsed, ends trimmed. Nothing else: letters, signs and digits are compared as they are."""
    import unicodedata
    return " ".join(unicodedata.normalize("NFC", t).split())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vectors", required=True)
    ap.add_argument("--vocab", required=True)
    ap.add_argument("--models")
    ap.add_argument("--out")
    a = ap.parse_args()
    ref = json.load(open(os.path.join(a.vectors, "reference_results.json"), encoding="utf8"))
    vocab_raw = json.load(open(a.vocab, encoding="utf8"))
    vocab = vocab_raw if isinstance(vocab_raw, list) else vocab_raw.get("vocab") or vocab_raw.get("tokens")
    if not isinstance(vocab, list):
        raise SystemExit("vocab json must be a list (or {vocab: [...]})")
    sessions = {}
    if a.models:
        import onnxruntime as ort
        for lang in ("hi", "bn"):
            p = find_model(a.models, lang)
            if p and sha(p) == HASHES[lang]:
                so = ort.SessionOptions(); so.intra_op_num_threads = 2; so.inter_op_num_threads = 1
                sessions[lang] = ort.InferenceSession(p, sess_options=so, providers=["CPUExecutionProvider"])
            elif p:
                print(f"{lang}: model hash mismatch, logits stage skipped", file=sys.stderr)
    rows = []
    for r in ref:
        z = np.load(os.path.join(a.vectors, r["vector_file"]), allow_pickle=False)
        vec_sha = sha(os.path.join(a.vectors, r["vector_file"]))
        t0 = time.perf_counter(); f = fe.features(z["audio_pcm"]); pre_ms = (time.perf_counter() - t0) * 1000
        rf = z["features"]
        row = {"case_id": r["case_id"], "language": r["language"], "vector_sha256_ok": vec_sha == r.get("vector_sha256"),
               "feature_shape": list(f.shape), "feature_shape_ok": list(f.shape) == list(rf.shape) and f.dtype == rf.dtype,
               "length_ok": int(z["lengths"][0]) == f.shape[1], "preprocess_ms": round(pre_ms, 2)}
        if row["feature_shape_ok"]:
            d = np.abs(f.astype(np.float64) - rf.astype(np.float64))
            row.update(feature_max_abs=float(d.max()), feature_mean_abs=float(d.mean()), feature_allclose=bool(np.allclose(f, rf, atol=1e-5, rtol=1e-5)))
        # decoder parity on the REFERENCE logits (no model needed)
        ids, raw, norm = fe.greedy_ctc(z["logits"], vocab)
        row.update(decode_frame_ids_ok=bool(np.array_equal(ids, z["frame_token_ids"])), decode_transcript_exact=raw == r["expected_transcript"], decode_raw=raw)
        if r["language"] in sessions:
            s = sessions[r["language"]]
            t1 = time.perf_counter(); lg = s.run(None, fe.model_inputs(z["audio_pcm"]))[0]; inf_ms = (time.perf_counter() - t1) * 1000
            ok_shape = lg.shape == z["logits"].shape
            row.update(logits_stage="run", infer_ms=round(inf_ms, 1), logits_shape_ok=ok_shape)
            if ok_shape:
                dl = np.abs(lg.astype(np.float64) - z["logits"].astype(np.float64))
                lids, lraw, _ = fe.greedy_ctc(lg, vocab)
                row.update(logits_max_abs=float(dl.max()), logits_mean_abs=float(dl.mean()), logits_allclose=bool(np.allclose(lg, z["logits"], atol=1e-3, rtol=1e-3)),
                           frame_token_agreement=float((lids == z["frame_token_ids"]).mean()), transcript_exact=lraw == r["expected_transcript"], transcript_raw=lraw,
                           transcript_normalized_exact=norm_text(lraw) == norm_text(r["expected_transcript"]))
            # the same model fed the REFERENCE features: isolates model + runtime from the front end. Dynamic INT8 quantisation rescales each
            # activation by its own range, so a ~1e-5 feature difference can move logits by ~0.1 and flip a few frames; this stage shows whether
            # what remains is the front end (exact here) or the model/runtime
            rfi = {"audio_signal": rf[np.newaxis, :, :].astype(np.float32), "length": np.array([rf.shape[1]], dtype=np.int64)}
            lr = s.run(None, rfi)[0]
            if lr.shape == z["logits"].shape:
                rids, rraw, _ = fe.greedy_ctc(lr, vocab)
                row.update(reffeat_logits_max_abs=float(np.abs(lr.astype(np.float64) - z["logits"].astype(np.float64)).max()),
                           reffeat_logits_allclose=bool(np.allclose(lr, z["logits"], atol=1e-3, rtol=1e-3)),
                           reffeat_frame_ids_ok=bool(np.array_equal(rids, z["frame_token_ids"])), reffeat_transcript_exact=rraw == r["expected_transcript"])
        else:
            row["logits_stage"] = "not_run: real model weights not supplied"
        rows.append(row)
    n = len(rows)
    summary = {"frontend": fe.FRONTEND_ID, "cases": n,
               "feature_shape_matches": sum(r["feature_shape_ok"] for r in rows), "feature_allclose": sum(bool(r.get("feature_allclose")) for r in rows),
               "decode_frame_ids_match": sum(r["decode_frame_ids_ok"] for r in rows), "decode_transcript_exact": sum(r["decode_transcript_exact"] for r in rows),
               "logits_cases_run": sum(r["logits_stage"] == "run" for r in rows), "logits_allclose": sum(bool(r.get("logits_allclose")) for r in rows),
               "model_transcript_exact": sum(bool(r.get("transcript_exact")) for r in rows),
               "model_transcript_normalized_exact": sum(bool(r.get("transcript_normalized_exact")) for r in rows),
               "reffeat_logits_allclose": sum(bool(r.get("reffeat_logits_allclose")) for r in rows), "reffeat_frame_ids_match": sum(bool(r.get("reffeat_frame_ids_ok")) for r in rows),
               "reffeat_transcript_exact": sum(bool(r.get("reffeat_transcript_exact")) for r in rows), "production_approval": False,
               "note": "synthetic audio; implementation parity only, not accuracy"}
    out = {"summary": summary, "rows": rows, "numpy": np.__version__}
    s = json.dumps(out, indent=1, ensure_ascii=True)
    if a.out:
        open(a.out, "w", encoding="utf8").write(s)
    print(json.dumps(summary, ensure_ascii=True))


if __name__ == "__main__":
    main()
