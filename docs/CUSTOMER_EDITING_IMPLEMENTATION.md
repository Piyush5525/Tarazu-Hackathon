# Customer editing

The owner or a helper can now correct a customer's details on the Customers screen:

- name
- mobile number
- other mobile number
- address
- "remember him by" (a short note)

Every change is a new entry in the shop book. Nothing is written over.

**Money is never touched.** Dues, sales, payments and history stay exactly as they were. This is checked by tests (section 7).

All results below come from a **browser simulation**: two separate Chrome profiles and the real shop-computer server on one laptop. Two real phones were not used.

## 1. What the person sees

1. **Customers** → tap the customer → **Edit customer**.
   - The button is not shown when the owner has switched editing off for this helper.
   - Instead he reads: "Permission denied: the owner has switched off customer editing for you."
2. The form opens with the current details already filled in.
   - Every box has a label.
   - The mobile boxes open the number keypad.
   - **Save changes** stays off until something has really changed, and while anything typed is wrong.
   - Mistakes are shown under the box itself: "Customer name is required", "Invalid mobile number", "This is too long. Please shorten it.".
   - If he presses **Cancel** or closes the sheet after typing, he is asked "Unsaved changes. Throw away what you typed?", with **Throw away** and **Keep editing**.
   - Closing or reloading the browser tab also warns him.
3. **Check before saving:** the screen shows each change as old → new. The name and mobile numbers are highlighted.
   - The line "Balance stays ₹X. Old bills and payments stay with this customer." is shown, and the **Listen** button reads all of it aloud.
   - If another customer already has this number, or the same name, the screen says "Possible duplicate customer" and names them.
     - Nothing is merged and no money is moved.
     - He can still save, because two people really can share a name.
   - When the owner changes a name, an extra switch appears: "Tara should still understand the old name …". It is **off** by default.
   - Big green **Yes, confirm changes** / red **No, change**.
4. **Saved:**
   - The screen says "Customer updated successfully."
   - It adds "Saved offline, on this phone. It goes to the shop computer when it can be reached." when the shop computer is not reachable.
   - If saving fails:
     - he sees "Unable to save changes." and the reason;
     - the form keeps everything he typed;
     - pressing Yes twice saves only once, because of a fixed operation id and a busy guard.

After saving, the change shows up straight away on the customer list, on the statement, in search (by the new name or number), in sale and payment customer pickers, in History and in Tara. No reload is needed.

Every word on these screens is in English, Hindi and Bengali.

## 2. The entry (`CUSTOMER_EDIT`, version 1)

```ts
{ k: "CUSTOMER_EDIT", ver: 1, customerId, set: { name?, phone?, altPhone?, address?, note? }, was: { …same keys… } }
```

- **`set`** holds only the fields that changed. An empty value means "cleared".
- **`was`** records what the phone saw before the change. History uses it.
- **Fields that can be changed:** `name`, `phone`, `altPhone`, `address`, `note`.
  - Any other key is refused, both on the phone and on the shop computer.
  - Refused keys include the id, the shop, money, opening due and aliases.
- **Values are cleaned before saving:**
  - text is normalised to NFC, and repeated spaces are collapsed;
  - control characters and hidden direction marks are refused;
  - the joiners that Hindi and Bengali need (ZWJ and ZWNJ) are kept.
- **Length limits:** name 80 characters, mobile 20, address 160, note 120.
- **A name** must contain at least one letter. Hindi, Bengali, English and mixed names are all accepted.
- **Mobile numbers** (`shared/core/ledger/customer.ts`, `normalizePhone`):
  - An Indian mobile written as `+91 98765-43210`, `91…`, `0…` or with Hindi or Bengali digits is saved as its 10 digits.
  - A number written with `+` and a country code is kept as `+` followed by its digits, so a foreign number is not changed.
  - A landline starting with 0 keeps its digits.
  - Anything else is "Invalid mobile number".
- **The entry is like every other entry:**
  - it is signed by the phone and append-only;
  - it carries a device sequence number and a version vector;
  - a repeat is detected by its operation id.
- **Who, which phone and when** come from the entry itself.

## 3. Who may edit

| Who | May edit | Where it is enforced |
|---|---|---|
| Owner | yes; also "keep old name for Tara" (an alias). Only the owner adds or removes an alias | form; `buildCustomerEdit`; `allowed()` on the shop computer, the owner's phone hub and every phone that receives the entry |
| Helper (default) | yes (`edit_customer` is on by default, the same as adding a customer) | same |
| Helper, `edit_customer` switched off | no adding and no changing: "Permission denied" message with Listen, no buttons | every screen; the phone's own `command()` once it knows (from `pull().me.denied`); the shop computer and the hub always |
| Helper, `view_customers` switched off | no, and he is not sent customer details at all | `viewFor` filters `CUSTOMER_EDIT` the same way as `CUSTOMER_SAVED` |
| Removed phone | no | its push is refused by the shop computer (tested) |

The shop computer also refuses:

- an edit of another shop's customer (an id that belongs to a different shop on the same shop computer);
- a second "new customer" entry for an id that already exists. That entry would have doubled the opening due, so a profile change must be a `CUSTOMER_EDIT`;
- a second "new item" entry for an item that already exists (section 5).

The owner's phone does the same when it is the hub (no-computer mode). A hub holds one shop, so the "another shop" check does not arise there.

An edit of a customer the shop computer has **not received yet** is kept, not refused (section 4).

No existing rule was relaxed. Helpers still never receive cost data, and only the owner writes `RESOLUTION`.

**The owner's switch.** Under **Phones & backup → What helpers may do with customers**, the owner sees one switch per helper (on by default).
- The screen says what On and Off mean, in en/hi/bn: Off blocks adding and changing customers; selling, udhaar for existing customers and payments still work; money is never changed by the switch.
- Pressing a switch shows a read-back with a Listen button and Yes / No. Nothing changes until Yes.
- It uses the existing ability `edit_customer` and the existing `POST /api/v1/members/permissions`, and keeps the helper's other switched-off abilities as they are.
- In no-computer mode the owner's phone (the hub) stores it (`Hub.members()` and `setPermissions`).
- **Stored:** in the shop computer's database, or the hub's saved state; it survives restarts (the browser test reloads the owner's screen and the switch is still off).
- **Enforced:** by the shop computer or the hub on every entry from then on. The helper's phone learns it at its next sync, from `me.denied` on the shop computer and now also from the hub. Until then a helper who is offline can still type an edit, but it is refused when it arrives. This is the same offline policy as every other switched-off ability.
- **On the helper's phone, once it knows:**
  - "New customer" is hidden on the Udhaar page and in the customer picker used by billing, payment and credit. Edit is hidden too. A translated message with a Listen button takes their place. Existing customers can still be chosen.
  - A form that is already open closes at the next sync.
  - `command()` in `client.ts` refuses the entry before it is saved (`permission_denied`), using the same `allowed()` rule as the server. The refusal still holds after the app restarts offline.
  - Import is for the owner only, and Tara cannot add customers, so there is no other way in.
  - Switching it back on brings everything back at the next sync.
- **Only the owner:** the server answers `owner_only` to a helper who calls the list or the change (browser test), and the owner cannot be restricted.

## 4. Working offline and on two phones

- An edit made offline is saved on the phone first (IndexedDB). It survives closing the app and is sent at the next sync.
  - The browser test closes the page while offline and opens it again: the new name and balance are still there.
- **Fields are merged one by one.** If one phone changes the address and the other adds a second mobile, both changes are kept, with no question (tested in the browser and in unit tests).
- **The same field changed on two phones before either saw the other** is a **synchronization conflict**:
  - Neither value is thrown away. The customer screen shows a banner, and the Review screen lists both values with who wrote each and on which phone.
  - A helper sees "Only the owner can choose. Both are kept." The owner presses "This is right: <value>", hears it read back, and confirms.
  - That choice is a new `CUSTOMER_EDIT` that has seen both. Both phones then show the same value. Until the owner chooses, the newer value is shown.
  - Exception: an owner's later edit that has seen the helper's edit simply replaces it. That is not a conflict.
  - An identity correction is therefore never silently discarded.
- Udhaar recorded on one phone while the other renames the customer: both are valid. The sale stays on the same customer id and shows under the new name.
- **Order of arrival does not matter.**
  - The book is rebuilt in the same total order whatever order entries arrive in.
  - An edit that arrives before the customer it belongs to waits (status "waiting") and applies once the customer arrives. See "Edit before the customer" below.
  - The book's fingerprint is identical after shuffled replays (tested).
- **Repeating a sync** gives "duplicate", never a second entry.
- **Restarting the shop computer, or interrupting a sync, loses nothing.** The phone resends from its last confirmed number (tested with a sequence gap and with a restart of the server's database file).

**Edit before the customer** (`tests/shop/customer-edit-order.test.ts`). Phone A creates a customer offline and passes her to phone B over the nearby link. B edits her and reaches the shop computer before A does.
- **Before this hardening:** the shop computer refused B's edit as "no such customer", used up its number, and the change was lost for good.
- **Now:** the edit is kept and shown as "waiting". It is **not** a customer: the book has no customer with that id until A's entry arrives, and then the edit applies. History names the customer by the name the edit saw.
- This uses the mechanism the book already had for a cancellation whose sale has not arrived yet.
- **Tested** with real signatures and the real server:
  - B pushes first; B pushes again (duplicate); the shop computer and B's app restart; then A syncs. Both phones and the shop computer end with the edited name, the old balance counted once, and the same fingerprint.
  - B pushes its edit, then relays A's entries on A's behalf; repeating the relay gives duplicate.
  - A third phone receives B's edit over the nearby link without A's customer, restarts, then gets A's entry.
  - No-computer mode: one helper's edit reaches the owner's hub phone before the other helper's new customer.
  - Still refused: a helper whose editing is switched off, a removed phone, and another shop's customer.
- **Where a waiting edit is shown:** the Phones screen says how many customer changes are waiting and links to History, which has a "Waiting for another entry" filter. Each such entry carries a "Waiting for the customer" label and a sentence saying the change is kept. Nothing is deleted.
- The nearby link is a simulated function call. Real Bluetooth hardware was **not** tested.

## 5. Money

`project()` applies `CUSTOMER_EDIT` only to the customer's profile. No amount, stock figure, due, conflict about money, or audit total reads it.

The unit test (`tests/shop/customer-edit.test.ts`, "money never moves") builds a shop with:

- an opening due of ₹1,000;
- 300 packets received;
- udhaar of ₹2,000;
- ₹500 repaid;
- a cancelled ₹100 sale;
- a ₹25 credit.

It hand-works the expected due and stock, then:

- edits the name, the mobile, the other mobile, the address and the note, alone and together;
- compares a full money snapshot (due, stock, summary, every entry's effect and status, reversals, the accounting audit, conflicts) before and after. It is identical;
- checks that every money entry keeps the same customer id.

The browser test checks the same from the screens: ₹200 udhaar − ₹50 paid = ₹150 before the edit, still ₹150 after it, and ₹250 after another ₹100 sale. It also checks that the same figure appears on both phones after every sync and after the owner resolves a conflict.

**One money bug was found and fixed on the way.**

- Before this change, a second `CUSTOMER_SAVED` entry with an opening due would have **added the opening due again**.
- Now only the first `CUSTOMER_SAVED` of a customer counts, both in the book and in the accounting audit. The server refuses a second "new customer" entry for an existing id.
- The spreadsheet import was giving two rows with the same name and no mobile the same id. Each row now gets its own id, and duplicates are left for a person to decide.

**The same bug existed for opening stock, and is fixed** (`tests/shop/opening-stock.test.ts`).
- **Reproduced first:** an item saved as new with 40 packets, 25 received, then a second "new item" entry for the same item with 40. The book showed **105** packets instead of 65. Two phones each saving the item as new showed 80 instead of 40, and the batch list showed an 80-packet undated lot. The shop computer accepted the second entry.
- **Who could write such an entry:** not the current app. The item form only marks a first save as new; the import drops same-name rows in one file and items that already exist; Tara's "new item" uses a fixed operation id, so a retry is a duplicate. An older app, a hand-made request or a replayed backup could.
- **Fix, at the ledger level:**
  - Only the first `PRODUCT_SAVED` of an item (in the book's shared order) adds its opening stock, in the book and in the accounting audit.
  - A later save still updates the name, price and other details.
  - The shop computer and the hub refuse a second "new item" entry for an item they already hold.
- **Unchanged:** the same entry delivered twice was already counted once; receipts, sales, counts, cancellations and price edits all still count (tested: 40 + 25 + 25 − 12 + 12 − 3 = 87). Batches follow the stock figure, so they are right too. Costs do not read the opening quantity.
- No existing test changed its expected figures: the full suite passed unchanged after the fix.

## 6. Tara

- Tara resolves customers from the current book. After "Raju Sharma" becomes "Rajesh Sharma", "Rajesh" finds him and "Raju" does not.
- The old name is never kept as an alias automatically. Only the owner can choose to keep it, on the check screen.
- **A preview made before a rename cannot be confirmed.** A sale preview now includes the customer's name, so the preview hash changes when the name changes. Pressing Yes on an old preview gives "The details changed before you pressed Yes. Nothing was saved. Please say it again."
  - This is tested in a unit test and in the browser: the helper's Tara panel was left open while the owner renamed the customer.
- Tara cannot edit customers by voice or text.
- No other Tara rule changed: Bengali stays read-only, there is always a read-back and confirmation, and the model does no arithmetic.

## 7. Tests

| Test | What | Result |
|---|---|---|
| `tests/shop/customer-edit.test.ts` (new, 19 tests) | validation (Unicode names, phone formats, control characters, limits, unknown fields, id/money fields refused), permissions, money never moves, two-phone scenarios 1–8 and out-of-order delivery, the shop computer's checks (duplicate, cross-shop, unknown customer, denied helper, `me.denied`, gap and resume, restart, removed phone), the phone hub, Tara | 19 passed |
| `tests/shop/customer-edit-order.test.ts` (new, 5 tests) | an edit that arrives before its customer: shop computer with repeat and restarts, relay, phone to phone with a restart, no-computer hub; refusals unchanged | 5 passed |
| `tests/shop/opening-stock.test.ts` (new, 6 tests) | opening stock counted once: repeated delivery, a second "new item" entry, two phones, real movements unchanged, batches, the shop computer | 6 passed (4 of them failed before the fix) |
| `tests/shop/customer-permission.test.ts` (new, 4 tests) | the switched-off ability on the helper's phone: adding and changing refused before saving, still refused after an offline restart, a phone that has not heard yet keeps the old offline rule (the server refuses), same rule as the server and the owner never restricted | 4 passed |
| `e2e/customer-edit.mjs` (new, 57 checks; `npm run test:e2e:customer-edit`) | the 15-step journey (create, udhaar, part payment, edit, confirm, details, same balance, history, search by new name and number, another sale, restart offline, still there, second phone, both correct), plus: Save off with nothing changed, invalid mobile, empty name, Cancel / close asks first, Yes pressed twice saves once, two phones changing different fields offline, two phones changing the same field (both kept, only the owner chooses, then both phones agree), a stale Tara preview refused; the owner switches a helper's editing off on the Phones screen (read-back, Yes), the switch is still off after a reload, the helper's phone hides Edit after its sync, the helper gets `owner_only` from the API, and switching it back on brings Edit back; while it is off there is no New customer on the Udhaar page or in the billing and payment pickers, and an open form closes; an edit waiting for its customer is shown on Phones and in History, creates no customer, and applies once when the customer arrives | passed |
| `e2e/audit.mjs` | now also opens the edit form, its check screen (with a long mixed-script name), and the owner's helper switch with its read-back, at 320, 360, 390, 412, 768, 1366 and 1920 px in en/hi/bn | 2,890 notes (2,506 before the feature). From 320 to 768 px the new screens add only names the test typed. See section 11 |

## 8. Updating a shop that is already running

1. **Update the shop computer first.**
   - An old shop computer does not know `CUSTOMER_EDIT`. It would hold an edit from a new phone in quarantine, and that edit would not reach other phones.
   - The quarantined entry stays on the phone that made it, but it is not retried automatically.
2. **Then update the phones.**
   - The first time an updated phone opens, it reads the shop book again from the start, once (`pullVersion` 2). This fetches any edits it had skipped while it was old.
   - Entries it already has are skipped, so nothing is doubled.
3. **A phone still on the old app** ignores `CUSTOMER_EDIT` entries and keeps showing the old details until it is updated. Its money figures are not affected.
4. In no-computer mode, update the owner's phone (the hub) first, then the helpers' phones.

## 9. Files

- **New:**
  - `shared/core/ledger/customer.ts`: rules, cleaning, phone numbers, duplicates, the builder, the storage check (`refProblem`).
  - `frontend/src/components/retail/CustomerEdit.tsx`, `frontend/src/components/retail/HelperPermissions.tsx`
  - `tests/shop/customer-edit-order.test.ts`, `tests/shop/opening-stock.test.ts`
  - `tests/shop/customer-edit.test.ts`, `tests/shop/customer-permission.test.ts`
  - `e2e/customer-edit.mjs`
  - this document.
- **Changed:**
  - `shared/core/ledger/types.ts`, `schema.ts`, `permissions.ts`, `project.ts` (field merge, conflicts, first save counts once), `describe.ts` (history wording in en/hi/bn), `client.ts` (`denied` from both transports, one-time re-read, `listMembers`, `setMemberPermissions`, the local permission check), `hooks.ts` (`useCustomerRights`), `hub.ts` (`members()`, `me.denied`, storage check).
  - `shared/core/shop/accounting.ts`, `shared/core/shop/tara-commands.ts`, `shared/core/import/stage.ts`.
  - `backend/src/store.ts`, `docs/openapi.yaml` (`me.denied`).
  - `frontend/src/app/customers/page.tsx`, `frontend/src/app/review/page.tsx`, `frontend/src/app/devices/page.tsx` (the permission card, waiting changes), `frontend/src/app/history/page.tsx` (waiting filter), `frontend/src/components/retail/forms.tsx` and `Txn.tsx` (no New customer when switched off), `frontend/src/components/Shell.tsx` (the Review badge counts customer conflicts).
  - `e2e/audit.mjs`, `package.json`.
  - `docs/FEATURE_STATUS.md`, `docs/FINAL_APPLICATION_AUDIT.md`.

## 10. Limits (not done, or not proven)

- **The permission screen has one switch** (customers). Other abilities can still only be changed through the API, as before.
- **"Add and change customers" is one ability** (`edit_customer`, unchanged). Switching it off also stops the helper adding customers. The two cannot be switched separately.
- **A helper who is offline** learns that this was switched off only at the next sync. Customers added or changed meanwhile are refused on arrival and stay on that phone as refused (existing offline policy).
- **An edit whose customer never arrives** (the creating phone is lost before it syncs) stays "waiting" for ever. It changes nothing and creates no customer. It stays visible on the Phones screen and in History.
- **Bluetooth:** all nearby-link results come from simulated links (function calls); no real Bluetooth hardware was tested.
- **Opening stock:** a second "new item" entry already stored by an older shop computer before this fix is now ignored for stock, so such a shop would see its stock figure drop to the true value. We have no evidence any real shop has such an entry.
- **Physical phones:** not tested. Everything above is a browser simulation or unit tests.
- **No delete, no merge, no editing of balances or of the opening due.** These are out of scope on purpose. A wrong balance is still corrected with a new entry, as before.
- **The Review screen's customer conflict card is not in the layout audit**, because the audit's shop has no conflict. It is tested for function in `e2e/customer-edit.mjs` at 390 px only.
- **The Listen button** uses the browser's own voice, which may not have Hindi or Bengali on every phone (unchanged from before).

## 11. Regression

Run on 2026-12-23 and 2026-12-24 with a fresh `npm run build`, on top of the teammate's latest commit (ca3744e). The 7-width audit is from the earlier run (305cd8b); for the final cleanup the audit was rerun at 390 px, and the changed screens were checked at 320 px in Hindi and Bengali with no sideways overflow.

| Check | Before the feature (3087b12) | Now |
|---|---|---|
| Build, typecheck | passed | passed |
| Unit tests (vitest) | 1,282 passed, 0 failed, 21 skipped | **1,316 passed, 0 failed, 21 skipped** |
| Browser scripts | 19 passed | **20 passed** |
| UI audit, 390 px | 118 notes | 142 notes |
| UI audit, 7 widths | 2,506 notes | 2,890 notes |

- **Unit tests:** the 34 extra are `customer-edit` (19), `customer-edit-order` (5), `opening-stock` (6) and `customer-permission` (4). No test that existed before the feature was changed, removed or skipped.
- **Browser scripts:** customer-edit (new, 57 checks), judge, journey, install, scan, insights, import, workflows, finance-sync, desktop-keys, tara, offline-assets, peer, harness, api-contract (33 checks), https-check, audit, voice, voice-coldstart, voice-perf. Earlier notes said "20" and then "21" suites because they also counted the separate 7-width audit run.
- **UI audit:**
  - The audit shop now also has a helper, so more screens and names are listed.
  - At 390 px every note is a name or masked login the test typed, or the Open Food Facts credit.
  - The money report's narrow daily bars at 320 and 360 px, and the small desktop controls and decorative background at 1366 and 1920 px, were there before.
  - The desktop count varies a little between runs, because some controls are measured while they are still animating.
  - No sideways overflow, garbled text, console errors or failed requests at any width.
- **Not rerun:** the env-gated real-weights voice tests, A1 parity and the Python front-end test. This change does not touch them.
- **Load:** when the unit tests ran at the same time as four groups of browser tests, 9 timing-sensitive tests failed, and `voice-perf` timed out once. Both passed when run on their own. Run them alone.
