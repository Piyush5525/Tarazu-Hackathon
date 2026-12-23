# B1.2 architecture

```
sentence (+ optional classifier proposal, pending-draft flag, receipt references)
  -> B1.1 safety verdict (assessCommand)
        negation, bypass, bulk, repeat, context, payment mode, cancel (pure phrase + real draft)
        read enquiry -> arbiter (supportedReads / specificReads / arbitrateRead)
        write        -> category, entities, quantities, amounts, payment status
  -> B2 binding (names, ids, owner aliases, barcodes, dates, quantities, paise)
  -> verdict AGAIN with the verified entities
  -> proposal + safety proof -> TaraIntents (requireSafetyProof) -> TaraCommands
        role, entity existence, preview hash, idempotency, ledger
```
Nothing here trains, calls a network, or uses a score. All of it runs in the existing TypeScript bundle.

## New and changed files
`shared/ai/tara/arbiter.ts` (new), `tok.ts` (new; token helpers moved out of `safety.ts`), `safety.ts`, `b2/gateway.ts`, `b2/bind.ts`, `b2/entities.ts`, `b2/payment.ts`, `b2/clarify.ts`, `b2/contract.ts`, `shared/core/ledger/{types,schema,project,describe}.ts` (`CUSTOMER_ALIAS`), `shared/core/shop/commands.ts` (`setCustomerAlias`). No frontend file changed.

## Gateway behaviour added
- `handle` passes `hasDraft` (a live draft of this shop + device + person) and `receiptRefs` to the safety layer. A pure cancel with a draft drops that draft only and returns `status: "read"`, `cancelledDraft: true`.
- Read slots bind a customer **only** from an exact B2 match (full name, id, owner alias); the B1.1 cross-script skeleton match no longer fills a read slot.
- `GatewayEnv.receiptRefs` maps a spoken reference to a sale event id; the ledger has no receipt number, so the caller owns the mapping.

## Index maintenance (Phase 7)
`productIndex` is cached per `book.products` Map. A sale uses the fast projection path, which keeps the Map, so the index survives (tested). A product save, sync ingest or any non-fast event builds a new Map, which used to force a full rebuild. Now the previous index is kept and a per-product signature diff is applied (`addProduct` / `removeProduct`) when at most max(50, 25 %) products changed; the result equals a full rebuild (tested). The older projection's cache entry is dropped so it cannot see the newer index. `customerIndex` is small and still rebuilt.

## Measurements: desktop only (one Windows laptop, Node 24; `b2-measurements.json`)
| products | full build | incremental (one edit) | full build, same book | entity lookup p50 / p95 | safety verdict p50 / p95 |
|---|---|---|---|---|---|
| 100 | 7.13 ms | 0.42 ms | 2.96 ms | 0.073 / 0.115 ms | 0.647 / 1.131 ms |
| 1,000 | 40.26 ms | 1.28 ms | 35.33 ms | 0.123 / 0.237 ms | 2.364 / 4.701 ms |
| 5,000 | 146.66 ms | 3.3 ms | 188.5 ms | 0.128 / 0.263 ms | 4.228 / 7.9 ms |
| 20,305 | 686.94 ms | 12.66 ms | 653.25 ms | 0.119 / 0.331 ms | 14.675 / 25.22 ms |

Arbitration alone: p50 0.014 ms, p95 0.045 ms. Numeric analysis p50 0.037 ms. The largest book holds 20,305 distinct names, not the full 22,008 catalogue rows. Heap deltas are noisy and not quoted. Gateway bundle (esbuild, minified): 675,465 bytes, **161,772 gzip**, 134,353 brotli; zod is 454,090 of that and already ships with the app; B2 modules 78,375, safety+arbiter+bridge 57,271.

**Phone: not measured.** No phone number exists. To measure, open the app on the phone, load a shop of the real size and time `TaraGateway.handle` and the first index build with `performance.now()`; report the device model next to the numbers.

## Limitations
- Vocabulary is authored by me; unlisted phrasings fall to a question, not a guess.
- Hindi and Roman Hindi names need an owner-created alias to be exact; the app has no UI for creating one (backend command only).
- `CANCEL` is returned as a non-writing action; a UI must map it to "drop the draft".
- Old servers reject `CUSTOMER_ALIAS` events; update the server before the phones.
- The receipt mapping is supplied by the caller; the app must build it from its own bill numbers.
