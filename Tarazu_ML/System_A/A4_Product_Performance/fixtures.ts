// Synthetic fact table (invented data) for large-catalogue tests and benchmarks. Columnar, same shape the ledger adapter produces.
import { ANALYTICS_SCHEMA, KIND_CODE, type FactTable, type ProductSeries } from "./src/contract";

export function syntheticFacts(n: number, days: number, seed = 5): FactTable {
  const dates = Array.from({ length: days }, (_, i) => new Date(Date.UTC(2024, 8, 3 + i)).toISOString().slice(0, 10));
  const r = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32), rnd = r(seed);
  const products = new Map<string, ProductSeries>();
  for (let p = 0; p < n; p++) {
    const mk = () => new Float64Array(days), nan = () => new Float64Array(days).fill(NaN), mean = 1 + rnd() * 20;
    const ps: ProductSeries = { productId: "p" + p, category: ["Groceries", "Household", "Personal Care", "Dairy"][p % 4], name: "p" + p, baseUnit: "pc", listedFrom: 0, kind: new Uint8Array(days), gross: mk(), returned: mk(), purchased: mk(), grossRev: mk(), discount: mk(), cogs: nan(), costedRev: mk(), costedUnits: mk(), otherAdj: mk(),
      open: nan(), close: nan(), inFrac: nan(), writeOff: nan(), damaged: mk(), expiryLoss: nan(), incoming: nan(), lastSoldIdx: days - 1, flags: [] };
    let stock = Math.round(mean * 20);
    for (let i = 0; i < days; i++) {
      const q = rnd() < 0.2 ? 0 : Math.round(mean * (0.5 + rnd())); ps.open[i] = stock; if (i % 10 === 0) { ps.purchased[i] = Math.round(mean * 9); stock += ps.purchased[i]; }
      const s = Math.min(stock, q); stock -= s; ps.gross[i] = s; ps.grossRev[i] = s * (500 + (p % 7) * 100); ps.close[i] = stock; ps.inFrac[i] = stock > 0 ? 1 : 0.5; ps.kind[i] = s > 0 ? KIND_CODE.sold : KIND_CODE.zero_sale;
    }
    products.set(ps.productId, ps);
  }
  return { schema: ANALYTICS_SCHEMA, shopId: "s", dates, shopDay: new Uint8Array(days).fill(1), closed: new Uint8Array(days), firstEventIdx: 0, products, cash: { salesPaidPaise: new Float64Array(days), creditExtendedPaise: new Float64Array(days), collectionsPaise: new Float64Array(days) }, voidedSales: 0, partialLastDay: false, viewer: "owner", warnings: [] };
}
