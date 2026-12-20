# Two-phone device testing guide

**Status of what this tests.** The sync engine, the signatures, the encrypted session, the permissions and the conflict rules are verified by automated tests on a PC (loopback TCP, real server, real browsers). **The Android radio module has never run**: it was written but not compiled (no Android SDK on the development PC) and has not touched hardware. The tests below are the first time it can be proven. Expect to fix build problems in steps 2-4. Report what you see; do not assume a pass.

You need: 2 Android phones (Android 8+ with Google Play services; ideally one of them an old 2 GB phone), a USB cable, a PC with Android Studio, the shop server reachable by both phones over HTTPS for the "online" tests (any option in `CLOUD_DEPLOYMENT.md`, or the PC on the same Wi-Fi with `npm run cert`).

## 1. Start the server with the test page on

```
npm run build
set TARAZU_HARNESS=1        (PowerShell: $env:TARAZU_HARNESS="1")
npm run serve                (prints https://<ip>:3443)
npm run harness:build        (once, builds native/harness/www/harness.js)
```
The test page is `https://<ip>:3443/harness/`. It is a bare technical page (not the shop app). **Leave `TARAZU_HARNESS` unset on a real deployment.**
Phones must trust the server certificate: open `https://<ip>:3443/ca.crt` on each phone and install it (Settings, Security, Install a certificate, CA certificate).

## 2. Build the Android shell (UNTESTED recipe)

1. Install Android Studio (includes the SDK). Enable USB debugging on both phones.
2. In an empty folder: `npm init -y && npm i @capacitor/core @capacitor/cli @capacitor/android`, then `npx cap init tarazu-harness app.tarazu.harness --web-dir www`.
3. Create `www/index.html` containing only `<p>loading</p>`, then in `capacitor.config.json` set `"server": { "url": "https://<ip>:3443/harness/", "cleartext": false }` so the shell loads the page from your server (the origin then matches your server, which the API requires).
4. `npx cap add android`. Copy the folder `native/android/tarazu-nearby` into `android/`, add `include(":tarazu-nearby")` to `android/settings.gradle` and `implementation(project(":tarazu-nearby"))` to `android/app/build.gradle`. Register the plugin in `MainActivity` (`registerPlugin(app.tarazu.nearby.TarazuNearbyPlugin::class.java)` before `super.onCreate`).
5. `npx cap sync android`, open in Android Studio (`npx cap open android`), Run on each phone. Fix compile errors; they are expected on the first try.
6. First launch: allow "Nearby devices" (Android 12+) / Location (Android 11 and below) when asked. Turn Bluetooth and Location ON.

If the plugin does not load, the page says "no native TarazuNearby plugin here". Online-only tests (1, 2, 3, 6, 7, 10, 11, 12, 13) can still be run from Chrome on the phones, no shell needed.

## 3. Pair

Phone A (owner): enter the server URL, **Pair as owner**, then **New invite code**. Phone B (helper): enter the same URL and the code, **Pair as helper**. Both: **Sync with server**, **What can I do?**. A: **Add Maggi + Ramesh**, **Sync with server**; B: **Sync with server**. Both book panels must read `events 2`.

## 4. The 13 tests

"Offline" = airplane mode with Bluetooth turned back on (keeps nearby working), or Wi-Fi and data off. "Compare" = both book panels show the same last line after `fingerprint`, and the same stock/due lines.

| # | Scenario | Steps | Pass means |
|---|---|---|---|
| 1 | Both online | A: Sell 1 Maggi, Sync. B: Sync. B: Sell 1, Sync. A: Sync | Compare: equal; stock 98; `events` 4 on both |
| 2 | Owner offline, helper online | A offline. B: Sell, Sync with server. A: Sell. Then A online, Sync | A shows B's sale and B shows A's; equal; no entry lost |
| 3 | Helper offline, owner online | mirror of 2 | equal |
| 4 | Both offline, nearby | both offline. A: Sell, Payment. B: Sell. both: **Sync with nearby phone** | log shows `nearby result: complete=true`; Compare equal **without any server contact** (check server logs: no requests during this step) |
| 5 | Both offline, apart | both offline, far apart. A: Sell. B: Sell. Wait 2 min. bring together: Sync with nearby | same as 4; nothing was lost while apart |
| 6 | Internet back on one phone | after 4, only B online: B: Sync with server, then **Upload other phone's entries (relay)** if B holds A's entries; check server-side `GET /api/v1/activity` shows `relay_push` | server now has A's entries signed by A; A online later: Sync, equal, **no duplicate** (stock does not drop twice) |
| 7 | Internet back on both | both online, Sync | equal; `events` same as before plus nothing extra |
| 8 | Bluetooth off mid-sync | make 150 entries on A (press Sell repeatedly), start nearby sync, turn Bluetooth off after about 1 s, turn it on, run nearby sync again | first run ends `complete=false`; second resumes and ends `complete=true`; B has all 150, none twice (stock check) |
| 9 | App restart while offline | A offline: Sell x3, force-stop the app, reopen | the 3 sales are still there (stored on the phone); Sync later uploads them once |
| 10 | Conflicting stock | both offline (or before syncing): A **Count Maggi = 60**, B **Count Maggi = 40**; sync both | both show `(DISPUTED)` on stock and `open conflicts` 1+; both counts remain recorded; neither silently wins |
| 11 | Conflicting customer balance | A **Ramesh owes 1000**, B **Ramesh owes 500**, sync | both show `(DISPUTED)` on due |
| 12 | Duplicate delivery | do 4 (nearby), then sync with server on both, then nearby again, then server again | `events` never grows beyond the real count; stock/due unchanged by the repeats |
| 13 | Incorrect permissions | owner (API or Postman): `POST /api/v1/members/permissions {memberId, denied:["sell","view_customers"], granted:[]}` for the helper. B: Sell, Sync | the sale is **rejected** (log `rejected 1`), B's book no longer receives customer entries; `GET /api/v1/customers` as B returns 403 `not_allowed`; the owner's own sales still work |

## 5. What to send back

For each test: pass/fail, the last 20 log lines, the two fingerprint lines, phone models and Android versions. For tests 4, 5, 8: the `nearby result` line (it prints bytes sent/received). If a test fails, do not retry silently; send the log.

## 6. Measurements you can take (I could not)

* **Battery:** Settings, Battery usage for the shell app after a 30-minute session with the live channel on; compare with and without.
* **RAM/CPU:** Android Studio Profiler (USB) on the 2 GB phone while running test 8.
* **Latency:** the `LIVE notice` log line time minus the other phone's `saved` line time (both phones' clocks must be set automatically).
* **Payload:** the `bytesOut/bytesIn` numbers in the nearby result (on a PC over loopback this was about 550 bytes per entry).

## 7. Permissions and what they are for

`BLUETOOTH_SCAN/ADVERTISE/CONNECT` (Android 12+), `NEARBY_WIFI_DEVICES` (13+), `ACCESS_FINE_LOCATION` (11 and below, Bluetooth scanning), `ACCESS_WIFI_STATE/CHANGE_WIFI_STATE` (Nearby may switch to Wi-Fi for speed). The advertisement contains only a short hash of the shop id and the phone's device id, no names or amounts.
