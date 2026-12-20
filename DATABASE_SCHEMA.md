# Database schema

## Server (SQLite, `backend/src/store.ts`; `PRAGMA user_version` = 3)
Version 1: `shops`, `members` (role owner|helper), `devices` (token hash, `revoked`, `last_seq`, `last_sync_at`), `invites` (single use, 15 min), `events` (`cursor` autoincrement, UNIQUE shop+event_id, shop+device+seq, shop+op_id; `body` JSON, `body_hash`), `quarantine`.
Version 2 (additive): `devices.pubkey`, `members.denied` (switched-off abilities), `events.via` (relay device), `meta` (server signing key), `audit` (activity history), `backups`.
Version 3 (additive): `members.granted` (opt-in view abilities), read models `day_summary` (daily totals), `reversed`, `summary_state` (cursor of the last event folded in). **The read models are never the source of truth**: they are rebuilt from `events` by cursor and are checked equal to a full rebuild by tests; deleting them loses nothing.
Before any upgrade of a database that holds data, a verified copy is written to `backups/pre-upgrade-vX-to-vY-*.sqlite`; `TARAZU_NO_AUTO_MIGRATE=1` forbids automatic upgrades; `npm run db:check -- <db>` rehearses on a copy (counts, every event byte-for-byte, every balance, restore). All upgrades so far only add columns and tables.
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

**Added in Phase 1.5 (events, same log):** suppliers (`SUPPLIER_SAVED`), purchases as documents (`PURCHASE`: supplier, lines with unit and quantity, owner-only costs, paid amount, invoice reference; adds stock; reversible), supplier payments (`SUPPLIER_PAYMENT`, owner only), categories (`CATEGORY_SAVED`, `categoryId` on products), variants (`variantOf`, `variantLabel`; each variant is a product with its own stock), explicit unit conversions (`UNIT_CONVERSION`). Supplier balance owed = sum of non-reversed purchase totals minus supplier payments and amounts paid at purchase, computed by `buildCatalog` (`shared/core/ledger/catalog.ts`).

**Still not separate entities:** explicit discount and refund types (a discount is a lower line rate; a refund is a `REVERSAL`), language preference (kept on the phone by the frontend), purchase orders (only completed purchases are recorded).
