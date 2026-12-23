# A2 algorithms, formulas, assumptions

Notation: `L` lead time (days), `R` review period (days), `P = L + R`, `d` expected daily demand, `D(t)` expected demand over `t` days, `IP` inventory position.

## 1. History cleaning (`history.ts`)
Each calendar day of the last <= 480 is exactly one of:
| status | meaning | in rate? |
|---|---|---|
| sold / zero_demand | observed (a zero is a real zero) | yes |
| stockout | stock ran out; count is a lower bound | lifted to `max(units, typical day)` |
| closed | shop shut | no (excluded) |
| missing | no record, or an invalid number | no (unknown, never zero) |

"Typical day" = mean of the same weekday over the last 8 weeks (>= 2 samples), else the last 28 days (>= 3), else everything so far. Duplicate records for one day keep the larger count (never added). Records dated today or later are ignored. Ledger rule: a day closing at <= 0 stock is a stockout, even if the product was untouched that day.

## 2. Forecast tiers (`a1-adapter.ts`)
Order tried, per product: **A1 V2 annual** -> **A1 V2 short** -> **A1 V1 forest** (only `H = 30`, needs 28 clean days) -> **statistics** -> **none**.

A trained tier is used only if all hold: bundle valid; category is one of Groceries / Household / Personal Care (case/spacing tolerant); quantities are whole trained units (`pc`, or `mlUnitBase` set for g/ml); >= 90 days of history (annual: >= 1 year and a year-ago window that is <= 35% gaps); <= 25% of the last 90 days missing/closed/stockout; <= 5% zero days; 28-day mean within **2.5 .. 45 units/day**; and the forecast is within **0.33x .. 3x** of (recent rate x H). A trained tier that passes these gates must then also pass the backtest selection below.

Why those limits: A1 V2 was trained on items with 28-day means 3.6-44.8 and **no zero-sales days**; trees cannot extrapolate beyond the largest value they saw. The 3x guard exists because the model's volume depends strongly on category (observed: a 30/day "Personal Care" item gets about 12/day), which this guard caught during testing. Skipped tiers are listed in the plan's warnings.

**Price.** V2 needs 28 prices. Ledger sales provide them. If none are known a flat price is used (price ratio 1) and `PRICE_HISTORY_MISSING` is raised.

### Backtest selection (added in A3 Stage 1)
Reason: a trained tier can pass every range gate and still under-forecast particular products. Out-of-range products show it clearly (a 30/day Personal Care or Household item gets about 12/day; a 50/day item got 23/day). Rather than retrain A1, A2 asks, for each product, whether the model has actually beaten a plain statistic on **that product's own past**.

1. Rolling origins, chronological, 7 days apart, up to 8 (`backtestMaxOrigins`). At each origin only data before it is used (tested: changing future values does not change the past forecast).
2. For each origin the model forecast and the statistical forecast for the next H days are compared with what was sold.
3. With **>= 4 origins** (`backtestMinOrigins`) the model is kept only if its WAPE <= **0.9 x** the statistic's WAPE (`backtestWinMargin`) and its bias ratio sum(forecast)/sum(actual) lies in **[0.8, 1.25]**. Otherwise the statistic is used and `MODEL_NOT_SELECTED` is raised.
4. With **fewer than 4 origins** there is not enough evidence to judge. The model is accepted only if it lies within **[0.6, 2.5] x** the recent rate (the 1st to 99th percentile of the out-of-sample model/recent-rate ratio, see below) and the result is labelled `limited_evidence` with `LIMITED_FORECAST_CONFIDENCE`, low confidence. The 0.33-3x hard guard still applies.
5. Results are cached per clean history and horizon bucket, so repeated calls cost nothing extra. History was extended from 400 to 480 days so the annual model can be backtested.

Evidence (`sim/backtest-a1.ts`, `bench/backtest-a1-results.json`), out-of-sample origins from 2024-07-01 on the stitched fixture series: model sum(forecast)/sum(actual) **0.997** vs statistics 0.878; WAPE **11.5%** vs 24%; the model did **not** under-predict at high volume (ratio 1.069 for 28-day mean >= 36); 3.6% of model forecasts fell more than 30% below actual vs 18.6% for statistics. In-sample early origins are optimistic and may overlap A1's training data, so they are excluded from the headline. The fixtures' own `y` values are A1's outputs, not real demand, and were **not** used as accuracy evidence. These are practice data of unverified origin.

Consequence: on well-behaved products the model is kept; for products outside what it learned, A2 now falls back to statistics with a visible warning instead of silently under-ordering.

### Statistical fallback
`level = 0.4 x mean(last 7 open days) + 0.6 x mean(last 28 open days)` (needs >= 21 observed days in the 28 and >= 4 in the 7, else just the 28-day mean). Needs >= 7 observed days; below that `expected = null` and no forecast is made. A weekday profile (shrunk halfway to flat, normalised) is used only with >= 8 weeks and >= 6 observations per weekday. No trend term: a slow ramp is under-forecast; a sudden jump is only partly followed (the 7-day weight).

### Horizons (never silent)
A1 was trained for 7, 15 and 30 days. Cumulative demand `F(t)` is combined as:
| H | method | label |
|---|---|---|
| 7, 15, 30 | direct | `exact` |
| < 7 | `F(7) x H / 7` | `scaled_from_7d` |
| 7 < H < 15 or 15 < H < 30 | linear in cumulative demand between the two bracketing trained horizons | `interpolated` |
| > 30 | `F(30) x H / 30` | `extrapolated_from_30d` + warning (beyond tested range) |
| statistics | computed directly for H | `statistical` |
Result carries `modelHorizons` (which trained horizons were used) and an info warning when not exact. Future closed days inside the window scale the ML forecast by open/total days; statistics skip those days exactly.

`H = max(L + R, 1)`. Lead-time demand `D(L)` is a separate forecast call (or scaled for `L < 1`), capped at `D(P)`.

## 3. Uncertainty (sigma of demand over P)
`sigma = max( sqrt(D(P)),  sd_daily(last 56 open days) x sqrt(P),  1.25 x WAPE_h x D(P) )`
- the first is a Poisson floor (slow movers), the second shop variability, the third the **A1 benchmark error**: WAPE 17.4/16.5/14.8% (short) and 16.0/12.5/9.4% (annual) at 7/15/30 days, 28.4% for the 28-day-average reference, interpolated in `H`. `1.25 x MAE` approximates a normal sigma. This is the error on A1's practice test set, **not** a measured error for this shop, and it is labelled `forecast_error`.
- Fewer than 14 observed days -> `sigma = null` -> conservative buffer (section 4).

## 4. Safety stock, ROP, target
Service level `p` by importance: essential 0.98, normal 0.95, low 0.90 (**policy settings, not predicted probabilities**); `z` = one-sided normal quantile from a table, linear between rows.

```
sigma_total = sqrt( sigma_P^2 + (d x sigma_L)^2 )          sigma_L = lead-time spread
SafetyStock = ceil( z x sigma_total )
ROP         = ceil(D(L)) + SafetyStock
Target      = ceil(D(P)) + SafetyStock
```
One safety stock over the protection interval `P` is used in both ROP and Target, which matches the brief's two formulas literally; with `R = 0` it is the classic ROP formula.

Lead time: `>= 3` past delivery times -> their mean and sd (`supplier_history`); else the stated value with the stated sd (`supplier_stated`); stated without an sd -> `0.2 x L` assumed (info warning); nothing stated -> **3 days assumed** (warning). `0.2` and `3` are assumptions in `config.ts`.

No statistical buffer possible (< 14 observed days): `SafetyStock = ceil(3 x d)` ("conservative buffer", **estimate**, warning). No demand estimate at all: the shop's own low-stock mark is used (`ROP = mark`, `Target = 2 x mark`, labelled), or nothing is recommended.

## 5. Inventory position (`position.ts`)
### 5.1 Usable stock
`usable` = batches with status ok and `expiry >= asOf` (the expiry date is the last day it may be sold). Expired, damaged and quarantined units are reported (`expiredQty`, `heldQty`) and **not** counted. Duplicate batch ids count once. A negative quantity is a conflict (counted as 0, error warning).

### 5.2 FEFO sellable stock
Batches sorted by expiry; a batch can contribute `min(qty, floor(d x daysToExpiry) - alreadyAllocated)`. `sellable <= usable`; the rest is `expiryAtRisk` (reported; detailed forecasting is A3). Batches without a date are treated as sellable with an `EXPIRY_UNKNOWN` warning when the product has a shelf life.

### 5.3 Reservations (subtracted once)
Unique ids only. Reservations due after the window are left to a later review. Default: `IP` subtracts them once and the forecast is left as is. If the sales history already contains fulfilled reservations (`reservationsIncludedInForecast = true`), they are **not** subtracted and demand is floored at the reserved quantity. Either way, a reservation is counted in exactly one place. Default is the conservative one (can over-order slightly).

### 5.4 Incoming
Only `confirmed`, `open` orders count. More than 3 days past date -> not trusted (warning). Arriving within `P` -> counted in `IP`; arriving after `P` -> `incomingLate`, not counted (a later review will see it). Arriving within `L` -> counts toward `availableByArrival`.

```
IP               = sellable + incomingCounted - reservedInPosition
availableByArrival = sellable + incomingWithinL - reservedInPosition
```

## 6. Quantity
Default trigger `IP <= ROP` (`orderTrigger: "target"` orders whenever `IP < Target`). Then:
```
raw   = ceil(Target - IP)
packs = ceil(raw / packSize);  qty = packs x packSize
qty   = max(qty, ceil(MOQ / packSize) x packSize)
```
Caps, each rounded **down** to whole packs: storage `maxStorage - physical - incomingCounted`; shelf life `floor(d x life x (1 - 0.2) - projectedStockAtArrival)` where `life` = guaranteed days left at receipt, else shelf life. If a cap lands below the MOQ, the order is **0** with reason `MOQ_BLOCKED` (never bumped past a ceiling). `cost = packs x packCostPaise` (integer; null if unpriced).

## 7. Status, risk, priority (no probabilities)
Risk from `availableByArrival` vs `D(L)` and `D(L) + SafetyStock`: `< 0 or < D(L)` high; `< D(L)+SS` medium; else low; `unknown` without a forecast. Status: conflict, out_of_stock, critical (high risk), low (`IP <= ROP`), overstock (usable + incoming > d x max(45, 3P) days), no_demand, ok, unknown. Priority: urgent (out/critical), high (conflict or medium-risk order), medium (order), low (overstock/no demand/expiry risk), none. `priorityScore` = `100 x (1 - cover/(D(L)+SS)) x importance weight` (1.15 / 1 / 0.8), 100 if out of stock.

`daysOfStockRemaining = (usable - reserved) / d`, `null` when `d = 0`.

## 8. Budget (`budget.ts`)
Per product two tranches: **survival** = packs to cover `ceil(D(P)) - IP` (at least one pack if out/critical); **buffer** = the rest. Visit order: risk (high first), priority score, importance, then value density (owner margin per paise if allowed, else expected demand per paise), then product id. Pass 1 buys survival tranches, pass 2 buys buffers; each purchase is whole packs, never below the supplier minimum, never beyond `floor(remaining / packCost)`. Output: spent, remaining, wanted, unmet lines with reason, and unpriced products (excluded). Invariant `spent + remaining = budget`, checked on every call and by a property test.

Greedy is not optimal (it is a bounded knapsack); it is explainable, `O(n log n)`, and deterministic.

## 9. Known limits
Independence of daily demand is assumed in `sqrt(P)` scaling. Lost sales are not modelled in the buy decision. Interpolated horizons assume demand is evenly spread. Price effects are only whatever V2 learned. Shelf-life logic in A2 is a coarse ceiling (`CAPPED_BY_SHELF_LIFE`, about rate x shelf life x 0.8 less stock already on hand); batch-level expiry risk is in A3, which feeds A2 through the shared projection (`shared/batch-projection.ts`). Festival/promotion demand is not modelled. All A1 accuracy figures are from a practice dataset of **unverified real-world origin**.
