# Frontend integration guide

> **Before integration.** This folder describes `system-ac/stabilization` before it was joined with the redesigned `main` on 2026-12-23. For what is on `main` now (screens, test results, open items) read [../FINAL_INTEGRATION_REPORT.md](../FINAL_INTEGRATION_REPORT.md).

**Audience:** the frontend developer who wires the finished backend and ML into the existing screens. No visual change was made by this work.

Import aliases (`tsconfig.json`):

- `@/core/*` → `shared/core/*`
- `@/ai/*` → `shared/ai/*`
- `@/backend/*` → `backend/src/*`
- inside `frontend/`, `@/` also resolves to `frontend/src`

House rules (CLAUDE.md):

- every string goes through `useT()` (en / hi / bn);
- 48 px targets;
- a Listen button on anything the person must understand;
- read-back before every save;
- big green Yes / red No;
- Lucide icons, no emoji.

All money is **integer paise**. Quantities are **integer base units**: `pc`, `g` or `ml`. Format money with `inr(paise)` and quantities with `qty(baseUnit, base, unitLabel)`; both are in `@/core/ledger/money`.

---

## 0. Release blockers in the current frontend (must be fixed before an offline release)

| # | Where | What is wrong | Replace with |
|---|---|---|---|
| F1 | `frontend/src/components/TaraLocal.tsx` → `submit()` / `act()` | Tara uses the **legacy** `parseRules` + `resolve` (and `/api/tara` for the model). It opens a prefilled manual sheet. It **never runs the independent safety layer** (`assessCommand`) on the client path. It has no B2 amount binding, no Bengali write gate and no draft hygiene. | §1 TaraGateway, running on the phone. |
| F2 | `TaraLocal.tsx` → `startMic()` uses `listen()` from `@/ai/voice/voice` | The browser recogniser is a **cloud** service in Chrome and Edge. The final transcript is **auto-submitted** (`if (fin) submit(tx)`) with no transcript review. | §3: local worker plus `SpeechCommandFlow` review. **Already disabled by default in shared code**: `recCtor()` returns null unless `NEXT_PUBLIC_TARAZU_BROWSER_SPEECH=1` is set, so `canListen()` is false and the mic button does not render. Do not set the flag in a release. |
| F3 | `@/ai/voice/voice` `speak()` | Remote TTS voices send shop text (names, amounts) to a server. | **Already fixed in shared code**: only `localService === true` voices are used. With no on-device voice, `speak()` returns silently. Show the text, which is already on screen. |
| F4 | Sale, stock, return and payment screens (`retail/Txn.tsx`, `retail/forms.tsx`) use `command()` from `@/core/ledger/client` | These write legacy events with **no batches, FEFO, write-offs or GS1**. System C's `ShopCommands` is tested but not used by any page. | §6 ShopCommands. This works today without it; the gap matters only for batch and expiry features. |
| F6 | `retail/Txn.tsx` sale sheet | The manual sale records only paid **full / none / partial**. There is **no CASH / UPI choice**, so no UPI source is recorded and owner UPI reconciliation has nothing to reconcile. | Add a mode step (CASH / UPI / UDHAAR). For UPI ask "Did the money arrive?" and pass `payment: {mode: "upi", source: "shopkeeper_attested"}` through `TaraCommands` `sale.cash` (§6). If it has not arrived, record UDHAAR. |
| F5 | `/insights` uses `insights()` from `@/core/ledger/insights` | System A (forecasts A1, reorder A2, expiry risk A3, performance A4) is not shown. | §9 LiveSystemA in a Web Worker. |

F1 and F2 are **safety** blockers. F6 is a **required-feature** blocker, because UPI recording is a stated requirement. F4 and F5 are **feature** gaps; today's screens still work without them.

---

## 1. Tara assistant (typed commands)

**Recommended: `TaraAssistant`** (`@/ai/tara/b2/assistant`) does the whole cycle below for you. It previews every write through the ledger, keeps one idempotency key per proposal, and voids the pending preview on any new turn.

```ts
import { TaraAssistant, type AssistantTurn } from "@/ai/tara/b2/assistant";
const tara = new TaraAssistant({ sink: clientSink(), shopId: creds.shopId, deviceId: creds.deviceId, actorId: creds.memberId, tzOffsetMin: 330 });
const turn: AssistantTurn = await tara.say(text);
// turn.kind: "answer" {intent, data} | "question" {clarification} | "refusal" {code, clarification}
//          | "preview" {preview, transaction, canConfirm} | "not_done" {code}
// green Yes (only if turn.canConfirm): const saved = await tara.confirm();  → {kind:"saved", eventIds, repeated} | {kind:"not_saved", code}
// red No: tara.reject();
```

Tests: `tests/b13/assistant.test.ts`. They cover confirmed writes, conservation of stock and dues, one Yes per preview, refusal of a stale preview, negation, approval-only, and a helper reading stock.

The lower-level gateway calls, for screens that need more control:

**Location:** `frontend/src/components/TaraLocal.tsx`. Replace the body of `submit()`. Keep the existing layout.

```ts
import { TaraGateway } from "@/ai/tara/b2/gateway";
import type { B2Result, TransactionProposal } from "@/ai/tara/b2/contract";
import { clientSink } from "@/core/shop/client-sink";
import { useShop } from "@/core/ledger/client";

// one per open Tara panel: drafts (unfinished questions) live inside it
const creds = useShop.getState().creds!;
const tara = new TaraGateway({ sink: clientSink(), shopId: creds.shopId, deviceId: creds.deviceId, actorId: creds.memberId, tzOffsetMin: 330 }); // shopId/deviceId/actorId scope the drafts

const r: B2Result = await tara.handle(text);          // never writes
switch (r.status) {
  case "read":     /* r.proposal.intent = GET_*; call tara.run(r.proposal) → {status:"ok", data} and show data */ break;
  case "clarify":  /* ask r.clarification.question[lang]; when r.clarification.script === "bn" show question.bn; show r.clarification.options as buttons */ break;
  case "refused":  /* show r.clarification.question; nothing to do */ break;
  case "proposal": { const pv = await tara.run(r.proposal, { idempotencyKey: newKey() });   // preview, not a write
    // pv.status === "needs_confirmation": show pv.preview.title / numbers / lines / warnings; disable Yes if pv.preview.blocking
    // Yes → await tara.run(r.proposal, { idempotencyKey: sameKey, confirmation: { previewHash: pv.previewHash } })  → "done" | "already_done" | "refused"
  }
}
```

- **Keys:** the idempotency key must be 6–48 characters of `[A-Za-z0-9_-]`, for example `crypto.randomUUID()`. A missing or invalid key gives `refused idempotency_key_required`. Use **one key per proposal**, reused for its preview and its confirmation. A retry with the same key returns `already_done`. The same key with a different request returns `refused idempotency_conflict`.
- **Option pick:** call `tara.handle(option.label)`. An ordinal such as "1" or "pehla" also works.
- **Cancel:** call `tara.handle("cancel")`. It returns `status:"read"` with `cancelledDraft: true`.
- **Validation:** every number shown must come from `pv.preview`, which the ledger computes, or from `r.proposal.transaction`, the contract `tarazu.tx/1` in `B2_6_FINANCIAL_ENTITY_BINDING.md`. Never compute totals in the UI.
- **Permissions:** the gateway uses `clientSink().role`. A helper gets `refused` with code `not_allowed` for owner-only commands such as profit or `RESOLUTION`. Cost data is never present in a helper's replies.
- **Offline:** fully local. No network is needed and the bundle grows by about 160 kB gzipped. The `/api/tara` Ollama model is optional; do not call it for writes.
- **Read results:** `handle()` returns `status:"read"` with a proposal; call `tara.run(r.proposal)` (no key needed for reads) to get `{status:"ok", data}`.
- **Loading and errors:** `handle()` is CPU-only work. It takes about 1–15 ms on a desktop; phone time has not been measured. It never throws for user text. `run()` can return `refused` with a code (§ API reference); show the localised message, never the raw code.
- **Read-back:** speak `pv.preview.title` with `speak()`, which uses on-device voices only, and show the green Yes / red No.

## 2. Clarification conversations

`r.clarification`:

- `code` (a `ValidationCode`)
- `slot` (`customer` | `product` | `variant` | `quantity` | `amount` | `payment_mode` | `upi_status`)
- `options?` (`{id, label}[]`, verified local candidates only)
- `question: {en, hi, hing, bn?}`
- `replyLang`
- `script?: "bn"`

The gateway keeps the verified fields and asks **one** question. Pass the person's next sentence to `handle()` unchanged.

- **Payment mode:** offer three big buttons whose labels send `"cash"`, `"UPI"` and `"udhaar"`.
- **`upi_status`:** ask whether the money actually arrived. Send `"yes received"` or `"not yet"`. A "yes" counts only for that exact draft, and it is the shopkeeper's word, not a bank check.
- **Bengali:** `bengali_writes_disabled` means Bengali entry cannot record anything yet. Offer the manual screen (§12) and say so in Bengali (`question.bn`).

## 3. Voice input (optional, offline)

```ts
import { SpeechEngine } from "@/ai/speech/engine";
import { SpeechCommandFlow } from "@/ai/speech/flow";
const flow = new SpeechCommandFlow(tara, { book: () => clientSink().book });
const tr = await engine.transcribe(clip, { lang });       // only if engine.availability(lang) says ready
const review = flow.review(tr);                           // show review.heard, review.risks, review.readback, review.suggestions
// person edits or picks a suggestion: flow.select(review.reviewId, candidateIndex, optionId)
const res = await flow.submit(review.reviewId, editedText); // → res.result is a normal B2Result (§1). Throws correction_required if review.requiresCorrection and the text was not changed
```

- **Availability:** a pack must be installed and its licence reviewed. **Today no real pack is approved** (`ML_AND_MODEL_REGISTRY.md`), so `availability()` is not ready. Hide the mic and show the typed input. This is the fallback in every case.
- **The engine** runs in the local ASR worker (`tools/asr/worker.py`) on a desktop. **No Android runtime exists yet** (`B3.7_Deployment/B3_7_ANDROID_POC_PLAN.md`).
- **Never** auto-submit. Never use `review.heard` without showing it. Contextual hotwords are off by default and must stay off.
- `res.status === "not_ready"`, `bengali_commands_not_ready`: a Bengali voice command cannot be used yet.

## 4. Transcript review screen

Show these fields:

- `review.raw`: the model's words, never rewritten;
- `review.risks`, each with a localised explanation: negation, confusable number, amount, quantity, UPI not bank-verified, very short, pathology;
- `review.readback.amountsPaise` and `review.readback.quantities`, read aloud;
- `review.suggestions`, as tap-to-pick chips.

Yes is disabled while `review.requiresCorrection` holds and the text is unchanged. Expired reviews (`expiresAt`) must be recorded again.

## 5. Customer and product suggestions

- The gateway gives `clarification.options` for ambiguous names. These are only verified local entities and verified aliases.
- Speech suggestions come from `review.suggestions` and never auto-apply.
- On a typed screen, use `findEntities(text, book)` from `@/ai/tara/b2/entities` for search-as-you-type. Show `resolution !== "exact"` results as suggestions only.
- Owner alias management: `ShopCommands.setCustomerAlias({opId, customerId, alias, remove?})` returns `collidesWith[]`. Warn when that list is not empty.

## 6. Transaction preview, cash, UPI, udhaar, payments, refunds

The **assistant path** is `tara.run(proposal)` → `needs_confirmation` → confirm (§1). It uses `TaraCommands`:

- `sale.cash`
- `sale.credit`
- `payment.record`
- `stock.receive`
- `sale.return`

**Manual screens** can use the same safe command layer without the assistant:

```ts
import { TaraCommands } from "@/core/shop/tara-commands";
const cmds = new TaraCommands({ sink: clientSink(), tzOffsetMin: 330 });   // the sink carries role and book; the event signer adds device/actor
const pv = await cmds.execute({ command: "sale.credit", input: { customerId, lines: [{ productId, qtyBase }], paidPaise: 0 }, idempotencyKey });
// show pv.preview, then: cmds.execute({ ...same, confirmation: { previewHash: pv.previewHash } })
```

Payment inputs (`payIn`):

- `{mode: "cash"}`
- `{mode: "upi", source: "shopkeeper_attested" | "customer_screen_seen" | "app_notification_seen" | "bank_statement"}`

UDHAAR is `sale.credit` and needs a customer. These are the **only** three modes.

- **UPI pending or failed:** do not record a UPI sale as paid. Record it as udhaar, or wait. `ShopCommands.reconcilePayment({opId, targetId, status: "matched" | "failed"})` is the owner's later reconciliation; `upiReconciliation(book)` from `@/core/shop/payments` lists the items.
- **Repayment:** use `payment.record` only. It never touches stock and never creates a sale. Paying more than the amount due puts `payment_exceeds_due` in `preview.blocking` (and the warning `PAYMENT_EXCEEDS_DUE`) unless `allowAdvance: true` is passed.
- **Refund:** `sale.return` needs the exact bill (`saleEventId`). Helpers are blocked unless the owner enabled the policy with `setRefundPolicy({enabled, maxPaise})`. The refund amount comes from the original bill.
- **Errors:** `refused.code` is one of `ErrorCode` in `tara-commands.ts`: `stale_preview` (the book changed, so preview again), `not_allowed`, `invalid_input`, `not_found`, `confirmation_required`, `idempotency_conflict`, `partial_transaction`, `analytics_unavailable`, …. Preview-level problems are listed in `preview.blocking` (for example `payment_exceeds_due`, `not_a_upi_payment`, `already_reversed`) and `preview.warnings`. Show them; never clamp.

## 7. Inventory, barcode scanner, batches and expiry

These are already specified in detail in `docs/reports/SYSTEM_AC_FRONTEND_HANDOVER.md`. Use that file; it is not repeated here. It covers:

- the scanner lifecycle (`Scanner`, `CameraController`, `ScanSession`);
- `cmd.scan()` lookup states;
- `setupProduct` after a public suggestion;
- `receive` with batch, expiry and GS1;
- `previewSale` with a FEFO suggestion, `completeSale` with `alloc`;
- `writeOff`, `correctDate`, `setBatchStatus`, `recountBatches`;
- opening lots (`planOpeningLots` / `applyOpeningLots`);
- the IndexedDB catalogue install, verify and count;
- the ODbL attribution.

Rules:

- A public catalogue hit is a **suggestion**. The person must confirm the name, unit and price.
- MRP, expiry, cost and stock are never filled in from the catalogue.
- Disputed stock is never moved to another batch.
- Offline: the decoder WASM and the catalogue are precached by the service worker. `npm run test:offline-assets` proves this with the server stopped.

## 8. Sales and analytics dashboards

- Today: `insights(book, now)` from `@/core/ledger/insights`, already used by `/insights`.
- Money by mode: `paymentSummary(book, from, to)` from `@/core/shop/payments`. It gives:
  - `cashPaise`
  - `upiPaise`
  - `udhaarGivenPaise`
  - `unlabelledPaidPaise`
  - `repaidCashPaise`
  - `repaidUpiPaise`
  - …
- Profit is owner only: `tara.run` with `GET_PROFIT`, or `report.profit` through `TaraCommands`. Show `COST_UNKNOWN` where a cost is missing. Never estimate a cost.
- Label every figure as **recorded**, **forecast** or **assumed**, following the `DataQuality` codes.

## 9. Demand forecasts, reorder and expiry risk (System A)

```ts
import { createLiveHandler } from "../../Tarazu_ML/System_A/live";   // run inside a Web Worker (worker-entry.ts)
// main thread: post {type:"refresh", book events…}; worker replies with LiveRun (changed products, plans, alerts, DataQuality per product)
```

The API is documented in `docs/reports/SYSTEM_A_LIVE_INTEGRATION.md`:

- `LiveSystemA.refresh(book, asOf)`
- `analytics()`
- `setViewer("helper")`, which strips costs
- `invalidate()`

Call `refresh` **after** a commit, never inside it. The refresh is incremental: one sale recomputes one product. Every `DataQuality` warning must be shown:

- `INSUFFICIENT_HISTORY`
- `LEAD_TIME_ASSUMED`
- `COST_UNKNOWN`
- `STOCK_DISPUTED`
- …

A forecast is a forecast. Do not show it as a fact.

## 10. Owner and helper controls

| Action | Call |
|---|---|
| Role | `roleOf()` and `useShop().creds.role` from `@/core/ledger/client` |
| Invite | `createInvite("helper")` → `{code, expiresAt}` (15 min) |
| Devices | `listDevices()`, `revokeDevice(deviceId)` |

These rules are enforced in the command layer, not only in the UI:

- a helper never sees costs or profit;
- a helper cannot write `RESOLUTION`;
- a helper's refunds follow `setRefundPolicy`.

Hiding a button is cosmetic only; the backend still refuses.

## 11. Sync status, backup and restore

| Action | Call |
|---|---|
| Sync state | `useShop((s) => s.sync)` → `{state, pending, rejected, …}`; `syncNow()`; `syncSoon()` |
| Delivery of one event | `deliveryOf(eventId)` |
| Sync conflicts | `tara.run` with `GET_SYNC`, or the `sync.status` command. It returns conflicts and quarantined duplicates. **Show conflicts side by side. Only the owner resolves them.** |
| Backup | `exportBackup()` → text |
| Restore | `restoreBackup(text)` → `{added, duplicates, invalid, foreign}`. Show all four numbers. |
| Storage health | `readiness()` |

Offline: every write lands in IndexedDB first, then the outbox syncs when the server is reachable.

## 12. Manual fallback

Every assistant feature has a manual screen that already exists:

- counter / sale
- stock
- customers / payment
- scan

When Tara refuses, asks something the person cannot answer, has Bengali writes disabled, or has no speech pack, show a button "Do it by hand" that opens the matching existing screen. Prefill it only from `r.proposal.transaction` fields that are **not null**.

## 13. Language-pack settings (speech)

```ts
import { PackManager, parseManifest } from "@/ai/speech/packs";
```

- `plan(m)`: space needed
- `install(m, {signal, onProgress})`: staged and atomic, with a SHA-256 check per file
- `status(m, {full})`
- `remove(m)`

`SpeechEngine.unload()` frees memory when the person switches language. Only one model is loaded at a time.

- A manifest with `license.reviewed: false` is **refused**.
- `approvedForProduction` is the literal `false`.

So the settings screen should currently show "Voice packs: not available yet" and offer typed input.

## 14. Loading, error and offline states (summary)

| State | Source | UI |
|---|---|---|
| shop not open | `useShop().phase !== "ready"` | spinner, then the pairing screen |
| storage full | `SaveError("storage_full")` from `command()` | plain message: nothing saved, free space |
| server unreachable | sync state `offline`/`error` | "Saved on this phone. Will send when connected." |
| stale preview | `refused stale_preview` | preview again; never auto-confirm |
| model pack missing | `engine.availability(lang)` not ready | hide the mic, keep typing |
