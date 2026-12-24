# MVP status

24 December 2026. **No feature has been checked on a physical phone.** "Phones" are Chrome windows at phone size with separate storage, on one Windows laptop.

| Service | Address | Cost |
|---|---|---|
| App | https://tarazu-app.tarazu-sync-relay.workers.dev | Free plan |
| Relay and backup | https://tarazu-sync-relay.tarazu-sync-relay.workers.dev/health | Free plan |
| 3D showcase | https://piyush5525.github.io/Tarazu-Hackathon/ | Free |

## Ready for what?

| Use | Answer | Why |
|---|---|---|
| Hackathon demo | **Ready**, after one rehearsal on the two real phones | Every step of the [demo](FINAL_DEMO_GUIDE.md) passes in Chrome |
| Pilot with a few shops | **Not yet** | Needs the [phone checklist](PHYSICAL_DEVICE_CHECKLIST.md), a native speaker's look at Hindi and Bengali, and someone the shopkeeper can call |
| Selling it | **Not yet** | Also needs an outside security review, a paid plan, terms and privacy text, monitoring, and an own domain |

## Features

- **DEPLOYED:** checked on the public address, through the real screens.
- **LOCAL:** checked on this laptop.
- **SIMULATED:** a part of the real world was imitated.
- **UNVERIFIED:** written, never run for real.
- **BLOCKED:** needs a phone, a person or a payment decision.

| Feature | Status |
|---|---|
| Open, start a shop without a computer, work offline, reopen offline | DEPLOYED |
| Update to a new version with the shop's entries kept | DEPLOYED |
| Pair a helper on another network (scanned text or typed code), remove, allow again | DEPLOYED |
| Sales, payments and stock from two phones never online together | DEPLOYED |
| Encrypted backup, recovery code, moving to a new phone, old phone shut out | DEPLOYED |
| Sending while the app is closed | SIMULATED: Chrome's wake-up was triggered by the test |
| Install from Chrome's menu on Android | BLOCKED: needs a phone |
| Cash, UPI, udhaar, returns, cancelling, expiry, reports, profit | LOCAL |
| Two different counts or prices, decided by the owner | LOCAL |
| Shop computer mode, direct link between phones on one Wi-Fi | LOCAL |
| Tara by typing, English, Hindi, Hinglish; Bengali questions | LOCAL |
| Barcode from an image or typed number, offline product list | LOCAL |
| Barcode with a phone's camera | SIMULATED: Chrome's pretend camera |
| Hindi and Bengali speech | LOCAL, experimental, not in the public app. BLOCKED by the [licence review](VOICE_MODEL_LICENCE_AUDIT.md) |
| 20,000 entries on a slow phone | SIMULATED: processor slowed 4 times |
| 100 to 10,000 shops on the relay | SIMULATED on this laptop, never on the public relay |
| Publishing by itself after a push | UNVERIFIED: waits for two GitHub secrets |
| Bluetooth and Wi-Fi Direct | UNVERIFIED: never compiled |
| Bank check for UPI, Bengali saving by Tara, spoken English | NOT IMPLEMENTED, on purpose |

More detail on the shop features: [FEATURE_STATUS.md](FEATURE_STATUS.md). Test runs: [FINAL_REGRESSION_RESULTS.md](FINAL_REGRESSION_RESULTS.md).

## Mistakes found and corrected in this round

| Mistake | Effect | Correction |
|---|---|---|
| The report used only the item's own buying cost | Profit in the report could differ from the home page and Tara | One shared rule |
| A UPI payment marked "not received" after a partial return | The returned part still counted as received | The answer covers the whole payment |
| Advice re-read the whole book for each customer, and would crash near 100,000 bills | Slow report in a big shop | One pass |
| Long lists drew every row | 20 seconds and more in a big shop on a slow processor | 60 rows at a time |
| Phone settings were not in the backup | Language and digits were lost after moving | Included |
| Nothing was sent after a helper closed the app offline | The owner waited until it was opened again | Chrome is asked to send it |
| The public app spoke of a "shop computer" | Confusing: there is none | Own wording |
| A build tool contained a vulnerable PostCSS | Only while building | Replaced |

## Limits to know

- **If the recovery code is lost, the backup cannot be opened by anybody.**
- After a move, the last entries since the newest backup come back from the helpers' phones and, if it still works, the old phone. Buying costs and supplier payments exist only on the owner's phone.
- 10 MB of backup for each shop, about nine months at 200 sales a day. 40 shops with backup, about 23 ordinary shops a day on the free plan ([figures](SCALABILITY_AND_COST_REPORT.md)).
- A stranger can use up the free allowance of the public relay. Sync then waits until 05:30 the next day; no entry is lost.
- On computers, some small buttons are 30 to 36 px tall. They are for a mouse.
- iPhones cannot send while the app is closed. They were not tested.

## Security checks

| Check | Result |
|---|---|
| Unsigned, forged, changed, old and repeated requests | Refused, in tests on this laptop |
| Helper acting as owner, helper claiming a shop, removed phone returning | Refused |
| Known weaknesses in packages (`npm audit`, app and relay) | 0 |
| Secrets in the new commits and in the published files | None found |
| Published files | Only app files. No voice models, notebooks, databases or keys |
| Outside review | **Not done.** This is not a certificate of security |

Design and open points: [REMOTE_SYNC_SECURITY.md](REMOTE_SYNC_SECURITY.md).

## Only a person can do these

1. Run the [phone checklist, part E](PHYSICAL_DEVICE_CHECKLIST.md) on two Android phones.
2. Have a native speaker read the Hindi and Bengali.
3. Decide on the voice model licences.
4. To publish by itself: save the two GitHub secrets ([steps](PUBLIC_DEPLOYMENT_GUIDE.md)).
5. Decide about a paid plan and a domain before real shops use it.
