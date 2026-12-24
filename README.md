<div align="center">

<a href="https://piyush5525.github.io/Tarazu-Hackathon/"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/banner-still.webp"><img src="docs/showcase/assets/animations/banner.webp" width="1000" alt="Tarazu, the shop book that works without internet. The T is a golden weighing balance with a phone in each pan. It tips when one phone records a sale and levels when both hold the same entries."></picture></a>

<a href="https://piyush5525.github.io/Tarazu-Hackathon/"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/btn-3d-still.webp"><img src="docs/showcase/assets/animations/btn-3d.webp" width="200" alt="See it in 3D"></picture></a> <a href="#getting-started"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/btn-start-still.webp"><img src="docs/showcase/assets/animations/btn-start.webp" width="200" alt="Get started"></picture></a> <a href="docs/architecture/SYSTEM_ARCHITECTURE.md"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/btn-map-still.webp"><img src="docs/showcase/assets/animations/btn-map.webp" width="200" alt="Architecture"></picture></a> <a href="docs/FINAL_DEMO_GUIDE.md"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/btn-demo-still.webp"><img src="docs/showcase/assets/animations/btn-demo.webp" width="200" alt="Demo guide"></picture></a>

<h3>One kirana shop. Two phones. One true book.</h3>

The owner and the helper both sell, add stock, give udhaar and take payments with no internet.<br>
When their phones can connect again, on the shop's Wi-Fi or over the internet, both show the same figures.

**[Open the app](https://tarazu-app.tarazu-sync-relay.workers.dev)** in Chrome, choose **Install app**, and start a shop. No computer or account needed. Please use a made-up shop: it is a prototype.

<sub>Built for Hack the Heights 2026, problem statement 3: The App That Works Without Internet</sub>

</div>

<a href="docs/previews/README.md"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/lineup-still.webp"><img src="docs/showcase/assets/animations/lineup.webp" width="1000" alt="Five phones and two computers showing real Tarazu screens: stock, udhaar, counter, report, Tara, the owner's overview and the computer counter."></picture></a>

<div align="center"><sub>Real screens of the app with a made-up shop, in frames drawn in code</sub></div>

<details>
<summary>Look closer at the screens</summary>

| Counter | Udhaar | Stock | Report |
|:---:|:---:|:---:|:---:|
| <img src="docs/previews/android/03-counter.jpg" width="200" alt="Counter with today's sales and four big buttons"> | <img src="docs/previews/android/11-udhaar.jpg" width="200" alt="Customers and what each one owes"> | <img src="docs/previews/android/07-stock.jpg" width="200" alt="Items and how many are left"> | <img src="docs/previews/android/12-report.jpg" width="200" alt="Sales by cash, UPI and udhaar"> |
| Today's sales and four actions | Who owes how much | What is left on the shelf | How the shop is doing |

| Windows | Mac |
|:---:|:---:|
| <img src="docs/previews/web/03-counter.jpg" width="430" alt="Tarazu on a Windows computer"> | <img src="docs/previews/mac/03-counter.jpg" width="430" alt="Tarazu on a Mac"> |

| Payment | Read-back | Batches | Tara |
|:---:|:---:|:---:|:---:|
| <img src="docs/previews/android/05-sale-payment.jpg" width="200" alt="Choose cash, UPI or udhaar"> | <img src="docs/previews/android/06-sale-check.jpg" width="200" alt="The sale is read back before saving"> | <img src="docs/previews/android/08-batches-next-30-days.jpg" width="200" alt="Batches close to their date"> | <img src="docs/previews/android/22-tara.jpg" width="200" alt="The Tara assistant"> |

| Returns | Review | Owner | History |
|:---:|:---:|:---:|:---:|
| <img src="docs/previews/android/20-return-items.jpg" width="200" alt="Returning part of a bill"> | <img src="docs/previews/android/21-review.jpg" width="200" alt="Entries that need the owner to decide"> | <img src="docs/previews/android/15-owner.jpg" width="200" alt="Sales, cost and profit for the owner"> | <img src="docs/previews/android/19-history.jpg" width="200" alt="Every entry and who wrote it"> |

All screens and recordings for web, Mac, iPhone and Android sizes: [docs/previews](docs/previews/README.md).

</details>

## What it does

<table>
<tr>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-yes-still.webp"><img src="docs/showcase/assets/animations/icon-yes.webp" width="110" alt=""></picture><br><b>Billing</b><br>Cash, UPI and udhaar. Every sale is read back before it is saved.</td>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-stock-still.webp"><img src="docs/showcase/assets/animations/icon-stock.webp" width="110" alt=""></picture><br><b>Stock</b><br>Counts, batches and expiry dates. The nearest safe date is suggested first.</td>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-people-still.webp"><img src="docs/showcase/assets/animations/icon-people.webp" width="110" alt=""></picture><br><b>Customers</b><br>Who owes how much, repayments and full history.</td>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-tara-still.webp"><img src="docs/showcase/assets/animations/icon-tara.webp" width="110" alt=""></picture><br><b>Tara</b><br>Type a sentence, check the preview, press Yes.</td>
</tr>
<tr>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-barcode-still.webp"><img src="docs/showcase/assets/animations/icon-barcode.webp" width="110" alt=""></picture><br><b>Barcodes</b><br>Read on the phone. Names suggested from 22,008 Indian products.</td>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-reports-still.webp"><img src="docs/showcase/assets/animations/icon-reports.webp" width="110" alt=""></picture><br><b>Reports</b><br>Sales, what to order, what may expire, and profit for the owner.</td>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-shield-still.webp"><img src="docs/showcase/assets/animations/icon-shield.webp" width="110" alt=""></picture><br><b>Two people</b><br>A helper never receives cost prices. The owner can remove a phone.</td>
<td width="25%" align="center" valign="top"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-phone-still.webp"><img src="docs/showcase/assets/animations/icon-phone.webp" width="110" alt=""></picture><br><b>No computer needed</b><br>The owner's phone can hold the shop's book. A helper can be in another town.</td>
</tr>
</table>

Screens are in Hindi, English and Bengali, with a Listen button.

<details>
<summary>The problems it was designed for</summary>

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

</details>

## One sale, six steps

<a href="https://piyush5525.github.io/Tarazu-Hackathon/"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/workflow-still.webp"><img src="docs/showcase/assets/animations/workflow.webp" width="1000" alt="Six 3D stations on a path: tap, type or scan; shop rules check it; a person says Yes; one entry is saved; stock and dues update; phones sync later. A gold packet travels along them."></picture></a>

The gold packet is one entry. **Steps 1 to 5 need no network.** Every figure is worked out from the entries in whole paise. No model does arithmetic or saves anything.

<details>
<summary>The same steps as a flowchart</summary>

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

</details>

## No internet? Keep selling

<a href="https://piyush5525.github.io/Tarazu-Hackathon/"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/sync3d-still.webp"><img src="docs/showcase/assets/animations/sync3d.webp" width="1000" alt="Two 3D phones start with 100 packets. Offline, the owner sells 10 and the helper sells 20. When the shop computer is reachable again they exchange entries and both show 70."></picture></a>

- **The app opens offline** after the first visit, because its files are kept on the phone.
- **Entries are added, never edited.** A correction is a new entry.
- **The phone's clock is not trusted.** Vector clocks give the order, so the same entries always make the same book.
- **Nothing is counted twice,** even if a phone sends an entry again.
- **Two different counts are never averaged or hidden.** The owner sees both and decides.

The app syncs about every 15 seconds, and at once when a phone comes back online.

<details>
<summary>How the two phones exchange entries</summary>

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

Conflicts, recovery and known limits: [Offline sync](docs/architecture/OFFLINE_SYNC.md).

</details>

### Phones in different towns

The two phones never need to be online together, and no shop computer is needed. When the owner switches it on, entries travel as sealed letters through a small post box on the internet. It cannot read them, and only the owner's phone accepts them.

- An entry says "sent, waiting for the owner's phone" until that phone has really accepted it.
- If the post box is down, both phones keep selling and send later.
- If the app is closed, Chrome may send what is waiting. If it does not, it goes when the app is opened.

Tested with Chrome windows and made-up shops on a real Cloudflare relay, not yet on real phones. [How it works](docs/INTERNET_SYNC_ARCHITECTURE.md) · [Security](docs/REMOTE_SYNC_SECURITY.md) · [Results](docs/HYBRID_SYNC_TEST_RESULTS.md) · [Cost](docs/SCALABILITY_AND_COST_REPORT.md)

### If the owner's phone is lost

The owner can switch on a locked backup. The phone locks it before it leaves, with a code that is written on paper. On a new phone, the code brings back the stock, dues, history and helpers, and the old phone can no longer act as the owner's. **If the code is lost too, nobody can open the backup.** [How it works](docs/CLOUD_BACKUP_AND_RECOVERY.md)

## Six floors, one app

<div align="center">

<a href="https://piyush5525.github.io/Tarazu-Hackathon/"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/layers-still.webp"><img src="docs/showcase/assets/animations/layers.webp" width="820" alt="Six floating 3D floors: people, screens, shop rules, intelligence, storage on the phone, and sync. Gold dots carry entries down and green dots bring figures back up."></picture></a>

</div>

Gold dots are entries going down to be saved and synced. Green dots are figures coming back up. There is no cloud in this picture: the internet connection and the backup are optional.

<details>
<summary>The same parts as a diagram</summary>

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

</details>

**Guides:** [System architecture](docs/architecture/SYSTEM_ARCHITECTURE.md) · [Data flow](docs/architecture/DATA_FLOW.md) · [14 pages and 37 endpoints](docs/architecture/API_ROUTING.md) · [Forecasts, Tara, voice and barcodes](docs/architecture/ML_ARCHITECTURE.md) · [Offline sync](docs/architecture/OFFLINE_SYNC.md)

## Walk through it in 3D

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-computer-still.webp"><img src="docs/showcase/assets/animations/icon-computer.webp" width="110" alt="" align="right"></picture>

[Explore Tarazu in 3D](https://piyush5525.github.io/Tarazu-Hackathon/). Rotate the phones, explore each layer of the architecture, and replay eight transactions and seven sync scenarios.

To [run the showcase locally](docs/showcase/README.md), use Node.js from the repository root.

```
node docs/showcase/serve.mjs
```

Then open `http://localhost:4173`.

## Tara, the assistant

<a href="https://piyush5525.github.io/Tarazu-Hackathon/"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/tara3d-still.webp"><img src="docs/showcase/assets/animations/tara3d.webp" width="1000" alt="Tara reads: Ramesh ko 2 packet Maggi udhaar de do. Fixed rules find the customer, quantity, item and payment. The due goes from 1,000 to 1,020 rupees, and a person's Yes saves it once."></picture></a>

Tara understands typed English, Hindi and Hinglish with fixed rules on the phone. **It is not a language model.** If something is missing, it asks one question. It can only prepare an entry, and a person's Yes saves it.

| Language | Screens | Type to ask | Type to save | Speak, offline |
|---|---|---|---|---|
| English | Yes | Yes | Yes | No |
| Hindi | Yes | Yes | Yes | Experimental |
| Hinglish | Not a screen language | Yes | Yes | No |
| Bengali | Yes | Yes | No, switched off | Experimental, questions only |

Speech stays on the phone, and the words are shown first so they can be corrected. It is experimental: ordinary voice packs cannot be installed until a person has reviewed the [model licences](docs/VOICE_MODEL_LICENCE_AUDIT.md).

<details>
<summary>How Tara handles a sentence</summary>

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

</details>

## Forecasts on the phone

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-reports-still.webp"><img src="docs/showcase/assets/animations/icon-reports.webp" width="110" alt="" align="right"></picture>

- **Expected sales** for 7, 15 and 30 days, what to order, and what may expire.
- **A trained model is used only if it beat a simple average** on that item's own past.
- **With too little history,** it says so and gives no forecast.
- It runs in the background, so a sale never waits for it.

The phone matches the training notebooks on 1,176 of 1,176 and 720 of 720 comparisons. That shows the same answers, not how accurate a forecast is. The models were trained on practice data, so accuracy in a real shop is unknown.

## Barcodes and dates

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-barcode-still.webp"><img src="docs/showcase/assets/animations/icon-barcode.webp" width="110" alt="" align="right"></picture>

- The code is read on the phone and its check digit is tested.
- The shop's own items are searched first, then the product list.
- A person confirms the name and sets the price.
- The counter suggests the nearest safe date first, and never one that has passed.

Contains data from [Open Food Facts](https://openfoodfacts.org), available under the Open Database License (ODbL 1.0).

<details>
<summary>Every model and rule, and its status</summary>

| Part | What it is | Status |
|---|---|---|
| Demand forecast | Decision tree models exported from Colab, run in JavaScript | In use, labelled as estimates |
| Reorder, expiry and performance | Rules and statistics on the shop's own entries | In use |
| Tara | Rules, no trained model | In use |
| Hindi and Bengali speech | IndicConformer INT8 in the browser with ONNX Runtime Web | Experimental, needs a licence review |
| Trained intent classifiers | Research models that failed the safety tests | Not used |

Details: [ML architecture](docs/architecture/ML_ARCHITECTURE.md) and the [voice release report](docs/OFFLINE_VOICE_RELEASE_REPORT.md).

</details>

## Money is safe

<picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/icon-book-still.webp"><img src="docs/showcase/assets/animations/icon-book.webp" width="110" alt="" align="right"></picture>

- Whole paise and whole units, so there is nothing to round wrongly.
- Pressing Yes twice saves once.
- Yes is tied to the exact preview, so an old one cannot be saved.
- A cancelled sale stays in history next to its cancellation.
- UPI records the shopkeeper's word. Tarazu never contacts a bank.
- A helper can give money back only within a limit the owner sets.

## Tested

<a href="docs/FINAL_APPLICATION_AUDIT.md"><picture><source media="(prefers-reduced-motion: reduce)" srcset="docs/showcase/assets/animations/proof-still.webp"><img src="docs/showcase/assets/animations/proof.webp" width="1000" alt="1,378 unit and backend tests, 23 browser and API scripts and 33 API contract checks passed. In all 7 voice failures, typing still worked."></picture></a>

No test failed. 21 were skipped because they need files that are not in Git ([list](docs/FINAL_APPLICATION_AUDIT.md)). Recorded on 23 and 24 December 2026 on one Windows 11 laptop with Node 24 and Chrome 159. The phones were Chrome windows at phone size. One strict speech test, on raw audio, matches 6 of 8 sentences and stays failing on purpose.

The internet connection, the public app and the locked backup came after that picture. The newest full run is in [FINAL_REGRESSION_RESULTS.md](docs/FINAL_REGRESSION_RESULTS.md), and what is ready or open in [FINAL_MVP_STATUS.md](docs/FINAL_MVP_STATUS.md).

**Try the judge scenario.** Start with 100 Maggi at ₹10, and Ramesh owes ₹1,000. Offline, the owner sells 10 on credit, and the helper sells 20 for cash and collects ₹300. After reconnecting, both phones show 70 packets, ₹800 due, ₹300 in sales and ₹500 in cash. [Script](docs/judge-script.md).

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
| `npm run test:e2e:remote` | Two and three phones that meet only through the internet relay. Needs `npm ci --prefix cloud/relay` |
| `npm run test:e2e:recovery` | A lost phone brought back with the recovery code, through the real screens |
| `npm run test:e2e:closed-app` | Entries sent while the app is closed. Chrome's wake-up is simulated |
| `npm run test:e2e:large` | 20,000 entries on a processor slowed 4 times |
| `npm run bench:relay`, `npm run cost` | Relay load on this computer, and what it would cost |
| `npm run test:e2e:refund-ways` | A UPI sale refunded in cash and the reverse, on every screen that shows money |
| `npm run test:e2e:customer-edit` | Editing a customer on two phones |
| `npm run test:e2e:tara` | Preview, Yes, No, refusals, no network call |
| `npm run test:e2e:desktop-keys` | Keyboard use on a computer |
| `npm run test:peer` | Owner's phone as the server |
| `npm run test:offline-assets` | Barcode reader and product list after an offline restart |
| `npm run test:system-a` | Forecasts, reorder, expiry and performance |
| `npm run audit:ui` | Every screen in three languages: overflow, small targets, cut text |

</details>

## Getting started

**On a phone:** open the [public app](https://tarazu-app.tarazu-sync-relay.workers.dev) and install it. [Guide](docs/PUBLIC_DEPLOYMENT_GUIDE.md)

**On your own computer:**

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

## Under the hood

<details>
<summary>Technology</summary>

| Area | Used | For |
|---|---|---|
| Frontend | Next.js 15, React 19, TypeScript 5, Tailwind 4 | Screens for phones and computers |
| State and motion | Zustand, Framer Motion | Screen state and transitions |
| Offline storage | IndexedDB with Dexie, service worker | Entries and app files on the phone |
| Backend | Node.js 24, Next.js route handlers | HTTPS server on the shop's Wi-Fi |
| Database | SQLite, built into Node.js | The shop's shared copy |
| Sync | Push and pull over HTTPS, or WebRTC | Exchange entries between phones |
| Internet post box and backup | Cloudflare Worker and D1, optional | Sealed letters between far-apart phones, and locked backups |
| Security | scrypt passwords, hashed tokens, private certificate, zod checks | Login and safe input |
| Forecasting | Tree models in JavaScript, Web Worker | Estimates on the phone |
| Speech | ONNX Runtime Web 1.31.1, IndicConformer INT8 | Hindi and Bengali, experimental |
| Barcodes | The browser's own reader, or ZXing in WebAssembly | EAN, UPC, Code 128, Code 39, ITF |
| Testing | Vitest, fast-check, Playwright with real Chrome | Unit, property and browser tests |
| Deployment | Cloudflare static files, or one Windows laptop, or Docker with Caddy | Public app, or the shop computer |

</details>

<details>
<summary>Folders</summary>

```
frontend/       the app: pages, API routes, screens, service worker script
backend/        the shop computer: server, SQLite store, certificates, backups
shared/         TypeScript used by both sides
  core/ledger     entries, the book, conflicts, sync
  core/shop       billing commands, barcodes, batches, returns
  ai/tara         Tara's rules        ai/speech   offline speech
cloud/app/      builds and publishes the public app
cloud/relay/    the optional internet post box and backup (Cloudflare Worker)
Tarazu_ML/      System A code, and research for Systems A, B and C
tools/asr/      speech model evaluation. Models are not in Git
tests/  e2e/    unit tests, and browser tests in real Chrome
docs/           guides, reports, previews and the 3D showcase
```

</details>

## What is not done yet

- **No physical phone test.** Nothing has been run on a real Android phone, including the camera, voice and the certificate steps. [Checklist](docs/PHYSICAL_DEVICE_CHECKLIST.md).
- **Backup after a wipe, with a shop computer.** If a phone is wiped before it ever synced, restoring its backup after a new login does not bring those entries back. A shop whose book is on the owner's phone does not have this limit: use the recovery code.
- **Rights reach a phone when it syncs.** If the owner switches a right off while the helper is offline, that phone learns it at the next sync. Anything saved before then is refused by the shop computer.
- **Voice licences** have not been reviewed by a person, so voice is not ready for real shops.
- **Bengali** cannot save entries by typing or voice.
- **Entries are signed only over the internet connection.** With the shop computer, the server supports signatures but the app does not register a key.
- **The public app is a prototype on a free plan.** About 23 ordinary shops can use it at once, and 40 can keep a backup ([figures](docs/SCALABILITY_AND_COST_REPORT.md)). No outside expert has reviewed its security.
- **Sending while the app is closed** is up to Chrome. An entry goes at the latest when the app is opened with internet.
- **The internet connection and the backup** work for shops where the owner's phone is the main phone, not with a shop computer.
- **Bluetooth sync** is only simulated in tests.
- **Cash totals** cover customers only: sales, old dues and returns. Money paid to suppliers or spent is not taken out.
- **UPI** is the shopkeeper's word. There is no bank check, by design.
- **Wording** in Hindi and Bengali has not been checked by a native speaker.

**Next:**

1. Run the phone checklist on two real Android phones.
2. Review the voice model licences.
3. Have the security of the internet parts reviewed by an outside expert.
4. Turn on signed entries with the shop computer too.
5. Try Tarazu with a real shopkeeper and measure forecasts against real sales.
6. Allow Bengali to save, after a native speaker has checked it.

## Team

[**Piyush5525**](https://github.com/Piyush5525), project owner · [**tanishq7410-ctrl**](https://github.com/tanishq7410-ctrl), project partner

Working on the code: [CONTRIBUTING.md](CONTRIBUTING.md). What existed before the hackathon: [original work disclosure](docs/disclosure.md). More documents: [docs](docs/README.md).

## Licence and attribution

This repository has no licence file yet, so no reuse rights are granted by default.

- Product list: Open Food Facts, ODbL 1.0. [Source and notice](Tarazu_ML/System_C/C3_Product_Catalogue/extracted/LICENSE_AND_SOURCE.txt).
- Barcode reader: ZXing in WebAssembly. [Notice](frontend/public/barcode/LICENSE.txt).
- Speech engine and models: [notice](frontend/public/licenses/voice.txt) and [licence audit](docs/VOICE_MODEL_LICENCE_AUDIT.md).
- 3D showcase: three.js and two open fonts. [Notices](docs/showcase/THIRD_PARTY.txt).
