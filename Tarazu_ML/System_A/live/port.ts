// Adapter: System A (live, incremental) -> the AnalyticsPort that Tara's command layer reads. Read-only; it never writes to the ledger.
import type { Projection } from "../../../shared/core/ledger/project";
import type { Role } from "../../../shared/core/ledger/types";
import type { AnalyticsPort, ExpiryRow, ReorderRow } from "../../../shared/core/shop/tara-commands";
import type { DateKey } from "../A2_Inventory_Optimization/src/types";
import type { LiveSystemA } from "./live";

export function liveAnalyticsPort(live: LiveSystemA, now: () => { book: Projection; asOf: DateKey; nowTs?: number }): AnalyticsPort {
  const run = (role: Role) => { const n = now(); live.setViewer(role); return { n, r: live.refresh(n.book, n.asOf, n.nowTs) }; };
  return {
    expiry(role) {
      const { n, r } = run(role), name = (id: string) => n.book.products.get(id)?.name ?? id;
      return r.pipeline.catalogue.alerts.map((a): ExpiryRow => ({ productId: a.productId, name: name(a.productId), batchId: a.batchId, severity: String(a.severity), daysLeft: a.daysLeft ?? null, qty: a.qty, reasonCode: a.reasonCode, needsReview: a.needsReview, exactDate: a.exactDate }))
        .sort((x, y) => (x.daysLeft ?? 1e9) - (y.daysLeft ?? 1e9));
    },
    reorder(role) {
      const { n, r } = run(role);
      return (r.pipeline.catalogue.a2Plans ?? []).filter((p) => p.recommendedQty > 0).sort((a, b) => b.priorityScore - a.priorityScore || (a.productId < b.productId ? -1 : 1)).map((p): ReorderRow => ({ productId: p.productId, name: p.name ?? n.book.products.get(p.productId)?.name ?? p.productId, recommendedQty: p.recommendedQty, packs: p.packs, priority: String(p.priority), stockStatus: String(p.stockStatus), daysOfStockRemaining: p.daysOfStockRemaining, currentStock: p.currentStock, explanation: p.explanation, estimatedCostPaise: role === "owner" ? p.estimatedCostPaise : null, dataQuality: (r.products.get(p.productId)?.quality ?? []).map((q) => q.code) }));
    },
  };
}
