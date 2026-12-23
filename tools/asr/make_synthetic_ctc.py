#!/usr/bin/env python3
"""Write a TINY SYNTHETIC ONNX 'CTC model' for plumbing tests of the real onnxruntime path.

It is NOT speech recognition and not a model of anything: one MatMul over 20 ms frames whose weights are sine templates.
A 400 Hz tone decodes to "a", an 800 Hz tone to "b", silence to nothing. It proves that the worker really loads an .onnx file through
onnxruntime, runs inference on CPU, applies CTC greedy decoding, and reports timing. Any text it produces says nothing about ASR quality.

usage: make_synthetic_ctc.py OUTDIR      (hand-encodes the ONNX protobuf; needs only numpy)
"""
import hashlib, json, os, struct, sys
import numpy as np


def varint(n):
    out = b""
    while True:
        b = n & 0x7F
        n >>= 7
        out += bytes([b | (0x80 if n else 0)])
        if not n:
            return out


def fld(num, wt, payload):
    return varint(num << 3 | wt) + payload


def ln(num, data):  # length-delimited
    return fld(num, 2, varint(len(data)) + data)


def vi(num, n):
    return fld(num, 0, varint(n))


def s(num, text):
    return ln(num, text.encode())


def tensor(name, dims, raw):  # TensorProto: dims=1, data_type=2 (1=FLOAT), name=8, raw_data=9
    return b"".join(vi(1, d) for d in dims) + vi(2, 1) + s(8, name) + ln(9, raw)


def value_info(name, shape):  # ValueInfoProto{name=1,type=2{tensor_type=1{elem_type=1, shape=2{dim=1{dim_value=1}|{dim_param=2}}}}}
    dims = b"".join(ln(1, vi(1, d) if isinstance(d, int) else s(2, d)) for d in shape)
    return s(1, name) + ln(2, ln(1, vi(1, 1) + ln(2, dims)))


def main(out):
    F, V = 320, 3
    t = np.arange(F) / 16000.0
    W = np.zeros((F, V), dtype="<f4")
    W[:, 1] = np.sin(2 * np.pi * 400 * t) / (F / 2)
    W[:, 2] = np.sin(2 * np.pi * 800 * t) / (F / 2)
    W[:, 0] = 0.3  # blank wins on silence and noise
    node = s(1, "x") + s(1, "W") + s(2, "y") + s(3, "mm") + s(4, "MatMul")  # NodeProto: input=1, output=2, name=3, op_type=4
    graph = ln(1, node) + s(2, "synthetic_ctc") + ln(5, tensor("W", [F, V], W.tobytes())) + ln(11, value_info("x", ["B", "T", F])) + ln(12, value_info("y", ["B", "T", V]))
    model = vi(1, 8) + ln(8, s(1, "") + vi(2, 13)) + s(2, "tarazu-synthetic") + ln(7, graph)  # ir_version=1, opset_import=8, producer=2, graph=7
    os.makedirs(out, exist_ok=True)
    open(os.path.join(out, "model.onnx"), "wb").write(model)
    json.dump(["<blank>", "a", "b"], open(os.path.join(out, "vocab.json"), "w"))
    json.dump({"schema": "tarazu.ctc-contract/1", "label": "SYNTHETIC TECHNICAL TEST MODEL - NOT ASR", "model": "model.onnx", "vocab": "vocab.json", "sampleRate": 16000,
               "frontend": {"type": "frames", "frame": F}, "input": "x", "output": "y", "blank": 0}, open(os.path.join(out, "contract.json"), "w"), indent=1)
    files = []
    for fn in ("model.onnx", "vocab.json", "contract.json"):
        b = open(os.path.join(out, fn), "rb").read()
        files.append({"path": fn, "bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()})
    json.dump(files, open(os.path.join(out, "files.json"), "w"), indent=1)
    print(json.dumps(files))


if __name__ == "__main__":
    main(sys.argv[1])
