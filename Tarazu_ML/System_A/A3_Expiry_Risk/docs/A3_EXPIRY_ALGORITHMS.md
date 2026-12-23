# A3 algorithms

## Cutoff and sellable days
For each batch the cutoff is the earliest of the usable expiry date and, when policy says so, the best-before date (month/year precision uses the earliest possible day). `sellableDays = days from asOf to cutoff, inclusive of the cutoff day`. A batch with 5 selling days is sellable on days 1..5.

## Demand path (`demand-path.ts`)
The A2 forecast engine gives expected demand at 7, 15 and 30 days (exact model horizons where the model has them, otherwise A2's labelled interpolation). The cumulative path `C(t)` is linearly interpolated between checkpoints from `C(0)=0`; a non-decreasing fix (`monotoneFixed`) is applied if a forecast dips; closed days are zeroed. Beyond day 30 the last daily rate is extended and the result is labelled `EXTRAPOLATED_BEYOND_30_DAYS`, low confidence. No forecast gives `null`, and the product falls back to calendar urgency only (no invented loss).

## FEFO projection (`shared/batch-projection.ts`)
Daily loop over `d = 1..N`. Demand `D(d) = C(d) - C(d-1)` is given to batches in array (FEFO) order among those whose window `[start, end]` contains `d`. Each unit of demand is consumed once. `unsold = max(0, min(q, ceil(q - sold - 1e-9)))`. A batch whose end exceeds the path is `assessed: false` and reports no loss.

Worked check (mandatory case 1): rate 4/day, A = 30 units / 5 days, B = 50 units / 12 days. Both batches are on the shelf from day 1, but A is first in FEFO order, so A takes all demand on days 1 to 5 (20 units, 10 left unsold when it expires) and B takes the demand on days 6 to 12 (28 units, 22 unsold). At risk 10 + 22 = 32. Zero demand: all 80 at risk. Property tests assert sold + unsold = quantity for assessed batches and total sold <= total demand.

## Cost at risk
`costAtRiskPaise = mulDiv(unsold, costPaise, qtyReceived)`: integer paise, half-up, owner-only.

## Urgency
Not expired. With a forecast: unsold 0 -> `none`; otherwise by selling days left `<=7` critical, `<=15` high, `<=30` medium, else low. Without a forecast, by days only: `<=7` high, `<=30` medium, else low. A batch that needs date review is raised to at least `medium`.

## Alerts (`alerts.ts`)
Levels: 6 months, 3 months, 30, 15, 7, 1 day, expired. A batch is on the tightest level whose date has been reached. Month levels subtract **calendar months** with end-of-month clamping (6 months before 31 Aug 2024 is 29 Feb 2024; before 31 Aug 2025 is 28 Feb 2025). Each of expiry and best-before is its own alert kind with its own reason code (`EXPIRY_7D`, `BEST_BEFORE_7D`). Uncertain or missing dates raise a `review` alert. Damaged, quarantined, consumed and written-off batches raise none.

Alert id = `"al_" + FNV hash(shopId, batchId, kind, threshold)`: the same on every device. `reconcileAlerts(previous, current, batches, asOf)` returns the new state, what to notify (new ids only: once per level), what resolved and what reopened. Resolution reasons: `depleted`, `written_off`, `date_corrected` (checked before `superseded`, so a corrected date is never mislabelled), `superseded` (moved to a tighter level), `no_longer_applicable`. An alert that returns with the same id is reopened without a second notification. Expired stock stays open until written off.

## Shelf recommendations (`shelf.ts`)
Reason codes: `MOVE_EARLIEST_FORWARD`, `MOVE_LATER_BEHIND`, `PRIORITISE_SALE`, `REDUCE_PURCHASE`, `REVIEW_PROMOTION`, `SEPARATE_UNSELLABLE`, `REVIEW_DATE`. Each has `params` (days left, quantity, at-risk), `ownerDecision`, and `autoApply: false`. Forward/sell/promotion codes never include a batch that is expired, held, damaged, quarantined or date-uncertain.

## A2 integration
`toA2Product` passes sellable batches, expired and held batches *with status*, and reservations only for available batches. A2 then sees `usable = sellable - reserved` once. `adviseOrder` binary-searches the largest whole-pack order whose own units are expected to leave at most `orderUnsoldTolerance` (10%) unsold, using the same projection with a "proposed" batch placed after existing stock; it caps at A2's quantity, never raises it, and never applies itself.

## A2 forecast selection (added for A3)
A2 backtests the model against a plain statistic per product on rolling origins (chronological, no future data). The model is used only if it wins by margin without bias; otherwise statistics, with `limited_evidence` and low confidence when fewer than 4 origins exist. See `A2_ALGORITHMS.md`.

## Not modelled
Demand uncertainty is not propagated into the unsold estimate (a point estimate), so at-risk numbers are expectations, not guarantees. Substitution between products, promotions' effect on demand, returns to supplier and partial-pack sales are not modelled. FEFO shifts sales to the batch that expires first; it does not prevent every expiry.
