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
