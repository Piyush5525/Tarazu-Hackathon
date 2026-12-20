# Handwriting recognition (custom model): SUSPENDED

**Status, 2026-12-20: suspended.** No part of the shipped app depends on it. The app's *Scan page* uses Tesseract (WebAssembly, offline) and says so: printed and neat block writing reads well, joined-up handwriting is hit and miss, and a person checks every line (`docs/scan-accuracy.md`). There is **no custom handwriting model**, no stub, and no mock result anywhere in the code. If one is added later it must be a separate, replaceable module behind `shared/ai/scan` that reports "unavailable" when it is not present.

Why suspended: the training folder `ml/handwriting/` (virtual environment, 8.19 GB of dataset archives, extracted images, manifests, pixel cache, checkpoints, logs and scripts) disappeared from disk on 2026-12-20 at about 17:36 IST and has not been found; and the laptop GPU (RTX 4060 Laptop, 8 GB) makes further iteration slow. Only empty folder scaffolds are in Git. Nothing here was ever trained to a usable accuracy.

## What was learned (measured in this project; the raw logs are lost, so treat the numbers as the author's notes)
| Run | Result |
|---|---|
| pilot, 3 epochs, 900 updates | val CER 93.99%: the usual CTC "all blanks" plateau, not a bug (loss moved, 896/900 steps applied) |
| overfit256 (256 train words, 250 epochs, no augmentation) | reported CER 25.8%. **Evaluation artefact**: the 256 words were scored as one padded batch (39% padding) |
| same weights, batch 32 / batch 1 / BN batch-stats | CER 2.3% / 5.5% / 0.2% |
| fix: padding-invariant model (below), same old weights, any batch size 1..256, sorted or shuffled | identical output for all 12 configurations |
| overfit256_v2 (retrained with the fix, 2,397 updates) | eval-mode CER 2.1-3.2% (exact ~91-93%); with BatchNorm batch statistics 0.00% on all four languages. The remaining gap is a BatchNorm train/eval effect on a 256-image set, not label, capacity or preprocessing |
| pilot2 (4,040 steps, batch 128, full data) | **prepared, never run** |

Findings worth keeping:
1. Padding must be invisible to the model: zero padded columns before every conv, compute BatchNorm statistics over valid pixels only, run the BiLSTMs on packed sequences (true lengths).
2. Widths must come from image geometry only and be a multiple of the time stride (4). Never widen using the transcription except in training (label leakage). A pixel cache made at another height must still take the width from the original geometry, otherwise 8% of images differ by a frame.
3. TF32 convolutions flipped one borderline prediction between batch sizes; inference should disable TF32.
4. `nn.LSTM(dropout=...)` crashed the Windows process on exit (`0xC0000409`) in train mode on CUDA; separate BiLSTMs with an explicit `nn.Dropout` fixed it.
5. 12 of 64 English words were wrong in eval mode, all letter deletions; labels were correct. Why English is more sensitive was not established.

## Architecture and settings used (rebuild from this)
- CRNN + CTC, 4,290,330 parameters. CNN channels 32-64-128-192-256 (conv 3x3, BatchNorm, ReLU; 2x2 pools then (2,1) pools; height /16, width stride 4), linear to 256, two single-layer BiLSTM(256) with Dropout between, linear classifier over 313 NFC Unicode code points + blank (index 0).
- Input: grayscale, height 64, width 16-512 (T = W/4). Robust percentile normalisation (paper -> +1, polarity flip by skew test, no thresholding).
- Training: AdamW, weight decay 0.01, cosine LR with warm-up, fp16 autocast + GradScaler, `ctc_loss(reduction="mean", zero_infinity=True)`, clip 5.0, batch 128, language-weighted sampling 40/40/10/10 (hi/en/bn/te), augmentation (rotation, shear, perspective, blur, brightness/contrast, shadow, noise, JPEG; no flips) off for the first 3 epochs.
- pilot2 settings that were prepared: lr 1e-3, warm-up 300, cosine to 10%, dropout 0.1, 404 steps x 10 epochs, validation 6,000 samples stratified by language, eval every epoch, test split untouched.
- Measured on this laptop: forward throughput saturates at batch 128 (~7,500 img/s); training throughput at batch 32 was ~450 img/s including evaluation; full-data speed was never measured.
- Environment used: Windows 11, Python 3.12.10, torch 2.11.0+cu128, torchvision 0.26.0+cu128, numpy 2.5.5, opencv-python-headless 5.1, pandas, regex, tqdm, matplotlib, tensorboard.

## Data (not in Git; must be downloaded again by a person)
| Dataset | Source | Archives used |
|---|---|---|
| IHWWR-1.0, Task A isolated words (Hindi, English, Bengali, Telugu) | https://ilocr.iiit.ac.in/icdar_2024_hwd/dataset.html | `Word_Level_{Hindi,English,Bengali,Telugu}_Training_Set.zip`: 1.79 / 1.49 / 1.73 / 1.44 GB; 85,586 / 85,021 / 79,664 / 77,627 entries |
| IIIT-INDIC-HW-WORDS-Hindi | https://ilocr.iiit.ac.in/dataset/18/ | `train.zip` 1.27 GB (71,685 entries), `val.zip` 0.24 GB (13,043), `test.zip` 0.23 GB (13,209) |
Checksums of the archives were not recorded (extraction verified CRC32 only). Counts after cleaning: 422,984 usable samples (82 quarantined, 257 excluded as duplicates / near-duplicate leaks); splits train 364,643 / val 29,047 / test 29,294 (IHWWR split 90/5/5 per language by source page, seed 1337; IIIT original val/test kept). Known gaps: no rupee sign, no Telugu digits, only 140 labels mixing digits with a decimal point.

## How to resume
1. Re-download the archives above into `ml/handwriting/datasets/raw/<dataset>/<language>/` (git-ignored).
2. Recreate a Python 3.12 virtual environment and install the pins above.
3. Rewrite extraction, scan/dedup/split, vocabulary, cache, model, training and evaluation scripts from the settings in this file. (Their source was only on the lost disk and in an AI-session transcript; it was never committed.)
4. Re-run in order: overfit gate (256 words, must reach exact > 95% **in eval mode at several batch sizes**), pilot2, full run. Keep the test split untouched until the end.
5. Export to ONNX/INT8 only after a model reaches a usable validation CER; measure on phones.
