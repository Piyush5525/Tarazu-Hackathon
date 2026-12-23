<div align="center">

# Tarazu

**Hack the Heights 2026 · Problem Statement 3 — *The App That Works Without Internet***

![offline first](https://img.shields.io/badge/offline-first-1B1A17?style=for-the-badge)
![local AI only](https://img.shields.io/badge/AI-local%20only-C9962B?style=for-the-badge)
![languages](https://img.shields.io/badge/EN%20%C2%B7%20%E0%A4%B9%E0%A4%BF%20%C2%B7%20%E0%A6%AC%E0%A6%BE-2E8B57?style=for-the-badge)
![Next.js](https://img.shields.io/badge/Next.js-15-000000?style=flat-square&logo=nextdotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?style=flat-square&logo=typescript&logoColor=white)
![SQLite](https://img.shields.io/badge/SQLite-node%3Asqlite-003B57?style=flat-square&logo=sqlite&logoColor=white)

[Quick start](#quick-start-windows-shop-computer) · [How it works](#how-it-works) · [The judge scenario](#the-judge-scenario) · [Tests](#tests) · [Honest status](#honest-status) · [Docs](#docs)

</div>

---

An owner and a helper run one kirana shop from two cheap Android phones. Both can **sell, add stock, give udhaar, take payments and correct entries with no internet**. When they reconnect, both phones show the same reconciled book. Nothing is counted twice, and when two people disagree about the same number, the owner sees both sides and decides.

## What it does

| | |
|---|---|
| **Counter** | Four big actions: Sale, Stock in, Gave credit, Payment received. Every sale asks **Cash, UPI or Udhaar**; UPI asks "Did the money arrive?" and is recorded on the shopkeeper's word (never as a bank check); udhaar needs a customer. A repayment never counts as a sale or moves stock. Every save is read back first ("Is this right?") and listed in History. |
| **Works offline** | Installable PWA, data in IndexedDB on the phone. Phones sync through the shop computer on the local network (no cloud). |
| **Reconciles safely** | Immutable events, vector-clock causality, movements merge exactly once, competing counts are kept side by side, duplicate payments and oversold items are flagged (never silently fixed). |
| **Tara** | Type "Ramesh ko do packet Maggi udhaar de do" or ask "Ramesh ka kitna baaki hai". Tara runs **on the phone, with no model and no network**: a safety check, then the ledger builds a preview (it asks one question if something is missing, such as cash, UPI or udhaar), and nothing is saved until you press Yes on that exact preview. A new sentence cancels an old preview. Questions about dues, stock, sales, profit (owner only), what to order and what is close to its date are answered from the book. Bengali can ask but not write yet. Voice (experimental): after you install a Hindi or Bengali voice pack (More, Phones, Voice), you can speak to Tara; the words are recognised on the phone with no network, shown for you to check and correct, and then go to the same preview. Without a pack Tara says so and you type. Voice check (More, Phones, Voice) tests the pack and its speed on the phone. Not production-ready: the model licences need a human review and no Android phone has been tested. See [docs/OFFLINE_VOICE_RELEASE_REPORT.md](docs/OFFLINE_VOICE_RELEASE_REPORT.md), [docs/VOICE_MODEL_LICENCE_AUDIT.md](docs/VOICE_MODEL_LICENCE_AUDIT.md) and [docs/ANDROID_VOICE_TESTING.md](docs/ANDROID_VOICE_TESTING.md). |
| **Scan barcodes** | Camera or typed barcode, read **offline** (ZXing in WebAssembly, EAN/UPC/Code 128/39/ITF). A code is linked to an item once and opens it next time. For an unknown packet, a product list kept on the phone (22,008 Indian products from Open Food Facts, ODbL) may **suggest** a name; you check it and set the price yourself. |
| **Report page** | Today and this week's sales, money today by Cash / UPI / udhaar, what sells, what does not, who owes you most, plus **what to order** and **what is close to its date** from System A (forecast, reorder plan, expiry risk) running in a background worker on the phone. Every suggestion is labelled an estimate with its data-quality warnings; "not available" is never shown as zero. |
| **Login** | Email or mobile + password (no codes). The owner creates the account, then adds each helper under Phones & backup. Passwords are salted scrypt hashes on the shop computer; 8 wrong tries lock that account for 5 minutes. (No-computer mode still pairs phones with a one-time connect code.) |
| **While you were away** | Each phone is told what the other person added and who they are. |
| **Languages** | Hindi, English, Bengali (Bengali is complete on the counter; see limitations). |

## How it works

### One shop, two phones, one true book
```mermaid
flowchart LR
  subgraph Owner["Owner phone"]
    OA[Counter UI] --> OE[(Events in IndexedDB)]
    OE --> OP[project events -> book]
  end
  subgraph Helper["Helper phone"]
    HA[Counter UI] --> HE[(Events in IndexedDB)]
    HE --> HP[project events -> book]
  end
  OE <-->|Wi-Fi to shop computer| S[(Shop computer<br/>SQLite + checks)]
  HE <-->|Wi-Fi to shop computer| S
  OE <-.->|Bluetooth / Wi-Fi Direct<br/>signed, no internet| HE
  S -.->|optional, later| C[Cloud copy]
  classDef n fill:#FBF6EA,stroke:#C9962B,color:#1B1A17;
  class OA,OE,OP,HA,HE,HP,S,C n;
```

### Every number goes through one safe path
```mermaid
flowchart TD
  A[Person types or taps] --> B{Tara on the phone<br/>safety check, then rules}
  B -->|a sentence becomes a checked request only| C[Validate]
  C --> D[Preview: Is this right?]
  D -->|green yes| E[Ledger builds the event<br/>integer paise and base units]
  D -->|red no| X[Nothing is written]
  E --> F[Sign with the phone's key]
  F --> G[(Append-only event log)]
  G --> H[project = pure function of the events]
  H --> I[Stock, udhaar, reports]
  style X fill:#f8d7d3,stroke:#c0392b
  style E fill:#d8efe1,stroke:#2E8B57
```
The model **never does arithmetic and never writes**. Every figure comes from `shared/core/ledger`.

### Offline, then reconnect
```mermaid
sequenceDiagram
  autonumber
  participant O as Owner phone
  participant H as Helper phone
  participant S as Shop computer
  Note over O,H: Both offline
  O->>O: sells 10 on credit
  H->>H: sells 20 cash, takes Rs 300
  Note over O,H: Back on Wi-Fi
  O->>S: push signed events
  H->>S: push signed events
  S-->>O: pull helper's events
  S-->>H: pull owner's events
  Note over O,H: Same book on both, nothing counted twice
  O->>O: competing counts stay side by side until the owner resolves
```

### Conflicts are never hidden
```mermaid
flowchart LR
  P[Two people edit the same absolute number] --> K[Both versions kept side by side]
  K --> O{Owner decides}
  O -->|RESOLUTION event| R[One agreed value, history kept]
  H[A helper] -. cannot resolve .-> K
```

## Quick start (Windows shop computer)
```powershell
npm install
start-shop.cmd          # builds, makes certificates, starts the server, prints the address for the phones
```
On each phone (same hotspot/Wi-Fi): open the `https://…` address, install the certificate from `/ca.crt` once, then **More → Phones & backup → Install app**. Full steps: [docs/setup-windows.md](docs/setup-windows.md).

The barcode reader (about 1 MB) and the product list (about 0.4 MB) are kept by the app on first visit; after that scanning needs no internet.

Optional, developer only: `/api/tara` can still turn a sentence into a parse with a local Ollama model on loopback (`backend/scripts/setup-ollama.ps1`). The app does not use it; Tara on the phone needs no model.

## Backend (shop computer)
Ed25519-signed events, per-person rights enforced on the server, relay through a phone with internet, live updates (SSE with long-poll fallback), automatic SQLite snapshots with verified restore, schema migrations with a safety copy. Contract: [docs/openapi.yaml](docs/openapi.yaml). Nearby (Bluetooth / Wi-Fi) sync is implemented and simulated in tests; it has **not** been run between two physical phones yet.

## The judge scenario
Start: 100 Maggi at ₹10, Ramesh owes ₹1,000. Offline, owner sells 10 on credit, helper sells 20 cash and collects ₹300. After reconnecting both show **70 packets, ₹800 due, sales ₹300, cash ₹500**. Competing counts (68 / ₹750 vs 69 / ₹780) wait for the owner, who resolves to 69 / ₹750. Script: [docs/judge-script.md](docs/judge-script.md). Automated: `node e2e/judge.mjs`.

## Tests
| Command | What it proves |
|---|---|
| `npm test` | 1,232 tests (19 skipped) in 80 files: ledger, property tests (random 3-device worlds), sync, **backend over HTTP** (needs `npm run build` first), the hub's refund rule, Systems A/B/C, Tara's gateway and assistant, payment modes, speech front end. Skipped suites need files that are not in Git (for example real speech models) |
| `npm run test:https` | private CA and server certificate: verification stays on, private keys are not downloadable (needs `npm run cert`) |
| `npm run test:api` | 33 HTTP checks of every endpoint in [docs/openapi.yaml](docs/openapi.yaml), real server and SQLite, no browser |
| `npm run test:e2e` | Real Chrome, real offline mode: judge scenario (two phones, server restart), Hindi user journey, installability, barcode scan to cash sale offline, Report page, Excel import |
| `npm run test:e2e:finance-sync` | Two phones, money and sync: double press, owner or helper offline, server down, backup and restore, price change, cancel, helper refused, removed phone; every figure checked against the test's own arithmetic |
| `npm run test:e2e:desktop-keys` | Computer layout at 1366 px: Ctrl K search, Enter, Escape, Tab focus mark, Ctrl B |
| `npm run test:e2e:tara` | Tara on the phone: preview, No writes nothing, Yes writes once, a missing payment mode is asked, a new sentence voids the old preview, unsafe requests are refused, no network call |
| `npm run test:peer` · `npm run test:offline-assets` · `npm run test:harness` | No-computer mode (owner phone as server, zero server calls); decoder and product list offline after a restart; device-test page with two browsers |
| `npm run test:system-a` and the two `check.mjs` files in `Tarazu_ML/System_A/A1_Demand_Forecasting/V*/extracted` | System A (247 tests); forecast parity with the training notebooks: V1 1,176 / 1,176, V2 720 / 720 |
| `npm run audit:ui` | Every screen at 390 px in en/hi/bn: overflow, clipped text, tap targets, glitch strings. `AUDIT_WIDTHS=320,360,390,412,768,1366,1920` for more widths |

## Honest status
Verified on 2026-12-23 on one Windows laptop, desktop Chrome at phone width: typecheck, build, 1,282 unit and backend tests (21 skipped by default, each explained), 33 API contract checks, HTTPS check, every browser end-to-end script (including money-and-sync and keyboard checks), A1 parity and the UI audit at seven widths from 320 to 1920 px in en/hi/bn. Details: [docs/FINAL_APPLICATION_AUDIT.md](docs/FINAL_APPLICATION_AUDIT.md), per feature: [docs/FEATURE_STATUS.md](docs/FEATURE_STATUS.md).
**Before a phone test:** create the firewall rule (`backend/scripts/firewall.ps1`, Administrator) and use the laptop's Mobile Hotspot, not a Public or campus Wi-Fi: see [docs/PHYSICAL_DEVICE_CHECKLIST.md](docs/PHYSICAL_DEVICE_CHECKLIST.md).
**Not yet verified on physical Android phones**, nor the HTTPS certificate flow or the camera on a phone. Nearby (Bluetooth / Wi-Fi Direct) sync is simulated in tests only.
**Forecasts** (System A) were trained on practice data, not on a real shop; they are suggestions and say so. **UPI** is what the person at the counter says; there is no bank check. **Voice:** no speech model is bundled; a voice pack (about 203 MB per language) is installed only when you press Install, and the packs in this repo's tools are not licence-reviewed, so the app refuses them until someone records a review. Speed and memory were measured on a laptop, not on an Android phone; accuracy on shop commands is unmeasured. Bengali has had no native-speaker review. No field research was done ([docs/field-research.md](docs/field-research.md) is a kit, its hypotheses are untested).

## Developing
Two developers can work in parallel: setup for each side is in [docs/dev-setup.md](docs/dev-setup.md), the API contract is [docs/openapi.yaml](docs/openapi.yaml) ([summary](docs/api.md)), branches and pull requests are in [CONTRIBUTING.md](CONTRIBUTING.md). Tested on Node 24.19 (the server uses built-in `node:sqlite`); no Python or GPU. Copy `.env.example` to `.env` (optional). The database is a SQLite file created on first start, with no migration step.

**Unavailable right now:** reading a photo of a paper list was removed with the redesign; custom handwriting recognition is not part of the app. The Ollama route is optional and unused by the app.

## Team

| | |
|---|---|
| [**Piyush5525**](https://github.com/Piyush5525) | Project owner |
| [**tanishq7410-ctrl**](https://github.com/tanishq7410-ctrl) | Project partner |

## Docs
[Final application audit](docs/FINAL_APPLICATION_AUDIT.md) · [Feature status](docs/FEATURE_STATUS.md) · [Demo guide](docs/FINAL_DEMO_GUIDE.md) · [Phone checklist](docs/PHYSICAL_DEVICE_CHECKLIST.md) · [Final integration report](docs/FINAL_INTEGRATION_REPORT.md) · [Handover (Systems A/B/C)](docs/TARAZU_FINAL_HANDOVER/README.md) · [Architecture](docs/ps3-architecture.md) · [Model card](docs/model-card.md) · [Original work disclosure](docs/disclosure.md) · [Problem statement](docs/ps3-problem-statement.md)

## Layout
```
frontend/          the app people see (a Next.js project; build with `npm run build`)
  src/app            pages and API routes          src/components   screens and UI parts
  src/lib            i18n, UI state, System A worker client, product list  public/   icons, manifest, CSV templates, barcode decoder
  scripts/           service-worker generator, icon builder, product-list copy (prep-barcode)
backend/           the shop computer
  server.mjs         one persistent HTTPS server (app + sync API)
  src/               SQLite store, request guards, Ollama adapter
  scripts/           certificates, firewall rule, one-click start, Ollama setup
shared/            pure TypeScript used by both sides (no UI, no server)
  core/ledger        events, projection and conflicts, money, insights, sync client, hub (owner phone as server)
  core/shop          System C: barcodes (GS1), product list, batches and FEFO, refund rule, payment modes, Tara's commands
  core/import        Excel / CSV / XLSX reading, column mapping, staged rows
  ai/tara            safety check, gateway and assistant (b2), rules parser    ai/speech  offline speech: front end, packs, on-device runtime (no model bundled)    ai/voice  read aloud
Tarazu_ML/         System A (A1 forecast, A2 reorder, A3 expiry, A4 performance, live worker), System B and C research and results
tools/asr/         speech model evaluation (models are not in Git)
tests/             unit tests (+ bench/)        e2e/   browser tests (real Chrome)        docs/   reports, API, setup, research kit
```
Stack: Next.js 15, React 19, TypeScript 5, Tailwind 4, Dexie, SQLite (`node:sqlite`), zod, ZXing (WebAssembly). Optional: Ollama on loopback.
