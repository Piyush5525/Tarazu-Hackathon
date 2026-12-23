# Backend architecture

## 1. The ledger is the only source of truth

```
UI screen / Tara / scan ──► command layer ──► EventData ──► command() (shared/core/ledger/client.ts)
                                                  │            signs, stores in IndexedDB (Dexie), outbox
                                                  ▼
                                         project(events)  (shared/core/ledger/project.ts)   pure, incremental
                                                  │  products · customers · stock · due · conflicts · status · effects
                                                  ▼
                               syncer (shared/core/ledger/syncer.ts) ◄──► /api/sync/[op] ──► backend/src/store.ts
```

- **Events are append-only.** `SALE`, `PAYMENT`, `CREDIT_GIVEN`, `STOCK_IN`, `STOCK_ADJUST`, batch events, `REVERSAL`, `RESOLUTION`, `BALANCE_SET`, `PRODUCT_SAVED`, `CUSTOMER_SAVED`, aliases, ….
  - A correction is a new event.
  - Competing absolute edits (`BALANCE_SET`, stock counts) become a `Conflict`, and the effective value is held as disputed until the owner writes a `RESOLUTION`.
- **Money and quantities:** integer paise and integer base units (`pc`, `g`, `ml`). The only multiplication is `mulDiv(a, b, c)` with half-up rounding. `lineTotal(qtyBase, ratePaise, rateBase)` prices a line.
- **Server** (`backend/src/store.ts`, `backend/server.mjs`):
  - shops, pairing codes (`INVITE_TTL_MS` 15 min), device revocation;
  - an event log with cursors;
  - validation of incoming events: schema, shop, device, role, duplicate operation keys, which are quarantined and visible in `/api/shop/quarantine`.
  - The Next.js routes `/api/shop/[op]`, `/api/sync/[op]`, `/api/health` and `/api/tara` are thin wrappers.
- **Deployment order:** events written by newer code (batch events, `payment.reconcile`, aliases) must be accepted by the server **before** phones send them. Update the server first, then the phones. An older server answers an unknown event kind with a `rejected` ack, which is a schema error, and quarantines it (`backend/src/store.ts`). The phone keeps the event locally and counts it under `sync.rejected`, but it is **not resent automatically**. So a phone that updates before the server produces rejected events. Always update the server first, and check `sync.rejected` is 0 after a rollout.

## 2. Command layers (all write through the same `command()`)

| Layer | File | Used by | Notes |
|---|---|---|---|
| Legacy builders | `shared/core/ledger/commands.ts` (`buildSale`, `buildMoney`, `buildStockIn`) | today's screens (`retail/Txn.tsx`, forms) | no batches |
| `ShopCommands` | `shared/core/shop/commands.ts` | tests; wiring is pending (F4) | batches, FEFO, GS1, write-offs, refunds, aliases, reconciliation, opening lots |
| `TaraCommands` | `shared/core/shop/tara-commands.ts` | TaraIntents, TaraGateway | typed commands (zod strict); **preview → `previewHash` → confirmation**; idempotency fingerprint; role checks; `stale_preview` when the book changed |
| `TaraIntents` | `shared/core/shop/tara-intents.ts` | TaraGateway (`requireSafetyProof: true`) | maps 18 intents to commands; refuses writes without the safety proof issued for exactly these slots (per-process nonce) |

**Bypass audit:** the legacy screens write directly with `command()`. These are manual entries that a person types and confirms on screen, so they are not assistant writes. The **assistant** path in the current UI (`TaraLocal.tsx` → `parseRules` → prefilled manual sheet) **does not pass through `assessCommand`, TaraGateway or the safety proof.** That is release blocker F1.

The command boundary cannot require a safety proof for manual entry without breaking manual entry. The enforcement point is therefore TaraIntents (`requireSafetyProof`), and every assistant write must go through the TaraGateway.

## 3. Assistant pipeline (deterministic; no model computes or writes)

```
text (typed | speech after review) ─► assessCommand (B1.1 safety; refuse / hard clarify are final)
   ─► draft answer? (session.ts DraftStore: TTL, scope shop/device/actor, one question)
   ─► read: arbitrateRead (B1.2) ─► TaraIntents.execute → {ok, data}
   ─► write: bind (B2: entities, numbers, units, amount roles B2.6, payment mode) ─► assessCommand again with verified entities
   ─► proposal {intent, slots, safetyProof, association, transaction: tarazu.tx/1}
   ─► run(proposal) → needs_confirmation {preview, previewHash} ─► person says Yes ─► run(..., confirmation) → done
```

- Bengali: reads only. Any non-read Bengali turn gets `bengali_writes_disabled`.
- The optional Ollama model (`/api/tara`, loopback only) only parses. Its output is checked against the sentence (`verifyAgainstUtterance`) and the safety verdict (`textVerdict`), and it never reaches the ledger without the same preview and confirmation.

## 4. Speech (optional)

```
microphone ─► recorder/audio.ts (16 kHz mono float32) ─► SpeechEngine ─► LocalWorkerProvider ─► tools/asr/worker.py (JSON lines over stdio)
   engines: faster_whisper (en) · ort_ctc + indicconformer_logmel_v1 (hi, bn)
   PackManager: staged atomic install, SHA-256 per file, licence.reviewed required, approvedForProduction=false
─► pathology checks (loops, length, script, score) ─► SpeechCommandFlow.review (raw kept, suggestions separate)
─► person edits / picks ─► submit ─► TaraGateway.handle (same path as typing)
```

- Contextual hotwords: off (`context-policy.ts`, `VALIDATED_CONTEXT_CONFIGS = []`).
- The worker blocks network access: there is a socket guard, and `HF_HUB_OFFLINE` is checked.

## 5. Analytics (System A)

`Tarazu_ML/System_A/live/LiveSystemA` turns the projection into daily series, batches, costs (owner only) and categories. It runs A1 → A2 → A3 incrementally, using a fingerprint per product. A4 is deferred and coalesced. It is meant to run in a Web Worker (`worker-entry.ts`) **after** a commit, never inside one.

Observed facts, forecasts and assumptions are kept apart through `DataQuality` codes.

## 6. Offline guarantees

- Every write works with no network.
- The service worker precaches the app, the catalogue and the decoder.
- The Tara gateway is pure TypeScript and runs on the phone.
- The only network paths are sync with the shop server and the optional local Ollama.
- The browser speech recogniser and remote TTS voices are disabled by default.
