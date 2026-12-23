<div align="center">

<a href="docs/showcase/README.md">
<picture>
<source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/banner.jpg">
<img src="docs/showcase/assets/animations/banner.webp" width="1000" alt="The word Tarazu in solid 3D letters. The T is a golden weighing balance with a phone in each pan. It tips when one phone records a sale and levels when both hold the same entries.">
</picture>
</a>

<img src="docs/showcase/assets/originals/logo.webp" width="72" alt="Tarazu logo: a golden weighing balance on green">

# Tarazu

**The offline-first shop book for India's local stores**

Hack the Heights 2026, problem statement 3: The App That Works Without Internet

[Interactive 3D showcase](docs/showcase/README.md) &nbsp; [Get started](#getting-started) &nbsp; [Architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) &nbsp; [Demo guide](docs/FINAL_DEMO_GUIDE.md)


</div>

An owner and a helper run one kirana shop from two phones. Both can sell, add stock, give udhaar and take payments with no internet. When the phones meet again on the shop's Wi-Fi, both show the same book. Nothing is counted twice, and if two people disagree about a number, the owner sees both versions and decides.

### [Explore the Interactive 3D Architecture](docs/showcase/README.md)

Follow a sale through six 3D steps, open the six floors of the app, turn the phone and computer, walk through a 3D shop, rearrange the architecture map and replay real sync scenarios. It runs on your computer with one command and no install:

```
node docs/showcase/serve.mjs
```

Then open `http://localhost:4173`.

## Contents

[Problem](#the-problem) · [Solution](#our-solution) · [Preview](#product-preview) · [Features](#key-features) · [How it works](#how-tarazu-works) · [Architecture](#complete-system-architecture) · [Offline](#offline-first-technology) · [System A](#system-a-business-intelligence) · [Tara](#system-b-tara-assistant) · [System C](#system-c-product-intelligence) · [Models](#machine-learning-and-speech-recognition) · [Ledger](#financial-safety-and-ledger) · [Sync](#device-synchronization) · [Routes](#routing-and-apis) · [Stack](#technology-stack) · [Tests](#testing-and-validation) · [Start](#getting-started) · [Limits](#current-limitations)

## The problem

A small shop's records live in a paper khata, in someone's memory, and on a phone that often has no signal. Most shop apps stop working at that point.

## Our solution

| What the shop faces | What Tarazu does |
|---|---|
| Unreliable internet | Every sale, payment and stock entry is saved on the phone first |
| Bookkeeping by hand | Four big buttons, and a read-back before each save |
| Udhaar that is hard to track | Each customer's due comes from the entries, and a repayment is never counted as a sale |
| Not knowing what is in stock | Stock changes with each sale, receipt, return and count |
| Different languages | Hindi, English and Bengali screens, with a Listen button |
| More than one person selling | A phone each, separate rights, and a name on every entry |
| Products that expire | Batches with dates, and the nearest safe date suggested first |
| Little time for technology | Type a sentence to Tara, or scan a barcode |
| Not knowing how business is going | Sales, dues, what to order, and profit for the owner only |

No field research has been done yet, so these are the problems we designed for, not measured results. The [research kit](docs/field-research.md) lists what we still need to test.

## Product preview

These are real screens of the app with a made-up shop, taken in Chrome at each device's screen size.

| Counter | Udhaar | Stock | Report |
|:---:|:---:|:---:|:---:|
| <img src="docs/previews/android/03-counter.jpg" width="200" alt="Counter with today's sales and four big buttons"> | <img src="docs/previews/android/11-udhaar.jpg" width="200" alt="Customers and what each one owes"> | <img src="docs/previews/android/07-stock.jpg" width="200" alt="Items and how many are left"> | <img src="docs/previews/android/12-report.jpg" width="200" alt="Sales by cash, UPI and udhaar"> |
| Today's sales and four actions | Who owes how much | What is left on the shelf | How the shop is doing |

| Windows | Mac |
|:---:|:---:|
| <img src="docs/previews/web/03-counter.jpg" width="430" alt="Tarazu on a Windows computer"> | <img src="docs/previews/mac/03-counter.jpg" width="430" alt="Tarazu on a Mac"> |

<details>
<summary>More screens: payment, read-back, batches, Tara, returns, review, owner and history</summary>

| Payment | Read-back | Batches | Tara |
|:---:|:---:|:---:|:---:|
| <img src="docs/previews/android/05-sale-payment.jpg" width="200" alt="Choose cash, UPI or udhaar"> | <img src="docs/previews/android/06-sale-check.jpg" width="200" alt="The sale is read back before saving"> | <img src="docs/previews/android/08-batches-next-30-days.jpg" width="200" alt="Batches close to their date"> | <img src="docs/previews/android/22-tara.jpg" width="200" alt="The Tara assistant"> |

| Returns | Review | Owner | History |
|:---:|:---:|:---:|:---:|
| <img src="docs/previews/android/20-return-items.jpg" width="200" alt="Returning part of a bill"> | <img src="docs/previews/android/21-review.jpg" width="200" alt="Entries that need the owner to decide"> | <img src="docs/previews/android/15-owner.jpg" width="200" alt="Sales, cost and profit for the owner"> | <img src="docs/previews/android/19-history.jpg" width="200" alt="Every entry and who wrote it"> |

All screens and recordings for web, Mac, iPhone and Android sizes: [docs/previews](docs/previews/README.md).

</details>

## Key features

- **Billing.** Cash, UPI and udhaar sales, repayments, part returns and cancellations. UPI asks "Did the money arrive?" and records the shopkeeper's word. Tarazu never contacts a bank.
- **Stock.** Counts, batches, expiry dates, write-offs, low stock, and Excel or CSV import.
- **Customers.** Dues, credit, repayments, full history, and editing a customer's details. An edit never changes what they owe. The owner can switch adding and editing off for a helper.
- **Tara.** Type "Ramesh ko 2 packet Maggi udhaar de do" and check the preview. Nothing is saved until you press Yes.
- **Barcodes.** Read on the phone, with name suggestions from 22,008 Indian products.
- **Reports.** Sales by payment mode, what to order, what is close to its date, and profit for the owner.
- **Two people.** The helper never receives cost prices. The owner can remove a phone at any time.
- **No computer needed.** The owner's phone can do the shop computer's job on the same Wi-Fi.

## How Tarazu works

<a href="docs/showcase/README.md">
<picture>
<source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/workflow.jpg">
<img src="docs/showcase/assets/animations/workflow.webp" width="1000" alt="Six 3D stations on a path: tap, type or scan; shop rules check it; a person says Yes; one entry is saved; stock and dues update; phones sync later. A gold packet travels along them.">
</picture>
</a>

The gold packet is one entry. Steps 1 to 5 need no network.

```mermaid
flowchart TD
  A[Tap, type or scan] --> B[Shop rules check it]
  B --> C{Is this right?}
  C -->|No| X[Nothing is saved]
  C -->|Yes| D[One entry is saved on this phone]
  D --> E[Stock, dues and reports update]
  D --> F[The entry syncs when the phones can connect]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef stop fill:#f3e4de,stroke:#b0432b,color:#10231c
  class D go
  class A,B,C,E,F soft
  class X stop
```

Every figure is worked out from the entries by the ledger code in whole paise. No model does arithmetic or saves anything.

## Complete system architecture

<a href="docs/showcase/README.md">
<picture>
<source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/layers.jpg">
<img src="docs/showcase/assets/animations/layers.webp" width="820" alt="Six floating 3D floors: people, screens, shop rules, intelligence, storage on the phone, and sync. Gold dots carry entries down and green dots bring figures back up.">
</picture>
</a>

Gold dots are entries going down to be saved and synced. Green dots are figures coming back up. The same parts as a diagram:

```mermaid
flowchart TB
  subgraph PHONE["On each phone"]
    direction TB
    UI["Screens<br/>Counter, Stock, Udhaar, Report"]
    BR["Intelligence<br/>System A, Tara, Barcodes"]
    CMD["Shop commands,<br/>preview and permission rules"]
    LOG[("Entry log<br/>IndexedDB")]
    BOOK["The book<br/>stock, dues, conflicts"]
    UI --> CMD
    UI <--> BR
    BR --> CMD
    CMD --> LOG
    LOG --> BOOK
    BOOK --> UI
    LOG --> BR
  end
  subgraph SHOP["Shop computer on the shop's Wi-Fi"]
    API["HTTPS server<br/>checks each entry"]
    DB[("SQLite")]
    API <--> DB
  end
  OTHER["The other phone<br/>same parts, same book"]
  LOG <-->|"push and pull"| API
  API <-->|"push and pull"| OTHER
  LOG <-.->|"no computer: WebRTC"| OTHER
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  class LOG,DB go
  classDef zone fill:transparent,stroke:#7d9a8f
  class UI,BR,CMD,BOOK,API,OTHER soft
  class PHONE,SHOP zone
```

There is no cloud in this picture. The [interactive map](docs/showcase/README.md) shows 34 parts with their inputs, outputs and source files.

**Guides:** [System architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) · [Data flow](docs/architecture/DATA_FLOW.md) · [Routes and API](docs/architecture/API_ROUTING.md) · [Forecasts, Tara, voice and barcodes](docs/architecture/ML_ARCHITECTURE.md) · [Offline sync](docs/architecture/OFFLINE_SYNC.md)

## Offline-first technology

<a href="docs/showcase/README.md">
<picture>
<source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/sync3d.jpg">
<img src="docs/showcase/assets/animations/sync3d.webp" width="1000" alt="Two 3D phones start with 100 packets. Offline, the owner sells 10 and the helper sells 20. When the shop computer is reachable again they exchange entries and both show 70.">
</picture>
</a>

- **The app itself** is kept on the phone by a service worker, so it opens with no network after the first visit.
- **The data** is a list of entries in IndexedDB. An entry is added, never edited. A correction is a new entry.
- **The order of entries** comes from vector clocks, not from the phone's clock, which can be wrong.
- **The same entries always give the same book**, in whatever order they arrive.

## System A: business intelligence

System A works out expected sales, what to order, what may expire, and which items move fast or slowly. It runs in a background worker on the phone, so a sale never waits for it.

- **Forecasts** for 7, 15 and 30 days use small tree models in plain JavaScript. A model is used only if it beat a simple average on that item's own past.
- **With too little history** it says so and gives no forecast.
- **Checked against the training notebooks:** 1,176 of 1,176 and 720 of 720 comparisons match. This shows the phone gives the same answers as the notebook. It does not show how accurate a forecast is.

The models were trained on practice data. Their accuracy in a real shop is unknown, and every figure is labelled as an estimate.

## System B: Tara assistant

Tara understands typed English, Hindi and Hinglish with fixed rules that run on the phone. **It is not a language model.** Bengali can ask questions but cannot save entries yet.

```mermaid
flowchart TD
  S["Ramesh ko 2 packet<br/>Maggi udhaar de do"] --> G[Safety check]
  G -->|"unsafe or negative"| R[Refuse]
  G --> E["Find customer, item,<br/>quantity, payment"]
  E -->|"something is missing"| Q[Ask one question]
  Q --> E
  E --> P["Preview<br/>2 Maggi, ₹20<br/>due ₹1,000 to ₹1,020"]
  P -->|Yes| W[Save once]
  P -->|No| N[Save nothing]
  classDef go fill:#12594a,stroke:#12594a,color:#ffffff
  classDef soft fill:#e7efea,stroke:#7d9a8f,color:#10231c
  classDef stop fill:#f3e4de,stroke:#b0432b,color:#10231c
  class W go
  class S,G,E,Q,P soft
  class R,N stop
```

| Language | Screens | Type to ask | Type to save | Speak, offline |
|---|---|---|---|---|
| English | Yes | Yes | Yes | No |
| Hindi | Yes | Yes | Yes | Experimental |
| Hinglish | Not a screen language | Yes | Yes | No |
| Bengali | Yes | Yes | No, switched off | Experimental, questions only |

## System C: product intelligence

A barcode is read on the phone, its check digit is tested, and the item is looked up first in the shop's own list and then in the product list. A person confirms the name and sets the price. When stock arrives with dates, the counter suggests the nearest safe date first and never a date that has passed.

Contains data from [Open Food Facts](https://openfoodfacts.org), available under the Open Database License (ODbL 1.0).

## Machine learning and speech recognition

| Part | What it is | Status |
|---|---|---|
| Demand forecast | Decision tree models exported from Colab, run in JavaScript | In use, labelled as estimates |
| Reorder, expiry and performance | Rules and statistics on the shop's own entries | In use |
| Tara | Rules, no trained model | In use |
| Hindi and Bengali speech | IndicConformer INT8 in the browser with ONNX Runtime Web | Experimental, needs a licence review |
| Trained intent classifiers | Research models that failed the safety tests | Not used |

Speech stays on the phone. The words are shown first so the person can correct them, and they then follow the same preview and Yes as typed text. A voice pack is about 203 MB for each language. Ordinary packs cannot be installed until someone has reviewed the [model licences](docs/VOICE_MODEL_LICENCE_AUDIT.md).

Details: [ML architecture](docs/architecture/ML_ARCHITECTURE.md) and the [voice release report](docs/OFFLINE_VOICE_RELEASE_REPORT.md).

## Financial safety and ledger

- Money is whole paise and quantity is whole units. There are no decimals to round wrongly.
- Every save shows the figures first. Tara's Yes is tied to that exact preview, so an old preview cannot be saved.
- Pressing Yes twice saves once.
- A cancelled sale stays in history next to its cancellation.
- Different counts are never averaged or hidden. Only the owner can settle them.
- A helper's phone never receives cost prices, and a helper can give money back only within a limit the owner sets.

## Device synchronization

```mermaid
sequenceDiagram
  autonumber
  participant O as Owner's phone
  participant S as Shop computer
  participant H as Helper's phone
  Note over O,H: No network
  O->>O: Sells 10, stock 90
  H->>H: Sells 20, stock 80
  Note over O,H: Back on the shop Wi-Fi
  O->>S: Push 1 entry
  S-->>O: Accepted
  H->>S: Push 1 entry
  S-->>H: Accepted
  H->>S: Pull new entries
  S-->>H: Owner's sale
  O->>S: Pull new entries
  S-->>O: Helper's sale
  Note over O,H: Both phones show 70
```

The app syncs about every 15 seconds, and at once when a phone comes back online. How conflicts and recovery work: [Offline sync](docs/architecture/OFFLINE_SYNC.md).

## Routing and APIs

The app has 14 pages, and most of them call no server at all. The shop computer offers 37 endpoints. The app uses 14 of them, and the rest serve tests and the client library.

The full list, with permissions, handlers and source links: [Routes and API](docs/architecture/API_ROUTING.md).

## Technology stack

| Area | Used | For |
|---|---|---|
| Frontend | Next.js 15, React 19, TypeScript 5, Tailwind 4 | Screens for phones and computers |
| State and motion | Zustand, Framer Motion | Screen state and transitions |
| Offline storage | IndexedDB with Dexie, service worker | Entries and app files on the phone |
| Backend | Node.js 24, Next.js route handlers | HTTPS server on the shop's Wi-Fi |
| Database | SQLite, built into Node.js | The shop's shared copy |
| Sync | Push and pull over HTTPS, or WebRTC | Exchange entries between phones |
| Security | scrypt passwords, hashed tokens, private certificate, zod checks | Login and safe input |
| Forecasting | Tree models in JavaScript, Web Worker | Estimates on the phone |
| Speech | ONNX Runtime Web 1.31.1, IndicConformer INT8 | Hindi and Bengali, experimental |
| Barcodes | The browser's own reader, or ZXing in WebAssembly | EAN, UPC, Code 128, Code 39, ITF |
| Testing | Vitest, fast-check, Playwright with real Chrome | Unit, property and browser tests |
| Deployment | One Windows laptop, or Docker with Caddy | Run the shop computer |

## Testing and validation

Recorded on 23 and 24 December 2026 on one Windows 11 laptop with Node 24 and Chrome 159. The phones were Chrome windows at phone size.

| Check | Result |
|---|---|
| Unit and backend tests | 1,316 passed, 0 failed, 21 skipped |
| Browser and API test scripts | 20 passed |
| API contract | 33 checks passed |
| Real voice model files | 22 checks passed |
| Forecast parity with the notebooks | 1,176 of 1,176 and 720 of 720 |
| Voice failures where typing still worked | 7 of 7 |
| Strict speech parity with raw audio | 6 of 8, below its target of 8 |

Why each skipped test is skipped, and what every suite covers: [final audit](docs/FINAL_APPLICATION_AUDIT.md) and [feature status](docs/FEATURE_STATUS.md).

<details>
<summary>Commands to run the tests</summary>

| Command | What it checks |
|---|---|
| `npm test` | Unit, property and backend tests. Run `npm run build` first |
| `npm run typecheck` | TypeScript |
| `npm run test:api` | Endpoints, with a real server and database |
| `npm run test:https` | The shop's own certificate. Needs `npm run cert` |
| `npm run test:e2e` | Judge scenario, Hindi journey, install, scan, report, import, workflows |
| `npm run test:e2e:finance-sync` | Money and sync on two phones, checked against the test's own arithmetic |
| `npm run test:e2e:customer-edit` | Editing a customer on two phones |
| `npm run test:e2e:tara` | Preview, Yes, No, refusals, no network call |
| `npm run test:e2e:desktop-keys` | Keyboard use on a computer |
| `npm run test:peer` | Owner's phone as the server |
| `npm run test:offline-assets` | Barcode reader and product list after an offline restart |
| `npm run test:system-a` | Forecasts, reorder, expiry and performance |
| `npm run audit:ui` | Every screen in three languages: overflow, small targets, cut text |

</details>

**The judge scenario.** Start with 100 Maggi at ₹10, and Ramesh owes ₹1,000. Offline, the owner sells 10 on credit, and the helper sells 20 for cash and collects ₹300. After reconnecting, both phones show 70 packets, ₹800 due, ₹300 in sales and ₹500 in cash. Script: [docs/judge-script.md](docs/judge-script.md).

## Getting started

You need [Node.js 24](https://nodejs.org), Git and Google Chrome. The build needs internet once.

```powershell
git clone https://github.com/Piyush5525/Tarazu-Hackathon.git
cd Tarazu-Hackathon
npm install
npm run build
npm run serve
```

Open `http://localhost:3443`. If you have made certificates, use `https` instead.

On a Windows shop computer, `start-shop.cmd` does all of this, makes the certificates and prints the address for each phone. Then:

1. Join the laptop's hotspot from each phone and open that address.
2. Install the certificate from `/ca.crt` once.
3. In the app, open **More**, then **Phones & backup**, then **Install app**.

Full steps: [Windows setup](docs/setup-windows.md) · [Developer setup](docs/dev-setup.md) · [No computer mode](docs/no-computer-mode.md) · [Demo guide](docs/FINAL_DEMO_GUIDE.md)

## Repository structure

```
frontend/       the app: pages, API routes, screens, service worker script
backend/        the shop computer: server, SQLite store, certificates, backups
shared/         TypeScript used by both sides
  core/ledger     entries, the book, conflicts, sync
  core/shop       billing commands, barcodes, batches, returns
  ai/tara         Tara's rules        ai/speech   offline speech
Tarazu_ML/      System A code, and research for Systems A, B and C
tools/asr/      speech model evaluation. Models are not in Git
tests/  e2e/    unit tests, and browser tests in real Chrome
docs/           guides, reports, previews and the 3D showcase
```

## Current limitations

- **No physical phone test.** Nothing has been run on a real Android phone, including the camera, voice and the certificate steps. [Checklist](docs/PHYSICAL_DEVICE_CHECKLIST.md).
- **Backup after a wipe.** If a phone is wiped before it ever synced, restoring its backup after a new login does not bring those entries back.
- **Rights reach a phone when it syncs.** If the owner switches a right off while the helper is offline, that phone learns it at the next sync. Anything saved before then is refused by the shop computer.
- **Voice licences** have not been reviewed by a person, so voice is not ready for real shops.
- **Bengali** cannot save entries by typing or voice.
- **Entries are not signed by the app yet.** The server and tests support signatures, but the app does not register a key.
- **Bluetooth sync** is only simulated in tests.
- **UPI** is the shopkeeper's word. There is no bank check, by design.
- **Wording** in Hindi and Bengali has not been checked by a native speaker.

## Future roadmap

1. Run the phone checklist on two real Android phones.
2. Review the voice model licences.
3. Bring back unsynced entries after a phone is wiped.
4. Turn on signed entries in the app.
5. Try Tarazu with a real shopkeeper and measure forecasts against real sales.
6. Allow Bengali to save, after a native speaker has checked it.

## Team and contributors

| | |
|---|---|
| [**Piyush5525**](https://github.com/Piyush5525) | Project owner |
| [**tanishq7410-ctrl**](https://github.com/tanishq7410-ctrl) | Project partner |

Working on the code: [CONTRIBUTING.md](CONTRIBUTING.md). What existed before the hackathon: [original work disclosure](docs/disclosure.md).

## Licence and attribution

This repository has no licence file yet, so no reuse rights are granted by default.

- Product list: Open Food Facts, ODbL 1.0. [Source and notice](Tarazu_ML/System_C/C3_Product_Catalogue/extracted/LICENSE_AND_SOURCE.txt).
- Barcode reader: ZXing in WebAssembly. [Notice](frontend/public/barcode/LICENSE.txt).
- Speech engine and models: [notice](frontend/public/licenses/voice.txt) and [licence audit](docs/VOICE_MODEL_LICENCE_AUDIT.md).
- 3D showcase: three.js and two open fonts. [Notices](docs/showcase/THIRD_PARTY.txt).

More documents: [docs](docs/README.md)
