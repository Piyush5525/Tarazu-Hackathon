# Setup on Windows

**Fastest:** double-click `start-shop.cmd` (installs, builds, makes certificates and starts the server, then prints the address to open on each phone).

## Installing the app on a phone
Open the https address in Chrome on the phone, go to **More → Phones & backup**, tap **Install app** (or Chrome menu ⋮ → Install app). It then opens from the home screen like any app and works with no internet. Installing also stops the browser from clearing the shop data when space is low. Installing needs the https address: plain http addresses on a LAN are not installable. (No Play Store / APK is built: that would need a public https domain.)

```powershell
npm install
npm run build            # needs internet once (Google Fonts)
npm run cert             # local CA + server cert (SANs: localhost, hostname, LAN IPs)
powershell -ExecutionPolicy Bypass -File backend/scripts/firewall.ps1   # admin; opens one port, Private profile, local subnet
npm run serve            # https if certs/ exist; TARAZU_HTTP=1 forces http
```
Recommended network: Windows **Mobile Hotspot** (laptop is 192.168.137.1, stable). Phones join the hotspot, open `https://192.168.137.1:PORT/ca.crt`, install the CA (Android: Settings → Security → Install certificate → CA), then open `https://192.168.137.1:PORT`. Never disable certificate checks. If the LAN IP changes, re-run `npm run cert`.

## Barcode scanner
Nothing to install: `npm run build` copies the barcode reader and the product list into the app, so scanning works offline after the first visit. (Reading photos of paper lists was removed.)

## Offline voice packs (optional)
Put the voice packs in `data\speech-packs\` (or set `TARAZU_SPEECH_PACKS`). On each phone: **More → Phones & backup → Voice → Install**. Building the packs: `docs/OFFLINE_VOICE_RELEASE_REPORT.md`. Phones refuse packs whose licence has not been reviewed (`docs/VOICE_MODEL_LICENCE_AUDIT.md`).

## Local model (optional, app works without it; the phones' Tara never uses it)
```powershell
powershell -ExecutionPolicy Bypass -File backend/scripts/setup-ollama.ps1
ollama pull qwen3:1.7b      # ~1.4 GB
```
Keep Ollama on 127.0.0.1; do not open port 11434. Uninstall: Windows Settings → Apps → Ollama; models are in `%USERPROFILE%\.ollama`.

## You still need to arrange
Two Android phones, a Wi-Fi/hotspot, installing the CA on each phone, permission to open the firewall port, and (optional) the model download.

## Commands
`npm run dev` · `npm test` · `npm run build` · `node e2e/judge.mjs` · `node e2e/tara.mjs`
