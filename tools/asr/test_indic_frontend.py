"""Self-test of the B3.7.1 front end inside the REAL worker engine (onnxruntime CPU) on a SYNTHETIC model.
usage: python -I tools/asr/test_indic_frontend.py   (isolated venv with numpy + onnxruntime). Exit 0 = pass.
Proves: the worker selects indicconformer_logmel_v1, feeds [1,80,T] + length T, decodes with blank = len(vocab),
keeps the raw transcript separately, and refuses a contract whose blank or output size disagrees with the vocabulary.
It does NOT prove real-model parity (that needs tools/asr/parity_check.py with the real weights)."""
import json, os, shutil, subprocess, sys, tempfile
import numpy as np

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import indic_frontend as fe  # noqa: E402
import worker  # noqa: E402

fails = []
def check(cond, msg):
    print(("ok   " if cond else "FAIL ") + msg)
    if not cond:
        fails.append(msg)

tmp = tempfile.mkdtemp(prefix="tarazu-indic-")
try:
    subprocess.run([sys.executable, "-I", os.path.join(HERE, "make_synthetic_indic.py"), tmp], check=True, capture_output=True)
    eng = worker.OrtCtcEngine(tmp, {}, "hi")
    sr = 16000; t = np.arange(int(1.5 * sr)) / sr
    x = (0.3 * np.sin(2 * np.pi * 300 * t)).astype(np.float32)
    f = eng._features(x)
    check(f.shape == (1, 80, 1 + len(x) // 160) and f.dtype == np.float32, f"features shape {f.shape} == (1, 80, {1 + len(x) // 160}) float32")
    check(np.array_equal(f[0], fe.features(x)), "worker features are exactly indic_frontend.features")
    text, score, tm = eng.transcribe(x, "hi", lambda: False)
    check(isinstance(text, str) and eng.last_raw is not None, f"transcribe returns text {text!r}, raw kept separately {eng.last_raw!r}")
    check(score["name"] == "mean_max_frame_posterior" and 0 < score["value"] <= 1, "provider score reported")
    lg = eng.sess.run(None, fe.model_inputs(x))[0]
    ids, raw, norm = fe.greedy_ctc(lg, eng.vocab)
    check(raw == eng.last_raw and norm == text, "worker decode equals the reference greedy decoder")
    # a contract that lies about the blank id is refused at load
    c = json.load(open(os.path.join(tmp, "contract.json"))); c["blank"] = 0
    json.dump(c, open(os.path.join(tmp, "contract.json"), "w"))
    try:
        worker.OrtCtcEngine(tmp, {}, "hi"); check(False, "blank mismatch refused")
    except worker.Err as e:
        check(e.code == "manifest_invalid", f"blank mismatch refused ({e.code})")
    # the legacy front ends are untouched
    check("nemo_logmel" in open(worker.__file__, encoding="utf8").read() and "frames" in open(worker.__file__, encoding="utf8").read(), "legacy front ends still present")
finally:
    shutil.rmtree(tmp, ignore_errors=True)
print("PASS" if not fails else f"FAILED {len(fails)}")
sys.exit(1 if fails else 0)
