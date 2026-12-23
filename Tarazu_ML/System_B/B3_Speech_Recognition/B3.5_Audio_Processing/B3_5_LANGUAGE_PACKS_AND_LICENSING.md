# B3.5 — Language-pack format, deployment and licensing

Weights are **not** in this repository and are not distributed here. A test fails if any model/audio file is tracked.

## Candidates (experimental, configurable, none approved)
| Language | Candidate | Size (as reported to us) | Licence status |
|---|---|---|---|
| Hindi | IndicConformer 120M INT8 | ≈188.52 MiB | **Unverified — review required** |
| Bengali | IndicConformer 120M INT8 | ≈188.52 MiB | **Unverified — review required** |
| Indian English | Whisper Base INT8 | ≈141 MiB | Upstream Whisper is MIT; the exact converted artefact must still be checked |
| Hinglish | specialised Whisper Tiny INT8 | ≈41 MB | **Unverified — review required**; its evaluation data (CoSHE-500) is CC BY-NC, non-commercial evaluation only |

B3.4 benchmarks are being run separately in Colab; no result of that work is used or claimed here. Selecting a model is a manifest change, not a code change.

## Manifest (`tarazu.langpack/1`, zod-strict, `parseManifest`)
`version, id, packVersion, lang, model{family, quantization, runtime, sourceRevision?}, files[{path, bytes, sha256, url?}], license{name, reviewed, restrictions[]}, approvedForProduction`.
- `approvedForProduction` is the literal `false`; the schema rejects `true`. Approval is a human decision made by editing the schema, not a flag a download can set.
- Paths cannot escape (`..`, absolute), duplicates are rejected, hashes must be 64 hex.
- `license.reviewed` must be `true` before `install` will run (`license_not_reviewed`).

## Install flow (`PackManager`)
`plan` (sizes, free space, already-downloaded bytes) → storage check with reserve (`storage_full`) → chunked ranged fetch into `staging/<id>@<v>/*.part` (resumable; a short read throws `download_interrupted` and keeps the partial) → SHA-256 per file (mismatch deletes the part, `model_corrupt`) → write `manifest.json` → **one atomic rename** to `packs/<id>@<v>`. A half-installed pack never appears as installed.
`status` (quick: existence+size; `{full:true}`: re-hash) → `not_installed | partial | installed | corrupt`. `open` re-hashes before handing a `ModelRef` to the provider. `remove`, `discardPartial`, `availableOffline` (no network needed).
Per-language and optional: nothing is installed by default; only the requested language's pack is loaded.

## Delivery without a network
`Fetcher` is injected. For a shop with no data, use a fetcher that reads a USB/SD/LAN-share directory (sideload). The manager never opens a socket itself.

## Before any distribution (open items)
1. Verify each model's licence and the licences of its training data, record the result in `license`, and set `reviewed:true` only then.
2. Confirm the converted INT8 artefact's hash and provenance (`sourceRevision`).
3. Decide a hosting location. None is configured.
4. Re-run safety tests with the real provider.
