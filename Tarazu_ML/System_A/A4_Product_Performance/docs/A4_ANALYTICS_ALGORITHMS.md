# A4 algorithms, thresholds and boundaries

All thresholds are in `A4Config` (`src/config.ts`) and can be overridden.

## Periods
`today`, 7, 15, 30, 90 days, or `{from,to}`. Windows end on the last complete day. `today` is its own report, flagged partial, compared with the same weekday last week. Each report carries observed values and *estimated* values (for days without a trustworthy observation) separately.

## Growth
Signed basis points: `sign × mulDiv(|diff|, 10000, previous)`, half-up. Withheld, with a reason code, when the comparison is not fair: `PREVIOUS_PERIOD_INCOMPLETE`, `PREVIOUS_PERIOD_ZERO`, `CURRENT_PERIOD_PARTIAL`, `PRODUCT_NEW_IN_PERIOD`, `FEW_OPEN_DAYS`.

## ABC (default 80 / 15 / 5)
Rank by value (revenue, or gross profit for the owner when profit is reliable), ties by units then `productId`. Let *before* be the cumulative share **before** the product. `A` if *before* < 80%, else `B` if < 95%, else `C`. So the product that crosses 80% is still A. Compared exactly with BigInt, no float rounding. Total 0 gives class `null`. Insensitive to input order (property-tested).

## XYZ (CV in basis points)
X ≤ 5000, Y ≤ 10000, else Z. Uses days that are `sold` or `zero_sale` only (stockout days excluded). Needs ≥ 28 such days, else `unknown`. If more than 50% are zeros the series is intermittent and the CV is taken on weekly sums of weeks with ≥ 6 observed days (needs ≥ 8 such weeks).

## FSN
* `new`: listed < 28 days (never called dead).
* `unknown` (`INSUFFICIENT_AVAILABILITY`): fewer than 10 in-stock days.
* `N`: no sale and ≥ 45 in-stock days since the last sale (stockout time does not count against a product).
* Otherwise velocity per in-stock day is ranked among peers (same category and base unit, else shop-wide). `F` if rank ≥ 75th percentile (inclusive), else `S`. Fewer than 5 peers gives `unknown` (`FEW_COMPARABLE_PRODUCTS`). The peer pool is fixed up front, so the result does not depend on iteration order.

## Segments
ABC × XYZ gives a policy code (AX → `AUTO_REPLENISH_TIGHT` … CZ → `REVIEW_RANGE`). Any unknown part gives `COLLECT_MORE_DATA`.

## Inventory metrics
Closing stock, average stock (with the basis it was computed on), velocity per in-stock day, days remaining, sell-through, turnover, excess (cover > 45 days), understock (cover < 7 days), stockout risk, expiry-adjusted stock (from A3 when supplied).

## Profit metrics (owner only)
Gross profit, margin, coverage, **GMROI** = gross profit ÷ average inventory cost, ×100, only with ≥ 28 days and a time-aligned average. Reliable only when coverage ≥ 90%. Otherwise the numbers are still shown but flagged, and never used for ABC-by-profit or low-margin advice. Opening stock and uncosted receipts have unknown cost; that lowers coverage honestly.

## Recommendations
Action ranks: `REORDER_URGENTLY` 1, `PRIORITISE_EARLIER_EXPIRING_BATCHES` 2, `REVIEW_EXPIRY_LOSS` 3, `INCREASE_STOCK` 4, `REDUCE_STOCK` 5, `REVIEW_DEAD_STOCK` 6, `REVIEW_SUPPLIER_LEAD_TIME` 7 (only if an observed lead time is supplied), `REVIEW_LOW_MARGIN` 8 (owner only), `MAINTAIN_STOCK` 9, `INSUFFICIENT_HISTORY` 10.

Conflicts, all recorded in `suppressed[]` with a code:
* Reorder is suppressed (`EXPIRY_ADJUSTED_STOCK`) when sellable stock already covers lead-time demand and part of the stock is at risk of expiry. Buying more of what will expire is not advice.
* `INCREASE_STOCK` is suppressed when stock is at expiry risk (`EXPIRY_AT_RISK`).
* `REDUCE_STOCK` on a fast mover is suppressed (`FAST_MOVER`).
* Thin history suppresses stock actions.

Every recommendation has `reasons`, `confidence`, `warnings`, `autoApply: false`.
