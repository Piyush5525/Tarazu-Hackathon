# Tarazu — the shop book that works without internet

Hack the Heights 2026 · Problem Statement 3: *The App That Works Without Internet*

An owner and a helper run one kirana shop from two cheap Android phones. Both can **sell, add stock, give udhaar, take payments and correct entries with no internet**. When they reconnect, both phones show the same reconciled book. Nothing is counted twice, and when two people disagree about the same number, the owner sees both sides and decides.

## What it does
- **Counter:** four big actions: Sale, Stock in, Gave credit, Payment received. Every save is read back first ("Is this right?") and listed in History.
- **Works offline:** installable PWA, data in IndexedDB on the phone. Phones sync through the shop laptop over the local network (no cloud).
- **Reconciles safely:** immutable events, vector-clock causality, movements merge exactly once, competing counts are kept side by side, duplicate payments and oversold items are flagged (never silently fixed).
- **Tara Local:** type or speak "Ramesh bhaiya ke khaate mein teen packet Maggi likh dena". A small local model (Ollama `qwen3:1.7b`) or on-phone rules understand it, you check a preview, and only then is it saved. The app works fully with the model off.
- **Scan a paper page:** photograph a written or printed list ("Maggi 3 / Sugar 2 kg"), the phone reads it **offline** (Tesseract in WebAssembly, English, Hindi and Bengali), matches the items to your stock, and shows every line for you to fix before anything is saved. The photo never leaves the phone.
- **Report page:** today's and this week's sales, what is selling well, what is not selling, what may run out soon (with how much to order) and who owes you the most. Plain arithmetic on your own entries, labelled as estimates.
- **Login with email or mobile + password (no codes):** the owner makes an account when starting the shop; the owner then adds each helper under Phones & backup → Add a helper (name, email or mobile, password). On a new phone, log in with it. Passwords are stored only as salted scrypt hashes on the shop computer; 8 wrong tries lock that account for 5 minutes. A helper who forgot the password gets a new one from the owner. (The no-computer mode still pairs phones with its one-time connect code.)
- **Look and feel:** the same ivory, gold and ink colours with frosted-glass cards, small three.js scenes on each screen (still frame on weak phones and with reduced motion, loaded only when shown, cached for offline), and Framer Motion transitions and scroll reveals.
- **"While you were away":** each phone is told what the other person added and who they are.
- **Hindi, English, Bengali** (Bengali is complete on the counter; see limitations).

## Quick start (Windows shop computer)
```powershell
npm install
start-shop.cmd          # builds, makes certificates, starts the server, prints the address for the phones
```
On each phone (same hotspot/Wi-Fi): open the `https://…` address, install the certificate from `/ca.crt` once, then **More → Phones & backup → Install app**. Full steps: [docs/setup-windows.md](docs/setup-windows.md).

The first time on a phone, **Scan page → Get scanner** downloads the reader (about 7 MB) from the shop computer; after that scanning needs no internet.

Optional local model: `backend/scripts/setup-ollama.ps1`, then `ollama pull qwen3:1.7b` (~1.4 GB, kept out of Git).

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

## Docs
[Architecture](docs/ps3-architecture.md) · [Audit of the starting repo](docs/ps3-audit.md) · [Progress and gaps](docs/ps3-progress.md) · [Model card](docs/model-card.md) · [Original work disclosure](docs/disclosure.md) · [Problem statement](docs/ps3-problem-statement.md)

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
