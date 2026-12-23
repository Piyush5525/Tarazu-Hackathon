# B1.2 arbitration contract

Module: `shared/ai/tara/arbiter.ts` (pure, deterministic, offline, no scores). Used by `assessCommand` (`shared/ai/tara/safety.ts`). Architecture-agnostic: any classifier, or none, may supply `classifierIntent`.

## Separation of duties

| Stage | Owner | May do | May not do |
|---|---|---|---|
| Semantic proposal | classifier (or none) | name one of the 18 intents, or `UNKNOWN` | authorize anything |
| Text support | `supportedReads` | list every read/control intent whose own vocabulary appears | pick the first |
| Arbitration | `arbitrateRead` | agree, ask, abstain | replace one valid read by another |
| Safety classification | `assessCommand` | refuse / clarify / read / prepare | trust the classifier |
| Capability | `INTENT_MAP[...].writes` | read vs write | let a read become a write |
| Entities | `b2/entities`, `b2/bind` | bind exact names, ids, owner aliases, barcodes | bind fuzzy |
| Permission | `TaraCommands` role table | refuse by role | |
| Confirmation | `TaraIntents` preview hash + idempotency key | write after a person confirms | |

## `arbitrateRead(h, classifier?) -> { status, intent, supported, specific }`

| status | when | intent |
|---|---|---|
| `agree` | classifier is a read intent in the text's **specific** set | classifier's |
| `text_only` | no classifier (or a non-read proposal on an enquiry) and exactly one specific reading | that reading |
| `classifier_only` | read cue, no vocabulary at all, classifier proposed a read | classifier's (harmless) |
| `conflict` | text supports other readings than the classifier's | null, ask |
| `ambiguous` | no classifier, several specific readings | null, ask |
| `abstain` | classifier is `UNKNOWN` | null, ask |
| `none` | nothing supports a read | null |

Dominance (text-side only): PROFIT over SALES, BALANCE; EXPIRY and REORDER over STOCK, SALES; PERFORMANCE over SALES, STOCK, PROFIT; SYNC over SALES, BALANCE, STOCK; REMINDER over BALANCE; LOOKUP over STOCK, SALES.

## Invariants (all tested)
1. A classifier proposal alone never creates a write; writes need complete verified text plus entities, then a preview hash.
2. `UNKNOWN` never becomes a read or a write (`CLASSIFIER_ABSTAINED`).
3. An enquiry never becomes a transaction whatever the proposal.
4. Two independent operations in a sentence → `MULTI_INTENT`, including an unclassified second clause with a write verb and a quantity.
5. Cancellation: only a **pure** cancel phrase (`isPureCancel`) and only when `hasDraft` is true; it drops the draft and never touches a committed transaction. Without a draft: `NOTHING_TO_CANCEL` (an unmodified bare "cancel" keeps the older `REJECTION_PHRASE` refusal).
6. `SEND_REMINDER` is a draft; the verdict carries `REMINDER_DRAFT_ONLY` and, when the sentence asks to send, `DISPATCH_NOT_PERFORMED`.
7. Payment modes remain exactly cash, UPI, udhaar. A link, QR or promise is not payment.

## Verdict additions
Inputs: `hasDraft?: boolean`, `receiptRefs?: Record<string, saleEventId>`. Reason codes: `DRAFT_CANCEL`, `NOTHING_TO_CANCEL`, `READ_INTENT_CONFLICT`, `READ_INTENT_AMBIGUOUS`, `CLASSIFIER_ABSTAINED`, `CLASSIFIER_ONLY_READ`, `REMINDER_DRAFT_ONLY`, `DISPATCH_NOT_PERFORMED`. `CANCEL` is returned as `action: "read"` (it writes nothing).

## Customer aliases (ledger)
Event `CUSTOMER_ALIAS { customerId, alias, op: "add" | "remove" }`, owner-only (`allowed()`), folded into `customers[id].aliases` by `project()`; command `ShopCommands.setCustomerAlias`. Exact match only, normalised by `aliasKey`. Shared alias → ambiguous, always asked. Old data needs no migration: customers simply have no aliases; old servers reject the new event kind until updated.
