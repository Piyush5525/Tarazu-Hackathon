# Internet sync: test results

Recorded on 24 December 2026 on one Windows 11 laptop with Node 24 and Chrome. All shops, people and amounts were made up.

**No real phone has been tested.** "Phones" here are separate Chrome profiles at phone size, or the phone code running on a test database.

## The worst case

Start: 100 Maggi at ₹20, Raju owes ₹1,000. Both phones offline. The owner sells 10 for cash, adds 50 and takes ₹300. The helper sells 20 for cash and 5 on credit. Both apps are closed and opened offline. The helper comes online alone, then the owner alone, then the helper.

| Figure | Expected | Owner | Helper |
|---|---:|---:|---:|
| Stock | 115 | 115 | 115 |
| Raju owes | ₹800 | ₹800 | ₹800 |
| Cash received | ₹900 (₹600 sales + ₹300 old dues) | ₹900 | |
| Total sales | ₹700 | ₹700 | |
| After ten more syncs | No change | No change | No change |

The expected figures come from separate adding-up code in the tests ([`ledger.ts`](../tests/remote/ledger.ts)), not from the app's ledger.

## Where each thing was shown

| | On this laptop | On the deployed relay | On real phones |
|---|---|---|---|
| Worst case, through the real screens | Passed | Passed | Not tested |
| Scanned code text and typed code | Passed | Passed | Not tested |
| Removing a phone, allowing it again | Passed | Passed | Not tested |
| Relay unreachable: selling goes on, then catches up | Passed | Passed | Not tested |
| Nothing readable sent | Passed | Passed | |
| Lost, repeated, swapped and changed letters; crashes half-way | Passed | Not run | |
| Random work, 6 runs with the owner and 3 helpers | Passed | Not run | |
| Camera scan, battery, phone asleep, mobile data | | | Not tested |

In the browser runs WebRTC was removed from Chrome and every call to the shop server was blocked, so the entries could only arrive through the relay. A lost connection was simulated by Chrome's offline switch.

## Automated checks

| Check | Result |
|---|---|
| All unit and backend tests | 1,440 passed, 21 skipped, none failed |
| Of these, new for internet sync | 62 |
| Type check and production build | Passed |
| Smoke test on the deployed relay | Passed twice, the second time on the version now running |
| Internet sync in Chrome (`e2e/remote.mjs`) | Passed on this laptop and on the deployed relay |
| The 24 browser and API scripts that existed before | All passed. After the last small fix (see below) only the direct phone link was run again |

The 21 skipped tests need files that are not in Git. They were skipped before this work too.

## Security checks that passed

- Unsigned, wrongly signed, changed and old requests are refused.
- A stranger, a helper and a removed phone cannot do the owner's work.
- A changed entry, an entry signed by another helper and a reused letter id never reach the book.
- Two shops on one relay cannot see each other.
- A relay that points a typed code at another shop is caught.
- Buying prices never enter a helper's letters.
- The deployed database was looked at directly: only ids, public keys, times, signatures and letters emptied after collection.

## Speed on the deployed relay

| | Measured |
|---|---|
| One request, middle value by kind | 0.7 to 0.95 s. Closing a shop, measured once: 3.9 s |
| One sale accepted, both phones pressing sync | 7.8 s, measured once |
| One sale reaching the other phone by itself, both apps open | 38 s, measured once (32 to 36 s on this laptop's own relay) |

Calls from this laptop in India entered Cloudflare in Marseille, and the database is in Seoul. Another network may be faster or slower. On this laptop alone, one sale was accepted in 0.3 s.

## Failures met on the way

| What failed | Cause | What was done |
|---|---|---|
| Six unit tests, when two halves and the type check ran together | Four ran out of time and one speed limit was missed on the overloaded laptop. One showed wrong totals: the test before it had run out of time and kept adding sales to the next test's shop. The figures matched this exactly | The new tests got a longer time limit. All six pass alone, and the full run passes |
| Browser test, buttons under 48 px | It measured cards while they were drawn slightly smaller during scrolling | It now measures the real size, 48 px |
| Browser test, used invitation | On the deployed relay the owner looked before the request had arrived | The test now looks again, as the app does |
| Browser test on the deployed relay, typed code | One request failed on the real network. The app said so, but this was the only step of joining that did not try again by itself | The app now tries three times. The test then passed |

No existing test was removed or made easier.

## Run it

```powershell
npm ci --prefix cloud/relay
npm run build
npm test
npm run test:e2e:remote
```

For another relay, set `RELAY_URL` first. Steps for two real phones: [Cloudflare setup](CLOUDFLARE_SETUP.md#test-on-two-real-android-phones).
