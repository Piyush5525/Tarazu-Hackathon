"""Export the B3.7.1 parity vectors (.npz) as raw little-endian files that the TypeScript tests can read without a numpy reader.

  python -I tools/asr/export_parity_raw.py --vectors DIR --out OUT

OUT/<case_id>/audio.f32, features.f32 ([80, T] row-major), logits.f32 ([T', V]), ids.i32, meta.json. OUT must be OUTSIDE git: the vectors
are not to be redistributed (see PARITY_INSTRUCTIONS.txt). Nothing is changed or recomputed: values are copied as they are in the archive.

  python -I tools/asr/export_parity_raw.py --fixture OUT

writes a SMALL fixture generated here (a seeded synthetic signal, not speech, not from the archive) with features from indic_frontend.py,
so the TypeScript front end can be checked in every test run without the private vectors.
"""
from __future__ import annotations

import argparse
import json
import os
import sys

import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import indic_frontend as fe  # noqa: E402


def export_vectors(vectors: str, out: str) -> None:
    ref = json.load(open(os.path.join(vectors, "reference_results.json"), encoding="utf8"))
    for r in ref:
        z = np.load(os.path.join(vectors, r["vector_file"]), allow_pickle=False)
        d = os.path.join(out, r["case_id"])
        os.makedirs(d, exist_ok=True)
        z["audio_pcm"].astype("<f4").tofile(os.path.join(d, "audio.f32"))
        z["features"].astype("<f4").tofile(os.path.join(d, "features.f32"))
        lg = z["logits"][0] if z["logits"].ndim == 3 else z["logits"]
        lg.astype("<f4").tofile(os.path.join(d, "logits.f32"))
        z["frame_token_ids"].astype("<i4").tofile(os.path.join(d, "ids.i32"))
        meta = {"case_id": r["case_id"], "language": r["language"], "samples": int(z["audio_pcm"].shape[-1]), "feature_shape": list(z["features"].shape),
                "logits_shape": list(lg.shape), "expected_transcript": r["expected_transcript"], "length": int(z["lengths"][0])}
        json.dump(meta, open(os.path.join(d, "meta.json"), "w", encoding="utf8"), ensure_ascii=False)
    print(f"exported {len(ref)} cases to {out}")


def fixture(out: str) -> None:
    """1.21 s at 16 kHz: two gliding tones, a burst and seeded noise, stored as int16 (so both languages read identical samples)."""
    rng = np.random.default_rng(20261223)
    n = 19360
    t = np.arange(n) / fe.SR
    x = 0.30 * np.sin(2 * np.pi * (180 + 900 * t) * t) + 0.15 * np.sin(2 * np.pi * (2400 - 700 * t) * t)
    x[6000:7600] += 0.4 * np.sin(2 * np.pi * 3100 * t[6000:7600])
    x += 0.02 * rng.standard_normal(n)
    pcm = np.clip(np.round(x * 16384), -32768, 32767).astype("<i2")
    audio = (pcm.astype(np.float32) / np.float32(32768.0)).astype(np.float32)
    f = fe.features(audio)
    os.makedirs(out, exist_ok=True)
    pcm.tofile(os.path.join(out, "fixture.pcm16"))
    f.astype("<f4").tofile(os.path.join(out, "fixture.features.f32"))
    json.dump({"generator": "tools/asr/export_parity_raw.py --fixture", "frontend": fe.FRONTEND_ID, "numpy": np.__version__, "samples": n, "feature_shape": list(f.shape),
               "note": "synthetic signal generated for this test, not speech and not from the parity archive"}, open(os.path.join(out, "fixture.json"), "w"), indent=1)
    print(f"fixture {f.shape} written to {out}")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--vectors")
    ap.add_argument("--out")
    ap.add_argument("--fixture")
    a = ap.parse_args()
    if a.fixture:
        fixture(a.fixture)
    elif a.vectors and a.out:
        export_vectors(a.vectors, a.out)
    else:
        ap.error("give --vectors and --out, or --fixture")
