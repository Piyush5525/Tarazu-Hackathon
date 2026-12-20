<div align="center">

<img src="docs/readme/hero.svg" alt="Tarazu: the shop book that works without internet" width="100%"/>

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

<img src="docs/readme/characters.svg" alt="Owner and helper at the counter, each with a phone, linked without internet" width="100%"/>

## See it

<div align="center">
<img src="docs/readme/app-flow.gif" alt="Animated walkthrough: counter, sale quantity, payment, read-back, saved, udhaar, report" width="300"/>

*A real sale, frame by frame: pick the item, type the quantity, choose credit, read it back, save. Frames captured from the production build at 390 px.*
</div>

<img src="docs/readme/gallery.jpg" alt="Counter, Stock, Udhaar, Report, History and Scan screens" width="100%"/>

*Counter, Stock, Udhaar, Report, History, Scan. Each page has its own small 3D picture: a golden scale, stacked stock, an open ledger, a bar chart, a tray of entries, a paper on a clipboard. Names and numbers are demo data made for these captures.*

### The design language
Dark ink with a gold glow for entry, ivory paper with gold for work. Big tap targets, icon plus label, read-back before every save, big green yes and red no, a Listen button on anything he must understand.

<img src="docs/readme/app-login.jpg" alt="Login and start-my-shop screens in the dark gold style" width="100%"/>

<img src="docs/readme/app-screens.jpg" alt="Counter, Stock, Udhaar, Report, Needs a decision, History, Scan, Phones and backup, Tara, and the Bengali counter" width="100%"/>

<img src="docs/readme/languages.jpg" alt="The counter in English, Hindi and Bengali" width="100%"/>

## What it does

| | |
|---|---|
| **Counter** | Four big actions: Sale, Stock in, Gave credit, Payment received. Every save is read back first ("Is this right?") and listed in History. |
| **Works offline** | Installable PWA, data in IndexedDB on the phone. Phones sync through the shop computer on the local network (no cloud). |
| **Reconciles safely** | Immutable events, vector-clock causality, movements merge exactly once, competing counts are kept side by side, duplicate payments and oversold items are flagged (never silently fixed). |
| **Tara Local** | Type or speak "Ramesh bhaiya ke khaate mein teen packet Maggi likh dena". A small local model (Ollama `qwen3:1.7b`) or on-phone rules understand it, you check a preview, and only then is it saved. The app works fully with the model off. |
| **Scan a paper page** | Photograph a written or printed list; the phone reads it **offline** (Tesseract in WebAssembly, English, Hindi, Bengali), matches items to your stock and shows every line for you to fix before anything is saved. The photo never leaves the phone. |
| **Report page** | Today and this week's sales, what sells, what does not, what may run out soon, who owes you most. Plain arithmetic on your own entries, labelled as estimates. |
| **Login** | Email or mobile + password (no codes). The owner creates the account, then adds each helper under Phones & backup. Passwords are salted scrypt hashes on the shop computer; 8 wrong tries lock that account for 5 minutes. (No-computer mode still pairs phones with a one-time connect code.) |
| **Look and feel** | Ivory, gold and ink with frosted-glass cards, small **three.js** scenes on screens (still frame on weak phones and with reduced motion, loaded only when shown, cached offline) and **Framer Motion** transitions and scroll reveals. |
| **While you were away** | Each phone is told what the other person added and who they are. |
| **Languages** | Hindi, English, Bengali (Bengali is complete on the counter; see limitations). |

> The 3D scenes and Framer Motion live in the app itself (`frontend/src/components/three`, `motion.tsx`). GitHub does not run scripts in a README, so the pictures on this page are hand-made animated SVG.

## How it works

<img src="docs/readme/workflow-3d.svg" alt="Isometric workflow: say or tap, read-back, ledger, sync, shop computer" width="100%"/>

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
  A[Person speaks, types or taps] --> B{Tara Local<br/>rules or local model}
  B -->|a sentence becomes a JSON parse only| C[Validate]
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

The first time on a phone, **Scan page → Get scanner** downloads the reader (about 7 MB) from the shop computer; after that scanning needs no internet.

Optional local model: `backend/scripts/setup-ollama.ps1`, then `ollama pull qwen3:1.7b` (~1.4 GB, kept out of Git).

## Backend (shop computer)
Ed25519-signed events, per-person rights enforced on the server, relay through a phone with internet, live updates (SSE with long-poll fallback), automatic SQLite snapshots with verified restore, schema migrations with a safety copy. Contract: [docs/openapi.yaml](docs/openapi.yaml). Nearby (Bluetooth / Wi-Fi) sync is implemented and simulated in tests; it has **not** been run between two physical phones yet.

## The judge scenario
Start: 100 Maggi at ₹10, Ramesh owes ₹1,000. Offline, owner sells 10 on credit, helper sells 20 cash and collects ₹300. After reconnecting both show **70 packets, ₹800 due, sales ₹300, cash ₹500**. Competing counts (68 / ₹750 vs 69 / ₹780) wait for the owner, who resolves to 69 / ₹750. Script: [docs/judge-script.md](docs/judge-script.md). Automated: `node e2e/judge.mjs`.

## Tests
| Command | What it proves |
|---|---|
| `npm test` | 71 unit, property (random 3-device worlds), sync and **backend-over-HTTP** tests (63 without a build; `tests/backend-http.test.ts` starts the real server and needs `npm run build`): offline on both phones then reconnect, server killed and restarted, concurrent pushes, helper never sees cost, revoke. One suite, `tara-freehand`, is skipped: its data files were lost |
| `npm run test:https` | private CA and server certificate: verification stays on, private keys are not downloadable (needs `npm run cert`) |
| `npm run test:api` | 34 HTTP checks of every endpoint in [docs/openapi.yaml](docs/openapi.yaml), real server and SQLite, no browser |
| `npm run test:e2e` | Real Chrome, two isolated profiles, real offline mode: judge scenario, Hindi user journey, installability |
| `npm run test:e2e:tara` | Real `qwen3:1.7b`: preview, cancel writes nothing, confirm writes once, honest fallback when the model is off |
| `node e2e/scan.mjs`, `node e2e/insights.mjs` | Photo of a list read offline and turned into a sale and a stock-in; the Report page against 12 days of entries |
| `npm run audit:ui` | Every screen at 390 px in en/hi/bn: overflow, clipped text, tap targets, glitch strings |

## Honest status
Verified (2026-12-20, one Windows laptop, desktop Chrome at phone width): typecheck; 71 unit and backend tests; 34 API contract checks; HTTPS check; all six browser end-to-end scripts; and Tara with the real local `qwen3:1.7b` (`npm run test:model`, `npm run test:e2e:tara`).
**Before a phone test:** create the firewall rule (`backend/scripts/firewall.ps1`, Administrator) and use the laptop's Mobile Hotspot, not a Public or campus Wi-Fi: see [docs/two-phone-checklist.md](docs/two-phone-checklist.md).
**Reading quality:** printed and neat block writing reads well; rough joined-up handwriting does not (see [docs/scan-accuracy.md](docs/scan-accuracy.md)). That is why every scanned line is checked by a person. Tested only with rendered text, never with a real paper photo yet.
**Not yet verified on physical Android phones**, nor the HTTPS certificate flow on a phone. The checklist is [docs/two-phone-checklist.md](docs/two-phone-checklist.md).
The model is *prompted, not fine-tuned*; LoRA training status is tracked in `docs/lite-progress.md`. Measured accuracy is in [docs/model-card.md](docs/model-card.md). Browser voice input may use the browser maker's cloud; typing never leaves the phone. Offline speech-to-text is not built. Bengali has had no native-speaker review. No field research was done ([docs/field-research.md](docs/field-research.md) is a kit, its hypotheses are untested).

## Developing
Two developers can work in parallel: setup for each side is in [docs/dev-setup.md](docs/dev-setup.md), the API contract is [docs/openapi.yaml](docs/openapi.yaml) ([summary](docs/api.md)), branches and pull requests are in [CONTRIBUTING.md](CONTRIBUTING.md). Tested on Node 24.19 (the server uses built-in `node:sqlite`); no Python or GPU. Copy `.env.example` to `.env` (optional). The database is a SQLite file created on first start, with no migration step.

**Unavailable right now:** custom handwriting recognition is suspended (plan and findings: [docs/handwriting-ml-suspended.md](docs/handwriting-ml-suspended.md)); the Scan page uses Tesseract and every line is checked by a person. The Tara model (Ollama) is optional.

## Pitch deck

<div align="center">

<img src="docs/pitch/slideshow.gif" alt="Auto-playing slideshow of the 10 pitch slides" width="100%"/>

*The deck plays right here (a new slide every 3.5 seconds). No download needed.*

[**Open as PDF**](docs/pitch/Tarazu-Pitch-Deck.pdf) (GitHub's viewer, slide by slide) · [PowerPoint file](docs/pitch/Tarazu-Pitch-Deck.pptx)

</div>

<details>
<summary><b>Read every slide here (click to open, 10 slides)</b></summary>
<br/>

<img src="docs/pitch/slides/slide-01.jpg" alt="Slide 1: The Tarazu idea" width="100%"/>

<img src="docs/pitch/slides/slide-02.jpg" alt="Slide 2: The problem" width="100%"/>

<img src="docs/pitch/slides/slide-03.jpg" alt="Slide 3: The counter" width="100%"/>

<img src="docs/pitch/slides/slide-04.jpg" alt="Slide 4: Every save is checked" width="100%"/>

<img src="docs/pitch/slides/slide-05.jpg" alt="Slide 5: Works offline" width="100%"/>

<img src="docs/pitch/slides/slide-06.jpg" alt="Slide 6: The judge scenario" width="100%"/>

<img src="docs/pitch/slides/slide-07.jpg" alt="Slide 7: Conflicts are never hidden" width="100%"/>

<img src="docs/pitch/slides/slide-08.jpg" alt="Slide 8: Local AI, no cloud" width="100%"/>

<img src="docs/pitch/slides/slide-09.jpg" alt="Slide 9: For the owner" width="100%"/>

<img src="docs/pitch/slides/slide-10.jpg" alt="Slide 10: Built, tested, honest" width="100%"/>

</details>

> The test counts on slide 10 were true when the deck was made and may differ from the current suite.

## Team

| | |
|---|---|
| [**Piyush5525**](https://github.com/Piyush5525) | Project owner |
| [**tanishq7410-ctrl**](https://github.com/tanishq7410-ctrl) | Project partner |

## Docs
[Pitch deck](#pitch-deck) · [Architecture](docs/ps3-architecture.md) · [Audit of the starting repo](docs/ps3-audit.md) · [Progress and gaps](docs/ps3-progress.md) · [Model card](docs/model-card.md) · [Original work disclosure](docs/disclosure.md) · [Problem statement](docs/ps3-problem-statement.md)

## Layout
```
frontend/          the app people see (a Next.js project; build with `npm run build`)
  src/app            pages and API routes          src/components   screens and UI parts
  src/lib            i18n (en/hi/bn) and UI state  public/          icons, manifest, CSV templates, offline OCR pack
  scripts/           service-worker generator, icon and OCR-pack builders
backend/           the shop computer
  server.mjs         one persistent HTTPS server (app + sync API)
  src/               SQLite store, request guards, Ollama adapter
  scripts/           certificates, firewall rule, one-click start, Ollama setup
shared/            pure TypeScript used by both sides (no UI, no server)
  core/ledger        events, projection and conflicts, money, insights, sync client
  core/import        Excel / CSV / XLSX reading, column mapping, staged rows
  ai/tara            rules parser, guard, entity resolution    ai/scan  photo list -> items    ai/voice  speech in/out
ml/                models and data (nothing here ships to phones)
  tara/              language model work: data/, results/, tools/ (eval, mass test), LoRA training, run_training.ps1
  handwriting/       datasets/{raw,processed,manifests}, preprocessing, training, evaluation, checkpoints, exported_models
tests/             unit tests (+ bench/)        e2e/   browser tests (real Chrome)        docs/   architecture, progress, research kit
```
Stack: Next.js 15, React 19, TypeScript 5, Tailwind 4, Dexie, SQLite (`node:sqlite`), zod, Ollama.
