# Tarazu project status (final consolidation)

> **Before integration.** This folder describes `system-ac/stabilization` before it was joined with the redesigned `main` on 2026-12-23. For what is on `main` now (screens, test results, open items) read [../FINAL_INTEGRATION_REPORT.md](../FINAL_INTEGRATION_REPORT.md).

- **Branch:** `system-ac/stabilization` on `https://github.com/Piyush5525/Tarazu-Hackathon`. Nothing is merged into `main`.
- **Statuses used:** **Tested** = implemented and tested here; **Not integrated** = implemented and tested but not wired into a screen; **Experimental**; **Needs assets/licence**; **Needs hardware**; **Not implemented**.

All tests are automated tests on fictional fixtures or synthetic audio. There was no human user study, no real-shop data and no Android device test.

## Core ledger and sync

| Area | Status | Where / evidence |
|---|---|---|
| Append-only signed events, pure `project(events)`, integer paise, `mulDiv` half-up | Tested | `shared/core/ledger/{types,project,money}.ts`; `tests/ledger*`, `tests/shop/*` |
| Offline local writes (IndexedDB outbox), sync on reconnect, server validation of incoming events | Tested | `shared/core/ledger/{client,syncer}.ts`, `backend/src/store.ts`; `npm run test:e2e` journey (offline owner + helper, restart offline) |
| Owner/helper roles; helpers never receive cost; only the owner writes `RESOLUTION` | Tested | `tests/shop/*role*`, `b11-safety`, `idempotency` |
| Conflicts kept side by side, never clamped; owner-only resolution | Tested | e2e journey ("two open conflicts", "helper cannot decide") |
| Idempotency (same key → `already_done`; different request → `idempotency_conflict`; two phones → quarantine), partial-transaction detection | Tested | `tests/shop/idempotency.test.ts`, `SYSTEM_AC_STABILIZATION_2.md` |
| Backup / restore (added, duplicates, invalid, foreign) | Tested | `exportBackup` / `restoreBackup`; e2e `install.mjs` |
| UPI recorded with a source; never a bank check; owner reconciliation | Tested in the backend; **not on the manual sale screen** (F6: the screen has no CASH/UPI choice) | `shared/core/shop/payments.ts`, `payment.reconcile`, `TaraCommands` |

## System A: business intelligence

| Area | Status | Notes |
|---|---|---|
| A1 demand forecasting (V2 gradient models on the shipped bundle, V1 forest fallback) | Tested (parity V1 1176, V2 720) | Trained on **practice data** (Kaggle SmartMart, MIT); real-world accuracy unverified. Not retrained. |
| A2 reorder / budget recommendations | Tested | proposes only; lead time assumed unless set, which is flagged (`LEAD_TIME_ASSUMED`) |
| A3 expiry risk, FEFO, write-offs, batch conflicts | Tested | `Tarazu_ML/System_A/A3_Expiry_Risk` |
| A4 product performance, slow movers, period reports | Tested | `A4_Product_Performance` |
| Live incremental pipeline from the ledger (`LiveSystemA`, Web Worker) | **Not integrated** | `/insights` still uses `shared/core/ledger/insights.ts`. Wiring: FRONTEND_INTEGRATION_GUIDE §9 |
| Basic insights (sales, dues, low stock, slow items) | Tested, integrated | `/insights` page; e2e `insights.mjs` |

## System C: inventory and barcode

| Area | Status | Notes |
|---|---|---|
| GTIN check digits, EAN-13/8, UPC-A/E, QR, DataMatrix (raw element strings), GS1 AIs, Digital Link | Tested | real FNC1 DataMatrix **not verified** |
| Offline catalogue (22,008 rows, ODbL, IndexedDB, atomic install) and decoder WASM | Tested | `npm run test:offline-assets` PASS with the server stopped |
| Scanner lifecycle, duplicate suppression, scan session | Tested, integrated in `/scan` | e2e `scan.mjs` |
| Batches, FEFO allocation, returns to batch, write-offs, date correction, opening lots | **Not integrated** | `ShopCommands`; the sale and stock screens still use legacy events |
| Real packaging photos, camera on a low-end phone, Bluetooth scanner | Needs hardware | |

## System B: assistant (Tara) and speech

| Area | Status | Notes |
|---|---|---|
| B1.1 independent safety layer (negation, multi-intent, approval, repeat, direction, out of domain) | Tested | `shared/ai/tara/safety.ts` |
| B1.2 read arbitration | Tested | `arbiter.ts` |
| B1.3 en / hi / Roman Hindi / Hinglish coverage; Bengali **reads** | Tested (developer cases) | `docs/reports/B1_3_*` |
| Bengali **writes** | Disabled by design | `bengali_writes_disabled`; manual screens instead |
| B2 entity binding, B2.6 amount roles, `tarazu.tx/1` contract, clarification and recovery | Tested | `shared/ai/tara/b2/*` |
| TaraGateway in the app | **Not integrated: release blocker F1** | `TaraLocal.tsx` uses the legacy `parseRules`/`resolve` |
| Trained intent classifiers (B1 V3/V4/V4.1) and B2.1 extraction model | Experimental, **excluded** | failed independent safety gates; kept as research artefacts (untracked) |
| Local Ollama model (`/api/tara`) | Optional; read/parse only | the model never writes or computes; off → rules |
| Speech: pack manager, worker protocol, transcript review flow, pathology checks, hotwords off | Tested (mocks, plus the real worker on synthetic models) | `shared/ai/speech/*`, `tools/asr/*` |
| B3.7.1 IndicConformer front end `indicconformer_logmel_v1` | Tested: features 8/8, reference decode 8/8 | real-model logits parity **pending** (no weights here) |
| Real speech packs (IndicConformer hi/bn, faster-whisper-base en) | **Needs assets and licence clearance** | all licences OPEN, production approval false |
| Hinglish Whisper models | Experimental, excluded | poor results |
| Android speech runtime | Needs hardware; not implemented | `B3.7_Deployment/B3_7_ANDROID_POC_PLAN.md` |
| Browser Web Speech (cloud) | **Disabled by default** (this phase) | `NEXT_PUBLIC_TARAZU_BROWSER_SPEECH=1` is for demos only |

## Not implemented

- Sending messages: reminders are drafts only.
- Payment initiation of any kind.
- Price override at sale time: the ledger has no field for it.
- Bengali compound number words 21–99.
- Discount handling in Tara.
