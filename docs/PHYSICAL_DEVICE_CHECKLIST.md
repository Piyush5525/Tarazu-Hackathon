# Physical device checklist

**Nothing below has been run on a physical phone yet.**
- Every result in the other reports comes from desktop Chrome on one Windows laptop, using phone-sized windows and separate browser profiles.
- Fill in the Observed column on real devices; do not copy browser results into it.

Detailed guides this checklist points to:
- Offline voice on Android, 15 steps: [ANDROID_VOICE_TESTING.md](ANDROID_VOICE_TESTING.md).
- Bluetooth / Wi-Fi Direct radio module, which has never been compiled or run: [deployment/DEVICE_TESTING_GUIDE.md](deployment/DEVICE_TESTING_GUIDE.md).

**You need:**
- Two Android phones with Chrome. Ideally one is an old 2–3 GB phone.
- The shop laptop, set up as in [setup-windows.md](setup-windows.md).
- A fictional shop. Never use real customers' data.

## Before the phone tests (found on the development laptop, 2026-12-20)

- **Certificate:** the server certificate covers `localhost`, the laptop name, `127.0.0.1`, `192.168.137.1` (Windows Mobile Hotspot) and `172.16.5.140` (Wi-Fi). Fetching `/api/health` over HTTPS on each of them with the private CA works.
- **Firewall:** create the Windows Firewall rule from an Administrator PowerShell: `.\backend\scripts\firewall.ps1`. Without it, phones are blocked.
- **Network:**
  - Campus Wi-Fi is classed **Public**, the rule applies to **Private** networks only, and such networks often isolate clients from each other.
  - Use the laptop's **Mobile Hotspot** instead: phones join it, then open `https://192.168.137.1:3443`.
- **On each phone:**
  1. Open `/ca.crt` and install it (Settings → Security → Install certificate → CA).
  2. Compare the fingerprint with the one `npm run cert` printed.
  3. Install the app: Chrome ⋮ → Install app.

## A. Two phones, money and sync (owner + helper)

| # | Step | Expected | Observed | Device |
|---|---|---|---|---|
| A1 | Open `https://<laptop>:3443` on both phones | No certificate warning | | |
| A2 | Owner creates the shop; adds helper Raju under **Phones & backup**; Raju logs in | Raju's phone shows the shop | | |
| A3 | Install the app on both; airplane mode; open from the home screen | App opens, signed in | | |
| A4 | Owner offline: sell 10 Maggi on udhaar to Ramesh | 90 packets, Ramesh ₹1,100 | | |
| A5 | Helper offline: sell 20 for cash; Ramesh pays ₹300 | 80 packets, Ramesh ₹700 | | |
| A6 | Force-close both apps, reopen offline | Data intact on both | | |
| A7 | Reconnect both, press **Sync now** on both | Both show 70 packets, Ramesh ₹800 | | |
| A8 | Competing counts: owner counts 68 and sets ₹750, helper counts 69 and sets ₹780 | 2 open conflicts on the owner's **Review** | | |
| A9 | Owner resolves 69 / ₹750 | Both phones agree | | |
| A10 | Helper cancels a cash sale in History | "Only the owner can do this", nothing saved | | |
| A11 | Owner removes the helper's phone | Helper sees "This phone was removed by the owner"; its next sale never reaches the owner | | |
| A12 | Shop laptop switched off; both phones keep selling; laptop back on | Both phones agree after **Sync now** | | |
| A13 | **Save a backup file** on the owner's phone; restore it | "Restored 0. Skipped N already here" (no double entries) | | |

The same steps pass in the browser suites: `e2e/judge.mjs` (A4–A9), `e2e/finance-sync.mjs` (A10–A13) and `e2e/workflows.mjs`.

## B. Counter and screens on a real phone

| # | Step | Expected | Observed | Device |
|---|---|---|---|---|
| B1 | Cash, UPI and udhaar sale; payment received | Read-back before every save; UPI asks "Did the money arrive?" | | |
| B2 | Stock arrives with a batch and an expiry date; sell 8 | Nearest date offered first | | |
| B3 | Return 2 from a bill; try to return more than is left | Money back shown; "never more than is left" | | |
| B4 | **Scan** with the camera: a packet in the product list (e.g. `8901058000290`), one not in it | Camera opens, code read; suggestion must be confirmed | | |
| B5 | Listen button on a page; read-aloud in Hindi | A voice on the phone speaks. Tarazu uses only voices that run on the phone; with none, nothing is spoken: note which | | |
| B6 | Large text (Android font size largest), 320–360 px phones | Nothing cut off; buttons still reachable | | |
| B7 | Switch to Hindi and Bengali | Every screen in the chosen language (names of shops, items and people stay as typed) | | |

## C. Offline voice

Run [ANDROID_VOICE_TESTING.md](ANDROID_VOICE_TESTING.md) on a low-end and a mid-range phone. It covers install, interrupted install, storage, airplane mode, restarts, shop noise, permission, repeated use, language switching, memory release, background, damaged pack and low memory. Attach the **Voice check** report (More → Phones & backup → Voice → Voice check).

## D. No shop computer (owner's phone as the server)

| # | Step | Expected | Observed | Device |
|---|---|---|---|---|
| D1 | Signup card: **No computer? Use this phone as the main phone**; helper joins with the code | Helper connected | | |
| D2 | Both sell; helper's sale appears on the owner's phone | Same stock on both | | |

Browser evidence only: `e2e/peer.mjs`. The phone-to-phone radio module (Bluetooth / Wi-Fi Direct) has never run: [deployment/DEVICE_TESTING_GUIDE.md](deployment/DEVICE_TESTING_GUIDE.md).

## E. The public app, two phones far apart, no computer

App: https://tarazu-app.tarazu-sync-relay.workers.dev. No certificate or firewall steps are needed here. Put the helper's phone on mobile data with Wi-Fi off, so the phones cannot meet locally.

| # | Step | Expected | Observed | Device |
|---|---|---|---|---|
| E1 | Open the address in Chrome; ⋮ → **Install app**; airplane mode; open from the home screen | Opens offline | | |
| E2 | Owner: shop and name, **Start my shop**; Maggi, 100 at ₹20; Raju owes ₹1,000 | Shop open | | |
| E3 | Owner: **More → Phones & backup**, switch on the internet connection, **Add a helper far away**. Helper scans the code, then on another try types it | Both show the same 6-digit number | | |
| E4 | Both in airplane mode. Owner: 10 cash, add 50, Raju pays ₹300. Helper: 20 cash, 5 on credit to Raju. Close both apps, reopen offline | Entries still there | | |
| E5 | Helper online alone, then offline; owner online alone, then offline; helper online | Both: stock **115**, Raju **₹800** | | |
| E6 | Helper: save a sale in airplane mode, close the app, switch data on, do not open the app. Wait 10 minutes, then look on the owner's phone | Note if and when it arrived. Chrome decides, so "not until opened" is allowed | | |
| E7 | Owner: switch on the backup, write the code down. Wait for "Backed up". On a third phone or after clearing Chrome's data: restore with the code | Same stock, dues and helpers | | |
| E8 | Open the old owner's phone | It says that the shop moved and saves nothing new | | |
| E9 | Leave both phones locked for an hour | Note battery used and time to the first sync | | |
| E10 | Publish a new version, open the app with internet | New version, all entries there | | |

The same steps pass in Chrome windows: `e2e/remote.mjs` (E2–E5), `e2e/closed-app.mjs` (E6, with Chrome's wake-up simulated), `e2e/recovery.mjs` (E7–E8), `e2e/live-update.mjs` (E10).

## What to send back

- This file, filled in, with the phone models and Android versions.
- The Voice check JSON reports.
- Screenshots of any failure.

No customer recordings.
