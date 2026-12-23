// FEFO (first-expired, first-out) SUGGESTION for a sale line. It never decides: the person confirms the physical batches.
// Rules: the earliest date a pack could expire goes first; month-only dates sort by the first day of the month (cautious);
// batches with no known date go after dated ones and are labelled; expired, held, damaged, written-off and reserved units are never suggested.
import type { BatchView } from "./batches";

export type FefoExclusion = { batchId: string; qty: number; reason: "EXPIRED" | "EXPIRY_CONFLICT" | "EXPIRY_INVALID" | "ON_HOLD" | "DAMAGED" | "WRITTEN_OFF" | "RESERVED" | "SHORTAGE_OPEN" };
export type FefoSuggestion = {
  suggested: { batchId: string; qty: number; cutoff: string | null; dateKnown: boolean }[];
  /** quantity not covered by any suggestible batch. The sale can still be completed, with that part unbatched, by the person's explicit choice */
  uncovered: number;
  excluded: FefoExclusion[]; warnings: string[];
};

const cutoff = (b: BatchView): string | null => {
  const dates = [b.expiry, b.bestBefore].filter((d) => d && d.verification !== "invalid" && d.earliest) as NonNullable<BatchView["expiry"]>[];
  if (!dates.length) return null;
  return dates.map((d) => d.earliest!).sort()[0];
};

export function suggestAllocation(batches: BatchView[], qty: number, asOf: string): FefoSuggestion {
  const excluded: FefoExclusion[] = [], pool: { b: BatchView; avail: number; cutoff: string | null }[] = [], warnings: string[] = [];
  for (const b of batches) {
    const free = Math.max(0, b.qtyRemainingRaw) - Math.max(0, b.qtyReserved), rem = Math.max(0, b.qtyRemainingRaw);
    if (rem <= 0) continue;
    const ex = (reason: FefoExclusion["reason"], q = rem) => excluded.push({ batchId: b.batchId, qty: q, reason });
    if (b.status === "quarantined") { ex("ON_HOLD"); continue; } if (b.status === "damaged") { ex("DAMAGED"); continue; } if (b.status === "written_off") { ex("WRITTEN_OFF"); continue; }
    if (b.qtyRemainingRaw < 0) { ex("SHORTAGE_OPEN"); continue; }
    if (b.expiry?.verification === "invalid") { ex("EXPIRY_INVALID"); continue; }
    // a month-only or conflicting expiry that has not fully passed can still be sold, but is warned about
    const e = b.expiry;
    if (e?.latest && e.latest < asOf) { ex("EXPIRED"); continue; }
    if (e?.verification === "conflict" && e.earliest && e.earliest < asOf) { ex("EXPIRY_CONFLICT"); continue; }
    if (b.qtyReserved > 0) excluded.push({ batchId: b.batchId, qty: Math.min(rem, b.qtyReserved), reason: "RESERVED" });
    if (free > 0) pool.push({ b, avail: free, cutoff: cutoff(b) });
    if (e && e.precision !== "day" && e.earliest && e.earliest < asOf) warnings.push(`BATCH_${b.batchId}_EXPIRY_MONTH_ONLY_PART_OF_MONTH_PASSED`);
  }
  pool.sort((a, c) => (a.cutoff === null) !== (c.cutoff === null) ? (a.cutoff === null ? 1 : -1) : (a.cutoff ?? "") < (c.cutoff ?? "") ? -1 : (a.cutoff ?? "") > (c.cutoff ?? "") ? 1 : a.b.receivedOn < c.b.receivedOn ? -1 : a.b.receivedOn > c.b.receivedOn ? 1 : a.b.batchId < c.b.batchId ? -1 : 1);
  let need = qty; const suggested: FefoSuggestion["suggested"] = [];
  for (const p of pool) { if (need <= 0) break; const q = Math.min(need, p.avail); suggested.push({ batchId: p.b.batchId, qty: q, cutoff: p.cutoff, dateKnown: p.cutoff !== null }); need -= q; }
  if (suggested.some((s) => !s.dateKnown)) warnings.push("SUGGESTION_INCLUDES_UNDATED_STOCK");
  return { suggested, uncovered: Math.max(0, need), excluded, warnings };
}
