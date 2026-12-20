// Tarazu retail ledger: immutable events, rebuildable projections.
// Money = integer paise. Quantities = integer base units (pc, g, ml). Positive "due" = the customer owes the shop.

export type Role = "owner" | "helper";
/** deviceId -> highest device sequence this event's author had seen (own seq included). A device clock never decides causality. */
export type Vv = Record<string, number>;

export type BaseUnit = "pc" | "g" | "ml";

export type EventKind =
  | "PRODUCT_SAVED" | "CUSTOMER_SAVED"
  | "SALE" | "STOCK_IN" | "STOCK_ADJUST" | "CREDIT_GIVEN" | "PAYMENT"
  | "STOCK_COUNT" | "BALANCE_SET"
  | "REVERSAL" | "RESOLUTION";

export type SaleLine = {
  productId: string;
  qtyBase: number;
  /** price snapshot: today's rate is never applied to history */
  ratePaise: number;
  rateBase: number;
  linePaise: number;
  /** how the person said it, for read-back ("2 packet") */
  qtyLabel?: string;
};

export type ProductData = {
  productId: string; name: string; nameHi?: string; sku?: string; aliases: string[];
  baseUnit: BaseUnit; unitLabel: string; // what one base unit is called when selling by count ("packet", "piece")
  ratePaise: number; rateBase: number; lowStockBase: number;
  costPaise?: number; // owner only: cost per rateBase
  isNew?: boolean; openingBase?: number;
};

export type CustomerData = { customerId: string; name: string; phone?: string; note?: string; isNew?: boolean; openingDuePaise?: number };

export type EventData =
  | ({ k: "PRODUCT_SAVED" } & ProductData)
  | ({ k: "CUSTOMER_SAVED" } & CustomerData)
  | { k: "SALE"; customerId?: string; lines: SaleLine[]; totalPaise: number; paidPaise: number }
  | { k: "STOCK_IN"; productId: string; qtyBase: number; costPaise?: number; supplier?: string }
  | { k: "STOCK_ADJUST"; productId: string; deltaBase: number; why: "return" | "damaged" | "other" }
  | { k: "CREDIT_GIVEN"; customerId: string; amountPaise: number; note?: string }
  | { k: "PAYMENT"; customerId: string; amountPaise: number; ref?: string }
  | { k: "STOCK_COUNT"; productId: string; countedBase: number }
  | { k: "BALANCE_SET"; customerId: string; duePaise: number }
  | { k: "REVERSAL"; targetId: string }
  | { k: "RESOLUTION"; entity: string; decision: "value" | "keep_both" | "ack"; value?: number; resolves: string[] };

export type Ev = {
  v: 1;
  id: string;
  opId: string;
  deviceId: string;
  seq: number;
  actorId: string;
  actorName: string;
  actorRole: Role;
  deviceName: string;
  at: number; // display only
  vv: Vv;
  reason?: string;
  data: EventData;
  /** author device's Ed25519 signatures (shared/core/sync/crypto.ts); optional so unsigned legacy events still load */
  sig?: string;
  sigx?: string;
};

export const entityStock = (productId: string) => `stock:${productId}`;
export const entityDue = (customerId: string) => `due:${customerId}`;

export type Delivery = "local" | "synced" | "rejected" | "quarantined";
export type StoredEv = { ev: Ev; delivery: Delivery; cursor?: number; why?: string };
