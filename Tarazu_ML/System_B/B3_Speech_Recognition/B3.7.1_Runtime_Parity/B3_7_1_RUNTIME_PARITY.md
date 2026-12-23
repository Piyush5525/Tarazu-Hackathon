# B3.7.1 IndicConformer Runtime Parity

## Inputs (verified, kept outside git in `E:\Tarazu_ASR_Assets\parity\`)

| Archive | SHA-256 |
|---|---|
| `Tarazu_B3_7_1_Runtime_Diagnostics.zip` | `baec86b587b5a8a1f12c145a8fdcfd608caccd209f69b4d48a2bac17b68bb270` (matches the recorded value) |
| `Tarazu_B3_IndicConformer_Parity_Vectors.zip` | `a0c37e89a99797d009dff3b375f219ecc23293e8210e300c3ba247c0dc111670` |
| `Tarazu_B3_Runtime_Parity_Export.zip` | `2d03535349b1116d15d07ebe4206c4f3cf9719edcf865aa25ef4f5c971834641` |

Each vector's own SHA-256 matched `reference_results.json` (`vector_sha256_ok` in `parity_report.json`).

The vectors are synthetic audio. They support **implementation parity only, not accuracy**. Following their instructions, they are not committed.

## Root cause of the 0/8 baseline

The frozen worker's `nemo_logmel` front end differs from the recovered notebook (`indic_features`, librosa 0.11.0) in these ways:

- **no centring**: frames start at sample 0 with no n_fft//2 zero padding, so T = 1 + (N − 400)//160 instead of 1 + N//160. This is why shape parity was 0/8;
- **HTK mel filters**: triangles in FFT-bin units without Slaney area normalisation, instead of the Slaney scale with `norm="slaney"`;
- **window placement**: the window sits at the start of the 512-sample frame (right zero-padding) instead of centred (56 zeros on each side);
- **population std** (ddof 0) instead of the sample std (ddof 1).

## Fix: a new, versioned front end `indicconformer_logmel_v1`

The front end is in `tools/asr/indic_frontend.py` and uses numpy only. The steps are:

1. pre-emphasis 0.97, keeping the first sample;
2. zero padding of 256 samples on each side;
3. a periodic Hann window of 400 samples, centred in 512;
4. hop 160;
5. `rfft` 512 and power 2.0;
6. 80 Slaney mel filters with Slaney normalisation over 0–8000 Hz;
7. `ln(mel + 2^-24)`;
8. per-channel mean and sample std (ddof 1) + 1e-5;
9. float32 output of shape `[1, 80, T]`, plus `length = [T]` (int64).

Greedy CTC uses blank = len(vocab) = 5632 and the 5,632-entry vocabulary. The raw transcript (`"".join → ▁→space → strip`) is returned as `rawText`. The NFC- and whitespace-normalised form is the `text`.

The worker selects this front end through `contract.frontend.type`. It refuses a contract whose blank id or output size disagrees with the vocabulary. The legacy `nemo_logmel` and `frames` front ends are unchanged.

## Results on this machine

Environment: Windows, numpy 2.3.5, onnxruntime 1.30.0, isolated venv. The Colab reference used numpy 2.4.6 and librosa 0.11.0.

| Stage | Result |
|---|---|
| feature shape | **8/8** (`[80, 235…437]`, float32) |
| feature values (allclose atol = rtol = 1e-5) | **8/8**; max abs diff 7.4e-6 to 1.0e-5, mean abs diff ≈ 2e-7 (float32 FFT rounding) |
| length tensor | 8/8 |
| greedy CTC on the **reference** logits: frame ids | **8/8** exact |
| greedy CTC on the reference logits: transcript | **8/8** exact |
| ONNX logits / model transcript | **PENDING**: the real INT8 weights (hashes `9ed9e7b0…` hi, `b729c254…` bn) are not on this machine, so this stage was **not run**. It is not simulated. |
| full worker process on the real model | PENDING (same reason). The real worker with the new front end passed on a **synthetic** ONNX model with the same I/O contract (`tools/asr/test_indic_frontend.py`). |
| preprocessing time | 4–8 ms per 2.3–4.4 s clip on the desktop (first call 46 ms); **not a phone measurement** |

The tolerances are the reference package's proposed diagnostic starting points. They are not validated acceptance thresholds.

## Reproduce

```
# venv: tools/asr/env/README.md
python -I tools/asr/parity_check.py --vectors <extracted Parity_Vectors> --vocab <Runtime_Parity_Export>/indicconformer_vocab.json --out report.json [--models <dir with hi.onnx bn.onnx>]
B3_REAL_ASR=1 B3_PARITY_DIR=<dir with vectors/ and vocab.json> B3_PYTHON=<venv python> npx vitest run tests/speech/real/indic-frontend.real.test.ts
```

With `--models` (or `B3_PARITY_MODELS`), the harness checks each model's hash and then measures logits allclose (1e-3), frame-token agreement and exact transcripts. Only that run can close the real-model parity item.

Production approval: **false**. The licences are still OPEN (`B3.7_Deployment/B3_7_MODEL_LICENCE_REVIEW.md`).
