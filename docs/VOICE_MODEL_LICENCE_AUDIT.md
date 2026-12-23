# Voice model licence audit

**Checked:** 2026-12-23, from the primary sources linked below (Hugging Face model and dataset cards, the Hugging Face API, GitHub).
**Who checked:** the developer tooling for this repository. **This is not a legal review and not a licence approval.** Nobody has approved these models for production, and no voice pack in this project is marked as licence-reviewed except the automated-test packs, which say "TEST ONLY - automated test fixture, not a licence review".

## What we use

| # | Component | Source | Version | What we do with it |
|---|---|---|---|---|
| 1 | Upstream model weights (Hindi, Bengali) | [ai4bharat/indicconformer_stt_hi_hybrid_ctc_rnnt_large](https://huggingface.co/ai4bharat/indicconformer_stt_hi_hybrid_ctc_rnnt_large), [ai4bharat/indicconformer_stt_bn_hybrid_ctc_rnnt_large](https://huggingface.co/ai4bharat/indicconformer_stt_bn_hybrid_ctc_rnnt_large) | hi `deada84ce880997c56ee933aa21571d768264700`, bn `15a1cd06245262b914f27ed445a604b7b278d187` (current `sha` on 2026-12-23) | **Not downloaded, not used directly.** They are the source of item 2. |
| 2 | ONNX export (FP32, CTC head) | [sulabhkatiyar/indicconformer-120m-onnx](https://huggingface.co/sulabhkatiyar/indicconformer-120m-onnx) | `16f1697d0631c9bb88e371fca24577efe0aa8617` | Downloaded; `hi/model.onnx`, `bn/model.onnx` |
| 3 | INT8 derivative | made by us from item 2 | hi `9ed9e7b0…68a`, bn `b729c254…179` (full hashes in the release report) | Shipped inside voice packs (`model.onnx`) |
| 4 | Vocabulary | `vocab.json` of item 2 (extracted from the upstream checkpoint, per the export's README) | same revision | Shipped unchanged inside voice packs |
| 5 | Training data of the upstream models | not named on the upstream cards | — | Not used by us; it is what the weights were trained on |
| 6 | ONNX Runtime Web | npm `onnxruntime-web` | 1.31.1 (exact pin) | JS loader in the app bundle; WebAssembly engine inside voice packs |
| 7 | FLEURS (evaluation only) | [google/fleurs](https://huggingface.co/datasets/google/fleurs) | revision `70bb2e84b976b7e960aa89f1c648e09c59f894dd` | 15 dev clips per language, local evaluation only; not in Git, not shipped |
| 8 | AI4Bharat NeMo fork (export tool) | [AI4Bharat/NeMo, branch nemo-v2](https://github.com/AI4Bharat/NeMo/blob/nemo-v2/LICENSE) | — | Not used by us. The exporter used it; we do not run or ship it |

## Verified facts (quoted from the sources)

| Component | Licence as stated | Exact source text | Gated? | Licence file in the repo? |
|---|---|---|---|---|
| 1 Upstream hi / bn | **MIT** | model cards: "License: mit"; API: `"cardData":{"license":"mit"}`, tag `license:mit` | Yes: API `"gated":"auto"`; page: "You need to agree to share your Hugging Face information to access this model". The conditions text needs a login and was **not read**. | **No**. The repo files are `.gitattributes`, `README.md` and one `.nemo` file. No copyright holder is named. |
| 2 ONNX export | **CC BY 4.0** | README YAML header `license: cc-by-4.0` (our downloaded copy, SHA-256 `564c60d2…058c`); API `"license":"cc-by-4.0"` | No: API `"gated":false` | **No**. The repo files are the README, `.gitattributes` and 12 × (`model.onnx`, `vocab.json`). |
| 2 Export credits | — | "**AI4Bharat** for training and releasing the original IndicConformer models" and "Exported using AI4Bharat's NeMo fork (branch `nemo-v2`)" | — | — |
| 5 Training data | **Not stated** | Neither upstream card names its training data. [IndicVoices](https://huggingface.co/datasets/ai4bharat/IndicVoices) is CC BY 4.0 (gated `"auto"`) and says "Using INDICVOICES, we build IndicASR", but nothing ties these checkpoints to it. The AI4Bharat/IndicConformer GitHub repo does not exist (HTTP 404). | — | — |
| 6 ONNX Runtime | **MIT**, "Copyright (c) Microsoft Corporation" | [LICENSE](https://github.com/microsoft/onnxruntime/blob/main/LICENSE); npm `"license": "MIT"`. The npm package ships no LICENSE file. | — | Yes (GitHub) |
| 7 FLEURS | **CC BY 4.0** | dataset README YAML `license: - cc-by-4.0` | not seen as gated | — |
| 8 NeMo fork | Apache 2.0 | "Apache License Version 2.0, January 2004" | — | Yes |

### Inconsistencies and gaps (UNRESOLVED)

1. **MIT upstream, CC BY 4.0 export.** The export's card does not explain why its licence differs from the upstream one. MIT allows sublicensing, so a CC BY 4.0 export of MIT weights is not obviously wrong. Our packs comply with both: they credit AI4Bharat and the exporter and include both licence notices.
2. **No copyright line for MIT.** MIT requires "the above copyright notice" to be kept, but the upstream repositories have no LICENSE file and name no copyright holder. Our notices reproduce the MIT text and say exactly this. They do not invent a holder.
3. **Gating conditions not read.** The upstream repositories ask users to accept conditions before downloading. We never downloaded from them; we used the ungated export. Whether those conditions bind derivatives obtained through a third party is a question for a human reviewer.
4. **Training data unknown.** The licence of the speech data these checkpoints were trained on is not stated anywhere we could read.
5. **Who to credit for the export.** CC BY 4.0 asks for the creator's identification as supplied by the licensor. The card supplies only the Hugging Face account `sulabhkatiyar`, so that is the name we credit.

## What we attribute, and where

- **Every voice pack** has a `NOTICE.txt` (generated by `tools/asr/build-speech-pack.mjs`, listed and hash-checked in the pack manifest). It contains:
  - the upstream source and its MIT notice;
  - the export's title, creator account, link, revision, CC BY 4.0 link, a statement of our change (INT8 quantisation), and the no-warranty note;
  - the ONNX Runtime MIT licence;
  - the open items above.
- **In the app:** the Voice card (More → Phones → Voice) shows a one-line credit in en / hi / bn and links to `/licenses/voice.txt`. That file has the full ONNX Runtime MIT text, because the minified loader in the app bundle carries no licence banner, plus the model attributions.
- **This repository** ships no model files.

## Decision table

The column headings mean:
- **Local development:** this laptop.
- **Hackathon demonstration:** our own phones, a local shop server, nothing published.
- **Academic:** research and papers.
- **Commercial deployment:** real shops, paid or not.
- **Shop-server redistribution:** packs copied to shop computers and served to phones.

| Component | Local development | Hackathon demonstration | Academic | Commercial deployment | Shop-server redistribution |
|---|---|---|---|---|---|
| 2 ONNX export (CC BY 4.0) | **Permitted** | **Permitted**, with attribution (shown in app and pack) | **Permitted**, with attribution and citation | **Permitted on the face of CC BY 4.0**; not approved by us (see below) | **Permitted on the face of CC BY 4.0**, with NOTICE.txt (done); not approved by us |
| 3 INT8 derivative | as 2 (change indicated) | as 2 | as 2 | as 2; not approved | as 2; not approved |
| 4 Vocabulary | as 2 | as 2 | as 2 | as 2; not approved | as 2; not approved |
| 1 Upstream weights (MIT, gated) | not used directly | not used directly | — | **UNRESOLVED**: gating conditions unread; no copyright line | **UNRESOLVED** |
| 5 Training data | — | — | **UNRESOLVED** (unknown) | **UNRESOLVED**: blocks a production decision | **UNRESOLVED** |
| 6 ONNX Runtime Web (MIT) | **Permitted** | **Permitted** | **Permitted** | **Permitted**, with the MIT notice (done) | **Permitted**, with the MIT notice (done) |
| 7 FLEURS (CC BY 4.0) | **Permitted** (evaluation) | not shipped | **Permitted**, with attribution | not shipped | not shipped |

**Overall:**
- **Local development:** yes.
- **Hackathon demonstration:** yes, using packs built for testing and labelled "TEST ONLY". The app refuses unreviewed packs, so the demo uses the test packs, and the app shows the attribution.
- **Academic use:** yes, with attribution and the open items stated.
- **Commercial deployment and shop-server redistribution:** **BLOCKED by licensing until a human review.** The stated licences permit it, but items 1, 4 and 5 of the inconsistencies above are unresolved.

## What remains for human approval

These are exact steps. Nothing in the code can stand in for them.

1. A responsible person logs in to Hugging Face, opens both upstream repositories, reads the access conditions, and records the text and date here.
2. Decide whether a model-card `license: mit` with no LICENSE file and no named copyright holder is acceptable. Ideally, ask AI4Bharat to confirm the licence and the copyright holder for `indicconformer_stt_{hi,bn}_hybrid_ctc_rnnt_large`.
3. Find out which data these checkpoints were trained on (AI4Bharat papers or a direct question) and review those terms (for example IndicVoices: CC BY 4.0, gated).
4. Confirm how the exporter wants to be credited, or accept the account name `sulabhkatiyar`.
5. For commercial use: legal review of items 1–4.
6. Only after that, rebuild the real packs with `--license-reviewed-by "<name>, <date>, <scope: demo / academic / commercial>"`. The app then allows installing them. `approvedForProduction` stays `false` in the schema and cannot be set.
7. Record the decision, the reviewer and the date in this file.
