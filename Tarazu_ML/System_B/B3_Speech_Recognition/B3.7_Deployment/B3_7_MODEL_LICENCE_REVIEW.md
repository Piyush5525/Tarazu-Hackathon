# B3.7 — Model, runtime and data licence review (desktop ASR preparation)

Date of review: 2026-12-23. Method: the public pages listed below were read on that date (by a fetch agent whose report I checked against what the repository already recorded). **This is a technical record, not legal advice. Nothing is cleared for distribution or production.** No model is downloaded, bundled or redistributed by this repository, and none must be added until each row marked OPEN is resolved by a person.

Three different licences are involved and must not be conflated: **(W)** the licence of the model **weights** as published, **(T)** the licence/terms of the **training data** the weights came from, **(E)** the licence of **evaluation data** used to measure them. Software (**S**) licences are separate again.

## Model weights (W) and training data (T)
| Artefact | W: licence as shown | T: training data | Status |
|---|---|---|---|
| `Systran/faster-whisper-tiny` (CTranslate2 conversion; B3.1 pinned rev `d90ca5fe…`) | Hugging Face metadata: `license: mit` | not stated on the page; defers to `openai/whisper-tiny` | W: MIT shown. T: **OPEN** |
| `Systran/faster-whisper-base` (pinned rev `ebe41f70…`) | `license: mit` | not stated; defers to `openai/whisper-base` | W: MIT shown. T: **OPEN** |
| `openai/whisper-base` (source of the conversion) | **Hugging Face model card says `apache-2.0`** | "680,000 hours of audio and the corresponding transcripts collected from the internet"; **no licence for that data is stated** | **OPEN: discrepancy.** The OpenAI GitHub repository is widely described as MIT and the Systran conversions say MIT, while this card says Apache-2.0. Both are permissive, but a person must check the exact upstream licence file for the exact revision before redistribution. T: **OPEN** |
| IndicConformer (AI4Bharat) — what the B3.1 notebook used | The B3.1 results record only a Hugging Face **revision** `16f1697d0631c9bb88e371fca24577efe0aa8617` and the 470.28 MiB size; **the repository id is not recorded in this repo.** The two public AI4Bharat sources I could read (`ai4bharat/indic-conformer-600m-multilingual`, and the `AI4Bharat/IndicConformerASR` GitHub README) state **MIT** | not stated on either page | **OPEN: identity.** The 600M multilingual page is **gated** (a sharing/agreement banner whose terms I could not read), and the fetched README lists a 600M multilingual model and per-language "large" models but **no 120M model**. The "IndicConformer 120M" named in the B3.4/B3.5 plan is therefore **not verified to exist under the licence I read**. T: **OPEN** |
| "Hinglish Tiny / Base INT8" specialised models (B3.4) | **unknown: the model repository ids are not recorded anywhere in this repository** | unknown | **OPEN: provenance unknown.** Cannot be reviewed until the exact repo, revision and licence are supplied. |
| INT8 / converted artefacts (B3.4 "≈41 MB", "≈141 MiB", "≈188.52 MiB") | A converted or quantised file inherits the terms of its source; whoever converted it must have kept the licence notice | inherited | **OPEN:** none of these files is in the repository; their hashes and sources are unrecorded |

Recorded integrity data (from B3.1 `indicconformer_integrity.csv`): rev `16f1697d…`; hi `model_sha256 fb362cae38fd183546d92a614bab2dcb6098702d53efb8e2f6fe850cda43e0d1`; bn `2f19f179844ac6cfb0d7e940696fc1dc6535fc725d2aacd4d43c6d1f3e9016f8`; shared `vocab_sha256 69fb197067f139f7961e70fed986274f366c7d1c26f777aada635f6237b75d43`. The hi and bn files have the same size but different hashes and one shared vocabulary file, which suggests a multilingual vocabulary with per-language decoding; the decoding contract is not recovered (see the deployment document).

## Evaluation data (E) — as recorded in the B3.1 report (not re-verified by me)
| Dataset | Used for | Licence recorded |
|---|---|---|
| `ai4bharat/Kathbath` (hindi, bengali, valid split) | B3.1 hi/bn baseline | CC BY 4.0 |
| `VoiceArena/MonsoonASR-Open-ASR-leaderboard-en-IN` (test) | B3.1 en-IN baseline | CC BY 4.0 |
| `Trelis/CoSHE-500` (eval) | B3.1 hinglish baseline | **CC BY-NC 4.0, non-commercial evaluation only** |
Evaluation-data licences do not license the weights, and a weights licence does not license these audio sets. CoSHE-500 audio must not be used in any commercial or training context and is not in this repository.

## Software (S)
| Package | Licence shown | Source read |
|---|---|---|
| faster-whisper | MIT | GitHub repository page |
| CTranslate2 | MIT | GitHub repository page |
| whisper.cpp (Android candidate) | MIT | GitHub repository page |
| onnxruntime | MIT | PyPI page (1.32.0) |
| numpy | BSD-3-Clause | package metadata in the built venv |
| Other transitive packages (`huggingface_hub`, `tokenizers`, `av`, `protobuf`, `httpx`…) | **not individually reviewed** | the venv metadata shows a mix of MIT / BSD / Apache-2.0 |

## Open items (all must be closed by a person before any distribution or production claim)
1. Identify the exact Hugging Face repo + revision + licence file of the IndicConformer artefact behind revision `16f1697d…`, and of the two specialised Hinglish models. Read the gated terms.
2. Resolve the Whisper MIT vs Apache-2.0 discrepancy against the exact upstream revision.
3. Decide whether Whisper's undisclosed web-scale training data, and the training data of any Indic model, raises any obligation or restriction for the intended use (nobody here has established that it does or does not).
4. Re-review every conversion/quantisation output (CTranslate2, ggml, ORT-INT8) for retained notices.
5. Keep `license.reviewed` **false** in every manifest until 1–4 are done for that exact file set. The pack manager refuses to install a pack with `reviewed:false`, and `approvedForProduction` is a literal `false` in the schema.

## Provenance update (supplied by the project owner after B3.7; recorded 2026-12-23, NOT re-verified, licence terms NOT reviewed)
This closes part of **open item 1 (identification only)**. It does **not** close any licence question: no model page or licence file was read for this update, and nothing below is approved.

| Candidate | Repository | Revision | Artefact / size | SHA-256 (quantized INT8 ONNX) | Recorded benchmark (public human audio, 30 extended validation clips; dev evidence, not independent) | Licence status |
|---|---|---|---|---|---|---|
| Hindi IndicConformer INT8 | `https://huggingface.co/sulabhkatiyar/indicconformer-120m-onnx` | `16f1697d0631c9bb88e371fca24577efe0aa8617` | ≈188.52 MiB | `9ed9e7b0c0176dcb80401a89718add429093bdc44c36b2ecd3755c27dc92268a` | WER 6.052 % | **OPEN** (third-party conversion of an AI4Bharat model: both the converter's terms and the upstream AI4Bharat terms must be read) |
| Bengali IndicConformer INT8 | same repository | same revision | ≈188.52 MiB | `b729c25426291a477dd4dac13a0c4628f19b76519b1b22607c407eca13b64179` | WER 7.285 % | **OPEN** |
| English | `Systran/faster-whisper-base` | `ebe41f70d5b6dfa9166e2c581c45c9c0cfc57b66` | INT8 ≈141.03 MiB | not recorded | WER 10.468 % | W: MIT shown (above); T: **OPEN**; the English conversion repo used in Colab is still to be confirmed against the Colab configuration |
| Hinglish Tiny (experimental) | `https://huggingface.co/abhishekgautamm/whisper-tiny-hinglish-v2` | not recorded | — | not recorded | poor on extended Hinglish and synthetic retail audio | **OPEN**; **experimental, not a default** |
| Hinglish Base (experimental) | `https://huggingface.co/abhishekgautamm/whisper-base-hinglish` | not recorded | — | not recorded | poor | **OPEN**; **experimental, not a default** |

Runtime note (B3.7.1): the desktop IndicConformer worker does **not** reproduce the Colab benchmark (feature, logits and transcript parity 0/8 in the owner's diagnosis, while both model hashes matched). The WERs above therefore describe the Colab pipeline, not the current worker.

Production approval: **false** for every row. `license.reviewed` stays false in every manifest.
