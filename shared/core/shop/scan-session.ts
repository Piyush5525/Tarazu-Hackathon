// A scan session is a DRAFT. Looking at a barcode never writes to the ledger. The same code seen in many frames is one line, not many;
// quantity changes only by an explicit control; several different codes, bad codes and conflicting identities go to review.
import type { Decoded } from "./scanner";
import type { Lookup, ScanResolution } from "./commands";

export type DraftLine = { gtin14: string; lookup: Lookup; qty: number; firstSeenAt: number; lastSeenAt: number; sightings: number; lot?: string; dates?: ScanResolution["dates"]; warnings: string[] };
export type Review = { code: "MULTIPLE_CODES_IN_FRAME" | "INVALID_CODE" | "UNSUPPORTED_CODE" | "CONFLICTING_IDENTITIES" | "RESTRICTED_NUMBER" | "UNKNOWN_PRODUCT" | "NEEDS_CONFIRMATION"; detail: string; gtin14?: string };
export type SessionView = { lines: DraftLine[]; review: Review[]; ignoredDuplicates: number };

export class ScanSession {
  private map = new Map<string, DraftLine>(); private rev: Review[] = []; private dup = 0;
  
  constructor(private o: { rescanGapMs?: number; maxQty?: number } = {}) {}
  

  /** `resolved` are the resolutions of every code decoded in one frame, in the same order */
  add(resolved: { code: Decoded; res: ScanResolution }[], nowMs: number): SessionView {
    const frameIds = new Set<string>();
    for (const { res } of resolved) { const g = "gtin14" in res.lookup ? res.lookup.gtin14 : null; if (g) frameIds.add(g); }
    if (frameIds.size > 1) this.rev.push({ code: "MULTIPLE_CODES_IN_FRAME", detail: [...frameIds].join(",") });
    for (const { code, res } of resolved) {
      const l = res.lookup;
      if (l.status === "invalid") { this.rev.push({ code: l.reason === "unsupported_payload" ? "UNSUPPORTED_CODE" : "INVALID_CODE", detail: `${code.format}: ${l.reason}` }); continue; }
      if (l.status === "conflict") { this.rev.push({ code: "CONFLICTING_IDENTITIES", detail: l.productIds.join(","), gtin14: l.gtin14 }); continue; }
      const cur = this.map.get(l.gtin14);
      if (cur) {
        // a re-sighting: refresh the time, never the quantity. A deliberate second pack is added with bump().
        this.dup++;
        cur.lastSeenAt = nowMs; cur.sightings++; if (res.lot && !cur.lot) cur.lot = res.lot; continue;
      }
      this.map.set(l.gtin14, { gtin14: l.gtin14, lookup: l, qty: 1, firstSeenAt: nowMs, lastSeenAt: nowMs, sightings: 1, lot: res.lot, dates: res.dates, warnings: res.warnings });
      if (l.status === "restricted") this.rev.push({ code: "RESTRICTED_NUMBER", detail: l.note, gtin14: l.gtin14 });
      else if (l.status === "unknown") this.rev.push({ code: "UNKNOWN_PRODUCT", detail: "not in this shop and not in the public list", gtin14: l.gtin14 });
      else if (l.status === "public") this.rev.push({ code: "NEEDS_CONFIRMATION", detail: "suggested from the public list: check name, size and price", gtin14: l.gtin14 });
    }
    return this.view();
  }
  setQty(gtin14: string, qty: number) { const l = this.map.get(gtin14); if (!l || !Number.isInteger(qty) || qty < 0 || qty > (this.o.maxQty ?? 10_000)) return false; if (qty === 0) this.map.delete(gtin14); else l.qty = qty; return true; }
  bump(gtin14: string, by = 1) { const l = this.map.get(gtin14); return l ? this.setQty(gtin14, l.qty + by) : false; }
  remove(gtin14: string) { return this.map.delete(gtin14); }
  dismiss(code: Review["code"], gtin14?: string) { this.rev = this.rev.filter((r) => !(r.code === code && (gtin14 === undefined || r.gtin14 === gtin14))); }
  clear() { this.map.clear(); this.rev = []; this.dup = 0; }
  view(): SessionView { return { lines: [...this.map.values()], review: [...this.rev], ignoredDuplicates: this.dup }; }
}
