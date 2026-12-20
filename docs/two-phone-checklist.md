# Manual two-phone checklist (fill in on real devices)

Each row: Expected / Observed / Device. **Nothing below has been run on a physical phone yet.**

| # | Step | Expected | Observed | Device |
|---|---|---|---|---|
| 1 | Install CA cert on both phones (`/ca.crt`), open `https://<laptop>:PORT` | No browser warning | | |
| 2 | Owner creates shop; helper joins with code | Helper joined; reused code fails | | |
| 3 | Add to Home Screen; open in airplane mode | App loads | | |
| 4 | Owner offline: sell 10 Maggi on credit to Ramesh | 90 / ₹1,100 | | |
| 5 | Helper offline: sell 20 cash; ₹300 payment | 80 / ₹700 | | |
| 6 | Force-close both apps, reopen offline | Data intact | | |
| 7 | Reconnect | 70 / ₹800; sales ₹300; cash ₹500 | | |
| 8 | Competing counts (68/₹750 vs 69/₹780) | 2 open conflicts | | |
| 9 | Owner resolves 69 / ₹750 | Both phones agree | | |
| 10 | Owner revokes helper | Helper's next sync refused | | |
| 11 | Tara via typing, then voice | Preview, no write until Yes | | |

## Pre-flight found on the development laptop (2026-12-20, read-only checks; a person must do the phone steps)
- The server certificate covers `localhost`, the laptop name, `127.0.0.1`, `192.168.137.1` (Windows Mobile Hotspot) and `172.16.5.140` (Wi-Fi); fetching `/api/health` over HTTPS on each of them with the private CA works.
- **No Windows Firewall rule named "Tarazu shop server" exists yet**, so phones would be blocked. Create it from an Administrator PowerShell: `.\backend\scripts\firewall.ps1`.
- The Wi-Fi network (`IIT-Mandi-WiFi`) is classed **Public**, and the rule only applies to **Private** networks. Campus Wi-Fi also often isolates clients from each other. Prefer the laptop's own **Mobile Hotspot** (192.168.137.1): phones join it, then open `https://192.168.137.1:3443`.
- Then follow the steps above on the phone: install `/ca.crt`, check the fingerprint printed by `npm run cert`, install the app, go offline, sell, reconnect.
