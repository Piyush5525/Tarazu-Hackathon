// Deterministic synthetic catalogue for tests and benchmarks. Invented data: nothing here is a shop's real record.
import { addDays } from "../A2_Inventory_Optimization/src/calendar";
import type { DateKey } from "../A2_Inventory_Optimization/src/types";
import { BATCH_SCHEMA, type BatchRecordV1 } from "../A3_Expiry_Risk/src/contract";
import { parseBatchDate } from "../A3_Expiry_Risk/src/dates";
import type { A3ProductInput } from "../A3_Expiry_Risk/src/risk";

const rng = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
export function makeCatalogue(n: number, asOf: DateKey, seed = 42): A3ProductInput[] {
  const r = rng(seed), cats = ["Groceries", "Household", "Personal Care", undefined];
  return Array.from({ length: n }, (_, i) => {
    const kind = i % 20, len = kind < 12 ? 120 : kind < 17 ? 70 : 10, mean = kind < 12 ? 8 + r() * 30 : 1 + r() * 4, id = "p" + i, nb = 1 + (i % 4);
    const batches: BatchRecordV1[] = Array.from({ length: nb }, (_, j) => {
      const q = Math.max(1, Math.round(mean * (2 + r() * 8))), life = 3 + Math.floor(r() * 60), roll = r();
      const ex = roll < 0.06 ? parseBatchDate("12/2024", "expiry") : roll < 0.1 ? undefined : roll < 0.13 ? parseBatchDate(addDays(asOf, -2), "expiry", "manual", true) : parseBatchDate(addDays(asOf, life), "expiry", "manual", true);
      return { schema: BATCH_SCHEMA, shopId: "s", productId: id, batchId: `${id}-b${j}`, receiptDate: addDays(asOf, -5 - j * 7), qtyReceived: q, qtyRemaining: q, qtyReserved: roll > 0.9 ? Math.floor(q / 4) : 0, costPaise: q * 500 + 7_777_000, status: roll > 0.97 ? "damaged" : "available", expiry: ex, modified: { at: 1, byActorId: "o", byRole: "owner", rev: 1 } };
    });
    return { shopId: "s", productId: id, name: id, baseUnit: "pc", unitLabel: "pc", category: cats[i % 4], history: Array.from({ length: len }, (_, k) => ({ date: addDays(asOf, -(len - k)), units: Math.round(mean * (0.6 + 0.8 * r())) })),
      batches, shelfLifeDays: 30, expiryRequired: true, supplier: { leadTimeDays: 1 + (i % 5), leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 6 + (i % 3) * 6, packCostPaise: 2000 + (i % 50) * 100 } };
  });
}
/** a product after one more sale: yesterday's units grow by one (the history changes, the date does not) */
export function afterSale(p: A3ProductInput, asOf: DateKey, units = 1): A3ProductInput {
  const last = addDays(asOf, -1), h = p.history.map((d) => (d.date === last ? { ...d, units: (d.units ?? 0) + units } : d));
  return { ...p, history: h };
}
