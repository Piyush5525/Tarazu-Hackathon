# Installation and deployment

## Prerequisites

- **Node.js:** v24 (tested with v24.19.0) and npm.
- **OS:** Windows 11 was tested. The scripts also use PowerShell for the shop helpers.
- **Google Chrome** at the default path, for the e2e tests. Override it with `CHROME=`.
- **Optional:** Ollama on the same computer, for `/api/tara` model mode (`backend/scripts/setup-ollama.ps1`). It must listen on loopback only.
- **Optional:** Python 3.12+ for the ASR worker venv (`tools/asr/env/README.md`).

## Local development

```
git clone https://github.com/Piyush5525/Tarazu-Hackathon && cd Tarazu-Hackathon
git checkout main
npm ci
cp .env.example .env          # edit locally; never commit .env
npm run dev                   # prepares OCR + barcode assets, then next dev
```

`npm run dev` and `npm run build` run `prep-barcode`. It checks the committed decoder in `frontend/public/barcode` and copies the catalogue and its licence file into `frontend/public/data`, which is **git-ignored**. Generated assets and model files are never committed.

## Production build and serving the shop

```
npm run build                 # next build + service worker (gen-sw.mjs)
npm run cert                  # local HTTPS certificate for the LAN (phones need HTTPS for the service worker)
npm run serve                 # backend/server.mjs (Next + sync API); data in TARAZU_DATA_DIR
npm run start:shop            # Windows helper: firewall rule + serve
```

The environment variables (`.env.example`) are:

- `PORT`, `HOST`, `TARAZU_DATA_DIR`;
- `TARA_PROVIDER`, `OLLAMA_BASE_URL` (loopback), `TARA_MODEL`, `TARA_TIMEOUT_MS`;
- `NEXT_PUBLIC_TARAZU_BROWSER_SPEECH`: **unset in a release**. It enables the cloud browser recogniser for demos.

No paid key is needed. Never disable certificate checks. Never expose port 11434.

## Offline operation

Open the app once on each phone while it is online. The service worker precaches the app, the catalogue and the decoder. After that:

- sales, stock, udhaar, payments, scanning and Tara reads all work with no network;
- events sync to the shop computer whenever it is reachable.

Check it with `npm run test:offline-assets` and `npm run test:e2e`, which run the two-phone offline journey.

## Speech packs (desktop, optional)

1. Build the venv: `tools/asr/env/README.md`.
2. Create the manifest as described in `ML_AND_MODEL_REGISTRY.md`.

The pack manager refuses packs that are not licence-reviewed, so today none of the listed models can be installed. That is by design until the licence review closes.

## Server update order

1. Back up the server data dir (`TARAZU_DATA_DIR`). Have each phone export a backup (`exportBackup`).
2. Deploy the new server.
3. Then update the phones by reloading the app; the service worker updates.

The reverse order makes newer events `rejected` (see BACKEND_ARCHITECTURE §1).

There are no destructive migrations. Batch adoption is explicit: `planOpeningLots` then `applyOpeningLots`, documented in `docs/reports/BATCH_LEDGER_MIGRATION.md`.

## Rollback

- Redeploy the previous server build. Events are append-only, so no data is rewritten.
- Events of kinds the old server does not know stay rejected on the phones until the newer server returns.
- Restore from backup with `restoreBackup`. It is idempotent: duplicates are counted, not re-added.

## Android

There is no native Android project in this repository. The app runs as a PWA in Android Chrome.

Native offline speech needs the route in `Tarazu_ML/System_B/B3_Speech_Recognition/B3.7_Deployment/B3_7_ANDROID_POC_PLAN.md`:

- onnxruntime-android for IndicConformer, with the same `indicconformer_logmel_v1` front end ported and parity-tested;
- whisper.cpp for English. CTranslate2 compatibility on Android is not assumed.

Then run the device checklist in `B3_7_DEVICE_HARNESS_AND_CHECKLIST.md`.
