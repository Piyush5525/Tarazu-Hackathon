# Three-minute judge script

Setup (before judges arrive): `npm run build`, `npm run serve`, two phones paired, Ollama running (optional).
Seed: item Maggi ₹10 × 100; customer Ramesh owes ₹1,000.

| Time | Do | Expect |
|---|---|---|
| 0:00 | Both phones: turn on airplane mode (Wi-Fi off). Say "no internet". | Chip shows offline; counter still works. |
| 0:25 | Owner: Sale → Maggi × 10 → on udhaar → Ramesh. | Maggi 90, Ramesh ₹1,100. |
| 0:50 | Helper: Sale Maggi × 20 cash; Payment Ramesh ₹300. | Maggi 80, Ramesh ₹700. |
| 1:15 | Close and reopen the app on both (restart). | Data still there. |
| 1:30 | Turn Wi-Fi on, helper first. | Both converge: **70 packets, Ramesh ₹800**; Owner overview: Sales ₹300, cash ₹500; every entry once in History. |
| 2:00 | (Pre-staged) owner counted 68 / ₹750, helper counted 69 / ₹780. | Review shows both, with names. Helper has no Decide button. |
| 2:20 | Owner resolves to 69 / ₹750. | Both phones agree. |
| 2:40 | Tara: say or type "Ramesh bhaiya ke khaate mein teen packet Maggi likh dena". | Read-back sheet: 3 packets, ₹30, udhaar. Press No: nothing written. |
| 2:55 | Stop Ollama, ask again. | Honest message that the model is off; on-phone rules still understand. |

Extra (30 s each): **Scan a paper page** (turn Wi-Fi off, photograph a handwritten "Maggi 3 / Biscuit 2" list, fix any line, confirm) and the **Report** page (what sells, what may run out, who owes). "Design choices" slide: `docs/design-choices.md`; research is a kit, not results.

Automated equivalent: `node e2e/judge.mjs` and `node e2e/tara.mjs`.
