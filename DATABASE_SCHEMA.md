# Database schema

## Server (SQLite, `backend/src/store.ts`; `PRAGMA user_version` = 2)
Version 1: `shops`, `members` (role owner|helper), `devices` (token hash, `revoked`, `last_seq`, `last_sync_at`), `invites` (single use, 15 min), `events` (`cursor` autoincrement, UNIQUE shop+event_id, shop+device+seq, shop+op_id; `body` JSON, `body_hash`), `quarantine`.
Version 2 (additive): `devices.pubkey`, `members.denied` (switched-off abilities), `events.via` (relay device), `meta` (server signing key), `audit` (activity history), `backups`.
A database from a newer build is refused; a database with no version is upgraded in place (tested with user data). WAL, `synchronous=FULL`, foreign keys on. Each push is one transaction.

## Phone (IndexedDB via Dexie, `shared/core/ledger/client.ts`)
`tarazu-retail-v1`: `events` (`n` cursor, `id`, `deviceId`, `seq`, `delivery`, `cursor`, `ev.opId`), `meta` (`creds`, `cursor`, `hub` state on an owner's phone). Version 2 adds the `ev.opId` index. Pending rows survive upgrades.

## Mapping the brief's entities
The business data is **event-sourced**: one append-only log, and every table below is a projection computed from it (same code on phone and server). That is why there is no mutable `stock` or `balance` column that two phones could disagree on.

| Brief entity | Where it lives |
|---|---|
| Users, shops, devices, memberships, permissions | tables `members`, `shops`, `devices`, `members.denied` |
| Products, aliases, units, min stock, buy/sell price | `PRODUCT_SAVED` events (`costPaise` owner-only) |
| Customers, opening balance | `CUSTOMER_SAVED` events |
| Sales, sale items, partial/mixed payment | `SALE` (lines, `totalPaise`, `paidPaise`) |
| Stock in, outgoing, counts, returns, damaged | `STOCK_IN` (with `supplier`), `SALE`, `STOCK_COUNT`, `STOCK_ADJUST` (`return`/`damaged`/`other`) |
| Credit, repayment, advance, correction | `CREDIT_GIVEN`, `PAYMENT`, negative balance = advance, `BALANCE_SET` |
| Reversal / refund | `REVERSAL` (undoes every leg once) |
| Conflicts and decisions | computed conflicts + `RESOLUTION` events (history kept) |
| Sync queue and cursors | phone `delivery` + `meta.cursor`; server `cursor` |
| Audit | `audit` table, `quarantine` |
| Backup metadata | `backups` table, `data/backups` |

**Not modelled as separate entities (pending):** suppliers as records (only a name on `STOCK_IN`), purchases as documents, product categories and variants, explicit discount and refund types (a discount is a lower line rate; a refund is a `REVERSAL`), language preference (kept on the phone by the frontend).
