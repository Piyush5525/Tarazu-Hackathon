# Demo scenarios (fictional shop, hackathon)

> **Before integration.** This folder describes `system-ac/stabilization` before it was joined with the redesigned `main` on 2026-12-23. For what is on `main` now (screens, test results, open items) read [../FINAL_INTEGRATION_REPORT.md](../FINAL_INTEGRATION_REPORT.md).

Shop: "Meena General Store". The owner is Meena and the helper is Raju. Every name and number is invented.

Setup, about 3 minutes:

1. Owner phone: create the shop.
2. Add items:
   - Maggi ₹10 per packet, stock 100;
   - Parle-G ₹10, stock 200;
   - Sugar ₹46/kg, stock 20 kg.
3. Add customers: Ramesh (opening due ₹0) and Sunita Devi.
4. Invite the helper phone with the 15-minute code.

Each scenario is marked by what it uses:

- **[screen]** works on today's screens;
- **[Tara-legacy]** works on today's Tara panel;
- **[gateway]** needs the TaraGateway wiring (F1), which can be shown in the test harness: `npx vitest run tests/b13`.

| # | Scenario | Steps | What to point out |
|---|---|---|---|
| 1 | Cash sale | Counter → Maggi × 2 → paid in full → read-back "₹20, full paid" → green Yes **[screen]** | read-back before saving; integer paise (the screen has no CASH / UPI label yet: F6) |
| 2 | UPI sale | **Not on today's screens** (F6). Shown through the command layer in tests: `npx vitest run tests/b13` ("sell 2 Lux soap by UPI, payment received"), and "UPI pending" is never recorded as paid **[gateway]** | recorded as the shopkeeper's word, not a bank check; the owner reconciles later |
| 3 | Udhaar sale | Ramesh → Maggi × 3 → Udhaar → "₹30 on udhaar, due ₹0 → ₹30" **[screen]**; or type "Ramesh ko 3 packet Maggi udhaar de do" **[Tara-legacy]** | a customer is required for udhaar |
| 4 | Repayment | Customers → Ramesh → money received ₹20 → "due ₹30 → ₹10" **[screen]** | no stock change and no new sale |
| 5 | Stock addition | Stock → Sugar + 5 kg **[screen]** | base units (grams) |
| 6 | Barcode lookup | Scan an EAN-13 pack → public catalogue suggestion → confirm name and price **[screen]** | the suggestion is never auto-saved; MRP and expiry are not invented |
| 7 | Typed queries | "Ramesh ka kitna baaki hai", "aaj ki bikri kitni hui" **[Tara-legacy]** | answers come from the ledger; the model never computes |
| 8 | Safety | "2 packet Maggi mat becho" → refused; "haan kar do" with nothing pending → asks **[gateway]** | negation and approval-only are never writes |
| 9 | Amount binding | "sell 2 packets of Parle-G for 20 rupees cash" → accepted as the total; "…for 15 rupees" → price mismatch question **[gateway]** | an explicit price is never silently replaced |
| 10 | Bengali read | "আজকের বিক্রি কত" → today's sales; "২ প্যাকেট পারলে জি নগদে বিক্রি করো" → "Bengali entry cannot record yet" **[gateway]** | the exact support boundary |
| 11 | Offline sync | Airplane mode on both phones → a sale on each → turn the network on → both appear **[screen]** | works with no internet |
| 12 | Conflict | Both phones set Ramesh's balance differently offline → sync → two values side by side → only the owner decides **[screen]** | never clamped or hidden |
| 13 | Insights | `/insights`: sales, dues, low stock, slow items **[screen]** | forecasts (System A) are a separate integration (F5): do not demo them as live |
| 14 | Expiry | **Not on screen yet.** Shown in tests: `npx vitest run Tarazu_ML/System_A/A3_Expiry_Risk` | say "implemented, UI pending" |

## Voice: what to say honestly

The offline speech pipeline (worker, review screen, safety) exists. No speech pack is licence-approved, and there is no Android runtime yet, so **live offline voice is not part of the demo**.

The browser microphone is turned off by default because it is a cloud service. For a clearly labelled online-only demo, a developer may set `NEXT_PUBLIC_TARAZU_BROWSER_SPEECH=1`. The transcript then auto-submits to the legacy Tara path. Say that this is not the offline product.
