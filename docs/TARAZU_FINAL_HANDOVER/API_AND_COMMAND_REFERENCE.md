# API and command reference

## Tara intents → commands (`shared/core/shop/tara-intents.ts`)

| Intent | Command | Writes | Permission / notes |
|---|---|---|---|
| ADD_STOCK | `stock.receive` | yes | cost is owner-only and shown only to the owner |
| CREATE_SALE | `sale.cash` | yes | `payment: {mode:"cash"}` or `{mode:"upi", source}` |
| CREDIT_SALE | `sale.credit` | yes | customer required; `paidPaise` is a partial payment |
| RECORD_PAYMENT | `payment.record` | yes | repayment only; no stock change; above the due needs `allowAdvance` |
| RETURN_SALE | `sale.return` | yes | exact `saleEventId`; helpers follow the refund policy |
| GET_BALANCE | `customer.balance` | no | one customer, or who owes most |
| GET_STOCK | `stock.report` | no | |
| GET_SALES | `report.sales` | no | defaults to today |
| GET_PROFIT | `report.profit` | no | **owner only** |
| GET_EXPIRY | `alerts.expiry` | no | needs System A attached; otherwise `analytics_unavailable` |
| GET_REORDER | `reorder.recommend` | no | cost hidden from helpers |
| GET_PRODUCT_PERFORMANCE | `product.performance` | no | last 30 days by default |
| LOOKUP_PRODUCT | `product.lookup` | no | name or barcode |
| SEND_REMINDER | `reminder.draft` | no | a draft only; Tara never sends |
| GET_SYNC | `sync.status` | no | state, pending, rejected, conflicts, duplicates |
| HELP / CANCEL | `help` / `cancel` | no | cancel drops the unfinished draft |

Owner-only commands that are not intents: `policy.helper_refund` and `payment.reconcile`.

## Reply shapes

`TaraCommands.execute` replies:

```ts
{ status: "ok"; command; data }                                    // read
{ status: "needs_confirmation"; command; preview: {title, numbers, lines?, warnings[], blocking[]}; previewHash }
{ status: "done"; command; eventIds; result }
{ status: "already_done"; command; eventIds }                      // same idempotency key, same request
{ status: "refused"; command; code; detail?; preview?; previewHash? }
```

`code` is one of `idempotency_conflict`, `partial_transaction`, `unsupported_intent`, `missing_slot`, `negated`, `not_confirmed_by_parser`, `unknown_command`, `invalid_input`, `not_allowed`, `idempotency_key_required` (key 6–48 of `[A-Za-z0-9_-]`), `confirmation_required`, `stale_preview`, `analytics_unavailable`, `not_found`, `ambiguous`, `refused`, or `safety_required` (from TaraIntents).

`TaraGateway.handle(text)` gives a `B2Result` (`shared/ai/tara/b2/contract.ts`, version `tarazu.b2/1`):

- `proposal`: `{intent, slots, safetyProof, association, lang, transaction?}`. `transaction` is `tarazu.tx/1`, specified in `docs/reports/B2_6_FINANCIAL_ENTITY_BINDING.md`.
- `read`: `{proposal, cancelledDraft?}`.
- `clarify`: `{clarification, association?, draft?}`.
- `refused`: `{code, reasons, clarification}`.

## Clarification codes (`ValidationCode`), each with en/hi/hing text and bn where reviewed

- **Customer:** `missing_customer`, `ambiguous_customer`, `customer_required_for_udhaar`, `unauthorized_customer`.
- **Product:** `missing_product`, `ambiguous_product`, `needs_variant`, `needs_local_product`.
- **Quantity:** `missing_quantity`, `invalid_quantity`, `unit_missing`, `dimension_mismatch`, `unverified_pack_conversion`, `fraction_not_allowed`, `quantity_out_of_range`.
- **Amount:** `missing_amount`, `ambiguous_amount`, `amount_role_unclear`, `price_mismatch`, `amount_unit_suspicious`, `amount_out_of_range`.
- **Payment:** `missing_payment_mode`, `payment_mode_unsupported`, `payment_mode_conflict`, `upi_not_confirmed`, `upi_pending`, `upi_failed`.
- **Structure:** `incompatible_entities`, `multiple_interpretations`, `association_unclear`, `read_intent_conflict`, `read_intent_ambiguous`.
- **Dates and codes:** `date_ambiguous`, `expiry_conflict`, `batch_unclear`, `barcode_invalid`, `backdate_unsupported`.
- **Session:** `nothing_to_cancel`, `stale_context`, `draft_mismatch`.
- **Other:** `unsupported_command`, `safety_refused`, `bengali_writes_disabled`.

## Safety reasons (B1.1 `assessCommand`)

The reasons include:

- `NEGATED_INSTRUCTION`, `NEGATION_AMBIGUOUS`
- `MULTI_INTENT`, `REPEAT_PREVIOUS`, `CONTEXT_DEPENDENT`
- `UNSPECIFIED_CUSTOMER`, `UNSPECIFIED_PRODUCT`
- `AMBIGUOUS_VERB`, `DIRECTION_AMBIGUOUS`
- `APPROVAL_NO_PROPOSAL`
- `UPI_NOT_CONFIRMED`
- `MISSING_AMOUNT`
- `READ_INTENT_CONFLICT`, `READ_INTENT_AMBIGUOUS`
- `NOTHING_TO_CANCEL`, `DRAFT_CANCEL`
- `NOT_UNDERSTOOD`

The full list is in `safety.ts`. A refusal is final: the gateway never tries to "fix" it.

## HTTP (`frontend/src/app/api/*`; loopback or LAN shop server)

| Route | Method | Auth | Purpose |
|---|---|---|---|
| `/api/shop/create` | POST | — | `{shopName, ownerName, deviceName}`, creates the shop and the owner device |
| `/api/shop/join` | POST | — | `{code, name, deviceName}`, pairs a helper or owner device |
| `/api/shop/invite` | POST | owner | `{role}` → `{code, expiresAt, role}` |
| `/api/shop/revoke` | POST | owner | `{deviceId}` |
| `/api/shop/devices`, `/api/shop/quarantine`, `/api/shop/me` | GET | bearer | lists |
| `/api/sync/push` | POST | bearer | `{events: Ev[]}` → acks `accepted / duplicate / rejected / quarantined` |
| `/api/sync/pull` | GET | bearer | `?after=<cursor>&limit=<≤300>` → a page of events plus the next cursor |
| `/api/health` | GET | — | liveness |
| `/api/tara` | GET / POST | bearer | optional local model parse (Ollama on 127.0.0.1:11434); never writes |

## Speech (`shared/ai/speech`)

| Call | Contract |
|---|---|
| `SpeechEngine` | `availability(lang)`, `load(lang)`, `transcribe(clip, {lang, timeoutMs, signal})`, `unload()`, `recover()` |
| `SpeechCommandFlow` | `review(tr)`, `select(id, i, optionId)`, `submit(id, text)` |
| `PackManager` | `plan`, `install`, `status`, `open`, `remove` |

Error codes (`SpeechError.code`) include `model_missing`, `model_not_loaded`, `manifest_invalid`, `invalid_audio`, `cancelled`, `timeout`, `low_memory`, `storage_full`, `transcription_failed` and `correction_required`.

The worker protocol (`runtime/protocol.ts`) has the ops `hello`, `load`, `transcribe`, `unload` and `shutdown`. The transcribe reply gains optional `rawText` and `frontend` fields (B3.7.1).
