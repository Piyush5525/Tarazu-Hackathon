# Internet sync: what it costs

**One shop, or ten small ones, fit in Cloudflare's free plan. A hundred do not.** No paid plan is switched on, and the app never switches one on.

These are calculations, not a bill. Rows per request were measured on Cloudflare's own runtime; prices and limits were read from Cloudflare's documents on 24 December 2026.

## Free limits, for the whole relay

| Per day | Free |
|---|---|
| Requests | 100,000 |
| Rows read | 5,000,000 |
| **Rows written** | **100,000** |
| Database size | 500 MB |

When a daily limit is used up, the relay refuses calls until 05:30 in India. The phones keep working and send later.

## Estimate per day

*Ordinary*: each phone is on the screen for 4 hours, and the shop makes 150 entries in 12 hours. *Busy*: 12 hours on the screen, 360 entries.

| Shops × phones | Day | Requests | Rows read | Rows written | Free plan |
|---|---|---:|---:|---:|---|
| 1 × 2 | Ordinary | 1,200 | 2,700 | 2,400 | Fits |
| | Busy | 4,320 | 9,360 | 5,760 | Fits |
| 1 × 5 | Ordinary | 2,550 | 6,750 | 6,000 | Fits |
| | Busy | 9,720 | 23,400 | 14,400 | Fits |
| 10 × 3 | Ordinary | 16,500 | 40,500 | 36,000 | Fits |
| | Busy | 61,200 | 140,400 | 86,400 | **Fits, but near the limit** |
| 100 × 3 | Ordinary | 165,000 | 405,000 | 360,000 | **Too much** |
| | Busy | 612,000 | 1,404,000 | 864,000 | **Too much** |

## If 100 shops used it

| | Per month |
|---|---|
| Ordinary, 5.0 million requests | $5, the smallest paid plan |
| Busy, 18.4 million requests | about $7.50 ($5, plus 8.4 million requests at $0.30 per million) |

Processor time could add a little; it was not measured. Taxes are not included. At this size the emptied letters kept for 30 days would also take about 600 MB, more than the free database allows.

## Where the numbers come from

- An idle phone looks after 20, 20, 30, 30, 60, 60, 120, 120 seconds, then every 5 minutes. Each look reads 2 rows and writes none.
- Each entry takes one letter to or from each phone. A letter writes 5 rows when stored, 1 when collected and about 2 when its empty row is deleted.
- Entries made close together share one letter, so real use can be lower. A direct link does not lower it, because the relay is used as well.

## Keeping it low

- Watch the usage page in the Cloudflare dashboard. Rows written reach the limit first.
- `MAX_ROOMS` in [`wrangler.jsonc`](../cloud/relay/wrangler.jsonc) is 200, to stop strangers, not because 200 active shops would fit.
- To spend less, make the waiting times (`LOOK`, `OWNER_WAIT`) longer in [`client.ts`](../shared/core/ledger/client.ts).
