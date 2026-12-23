import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import type { DateKey, ForecastEngine, ForecastRequest, ForecastResult } from "../../A2_Inventory_Optimization/src/types";
import { BATCH_SCHEMA, type BatchRecordV1 } from "../src/contract";
import type { A3ProductInput } from "../src/risk";
import { hist } from "../../A2_Inventory_Optimization/tests/util";

export { ASOF, engine, hist, fast } from "../../A2_Inventory_Optimization/tests/util";
export const SHOP = "shop-1";
export const ACTOR = { id: "owner-1", role: "owner" as const, deviceId: "d1", at: 1_700_000_000_000 };

/** forecast engine with a known rate per day, so expected results can be written down by hand */
export function constEngine(rate: number | null, method: ForecastResult["method"] = "stat-recent-mean"): ForecastEngine {
  return {
    status: { v2: "unavailable", v1: "unavailable" }, modelVersion: "test-const",
    forecast: (req: ForecastRequest): ForecastResult => ({ method: rate === null ? "none" : method, horizonMethod: "statistical", modelHorizons: [], horizonDays: req.horizonDays,
      expected: rate === null ? null : rate * req.horizonDays, sigma: null, sigmaSource: "none", warnings: [], modelVersion: "test-const" }),
  };
}

/** a batch whose last sellable day is `selling days - 1` after asOf (5 selling days => expiry = asOf + 4) */
export function batch(asOf: DateKey, id: string, qty: number, sellingDays: number | null, o: Partial<BatchRecordV1> = {}): BatchRecordV1 {
  return {
    schema: BATCH_SCHEMA, shopId: SHOP, productId: "p1", barcode: "8901234567890", batchId: id, receiptDate: addDays(asOf, -10), qtyReceived: qty, qtyRemaining: qty, qtyReserved: 0, costPaise: qty * 100, status: "available",
    expiry: sellingDays === null ? undefined : { kind: "expiry", raw: addDays(asOf, sellingDays - 1), precision: "day", verification: "verified", source: "manual", earliest: addDays(asOf, sellingDays - 1), latest: addDays(asOf, sellingDays - 1) },
    modified: { at: 1, byActorId: "owner-1", byRole: "owner", rev: 1 }, ...o,
  };
}
export function product(batches: BatchRecordV1[], o: Partial<A3ProductInput> = {}): A3ProductInput {
  return { shopId: SHOP, productId: "p1", name: "Biscuit", baseUnit: "pc", unitLabel: "packet", category: "Groceries", history: hist(60, () => 4), batches, ...o };
}
export function deepFreeze<T>(o: T): T { if (o && typeof o === "object") { Object.freeze(o); for (const v of Object.values(o)) deepFreeze(v); } return o; }
