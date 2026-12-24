# Final demo guide

**App:** https://tarazu-app.tarazu-sync-relay.workers.dev

- Tested in desktop Chrome with invented shops. **Not tried on real phones yet**: do one full rehearsal on the two phones before the event ([checklist, part E](PHYSICAL_DEVICE_CHECKLIST.md)).
- Use a made-up shop, never a real one.

## Five minutes, two phones, no computer

### Before the judges come (10 minutes)

1. Open the address in Chrome on both phones. ⋮ → **Install app**. Open it from the home screen once.
2. **Phone A, owner:** shop `Gupta Kirana`, name `Meena`, **Start my shop**.
3. **Stock → Item:** Maggi, ₹20, buying cost ₹12, 100 in stock. Milk, ₹30, with **Packs have an expiry date** on. **Customers → New:** Raju, old balance ₹1,000.
4. **More → Phones & backup:** switch on the internet connection, then **Add a helper far away**.
5. **Phone B, helper:** **Helper? Connect to the owner's phone**, scan the code. Compare the 6-digit number on both, then **Yes, allow** on phone A.
6. Phone B: Wi-Fi off, mobile data on. Now the phones really are on different networks.
7. Phone A: **Switch on the locked backup**. Write the code on paper. Wait until a backup time is shown.

### In front of the judges

| Time | Do | Say or show |
|---|---|---|
| 0:00 | Both phones: **flight mode** | "No internet, no shop computer, no server in this room." |
| 0:15 | A: **Sale** → Maggi 10 → **Cash** → **Yes, save**. **Stock in** 50. **Payment received** Raju ₹300 | Every entry is read back before it is saved |
| 0:55 | B: Maggi 20 → **Cash**. Then 5 → **Udhaar** → Raju | Both people sell at once |
| 1:25 | Close both apps, open them again in flight mode | Nothing is lost |
| 1:45 | B online: "sent, waiting for the owner's phone". Then B back to flight mode | It does **not** say synced. The owner has not accepted it yet |
| 2:15 | A online, **Sync now** | Stock **115**, Raju **₹800**. The two phones were never online together |
| 2:40 | B online | Same figures. Cash received ₹900: ₹600 sales and ₹300 old dues |
| 3:00 | A: **Tara**, type `sold 4 packets of Maggi for cash`, **No**. Again, **Yes, save** | Nothing is saved without a Yes. No AI cloud, no made-up numbers |
| 3:25 | A: **Scan** → **No barcode** → `8901491002905` | A name is suggested from the list on the phone. A person confirms and sets the price |
| 3:45 | A: count 100 Maggi. B, before it syncs: count 98. Sync both. A: **Review** | Two counts stay side by side. Only the owner decides |
| 4:15 | Third phone or browser: **Lost your phone? Get your shop back**, type the code, **Yes, bring it here** | The whole shop is back. The old phone says the shop has moved |
| 4:45 | End | "The internet only carries locked letters. The book lives on the phone." |

Optional: **UPI** sale and "Did the money arrive?"; Milk with two dates, where the nearest is suggested first; Hindi or Bengali screens.

## Fallback: one laptop, two Chrome profiles

1. Chrome → profile picture → **Add**, twice. Call them Owner and Helper. Open the app in both.
2. F12 → device toolbar → 390 px wide.
3. The same steps as above. For flight mode: F12 → **Network** → **Offline**. For the code: copy the text under the picture, and paste it in the other window.
4. A third profile plays the new phone.

No internet at the venue at all? Use the shop computer version below; it needs none. Or let the machine show it:

```powershell
npm ci; npm ci --prefix cloud/relay; npm run build
npm run test:e2e:remote      # two phones, never online together
npm run test:e2e:recovery    # lost phone, recovery code
```

## Do not demo (not built or not verified)

- Anything on a real phone that is not ticked in the device checklist: the camera, Bluetooth / Wi-Fi Direct, voice on Android.
- Bengali writes (Bengali can only ask) and spoken English or Hinglish (typing only).
- A UPI bank check: there is none, by design.
- That entries are *always* sent while the app is closed: Chrome decides. Say "it is saved, and sent at the latest when the app is next open".
- Speaking to Tara in the public app: voice packs are left out until their licences are reviewed.
- With a shop computer: restoring a backup file on a phone that was wiped before it synced: entries that never reached the shop computer are not recovered that way (see [FINAL_APPLICATION_AUDIT.md](FINAL_APPLICATION_AUDIT.md)).

## Demo with a shop computer

Use this when there is no internet, or to show voice.

### Install (Windows laptop = shop computer)

Needs Node.js 24 (tested on 24.19), npm, Git and Google Chrome. The build needs internet once (fonts); nothing after that does.

```powershell
git clone https://github.com/Piyush5525/Tarazu-Hackathon.git
cd Tarazu-Hackathon
npm install
npm run build
npm run serve          # http://localhost:3443 (https if certificates exist)
```

Or double-click `start-shop.cmd`. It installs, builds, makes the certificates, starts the server, and prints the address for each phone.

### Phones (real devices, not yet tried)

1. Create the firewall rule (Administrator PowerShell): `powershell -ExecutionPolicy Bypass -File backend/scripts/firewall.ps1`. Then run `npm run cert` and `npm run serve`.
2. Turn on the laptop's **Mobile Hotspot** and connect the phones to it.
3. On each phone:
   1. Open `https://192.168.137.1:3443/ca.crt` and install it as a CA certificate.
   2. Open `https://192.168.137.1:3443`.
   3. Chrome ⋮ → **Install app**.
4. After the first visit the app works with no network: it is saved for offline use.

For the demo without phones, use two Chrome windows (one normal, one Incognito) at phone size (F12 → device toolbar → 390 px).

### Offline voice packs (optional)

- Voice needs a Hindi or Bengali voice pack in `data\speech-packs\`. Building one is described in [OFFLINE_VOICE_RELEASE_REPORT.md](OFFLINE_VOICE_RELEASE_REPORT.md).
- The model licences have **not** been reviewed ([VOICE_MODEL_LICENCE_AUDIT.md](VOICE_MODEL_LICENCE_AUDIT.md)), so the app refuses ordinary packs.
- For the hackathon demo only, build packs labelled for testing: `--license-reviewed-by "TEST ONLY - demo, not a licence review"`. Never give those to a real shop.
- On the phone: **More → Phones & backup → Voice → Install** (about 203 MB from the laptop, then offline).
- If no pack is installed, skip the voice step: Tara says voice needs a pack, and typing works.

### Setup before the audience arrives (3 minutes)

1. Open the app and fill **Join Tarazu**: shop `Gupta Kirana`, name `Meena`, any email, a password of 15+ characters. Press **Create account**.
2. **Stock → Item:**
   - Maggi, ₹10, buying cost ₹8, 100 in stock.
   - Milk, ₹30, switch on **Packs have an expiry date**.
3. **Customers → New:** Ramesh, old balance ₹1,000.
4. **Phones & backup:** add helper Raju with a login and password. Log in as Raju in the second window.

### The demo with a shop computer

| Time | Show | Say |
|---|---|---|
| 0:00 | Counter → **Sale** → Maggi 2 → **Cash** → read-back → **Yes, save** | Big buttons, the read-back before saving, green yes / red no, Listen on every page. |
| 0:40 | Another sale → **UPI** | "Did the money arrive in your UPI app?" **No, not yet** blocks it. Tarazu never claims the bank confirmed anything. |
| 1:00 | Sale → **Udhaar** → Ramesh | His balance before and after is in the read-back. **Payment received** lowers it and is not counted as a sale. |
| 1:30 | Turn the network **off** (both windows). Sell from both. Reload the page | Everything keeps working offline and survives a restart. |
| 2:00 | Network **on** → **Sync now** on both | Both show the same stock and dues. Each sale appears once. [judge, finance-sync] |
| 2:30 | **Tara** (round button): type `sold 4 packets of Maggi for cash`, then **No**; type it again, then **Yes, save**. Type `Ramesh ka kitna baaki hai` | Tara previews; nothing is saved without Yes; answers come from the book, on the phone, with no model and no internet. [tara] |
| 3:10 | *(If a voice pack is installed)* Tara → microphone → say a sale in Hindi, e.g. "दो मैगी बेचो नकद" → Stop → check the words, correct them if needed (e.g. to `sold 2 packets of Maggi for cash`) → **Yes, send** | The words appear for checking and correcting; the same preview follows; Yes saves. Recognition is trial quality, so the check matters. All on the phone, no audio leaves it. [voice] |
| 3:40 | Raju's window: History → **Cancel this entry** on a cash sale | "Only the owner can do this": helpers cannot give money back. [workflows, finance-sync] |
| 4:00 | Owner: **Report** (what to order, close to its date), then **Owner** (profit) | Estimates are labelled. Profit leaves out items with no buying cost and says so. The helper never sees costs. [insights, workflows] |
| 4:30 | **Scan** → **No barcode** → type `8901491002905` | The local product list suggests Kurkure, and you confirm it. It works offline. [scan] |
| 4:50 | Wrap up | Works without internet; every number comes from the ledger; a person confirms every save. |

Optional extras if there is time:
- Batches and FEFO (Stock in Milk with two dates, then sell: nearest date first).
- Return part of a bill.
- **Owner → Check UPI payments**.
- The computer layout at 1366 px (Ctrl K search).
- **No computer? Use this phone as the main phone** [peer].

## Troubleshooting

| Problem | Fix |
|---|---|
| Public app: "Waiting for internet" with internet on | Press **Sync now**. If it stays, open the relay's `/health` address |
| Public app: the helper's code has ended | It lasts 15 minutes. Make a new one |
| Public app: no **Install app** in the menu | Use Chrome itself, not the browser inside WhatsApp or another app |
| Phone shows a certificate warning | Install `/ca.crt` as a CA on the phone; check the fingerprint printed by `npm run cert`. Never turn off certificate checks. |
| Phone cannot reach the laptop | Run `backend/scripts/firewall.ps1` (Administrator); use the laptop's Mobile Hotspot, not campus Wi-Fi; re-run `npm run cert` if the IP changed. |
| "Cannot reach the shop computer" | The laptop is off or on another network. Keep working; press **Sync now** when back. |
| Numbers differ between phones | Press **Sync now** on both. Competing counts wait in **Review** for the owner. |
| "This phone was removed by the owner" | The owner removed it under Phones & backup. Log in again only if the owner allows. |
| Voice: "needs an offline voice pack" | Install one (above) or type. |
| Voice: "damaged or missing" | Phones & backup → Voice → Delete, then Install. |
| A page will not open offline | Open it once while online, so it is saved. |
| Port 3443 busy | PowerShell: `$env:PORT=3444; npm run serve` (cmd: `set PORT=3444` then `npm run serve`). |
