// tarazu.analytics/1 : the shared analytics input. One row per product per local calendar day, held column-wise for speed.
// Money is integer paise, quantities integer base units. A field the ledger does not hold is MISSING (NaN in a column, null in an
// exported row): it is never filled with zero, never reconstructed from today's prices.
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";

export const ANALYTICS_SCHEMA = "tarazu.analytics/1";

/** What a product-day was.
 *  sold              sales were recorded
 *  zero_sale         shop open, product in stock (most of the day), nothing sold: a genuine zero
 *  stockout          nothing sold and the product was out of stock for much of the day: demand unobservable
 *  closed            the shop said it was closed
 *  no_shop_activity  the whole shop recorded nothing that day (inferred, may be closed or not recorded)
 *  not_listed        before the product was added to the catalogue
 *  missing           before this shop's first recorded event */
export const DAY_KINDS = ["sold", "zero_sale", "stockout", "closed", "no_shop_activity", "not_listed", "missing"] as const;
export type DayKind = (typeof DAY_KINDS)[number];
export const KIND_CODE: Record<DayKind, number> = { sold: 0, zero_sale: 1, stockout: 2, closed: 3, no_shop_activity: 4, not_listed: 5, missing: 6 };

/** the exported row form of the contract (what a backend or a worker would store) */
export interface DailyFactRow {
  schema: typeof ANALYTICS_SCHEMA;
  shopId: string; productId: string; variantId?: string; category?: string; date: DateKey; kind: DayKind;
  grossUnits: number; returnedUnits: number; netUnits: number; purchasedUnits: number;
  grossRevenuePaise: number; discountPaise: number | null; refundPaise: number | null; netRevenuePaise: number;
  cogsPaise: number | null;
  openingStock: number | null; closingStock: number | null; inStockFraction: number | null; stockoutMinutes: number | null;
  writeOffUnits: number | null; damagedUnits: number | null; expiryLossUnits: number | null; incomingConfirmedUnits: number | null;
  flags: string[];
}

/** column store for one product: index i is day `table.dates[i]`. NaN = missing. */
export interface ProductSeries {
  productId: string; variantId?: string; category: string; name: string; baseUnit: "pc" | "g" | "ml";
  /** index of the first day the product existed in the catalogue; days before are not_listed */
  listedFrom: number;
  kind: Uint8Array;
  gross: Float64Array; returned: Float64Array; purchased: Float64Array;
  grossRev: Float64Array; discount: Float64Array; cogs: Float64Array;
  /** revenue of the sale lines whose cost was known at the time (owner only; zero for helpers) */
  costedRev: Float64Array; costedUnits: Float64Array;
  open: Float64Array; close: Float64Array; inFrac: Float64Array;
  /** stock counts and unclassified adjustments, signed units */
  otherAdj: Float64Array;
  writeOff: Float64Array; damaged: Float64Array; expiryLoss: Float64Array; incoming: Float64Array;
  /** last day index with a recorded sale, or -1 */
  lastSoldIdx: number;
  flags: string[];
}

export interface FactTable {
  schema: typeof ANALYTICS_SCHEMA;
  shopId: string;
  dates: DateKey[];
  /** days with a shop-wide event, closed days, first event */
  shopDay: Uint8Array;           // 1 active, 0 none
  closed: Uint8Array;
  firstEventIdx: number;
  products: Map<string, ProductSeries>;
  /** money movements, kept apart from sales */
  cash: { salesPaidPaise: Float64Array; creditExtendedPaise: Float64Array; collectionsPaise: Float64Array };
  voidedSales: number;
  /** the last day may be incomplete */
  partialLastDay: boolean;
  viewer: "owner" | "helper";
  warnings: string[];
}
