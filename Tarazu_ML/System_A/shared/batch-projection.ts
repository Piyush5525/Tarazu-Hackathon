// Shared by A2 and A3 (neither imports the other for this). Pure numbers, no dates, no I/O.
// Daily FEFO projection: demand of each day is served by the available batch with the highest priority (array order,
// which the caller sets to "earliest expiry first"). A batch can only serve days start..end (1-based, inclusive).
// Demand is never assigned twice: each day's demand is consumed as it is allocated.

export interface ProjBatch { id: string; qty: number; start: number; end: number }
export interface ProjResult {
  id: string; qty: number;
  /** units expected to be sold from this batch inside its window (integer, never above qty) */
  sold: number;
  /** units expected to still be on the shelf when the window closes (integer). 0 when the window is longer than the path. */
  unsold: number;
  /** false when the batch's last day is beyond the demand path: no expiry loss can be estimated */
  assessed: boolean;
  /** unrounded units sold, for audit */
  soldExact: number;
}

export function projectBatches(batches: ProjBatch[], daily: ArrayLike<number>): ProjResult[] {
  const n = daily.length, rem = batches.map((b) => Math.max(0, b.qty)), sold = new Array<number>(batches.length).fill(0);
  for (let t = 1; t <= n; t++) {
    let dem = daily[t - 1];
    if (!(dem > 0)) continue;
    for (let i = 0; i < batches.length && dem > 1e-12; i++) {
      const b = batches[i];
      if (rem[i] <= 0 || t < b.start || t > b.end) continue;
      const take = Math.min(rem[i], dem); rem[i] -= take; sold[i] += take; dem -= take;
    }
  }
  return batches.map((b, i) => {
    const q = Math.max(0, b.qty), assessed = b.end <= n;
    const s = Math.min(q, Math.floor(sold[i] + 1e-9));
    // expected remainder is rounded UP so a fractional leftover still counts as at risk
    const unsold = assessed ? Math.max(0, Math.min(q, Math.ceil(q - sold[i] - 1e-9))) : 0;   // max(0, ..) also removes a negative zero
    return { id: b.id, qty: q, sold: assessed ? q - unsold : s, unsold, assessed, soldExact: sold[i] };
  });
}

/** non-decreasing cumulative demand -> per-day demand (index 0 = day 1). Negative steps are clipped to 0. */
export function dailyFromCumulative(cum: ArrayLike<number>): number[] {
  const out: number[] = []; let prev = 0;
  for (let t = 1; t < cum.length; t++) { const c = Math.max(prev, cum[t]); out.push(c - prev); prev = c; }
  return out;
}
