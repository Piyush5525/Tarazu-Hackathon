# Tarazu Lite: progress (resumable)

Spec: `docs/reports/TARAZU_LITE_MASTER_PROMPT.md` (supersedes earlier prompts). Updated 2026-12-20.
Branch `lite/cleanup-baseline`, forked from `ps3-kirana` @ `abadc14`. Rollback tag: `pre-lite-baseline`. Nothing pushed. Work so far is **uncommitted** in the working tree.

## Update 2026-12-20 (evening): strategy change
Custom handwriting training is **suspended** (`docs/handwriting-ml-suspended.md`). The whole `ml/` working folder (including untracked `ml/tara/data/*.jsonl`, `ml/tara/out`, and all of `ml/handwriting`) vanished from disk at about 17:36; tracked files were restored from Git into a clone. **Lost for good unless found:** the developer-written gold sets `ml/tara/data/freehand.jsonl` and `freehand2.jsonl` (the `tara-freehand` test suite is now skipped, visibly), `ml/tara/data/{train,heldout}.jsonl` and any LoRA outputs, and all handwriting data, caches and checkpoints. Git, the app, and all 63 other tests are unaffected.

## 0. Folder layout (2026-12-20)

`frontend/` (Next.js app, `next build frontend`), `backend/` (server.mjs, SQLite, Ollama adapter, shop scripts), `shared/` (ledger, import, Tara rules: used by both), `ml/` (`tara/`, `handwriting/`), plus `tests/`, `e2e/`, `docs/`. Import aliases: `@/core`, `@/ai` -> `shared/`, `@/backend` -> `backend/src`, `@/` -> `frontend/src`. `ml/tara/data` and `ml/tara/out` were deliberately not renamed while the training job was running; move them under a `datasets/` folder afterwards.

## 1. Audit result

The legacy gold-ledger / karigar / 3D / marketing app was already removed in commit `b8dd4cc`; the repo was a PS3 kirana app before this session (51 source files, 11 routes). So most of the "remove obsolete domain" work was done. What this session found and did:

| Item | Decision | Evidence |
|---|---|---|
| `@noble/ed25519` | **removed** | 0 imports in src / scripts / tests / server |
| `framer-motion` | **removed**, 2 fades replaced by a 10-line CSS keyframe (`.rise`, honours reduced-motion) | only `Shell.tsx` (More menu) and `primitives.tsx` (Sheet) used it |
| `@noble/hashes`, `dexie`, `zustand`, `zod`, `qrcode`, `lucide-react` | keep | all imported |
| `tesseract.js` + `@tesseract.js-data/*` | keep, **lazy**: copied to `public/ocr` by `prep-ocr`, downloaded on first scan, not in the JS bundle | `src/ai/scan/ocr.ts` |
| `fflate` (new, 8 KB, MIT) | **added** for safe XLSX unzip, loaded lazily with the import page | `shared/core/import/xlsx.ts` |
| `ml/tara`, `docs/*`, `e2e/*`, `scripts/*` | keep | PS3 evidence and training scripts |
| Routes (11 → 12) | kept all; added `/import` | see §4 for the four-screen target |

No customer data, `.env`, certs or untracked files were touched. Ignored files (`certs/`, `docs/ollama-*.err`, `*.tsbuildinfo`) are untouched.

## 2. Measurements (production build, this laptop, desktop Chrome)

| Metric | Baseline `abadc14` | Now | Budget |
|---|---|---|---|
| Home first-load JS (Next report, raw) | 236 kB | **187 kB** | n/a |
| Initial JS, gzip, all manifest files | not measured | **183 kB** home, 188 kB `/import`, 194–199 kB counter/stock/scan | 250 kB |
| Shared chunk | 103 kB | 103 kB | n/a |
| OCR pack (lazy, not in shell) | 13 MB in `public/ocr` | same | separate pack |
| Server RSS after 3 pages | n/a | 120 MB | n/a |
| Server ready; HTML for cached route | n/a | 0.8 s; 13–27 ms | n/a |
| Tests | 42 | **133** | green |

**Not measured yet:** cached cold start on a phone, p95 local save, 10,000-transaction projection time, memory on a 2 GB Android phone, battery cost of listening. These need a real phone (none available) or a scripted run (not written yet).

## 3. Verified this session

- `npm test`: 133 pass (16 import tests, 70 phrasing regressions, 5 mass-test regressions). `npm run typecheck`: clean. `npm run build`: passes.
- `npm run test:e2e` all six: judge (two-phone 90/₹1,100 · 80/₹700 · 70/₹800, conflict 68/₹750 vs 69/₹780 → 69/₹750), journey, install, scan, insights, **import (new)**. `npm run test:e2e:tara` passes with the real `qwen3:1.7b` (Ollama 11434 on loopback, 1.4 GB, RTX 4060 8 GB).
- `npm run audit:ui` (390 px, en/hi/bn, now incl. `/import`): zero overflow / tap-target / console-error findings. The only category is "untranslated" (149): these are the deliberate English captions under Hindi/Bengali labels plus "Tara" and data names. Not defects, but the audit cannot tell them apart.
- **Excel/CSV import** (new): `shared/core/import/{tabular,xlsx,map,stage}.ts`, page `frontend/src/app/import/page.tsx`, linked from Stock and Udhaar (owner only).
  - Reads CSV / TSV / XLSX by content. UTF-8, UTF-8 BOM, UTF-16, Windows-1252. Delimiter auto-detect, quoted fields, Hindi/Bengali digits. Multiple sheets, hidden sheets skipped. Formulas never evaluated (cached value only), no macros/links/images opened. Dates become ISO. Limits: 15 MB file, 60 MB unzipped, 50,000 rows, 60 columns, each with a recoverable message. Legacy `.xls` refused with conversion instructions. Corrupt files and a zip-bomb are rejected (tested).
  - Maps English / Hindi / Bengali / Roman-Hindi headings; the person can override every column.
  - The person must say what the rows are: **opening stock**, **I counted** (`STOCK_COUNT`), **arrived** (`STOCK_IN`) or **old udhaar** (`CUSTOMER_SAVED` opening). None counts as revenue (checked on the Report page in e2e).
  - Groups rows as ready / check / already there / cannot read. Only ready rows plus explicitly ticked "check" rows are written. Read-back is spoken text with Listen. Nothing is written before Yes (e2e: stock empty before Yes).
  - Retry-safe: every event's opId is `file hash + sheet + row`, so resuming or re-importing the same file cannot double-post (unit and e2e). Runs with the network off.

## 3b. Tara language understanding: measured (`npx tsx ml/tara/tools/eval-tara.ts <set>`, real `qwen3:1.7b` Q4_K_M, RTX 4060)

Amounts and quantities are compared by value ("paanch sau" = 500, "dedh" = 1.5); names and units by text.

| Set | Rows | Provenance | Rules intent / exact slots | Model alone | Hybrid (rules first, model fallback) |
|---|---|---|---|---|---|
| `freehand` | 30 | hand-written by the developer | 100% / 100% | 70% / 46.7% | 100% / 96.7% |
| `freehand2` | 40 | hand-written by the developer | 100% / 100% | 67.5% / 32.5% | 100% / 97.5% |
| `heldout` | 137 | template-generated, unseen names | 100% / 100% | 76.6% / 49.6% | 100% / 100% |

- Before this session's rule fixes: rules 86.7% intent / 70% exact on `freehand`. On `freehand2` **before any tuning on it** (the only truly unseen measurement): rules 92.5% / 80%, model 67.5% / 30%, hybrid 97.5% / 82.5%. Both freehand sets were then used to fix the rules (number words such as "twenty"/"दस", feminine "आई", "naam pe ... likh lo", "X paid 300", trailing verbs leaking into item names), so **100% on them is a development result, not a generalisation claim**. They are now regression tests (`tests/tara-freehand.test.ts`, 70 cases).
- The small model alone is clearly weaker than rules; it is a fallback for paraphrases only. In the hybrid it overrode one correct rules parse on each freehand set (exact slots 96.7% / 97.5% vs rules 100%): open item, needs a rule that keeps a rules parse when it passes the utterance guard.
- None of this is real shop speech or real audio. These are typed sentences; speech recognition accuracy is unmeasured. Unconfirmed writes in every run: 0.

## 3c. Mass testing (`npx tsx ml/tara/tools/mass-test.ts [count] [seed]`, add `NOISE=1` for speech-like noise)

Seeded generator: ~45 sentence shapes (sale, credit, stock in, payment, dues and stock questions, two-item sentences) x 50 products x 37 customers (Latin, Devanagari, Bengali) x units x spoken/Devanagari/ASCII numbers, with an optional noise layer (openers such as "Tara", "suno", "bhaiya", closers such as "ji", "jaldi", punctuation, capitals, double spaces). **Typed sentences from templates the developer wrote; this finds parser bugs at scale, it does not measure real shopkeeper speech or speech recognition.**

| Stage | Cases | Intent | All slots | Wrong but "confident" |
|---|---|---|---|---|
| First run, seed 1 | 8,000 | 97.3% | 90.5% | 522 |
| After fixing postposition-in-name, "ke khate" leakage, "received", dues names | 8,000 | 100% | 100% | 0 |
| Noise mode before filler stripping, seed 7 | 8,000 | 98.6% | 69.6% | 2,323 |
| Noise mode after filler stripping + leading "haan", seeds 7, 8, 9 | 24,000 | 100% | 100% | 0 |
| Clean, fresh seeds 2-5, 11 and noisy seed 12 (incl. two-item sentences, number words up to 50) | 48,000 | 100% | 100% | 0 |

Seed 1 and 7 drove the fixes, so those two are development runs; the later fresh seeds only vary the random combinations of the **same templates**, so they show the fixes generalise across names, products and numbers, not across sentence shapes I have not thought of. Six bug classes are locked in `tests/tara-mass-regressions.test.ts`.

## 3d. Ledger scale (`npx tsx tests/bench/bench-ledger.ts [N]`, Node, this laptop)

| Events | create() p95 | Full rebuild `project()` | Heap |
|---|---|---|---|
| 10,500 | 0.003 ms | 78 ms | 30 MB |
| 30,500 | 0.003 ms | 151 ms | 68 MB |

Node only: no IndexedDB, no browser, no phone. A 2 GB Android phone is untested and will be several times slower; browser save latency (p95 < 200 ms target) is still unmeasured.

## 3e. Model training status: **not trained**

`ml/tara/run_training.ps1` (CUDA venv -> smoke -> LoRA on 4,698 rows -> baseline vs adapter eval on `heldout`, `freehand`, `freehand2`; 204 evaluation rows are excluded from training) was started at 12:43 but **it is no longer running**: an hour later `ml/tara/out/run.log` still ended at "install CUDA torch" and no pip or python process existed (checked 2026-12-20 13:44). The cause is unknown (the download was also very slow, ~0.25 MB/s measured at the time). Restart it with `powershell -File ml\tara\run_training.ps1` when wanted; ~2.5 GB of CUDA torch and ~3.4 GB of `Qwen/Qwen3-1.7B` weights still have to be downloaded. **No adapter exists; nothing is claimed.** Even if it finishes, the adapter only helps sentences the rules classify as "unknown" (the model is a fallback), and it is not deployed unless it beats the frozen baseline and is converted and validated for Ollama.

## 4. Master-prompt status (honest)

| § | Requirement | Status |
|---|---|---|
| 1 | Cleanup, branch, docs | Branch + tag done; deps pruned; **not committed**. Docs mostly current; `README.md`, `docs/ps3-progress.md` not yet updated for Lite |
| 2 | Four screens (Home, Stock, Khata, Insights) | **Not done.** App still has 11 nav routes (Counter, Stock, Udhaar, Report, Scan, History, Review, Owner, Devices...). Needs a Settings consolidation and a single Tara button. Four entry modes on Stock and Khata: Excel/CSV and Type/tap exist, camera exists as a separate `/scan` page, Speak exists via Tara button; not yet unified |
| 2 | Shared draft pipeline for all four sources | **Partial.** Each source builds events through `command()` with confirm + read-back; there is no single draft service yet |
| 3 | Excel/CSV | **Done** for stock and old dues. **Missing:** past-sales history import, date-ambiguity question, remembered aliases, worker/pause-resume for >50k rows, batch reversal with dependency checks, downloadable templates, cross-device duplicate review |
| 3 | Handwriting | **Not met.** `/scan` uses Tesseract (printed-text OCR). No handwriting recogniser has been benchmarked. `docs/scan-accuracy.md` records no real handwritten page. Needs real handwriting samples (see §6) |
| 4 | Wake word "Tara", opt-in hands-free | **Not built.** There is a Tara button (tap-to-talk via browser speech recognition). Browser speech may use a vendor cloud, so it is **not** an offline claim |
| 4 | 22 languages | **en, hi, bn only** in the UI. Bengali strings on retail screens still partly fall back to English. No other language, no per-language voice/OCR matrix yet |
| 5 | Local models | Ollama `qwen3:1.7b` runs (rules first, model for paraphrase, schema-validated, loopback). LoRA training scripts in `ml/tara` have never been run. No ASR, TTS, wake or handwriting model installed |
| 6 | Sync, conflicts, offline | Verified by judge e2e and 100 random 3-device property tests. Real phones and HTTPS not tested |
| 7 | Insights | Page exists with moving-average run-out forecast; not yet backtested against a naive baseline; lead-time question not asked |
| 8 | Performance proof | Bundle numbers above. No phone, no 10k-ledger, no storage-full, no battery test |

## 5. Hardware inventory (this laptop)

AMD Ryzen 7 7435HS (8C/16T), 23.7 GB RAM, NVIDIA RTX 4060 Laptop 8 GB VRAM, Windows 11, Node, Python 3.12, ffmpeg present. Ollama present (not on PATH: `%LOCALAPPDATA%\Programs\Ollama\ollama.exe`) with `qwen3:1.7b`. No `adb`, no Android device, no Android SDK.

## 6. Blockers that need you (bundled)

1. **Real handwriting:** 20–50 photos of real handwritten kirana pages (stock lists, udhaar pages), ideally from several writers, plus someone to type the true text. Without these no handwriting accuracy can be claimed. A printable sample sheet with fictional records should be generated first (not yet done; I can do it next).
2. **A cheap Android phone** (and a second) for the 2 GB RAM, cold-start, battery and offline-speech tests. The two-phone test has only run as two isolated desktop Chrome profiles.
3. **Voice samples:** consented recordings of Hindi/Bengali/English commands from a few speakers, including counter noise, for wake-word and intent accuracy.
4. **Model downloads** (approvals, sizes to confirm before I fetch): a handwriting candidate (e.g. TrOCR-style / PaddleOCR rec / Surya, licences to be checked), whisper.cpp multilingual (~150–500 MB), sherpa-onnx keyword-spotting model (~10–20 MB). None downloaded yet.

## 7. Next actions (in order)

1. Commit this work on the branch (needs your OK) so the cleanup is reversible by commit, not just by tag.
2. Collapse navigation to Home / Stock / Khata / Insights + Settings, with one Tara button; keep every existing route reachable under Settings until e2e is updated.
3. ~~Import templates~~ done (`public/templates/*.csv`, tested). Still open: the date-ambiguity question and "past sales for analytics" mode.
4. ~~Printable handwriting sheet~~ done (`docs/research/handwriting-collection-sheet.html`, fictional records); ~~10k ledger benchmark~~ done (Node). Still open: browser p95 save.
5. Benchmark offline ASR (whisper.cpp small, Hindi/English) on the 4060 and on CPU with the samples in item 3; record WER/latency.
6. Backtest the demand forecast against a naive baseline.

## 8. Commands

```powershell
npm install
npm test; npm run typecheck
npm run build
npm run serve                  # production server on the shop computer
npm run test:e2e               # needs Chrome; builds first
npm run test:e2e:tara          # needs Ollama + qwen3:1.7b
npm run audit:ui
```
Rollback: the baseline is commit `abadc14`, tagged `pre-lite-baseline`. This session's changes are still uncommitted, so until they are committed they exist only in the working tree; commit first if you want them recoverable.
