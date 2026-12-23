// A2 Inventory Optimization: typed contract. Offline, pure functions. Quantities are integer base units
// (pc / g / ml, same as the ledger). Money is integer paise. Demand forecasts are real numbers (estimates);
// every quantity and every paise figure that leaves A2 is an integer.
import type { BaseUnit } from "../../../../shared/core/ledger/types";

/** Local shop calendar date, "YYYY-MM-DD". Never a timestamp: day arithmetic has no DST or timezone drift. */
export type DateKey = string;

export type DayStatus = "sold" | "zero_demand" | "stockout" | "closed" | "missing";
/** One calendar day of one product. A day with no record at all is "missing", never zero. */
export interface DayRecord {
  date: DateKey;
  /** units sold that day, base units. null / invalid => the day is treated as missing. */
  units?: number | null;
  /** shop was shut (festival, shop closed): not demand, not zero */
  closed?: boolean;
  /** stock ran out that day: `units` is a lower bound on true demand (censored) */
  stockout?: boolean;
  /** selling price per base unit snapshot, paise (any positive integer scale; only ratios are used) */
  pricePaise?: number | null;
}

export type Importance = "essential" | "normal" | "low";
export type Severity = "info" | "warn" | "error";
export interface Warning { code: string; severity: Severity; message: string }

export type BatchStatus = "ok" | "damaged" | "quarantine" | "expired";
export interface BatchInput {
  batchId: string;
  qty: number;
  /** last day this batch may be sold (inclusive). Absent = no expiry known. */
  expiryDate?: DateKey;
  status?: BatchStatus;
  /** counts or dates are not verified (e.g. typed from memory) */
  uncertain?: boolean;
}
export interface IncomingOrder {
  id: string;
  qty: number;
  expectedDate: DateKey;
  /** only a supplier-confirmed order counts as incoming stock */
  confirmed: boolean;
  status?: "open" | "cancelled" | "received";
}
export interface Reservation { id: string; qty: number; dueDate?: DateKey; batchId?: string }

export interface SupplierTerms {
  supplierId?: string;
  /** typical delivery time, days. Missing => assumed (config), and labelled an estimate. */
  leadTimeDays?: number;
  /** observed delivery times, days; with >= 3 samples they replace leadTimeDays and give its variability */
  pastLeadTimesDays?: number[];
  leadTimeSdDays?: number;
  /** supplier sells in multiples of this many base units (>= 1) */
  packSizeBase?: number;
  /** minimum order, base units; rounded up to a pack multiple */
  moqBase?: number;
  /** price of ONE pack, paise. Owner-only data. Missing => cost unknown. */
  packCostPaise?: number;
  /** how often the owner re-orders from this supplier, days */
  reviewDays?: number;
}

export interface ProductInput {
  productId: string;
  name?: string;
  baseUnit: BaseUnit;
  unitLabel?: string;
  /** A1 category name ("Groceries" | "Household" | "Personal Care"). Missing/unsupported => no trained model. */
  category?: string | null;
  /** base units per the unit the A1 models were trained on (one count). pc=1. g/ml products need it to use a model. */
  mlUnitBase?: number;
  history: DayRecord[];
  batches: BatchInput[];
  /** physical stock when no batch breakdown exists (ledger). Ignored when `batches` is non-empty. */
  onHandBase?: number;
  /** the stock figure is disputed (open ledger conflict) */
  stockDisputed?: boolean;
  incoming?: IncomingOrder[];
  reservations?: Reservation[];
  supplier?: SupplierTerms;
  importance?: Importance;
  /** shop's own low-stock mark (ledger lowStockBase): fallback when there is no demand history */
  lowStockBase?: number;
  /** days from receipt to expiry for a fresh pack; caps what is worth ordering */
  shelfLifeDays?: number;
  /** supplier guarantees at least this many days of shelf life left at receipt; the sellable window is based on it */
  minShelfLifeAtReceiptDays?: number;
  /** storage ceiling for physical stock + incoming, base units */
  maxStorageBase?: number;
  /** owner-only: profit per pack, paise, used as a tie-breaker in budget ranking */
  marginPaisePerPack?: number;
  /** dates the shop will be closed inside the planning window */
  futureClosedDates?: DateKey[];
}

export interface A2Config {
  /** target service level by importance; a policy knob, not a predicted probability */
  serviceLevel: Record<Importance, number>;
  defaultLeadTimeDays: number;
  defaultReviewDays: number;
  /** safety stock in days of demand when too little data for a statistical buffer */
  conservativeBufferDays: number;
  /** shop demand history needed before statistics are trusted */
  minObservedDaysStat: number;
  minObservedDaysSafety: number;
  overstockCoverDays: number;
  /** stat-forecast level window */
  orderTrigger: "reorder_point" | "target";
  /** true if the sales history already contains fulfilled reservations (see A2_ALGORITHMS.md 5.3) */
  reservationsIncludedInForecast: boolean;
  /** incoming order this many days past its date is treated as lost */
  overdueGraceDays: number;
  /** fraction of shelf life kept as a selling safety margin */
  shelfMargin: number;
  /** guard rails for trained models, from the A1 training windows */
  mlMeanMin: number; mlMeanMax: number; mlMaxZeroShare: number; mlMaxImputedShare: number;
  maxHorizonDaysTested: number;
  mlSanityLow: number; mlSanityHigh: number;
  /** per-product chronological backtest used to choose between the trained model and statistics */
  backtestSelection: boolean; backtestMinOrigins: number; backtestMaxOrigins: number;
  /** the trained model must beat statistics' WAPE by this factor (0.9 = 10% better) to be preferred */
  backtestWinMargin: number; backtestBiasLow: number; backtestBiasHigh: number;
  /** with too little history to backtest: accept the trained model only inside this band around the recent rate */
  limitedRatioLow: number; limitedRatioHigh: number;
  /** lead-time spread assumed (fraction of the lead time) when the supplier's own spread is unknown */
  leadTimeCvAssumed: number;
}

export type StockStatus = "out_of_stock" | "critical" | "low" | "ok" | "overstock" | "no_demand" | "unknown" | "conflict";
export type RiskLevel = "high" | "medium" | "low" | "unknown";
export type Priority = "urgent" | "high" | "medium" | "low" | "none";
export type ReasonCode =
  | "STOCKED_OUT" | "WILL_RUN_OUT_BEFORE_DELIVERY" | "BELOW_REORDER_POINT" | "ENOUGH_STOCK" | "OVERSTOCK"
  | "NO_DEMAND" | "NO_HISTORY_LOW_MARK" | "NO_HISTORY" | "STOCK_CONFLICT" | "CAPPED_BY_SHELF_LIFE"
  | "CAPPED_BY_STORAGE" | "MOQ_BLOCKED" | "INCOMING_COVERS" | "INCOMING_TOO_LATE" | "EXPIRY_RISK";
export interface Reason { code: ReasonCode; params: Record<string, number | string> }

export type ForecastMethod =
  | "a1-v2-annual" | "a1-v2-short" | "a1-v1-forest" | "stat-weekday" | "stat-recent-mean" | "none";
export type HorizonMethod = "exact" | "interpolated" | "scaled_from_7d" | "extrapolated_from_30d" | "statistical";

export interface ForecastRequest {
  /** first day to cover; history ends the day before */
  asOf: DateKey;
  horizonDays: number;
  clean: CleanHistory;
  category?: string | null;
  mlUnitBase?: number;
  futureClosedDates?: DateKey[];
}
export interface SelectionInfo {
  /** how the forecasting method was chosen */
  basis: "backtest" | "limited_evidence" | "no_alternative" | "model_unavailable";
  confidence: "backtested" | "limited";
  origins: number; wapeModel: number | null; wapeStat: number | null; ratioModel: number | null; ratioStat: number | null;
  choice: "model" | "statistics";
  note: string;
}
export interface ForecastResult {
  method: ForecastMethod;
  selection?: SelectionInfo;
  horizonMethod: HorizonMethod;
  /** the trained horizons that produced the number (empty for statistical methods) */
  modelHorizons: number[];
  horizonDays: number;
  /** expected demand over horizonDays, base units; null = no basis */
  expected: number | null;
  /** std-dev of demand over horizonDays, base units; null = unknown */
  sigma: number | null;
  sigmaSource: "forecast_error_benchmark" | "history_variability" | "poisson_floor" | "none";
  warnings: Warning[];
  modelVersion: string;
}
export interface ForecastEngine {
  readonly status: { v2: "ready" | "unavailable"; v1: "ready" | "unavailable"; reason?: string };
  readonly modelVersion: string;
  forecast(req: ForecastRequest): ForecastResult;
  /** work counters, when the engine keeps them (the A2 adapter does) */
  stats?(): EngineStats;
  /** the cache this engine owns, when it has one */
  readonly cache?: { stats(): { hits: number; misses: number; evictions: number; size: number }; clear(): void; invalidatePrefix(prefix: string): number };
}
export interface EngineStats { forecastCalls: number; forecastComputed: number; backtestRuns: number; mlPredictions: number }

export interface CleanHistory {
  /** series covers [firstDate, lastDate]; lastDate = asOf - 1 */
  firstDate: DateKey; lastDate: DateKey;
  dates: DateKey[];
  status: DayStatus[];
  /** best estimate of true demand, base units, one per date; gaps filled and stockout days lifted */
  demand: number[];
  /** raw prices carried forward; null where none known */
  price: (number | null)[];
  imputed: boolean[];
  counts: { sold: number; zero_demand: number; stockout: number; closed: number; missing: number; invalid: number; total: number; observed: number };
  warnings: Warning[];
}

export interface Position {
  physicalOnHand: number;
  /** ok and not expired */
  usable: number;
  heldQty: number; expiredQty: number;
  /** usable units that FEFO can still sell before they expire at the expected rate */
  sellable: number;
  expiryAtRisk: number;
  /** all valid reservations in the window */
  reserved: number;
  /** the part subtracted from the position (0 when the forecast already contains reservations) */
  reservedInPosition: number;
  incomingCounted: number; incomingLate: number; incomingByArrival: number;
  /** usable + incomingCounted - reserved (reservation subtracted once) */
  inventoryPosition: number;
  /** stock a new order could lean on before it lands: sellable + incoming that arrives first - reserved */
  availableByArrival: number;
}

export interface ProductPlan {
  productId: string;
  name?: string;
  forecastDate: DateKey;
  horizonDays: number;
  horizonMethod: HorizonMethod;
  expectedDemand: number | null;
  /** expected demand per day over the horizon, or null */
  dailyRate: number | null;
  forecastMethod: ForecastMethod;
  modelHorizons: number[];
  currentStock: number;
  usableStock: number;
  confirmedIncoming: number;
  leadTimeDays: number;
  leadTimeBasis: "supplier_history" | "supplier_stated" | "assumed_default";
  reviewDays: number;
  leadTimeDemand: number | null;
  safetyStock: number | null;
  safetyStockBasis: "forecast_error" | "history_variability" | "conservative_buffer_estimate" | "low_stock_mark_estimate" | "none";
  reorderPoint: number | null;
  targetInventory: number | null;
  inventoryPosition: number;
  recommendedQty: number;
  /** quantity before the reorder trigger, pack rounding and caps: what the plain formula says */
  rawShortfall: number;
  packSize: number; packs: number;
  /** supplier minimum order after rounding to whole packs, base units */
  moqBase: number;
  /** null = no price known. Owner-only. */
  estimatedCostPaise: number | null;
  /** price of one pack, paise; owner-only */
  packCostPaise: number | null;
  daysOfStockRemaining: number | null;
  stockStatus: StockStatus;
  stockoutRisk: RiskLevel;
  priority: Priority;
  priorityScore: number;
  excessQty: number;
  expiryAtRiskQty: number;
  position: Position;
  reasons: Reason[];
  /** plain sentence for Tara to read out; numbers come from this plan only */
  explanation: string;
  warnings: Warning[];
  modelVersion: string;
  /** cost data removed for a helper device */
  redacted: boolean;
}

export interface BudgetLine {
  productId: string;
  recommendedQty: number; fundedQty: number; fundedPacks: number;
  costPaise: number;
  state: "funded" | "partial" | "unfunded" | "unpriced";
  tranche: { survivalQty: number; bufferQty: number };
  reason: string;
}
export interface BudgetPlan {
  budgetPaise: number; spentPaise: number; remainingPaise: number;
  /** total cost of everything recommended, priced items only */
  wantedPaise: number; unpricedCount: number;
  lines: BudgetLine[];
  unmet: BudgetLine[];
  /** never true: the app proposes, a person orders */
  autoOrder: false;
  warnings: Warning[];
}
export interface CataloguePlan { asOf: DateKey; plans: ProductPlan[]; budget?: BudgetPlan; modelVersion: string; engineStatus: ForecastEngine["status"] }
