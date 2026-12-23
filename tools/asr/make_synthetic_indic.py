#!/usr/bin/env python3
"""Write a TINY SYNTHETIC ONNX model with the IndicConformer I/O contract (audio_signal float [1,80,T], length int64 [1] ->
logprobs [1,T,V]) for plumbing tests of the indicconformer_logmel_v1 front end in the real worker.

NOT speech recognition: Transpose + one MatMul with fixed weights; the vocabulary is three made-up pieces. Any text it produces
says nothing about ASR quality. Real-model parity is measured only by tools/asr/parity_check.py with the real, hash-checked weights.

usage: make_synthetic_indic.py OUTDIR      (needs only numpy)
"""
import hashlib, json, os, sys
import numpy as np

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from make_synthetic_ctc import fld, ln, s, tensor, varint, vi  # noqa: E402


def value_info(name, shape, elem=1):
    dims = b"".join(ln(1, vi(1, d) if isinstance(d, int) else s(2, d)) for d in shape)
    return s(1, name) + ln(2, ln(1, vi(1, elem) + ln(2, dims)))


def main(out):
    vocab = ["\u2581a", "b", "c"]
    V = len(vocab) + 1  # blank = len(vocab)
    W = np.zeros((80, V), dtype="<f4")
    W[:40, 0] = 0.05; W[40:, 1] = 0.05; W[:, 3] = 0.0  # low mel bands -> piece 0, high -> piece 1, blank otherwise
    perm = s(1, "perm") + b"".join(fld(8, 0, varint(x)) for x in (0, 2, 1)) + vi(20, 7)  # AttributeProto name=1, ints=8, type=20 (INTS)
    n1 = s(1, "audio_signal") + s(2, "xt") + s(3, "tr") + s(4, "Transpose") + ln(5, perm)
    n2 = s(1, "xt") + s(1, "W") + s(2, "logprobs") + s(3, "mm") + s(4, "MatMul")
    graph = (ln(1, n1) + ln(1, n2) + s(2, "synthetic_indic") + ln(5, tensor("W", [80, V], W.tobytes()))
             + ln(11, value_info("audio_signal", ["B", 80, "T"])) + ln(11, value_info("length", ["B"], elem=7)) + ln(12, value_info("logprobs", ["B", "T", V])))
    model = vi(1, 8) + ln(8, s(1, "") + vi(2, 13)) + s(2, "tarazu-synthetic") + ln(7, graph)
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, "model.onnx"), "wb").write(model)
    json.dump(vocab, open(os.path.join(out, "vocab.json"), "w", encoding="utf8"))
    json.dump({"schema": "tarazu.ctc-contract/1", "label": "SYNTHETIC TECHNICAL TEST MODEL - NOT ASR", "model": "model.onnx", "vocab": "vocab.json", "sampleRate": 16000,
               "frontend": {"type": "indicconformer_logmel_v1"}, "input": "audio_signal", "lengthInput": "length", "output": "logprobs", "blank": len(vocab)},
              open(os.path.join(out, "contract.json"), "w"), indent=1)
    files = []
    for fn in ("model.onnx", "vocab.json", "contract.json"):
        b = open(os.path.join(out, fn), "rb").read()
        files.append({"path": fn, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()})
    json.dump(files, open(os.path.join(out, "files.json"), "w"), indent=1)
    print(json.dumps(files))


if __name__ == "__main__":
    main(sys.argv[1])
