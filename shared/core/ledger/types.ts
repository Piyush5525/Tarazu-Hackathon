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
  | "REVERSAL" | "RESOLUTION"
  | "SUPPLIER_SAVED" | "PURCHASE" | "SUPPLIER_PAYMENT" | "CATEGORY_SAVED" | "UNIT_CONVERSION" | "BARCODE_SET"
  /** placeholder for an owner-only entry in a helper's view (same id, seq and clock, no content) */
  | "WITHHELD";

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
  /** catalogue structure: a category, and "this product is a variant (size, flavour) of that product". Each variant is its own product with its own stock. */
  categoryId?: string; variantOf?: string; variantLabel?: string;
};
export type SupplierData = { supplierId: string; name: string; phone?: string; note?: string; isNew?: boolean };
export type CategoryData = { categoryId: string; name: string; parentId?: string };
/** one purchase line; the cost fields are owner-only unless the owner grants "view_costs" */
export type PurchaseLine = { productId: string; qtyBase: number; /** how it was bought, for read-back ("2 carton") */ unit?: string; unitQty?: number; lineCostPaise?: number };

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
  | { k: "RESOLUTION"; entity: string; decision: "value" | "keep_both" | "ack"; value?: number; resolves: string[] }
  | ({ k: "SUPPLIER_SAVED" } & SupplierData)
  | { k: "PURCHASE"; supplierId: string; lines: PurchaseLine[]; /** owner-only */ totalPaise?: number; paidPaise?: number; invoiceRef?: string }
  | { k: "SUPPLIER_PAYMENT"; supplierId: string; amountPaise: number; ref?: string }
  | ({ k: "CATEGORY_SAVED" } & CategoryData)
  /** explicit unit conversion: 1 `unit` of this product = `baseQty` base units (1 carton = 24 pc) */
  | { k: "UNIT_CONVERSION"; productId: string; unit: string; baseQty: number }
  /** this barcode means this product. `off` takes the code away again. */
  | { k: "BARCODE_SET"; productId: string; code: string; off?: boolean }
  | { k: "WITHHELD"; was: EventKind };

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
