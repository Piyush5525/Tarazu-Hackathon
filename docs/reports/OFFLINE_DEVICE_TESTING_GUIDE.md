# Offline device testing guide

Nothing below has been done. The automated tests simulate devices, IndexedDB (fake-indexeddb), the network and the camera pipeline on a desktop.

## Setup
`npm install`, `npm run prep:barcode` (copies the decoder and catalogue into `frontend/public`), `npm run build`, `npm run serve`. Install the app on two phones over the shop Wi-Fi, accept the CA (`/ca.crt`), open once online so the service worker caches the shell, the decoder and the catalogue.

## Physical checklist
1. Airplane mode, close the browser, reopen: shop, stock, batches load.
2. Camera permission: allow, deny, deny then re-allow in settings; another app holding the camera (`in_use`).
3. Scan on at least 3 phones, one low-end (≤3 GB RAM, Android 9–11): EAN-13, EAN-8, UPC-A, UPC-E, QR, a DataMatrix, curved pack, glare, dim shop, shaky hand. Record decode time and miss rate per phone. Do not quote desktop numbers as phone numbers.
4. Background the tab while scanning (camera must release), lock screen, rotate, low battery mode, torch on/off.
5. Catalogue install on a 2 GB-free phone: time, storage used (`navigator.storage.estimate`), kill the browser mid-install, reopen: old catalogue must still work.
6. Kurkure scenario by hand: receive 30 Jan + 50 Aug batches, sell 4 → 26/50, one bill.
7. Two phones, both offline: sell the last packet on both, then reconnect. Expect `batch_oversold` conflict, no hidden transfer between batches.
8. Both edit the same expiry; owner resolves.
9. Kill the app during save (pull battery or swipe away): after reopening there is one or zero sale, never half.
10. Backup, wipe, restore.
11. Helper phone: confirm no cost anywhere, no owner buttons.
12. Memory: 1,000 products, 60 days of sales; watch the tab for 30 minutes.

## Not implemented / needs native work
- **Bluetooth HID scanners** type digits as keyboard input; a text field that accepts a scan plus Enter and calls `cmd.scan({text, format:"EAN13"})` is the web route. Verify with a real device. Web Bluetooth is not used.
- Android camera focus modes, torch availability, and `ImageCapture` high-resolution frames differ per phone. Stage 2 expects a bigger frame; if the browser cannot supply one, stage 1 only.
- A Capacitor/native wrapper, if ever used, would need its own camera adapter implementing `CameraAdapter`.
