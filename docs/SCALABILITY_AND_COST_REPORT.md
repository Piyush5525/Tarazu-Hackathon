# Internet sync and backup: load and cost

**About 23 ordinary shops fit in Cloudflare's free plan. On the paid plan an ordinary shop costs about ₹13 to ₹18 a month, against a target price of ₹99.** Nothing paid is switched on.

*Ordinary* here means 3 phones, 200 sales a day, every phone open for 12 hours. That is heavy for a small shop, on purpose.

| Word used below | Meaning |
|---|---|
| Measured | Counted in a run of the real relay code |
| Projected | Worked out from measured numbers. It has not been run |

## Free plan: how many shops fit

| Shop | Requests | Rows written | Shops that fit | What runs out first |
|---|---:|---:|---:|---|
| 2 phones, 50 sales a day | 1,157 | 748 | 86 | Requests, 100,000 a day |
| **3 phones, 200 sales** | 3,832 | 4,270 | **23** | Rows written, 100,000 a day |
| 5 phones, 500 sales | 10,122 | 17,000 | 5 | Rows written |

- When a daily limit is used up, phones keep working and send after 05:30 India time.
- Online backup is limited to 40 shops and 10 MB a shop. That is about 55,000 simple entries, or nine months at 200 sales a day. After that the app asks the owner to save a backup file.

## Measured on this laptop

The real relay code ran on a file database with invented shops, real signatures, 2% lost answers and simulated time. The public relay was never load-tested.

### One shop, one day

| Phones | Sales | Requests | Rows read | Rows written | Letters | Sent, KB | Database, KB |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 2 | 50 | 1,157 | 3,574 | 748 | 75 | 2,069 | 58 |
| 2 | 200 | 2,739 | 8,364 | 2,550 | 286 | 4,332 | 192 |
| 2 | 500 | 4,751 | 14,304 | 5,952 | 709 | 6,413 | 456 |
| 3 | 50 | 1,612 | 4,885 | 1,150 | 127 | 2,337 | 104 |
| 3 | 200 | 3,832 | 11,468 | 4,270 | 502 | 5,312 | 384 |
| 3 | 500 | 6,668 | 19,659 | 9,994 | 1,214 | 8,337 | 960 |
| 5 | 50 | 2,526 | 7,548 | 1,942 | 225 | 3,156 | 222 |
| 5 | 200 | 5,837 | 17,176 | 7,340 | 886 | 7,172 | 886 |
| 5 | 500 | 10,122 | 29,306 | 17,000 | 2,090 | 11,814 | 2,130 |

The rows are the number of requests times the rows Cloudflare's own runtime reported for each kind of request.

### Many shops in a busy hour

3 phones and 200 sales a day each.

| Shops | Simulated time | Requests | Middle / 95% / 99%, ms | Processor per request | Memory | Longest queue | Left at the end |
|---:|---|---:|---|---:|---:|---:|---:|
| 10 | 60 + 15 min | 4,407 | 0.9 / 1.6 / 2.7 | 0.12 ms | 133 MB | 6 | 0 |
| 100 | 30 + 15 min | 23,901 | 0.9 / 1.6 / 2.7 | 0.10 ms | 125 MB | 63 | 0 |
| 1,000 | 3 + 15 min | 50,550 | 0.8 / 1.6 / 2.6 | 0.08 ms | 136 MB | 471 | 0 |
| 10,000 | 1 + 3 min | 229,317 | 0.8 / 1.3 / 2.4 | 0.12 ms | 234 MB | 2,778 | 0 |

- **Repeats:** 1% to 2% of letters were sent twice because their answer was "lost". All were recognised, and none was stored twice.
- **Failed rounds:** under 0.2%. Every one was repeated successfully.
- **A 30-minute outage with 20 shops:** 565 rounds failed, nothing was lost, and the last letter left 15.5 minutes after the relay returned. Phones wait up to 10 minutes between tries; opening the app or pressing **Sync now** tries at once.
- The times leave out the network. On the deployed relay a request takes about 0.7 seconds from this laptop.

**What this does not show.** The 10,000 run covers one minute of sales on one computer. It shows that the logic holds and the queue empties. It does not show that Cloudflare's database keeps up with 10,000 shops.

## Projected cost a month

30 days, all phones open 12 hours, backups counted at their 10 MB maximum.

| Shops | Requests | Processor | Rows written | Letters | Backups | Total, with the $5 plan | A shop |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 10 | – | – | – | – | – | $0 free, or $5 | ₹0 or ₹48.50 |
| 100 | $0.45 | $0.09 | – | – | – | $5.54 = ₹537 | **₹5.37** |
| 1,000 | $31.49 | $6.30 | $78.10 | $4.89 | $7.50 | $133 = ₹12,928 | **₹12.93** |
| 10,000 | $342 | $68 | $1,231 | $83 | $75 | $1,804 = ₹1.75 lakh | **₹17.50** |
| 100,000 | $3,446 | $689 | $12,760 | $860 | $750 | $18,520 = ₹18 lakh | **₹17.96** |

For 5 phones and 500 sales a day, a shop costs ₹60 to ₹65 at 1,000 shops and more. For 2 phones and 50 sales it costs ₹2 to ₹5.

| Other cost | |
|---|---|
| App hosting | Free: requests for plain files are not charged |
| Bandwidth | Not charged |
| Rows read | Included up to 25 billion a month |
| Monitoring | Cloudflare's own error log at a 10% sample, within the plan. Larger sizes need alerts, which are not built |
| Voice models | Not distributed: their licences are still open. A pack is about 203 MB. Files on Cloudflare R2 cost $0.015 per GB a month and nothing to download, so one copy of each pack costs almost nothing |
| Not included | Taxes, support, staff, payment fees, a domain name |

## What must change as it grows

| At about | Why | What to do |
|---|---|---|
| 23 ordinary shops | Free daily limit | Paid plan, $5 a month. **This needs your approval** |
| 40 shops with backup | `MAX_VAULTS` protects the free 500 MB | Raise it on the paid plan |
| 200 shops | `MAX_ROOMS` | Raise it |
| 800 shops | Emptied letters kept for 30 days reach the 10 GB limit of one database | Keep them for less time, or use several databases |
| A few thousand | One database answers one question at a time | Split shops over databases by their number. **Not built** |

**100,000 shops is a price calculation, not a capacity claim.**

## Assumptions and sources

- **$1 = ₹97.** The latest dated rate found was 96.47, on 20 July 2026 ([Policybazaar](https://www.policybazaar.com/currency/converter/usd-to-inr/)). Use `RUPEES=...` to change it.
- **3 ms of processor time per request on Cloudflare** is a guess. This laptop needed 0.1 ms.
- Prices and limits, read on 24 December 2026: [Workers](https://developers.cloudflare.com/workers/platform/pricing/), [D1 prices](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/).

## What keeps it low

- A quiet phone looks after 20 seconds, then less and less often, down to once in 5 minutes. A phone whose screen is off does not look.
- Entries made close together share one letter: a helper waits 3 seconds, the owner 10.
- A backup sends only new parts, at most every 10 minutes.
- Emptied letters are deleted once a day.
- An unread letter is **never** deleted, however old, because it may be the only copy of a sale outside the helper's phone.

## Run it again

```powershell
npm run bench:relay                         # the table of one shop, about 2 minutes
npm run bench:relay -- scale 1000 3 200 3   # 1,000 shops, 3 minutes of sales
npm run bench:relay -- outage 20
npm run cost
```
