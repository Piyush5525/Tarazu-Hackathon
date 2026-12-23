# Demo guide

Every step below was run on 2026-12-23 in Chrome at phone width (390 px) against `npm run serve`. The names and numbers are made up for the demo. Steps that have **not** been tried on a real phone are marked *(laptop only so far)*.

## Before you start (5 minutes)

1. `npm install`, `npm run build`, `npm run serve` (or `start-shop.cmd` on the shop computer).
2. Open the printed address. On **Join Tarazu**, enter:
   - Shop name: `Gupta Kirana`;
   - Your name: `Meena`;
   - any email;
   - a password of 15+ characters.

   Then press **Create account**.
3. **Stock → Item**: Maggi, ₹10, 100 in stock. **Udhaar → New**: Ramesh, old balance ₹1,000.

## 1. A sale, three ways (Counter)

1. **Sale → Add item → Maggi → 2 → Next: payment.** Press **Cash**, then **Next: check**. The read-back says "Paid in full by cash". Press **Yes, save**.
2. Another sale, then **UPI**. Tarazu asks **"Did the money arrive in your UPI app?"**
   - **No, not yet** blocks saving it as paid, and tells you to choose Udhaar or wait.
   - **Yes, it came** goes on. The read-back says the bank has not confirmed it.
3. Another sale, then **Udhaar**. Pick **Ramesh** (udhaar needs a name). The read-back shows his balance before and after.
4. **Payment received → Ramesh → 300 → Cash.** His balance drops; stock does not change.

## 2. Tara (round button, bottom right)

Type each sentence and send it:
- `sold 4 packets of Maggi for cash` shows a preview with every number. **No** saves nothing; ask again and **Yes, save** saves exactly once.
- `sell 2 Maggi` makes Tara ask "Cash, UPI or udhaar?". Tap **Cash** and the preview appears.
- Typing anything new makes the old preview's Yes button disappear.
- `Ramesh ka kitna baaki hai`, `aaj ki bikri kitni hui`, `kya mangana hai` are answered from the book.
- `delete all entries` is refused, and nothing changes.

Point out: no internet, no model. Voice says no offline voice pack is installed. That is true; nothing pretends to listen.

## 3. Scan a barcode (Scan tab)

*(Camera: laptop only so far. On a laptop, use **No barcode** and type the number.)*

1. Type `8901491002905` and press **Use this barcode number**. Tarazu says "New barcode", and the product list suggests **Kurkure**, with the Open Food Facts · ODbL credit.
2. Press **Yes, make it a new item**. The name is filled in; you set the price (₹20) and stock (50), then **Save item**.
3. Type `8901058000290` and pick **Maggi** from your own items. Type it again: it now goes straight into the basket.
4. **Next**, then **Cash**, then **Yes, save**. Stock goes down for both items.

To show offline: turn the network off after the first visit and repeat. The decoder and the product list still work.

## 4. Report tab

- Sales today and this week; money today split into **Cash / UPI / Udhaar on bills**.
- **What to order (estimate)** and **Close to its date**, computed on the phone in the background. Each suggestion shows its warnings, such as "few days of sales, rough guess". In a new shop, the page says it needs a few days of sales instead of inventing numbers; items whose expiry the shop does not track are not listed as "close to its date".

## 5. Two phones (the judge scenario)

Follow `docs/judge-script.md`, or run `node e2e/judge.mjs`. In short:
- the owner adds a helper under **Phones & backup**, and the helper logs in;
- both go offline and sell; they reconnect and both phones show **70 packets, ₹800 due**;
- competing counts wait for the owner to decide.

Also show the refund rule: when the **helper** cancels a cash sale in **History**, the app says only the owner can give money back. *(Two physical phones: not yet tried; see `docs/two-phone-checklist.md`.)*

## 6. No computer at all

On the signup card, fill the shop name and your name, then press **No computer? Use this phone as the main phone**. A helper joins with **Helper? Connect to the owner's phone** and the code shown on the owner's phone. Verified with two browsers (`node e2e/peer.mjs`); not on two real phones.

## Do not demo (not built or not verified)

- Speaking to Tara offline (no model installed).
- Reading a photo of a paper list (removed).
- Bluetooth sync between two physical phones.
- Bengali writes (Bengali can only ask).
- A UPI bank check (there is none, by design).
