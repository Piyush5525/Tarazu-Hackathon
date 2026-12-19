# Architecture

```
Phone A (PWA + IndexedDB) ─┐                     ┌─ SQLite (WAL, synchronous=FULL)
                           ├─ HTTPS on LAN ──► server.mjs (Next + route handlers)
Phone B (PWA + IndexedDB) ─┘                     └─ Ollama qwen3:1.7b on 127.0.0.1:11434 (never exposed)
```

## Events
Append-only, immutable. Kinds: `PRODUCT_SAVED, CUSTOMER_SAVED, SALE (multi-line, atomic), STOCK_IN, STOCK_ADJUST, CREDIT_GIVEN, PAYMENT, STOCK_COUNT, BALANCE_SET, REVERSAL, RESOLUTION`.
Money in integer paise; quantity in integer base units (milli). No floats. Half-up rounding via BigInt `mulDiv`.
Each event carries `{id, deviceId, seq, vv, actor, role, opId, data}`. `vv` = vector clock (deviceId → max seq seen, including own).

## Projection
`project(events)` is a pure function of the event **set**: order and duplication of delivery do not matter (property-tested with shuffled/duplicated 3-device worlds).
- Movements (sale, stock in, payment, credit) are deltas and always merge exactly once.
- Absolute edits (`STOCK_COUNT`, `BALANCE_SET`) that are concurrent with another absolute or with a movement are **contested**. The book shows the last uncontested figure, and the conflict appears in Review with each side's name and number.
- `RESOLUTION` is valid only from the owner and only if its `vv` covers every proposal. It sets `value + movements it had not seen`. A later proposal makes it stale and reopens the dispute.
- Flags (never clamped): `oversold` (stock < 0), `dup_payment` (same customer + amount, ≤10 min across devices or ≤60 s), `dup_reversal` (at most one effective reversal per original).
- Total order is `(sum(vv), id)`, a linear extension of causality. Wall clocks are display only.

## Sync
Push: per-device contiguous `seq`; server validates zod schema, actor, device, role; returns per-event ack `accepted | duplicate | rejected | quarantined | gap`. Same id with different content is quarantined. Pull: cursor-paged, role-redacted (helper never receives cost). A push never advances the pull cursor. Lost ack is safe (duplicate on retry).

## Auth
Owner creates the shop. Invite = single-use, 15-minute, 8-char code. Join returns a random bearer token (stored hashed). Revoked device → 403 and its later events are refused. Origin check, `no-store`, no cookies. Only the owner may write `RESOLUTION` and cost data.

## Client
`command()` stamps + stores atomically, returns after commit; Web Lock + opId prevent double-submit; quota pre-check; backup export / validated restore. Service worker precaches built assets + 8 routes, never `/api/*`.

## Tara Local
Parse → validate → preview → confirm → one command. Rules parser first (phone and server). If not confident, Ollama `/api/chat` with a JSON schema, `temperature 0`, zod re-validation, allowlisted intents. A guard drops any slot not present in the utterance. The model never computes: totals in the preview come from the ledger code. Nothing is written without the read-back sheet "Yes, save".
