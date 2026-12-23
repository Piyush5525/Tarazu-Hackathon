# Final integration report (2026-12-23)

This report covers how the redesigned app on `main` was joined with the work on `system-ac/stabilization` (Systems A, B, C, speech front end, refund rule). It also covers what was checked and what is still open. Everything below was run on one Windows laptop in desktop Chrome at phone width. **No physical Android phone was used.**

## 1. Where things are

| | |
|---|---|
| Starting point | `main` at `d7d7022` (teammate's redesigned frontend, Phase 1/1.5 backend). This is the visual source of truth. |
| Brought in from | `system-ac/stabilization` at `e35045a`, file by file (no branch merge). That branch is unchanged. |
| Backend and systems commit | `c522eb2` Integrate Systems A/B/C, speech front end and the refund rule into main's backend |
| Frontend commit | `d199568` Connect the redesigned frontend to the ledger-backed Tara, payment modes and Systems A/C |
| Follow-up | `7717d28` Report and Tara: do not show undated items as expiring, or "nothing to order" in a new shop |
| Docs | `9201102` (this report, demo guide, README) |
| Teammate's commit merged in | `d03a2d4` (layout tidy, images moved to `public/images`, root docs moved into `docs/`), merged in `de39628`; all checks below were run again on the merged tree |
| Backup taken first | `E:\Project 2\Tarazu-Backups\20261223-150221\` (`all-refs.bundle` with every branch, `worktree.tar`, `HASHES.txt`) |

## 2. What changed

**Backend and shared code (`c522eb2`)**
- System C (`shared/core/shop`): GS1/GTIN barcodes, the public product list, batches and FEFO, owner rules (`POLICY_SET`), UPI reconciliation (`PAY_RECONCILE`), customer aliases, payment modes and Tara's command layer.
- System B: Tara's gateway and assistant (`shared/ai/tara/b2`) and the independent safety check. The failed ML intent classifiers were **not** integrated.
- System A (`Tarazu_ML/System_A`): A1 to A4 and the live worker. The worker gained an `insights` message, so the Report page and Tara read the same reorder and expiry rows.
- Ledger: the stabilization event kinds were added to main's schema, permission map and per-role views. A helper whose view hides customers, balances or inventory also does not receive the new alias, reconciliation or batch events.
- Refund rule: by default a helper cannot give cash back by cancelling a paid sale. The rule is checked on the shop computer (`backend/src/store.ts`) and on the owner's phone acting as server (`shared/core/ledger/hub.ts`). The owner can allow it, up to a limit.
- Barcodes: a scan finds items linked either way (`BARCODE_SET` from the redesign, `BARCODE_LINKED` from System C). If two phones link one code to different items, nothing opens until the owner decides.

**Frontend (`d199568`)**: logic only. The layout, colours and motion are the redesign's.
- **Tara panel**: every sentence goes through the assistant on the phone. Tara shows a preview built by the ledger, asks one question if something is missing, and saves only after Yes on that preview. A new sentence voids an old preview. It makes no network or model call.
- **Sale sheet**: Cash / UPI / Udhaar. UPI asks "Did the money arrive in your UPI app?". "No" blocks saving as paid. "Yes" is stored as `{method: "upi", source: "shopkeeper_attested"}` with a "the bank has not confirmed it" note. **Payment sheet**: Cash or UPI.
- **History**: a helper is told before saving that cancelling a paid sale needs the owner.
- **Report**: money today by mode, what to order (A1+A2) and what is close to its date (A3), from the System A worker. These have loading and "not available" states and are labelled as estimates.
- **Scan**: an unknown code may get a name suggestion from the product list on the phone. The person checks it and sets the price.
- **Phones page**: voice status, and the product list's ODbL attribution.

## 3. Feature status

Legend:
- **V** = implemented and verified by an automated check run today;
- **I** = implemented, not independently verified in a browser;
- **E** = experimental;
- **H** = needs hardware;
- **X** = needs an external asset;
- **N** = not implemented.

| Feature | Status | Evidence / note |
|---|---|---|
| Offline sale, stock in, credit, payment; sync on reconnect; same book on both phones | V | `e2e/judge.mjs` (two browsers, offline, server restart), `e2e/journey.mjs` (Hindi) |
| Conflicts kept side by side, only the owner resolves | V | judge, `tests/hub.test.ts`, property tests |
| No-computer mode (owner phone as server), zero server calls | V | `e2e/peer.mjs` |
| Helper never receives cost; view permissions | V | `tests/phase15-security.test.ts`, `tests/shop/*` |
| Cash sale through the sheet | V | `e2e/scan.mjs`, `e2e/journey.mjs`, `e2e/insights.mjs` |
| Udhaar sale (needs a customer) | V | judge, journey, schema tests in `tests/main-integration.test.ts` |
| UPI sale and UPI repayment through the sheets | I | Same code path as cash. Checked by hand in the browser (UPI question, read-back), plus schema tests; no e2e script yet |
| Repayment never creates a sale or moves stock | V | `tests/b13/assistant.test.ts`, ledger tests |
| Helper cash refund blocked unless the owner allows it (server and hub) | V | `tests/hub.test.ts`, `tests/shop/refund-policy.test.ts` |
| History warns a helper before a blocked cancel | I | Uses the same rule as the server (`refundBlockedLocally`) |
| Partial returns with refund amounts (`sale.return`) | I | Through the command layer and Tara; History still offers whole-entry cancel only |
| Tara: preview → Yes / No, clarification, stale-preview void, refusals, reads | V | `e2e/tara.mjs`, `tests/b13`, `tests/b2` |
| Tara in Bengali: reads only, writes refused | V | `tests/b13/b13-dev.test.ts` |
| Barcode scan (typed code) → link → sale, offline | V | `e2e/scan.mjs` |
| Camera barcode scanning on a phone | H | The decoder works offline (`e2e/offline-assets.mjs`); camera use on a phone is untested |
| Product-list suggestion, confirmation, ODbL credit | V | `e2e/scan.mjs` (Kurkure suggested; an unknown code gets none) |
| Decoder and product list offline after a restart | V | `e2e/offline-assets.mjs` (22,008 rows, licence intact) |
| System A reorder and expiry in the worker | V | `tests/main-integration.test.ts` (worker `insights`), `npm run test:system-a` (247) |
| System A section on the Report page | I | Renders in the `insights.mjs` run; its rows are not asserted there |
| A1 parity with the training notebooks | V | V1 1,176 / 1,176, V2 720 / 720 |
| Batches, dates and FEFO entry from a screen | N | Done in the backend and Tara commands; no manual screen in the redesign |
| UPI reconciliation screen for the owner | N | `PAY_RECONCILE` exists in the backend only |
| Profit (owner only, unknown cost excluded) | I | Through Tara (`GET_PROFIT`); no Report card |
| Offline speech-to-text | X | No approved model is installed or bundled. Tara says voice is unavailable and never downloads a model by itself |
| Browser voice typing | E | Off by default (it may use the browser maker's cloud). When turned on, it only fills the box; nothing is sent by itself |
| Nearby (Bluetooth / Wi-Fi Direct) sync | H | Simulated in tests only |
| HTTPS certificate on a phone, install on Android | H | `npm run test:https` checks the server side only |
| Local Ollama parse route (`/api/tara`) | E | Optional developer API; the app does not call it |
| Photo of a paper list (OCR) | N | Removed: the redesign has no screen for it |

## 4. Test results (2026-12-23)

| Check | Result |
|---|---|
| `npm run typecheck` | pass |
| `npm run build` | pass. First load: `/counter` 271 kB, `/insights` 216 kB. Tara's assistant (63 kB gzip) and the System A worker (131 kB gzip) load only when first used |
| `npm test` (Vitest) | **1,195 passed, 14 skipped, 0 failed** (76 files: 68 run, 8 skipped). Baseline before integration: 1,066 / 14 |
| `npm run test:e2e` (judge, journey, install, scan, insights, import) | 6 / 6 pass |
| `test:e2e:tara`, `test:peer`, `test:harness`, `test:offline-assets` | all pass |
| `npm run test:api` | 33 / 33 checks |
| `npm run test:https` | pass |
| A1 parity (`check.mjs` in V1 and V2) | V1 1,176, V2 720, all pass |
| `npm run test:system-a` | 247 passed |
| `npm run audit:ui` (390 px, en/hi/bn) | no overflow, clipped text or small targets. 60 "untranslated" flags, all of them shop, item, people and phone names, a masked email, and the name "Tara" |

**Test changes, so nobody is surprised:**
- The e2e scripts used the old login screen ("Start my shop", short passwords). They now use the redesign's ("Create account", 15+ characters), through shared helpers in `e2e/lib.mjs`.
- `e2e/tara.mjs` tested the removed model toggle and now tests the on-phone assistant.
- `e2e/scan.mjs` tested photo OCR, which the redesign removed, and now tests barcode scanning.
- In `phase15-security`, a check that looked for digits as substrings matched unrelated ids by chance; it now matches whole values and has positive controls.
- No assertion was weakened.

## 5. Removed

- **Photo-OCR scanner:**
  - `shared/ai/scan/ocr.ts`, `frontend/scripts/prep-ocr.mjs`, `e2e/scan-calibrate.mjs`;
  - the service worker's `/ocr/` route;
  - `tesseract.js` and `@tesseract.js-data/{eng,hin,ben}`;
  - the generated, git-ignored `frontend/public/ocr`.

  Nothing in the redesigned UI used them. `shared/ai/scan/parse.ts` stays: it is a small text parser with its own tests.
- **The duplicate barcode decoder copy** in `frontend/public/vendor`: it was generated and ignored, and the app uses `public/barcode`.
- **`zxing-wasm`** moved to devDependencies (only the tests import it).

The `ml/` folder (Tara model evaluation and the suspended handwriting scaffolding) stays, because docs and scripts refer to it.

## 6. Open items and blockers

1. **Physical phones:**
   - two Android phones on a hotspot: install, camera scan, offline, reconnect;
   - the HTTPS certificate flow.

   Checklist: `docs/two-phone-checklist.md`.
2. **Voice:** choose and licence an offline speech model, install it, and run `npm run eval:asr` on real recordings before enabling voice.
3. **Screens still missing:**
   - batch and expiry entry;
   - partial returns;
   - UPI reconciliation for the owner;
   - a profit card.

   The backend and Tara support each of these.
4. **Bengali:** writes are refused until reviewed, and no native speaker has checked the strings.
5. **Forecasts:** trained on practice data; real-shop accuracy is unknown.
6. **An e2e script for UPI** sales and repayments.

## 7. Commands

```
npm install
npm run build            # also copies the product list and writes the service worker
npm run serve            # or start-shop.cmd on the shop computer
npm test                 # after npm run build (HTTP suites use the build)
npm run test:e2e && npm run test:e2e:tara && npm run test:peer && npm run test:offline-assets && npm run test:api
npm run audit:ui
cd Tarazu_ML/System_A/A1_Demand_Forecasting/V1/extracted && node check.mjs   # and V2
```
