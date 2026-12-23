// Owner's profit figures, read from the ledger. Same costing rule as Tara's "report.profit": the average cost of every costed
// receipt of the item, else its saved buying cost. A line with no known cost is left out of the profit and counted, never guessed.
import type { Projection } from "@/core/ledger/project";
import { mulDiv } from "@/core/ledger/money";

export type ProductProfit = { productId: string; qtyBase: number; revenuePaise: number; profitPaise: number; uncostedPaise: number };
export type Loss = { why: "expired" | "damaged" | "write_off"; productId: string; qtyBase: number; costPaise: number | null };
export type Profit = {
  revenuePaise: number; costedRevenuePaise: number; cogsPaise: number; grossPaise: number; uncostedPaise: number; uncostedLines: number;
  /** gross profit as a share of the revenue that has a cost, in tenths of a percent; null when nothing has a cost */
  marginTenths: number | null;
  products: ProductProfit[]; losses: Loss[];
};

export function profitReport(book: Projection, from: number, to: number): Profit {
  const pool = new Map<string, { q: number; v: number }>();
  for (const e of book.events) if (e.data.k === "STOCK_IN" && e.data.costPaise !== undefined && !book.reversedBy.has(e.id)) { const p = pool.get(e.data.productId) ?? { q: 0, v: 0 }; p.q += e.data.qtyBase; p.v += e.data.costPaise; pool.set(e.data.productId, p); }
  const costOf = (productId: string, qtyBase: number): number | null => {
    const pl = pool.get(productId), pr = book.products.get(productId);
    return pl && pl.q > 0 ? mulDiv(qtyBase, pl.v, pl.q) : pr?.costPaise !== undefined ? mulDiv(qtyBase, pr.costPaise, pr.rateBase) : null;
  };
  let revenue = 0, costed = 0, cogs = 0, uncosted = 0, uncostedLines = 0;
  const by = new Map<string, ProductProfit>(), losses: Loss[] = [];
  for (const e of book.events) {
    if (book.reversedBy.has(e.id) || e.at < from || e.at >= to) continue;
    const x = e.data;
    if (x.k === "SALE") for (const l of x.lines) {
      const r = by.get(l.productId) ?? by.set(l.productId, { productId: l.productId, qtyBase: 0, revenuePaise: 0, profitPaise: 0, uncostedPaise: 0 }).get(l.productId)!;
      const c = costOf(l.productId, l.qtyBase);
      r.qtyBase += l.qtyBase; r.revenuePaise += l.linePaise; revenue += l.linePaise;
      if (c === null) { uncostedLines++; uncosted += l.linePaise; r.uncostedPaise += l.linePaise; } else { costed += l.linePaise; cogs += c; r.profitPaise += l.linePaise - c; }
    }
    else if (x.k === "STOCK_ADJUST" && x.deltaBase < 0 && (x.why === "expired" || x.why === "damaged" || x.why === "write_off")) losses.push({ why: x.why, productId: x.productId, qtyBase: -x.deltaBase, costPaise: costOf(x.productId, -x.deltaBase) });
  }
  return { revenuePaise: revenue, costedRevenuePaise: costed, cogsPaise: cogs, grossPaise: costed - cogs, uncostedPaise: uncosted, uncostedLines, marginTenths: costed > 0 ? Math.round(((costed - cogs) * 1000) / costed) : null, products: [...by.values()].sort((a, b) => b.profitPaise - a.profitPaise || b.revenuePaise - a.revenuePaise), losses };
}
