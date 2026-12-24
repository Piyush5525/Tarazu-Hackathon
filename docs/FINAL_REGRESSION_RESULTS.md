# Final regression results

Run on 24 and 25 December 2026 on one Windows 11 laptop (Ryzen 7 7435HS, Node 24, Chrome 159) after a clean install from the lock file. All shops were made up. **No real phone was used.**

## In three passes

1. **First look:** the unit suite, money audits, load and big-shop measurements. They showed the mistakes listed in [FINAL_MVP_STATUS.md](FINAL_MVP_STATUS.md).
2. **After the corrections:** the parts that changed, again.
3. **The final code:** everything below.

## Results on the final code

| Check | Result |
|---|---|
| Clean install, type check, shop build, public build | Passed |
| Unit, money, backend, sync, backup and forecast tests | **1,512 passed, 21 skipped, 0 failed** |
| Real voice models in the browser's speech engine (some of the 21) | 15 passed |
| Browser and API scripts, 29 runs | All passed, three of them on a second run (see below) |
| Forecasts against the training notebooks | 1,176 of 1,176 and 720 of 720 |
| Every screen in Hindi, English and Bengali at 390 px | No sideways overflow, no small targets, no cut text. The 138 notes are names, such as the shop's, that stay as typed |
| The same at ten widths, 320 to 1920 px | Run before the last text changes: no overflow, no errors. From 1024 px, some mouse buttons are 30 to 36 px |
| 199 hard barcode scans, made on this computer | 90 right, 0 wrong, 11 asked the person to compare, 98 not read |
| Known weaknesses in packages, app and relay | 0 |
| Public build served on this laptop: closed app, recovery, both sync halves | Passed |

| Script | Shows |
|---|---|
| `judge`, `harness`, `peer`, `finance-sync` (67 checks) | Two phones offline, restarts, conflicts, no doubles, shop server down, direct link |
| `workflows` (51), `refund-ways` (22), `customer-edit` (57) | Batches, returns, refunds, UPI answers, profit, customers |
| `remote` (38), `recovery` (18), `closed-app` (7) | Far-apart sync, lost phone, sending while closed |
| `scan`, `scan-camera`, `offline-assets` | Barcodes, a pretend camera, offline product list |
| `tara`, `tara-demo`, `voice`, `voice-coldstart` (80), `voice-perf` | Typed Tara and offline speech |
| `install`, `update-recovery`, `journey`, `import`, `insights`, `desktop-keys`, `large-shop`, `audit` | App files, update, screens, speed |
| `api-contract` (33), `https-check` | Shop computer |

## What needed a second run

| Script | Why | What was done |
|---|---|---|
| `remote`, both halves | Its own test relay had no backup database, so "Switch off" was refused at the very end. The deployed relay has both | The script now creates both. No check was changed |
| `voice-perf` | Stopped by a 7-minute limit that I had set on the runner | Run again without the limit |

After the full run, one sentence on the Phones & backup page was corrected. The unit suite, `install`, `peer`, `audit`, half of `remote`, and the public build's scripts were run again after it.

## Money

- 60 random shops were compared with a separate book that does not use the app's ledger: stock, dues, cash, UPI, sales, cost and profit agree.
- Two new tests cover the two money mistakes that were found.
- Worst case with two phones never online together: stock 115, Raju owes ₹800, ₹900 received, ₹700 sales. Ten more syncs change nothing.

## Skipped, and why

| Skipped | Reason |
|---|---|
| Real voice tests in the ordinary run | Need models that are not in Git. The browser-engine ones were run separately, see above |
| Voice tests that need a Python runtime, and one strict comparison | Not run in this round. Earlier result: 6 of 8 sentences, still open |
| `db:check` | Needs a real shop database, and there is none here. The unit tests cover the same upgrade steps |
| Load on the public relay | Not allowed: it would use up its free allowance. [Done on this laptop](SCALABILITY_AND_COST_REPORT.md) |
| Everything on real phones | [Checklist](PHYSICAL_DEVICE_CHECKLIST.md) |

## On the public address

Filled in after publishing.

## Run it yourself

```powershell
npm ci; npm ci --prefix cloud/relay; npm run build
npm test
npm run test:e2e
npm run test:e2e:remote
npm run test:e2e:recovery
npm run test:e2e:closed-app
npm run test:e2e:large
```
