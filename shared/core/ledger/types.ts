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
  | "WITHHELD"
  // product / batch layer (tarazu.batch/1). None of these changes a stock figure by itself; stock still moves only through
  // STOCK_IN, STOCK_ADJUST, SALE and STOCK_COUNT, so every existing total is unchanged.
  | "BARCODE_LINKED" | "BATCH_OPEN" | "BATCH_DATE_SET" | "BATCH_RESERVE" | "BATCH_STATUS"
  // owner settings that every device and the server must agree on
  | "POLICY_SET"
  // how a sale or payment was settled, and the owner's later check of a UPI payment against the bank. Neither moves stock or a balance.
  | "PAY_RECONCILE" | "CUSTOMER_ALIAS" | "CUSTOMER_EDIT";

/** A date the way a person gave it: what was typed or read, how exact it is, where it came from, whether somebody checked it against the pack. Never an invented exact date. */
/** Structured record of a return. Audit data, not free text: what was handed back, what the bill was before and after, and what happened to the customer's due. */
export type RefundRec = {
  /** cash handed back to the customer now (original paid - paid on the kept bill). 0 when the return only reduced what the customer owes */
  amountPaise: number;
  /** "upi" is understood but NOT WRITTEN yet: a phone still on an older version would set such an entry aside and the two books would differ.
   *  Until every phone reads it, the way the shopkeeper chose is in the entry's reason. Always ask `refundVia(ev)` (shop/returns.ts), never this field. */
  method: "cash" | "upi" | "none";
  /** signed change in the customer's due caused by this return (negative = they owe less). 0 without a customer */
  dueChangePaise: number;
  originalTotalPaise: number; originalPaidPaise: number; keptTotalPaise: number; keptPaidPaise: number;
  lines: { productId: string; qtyBase: number }[];
  /** opId of the replacement bill for the lines that were kept, when there are any */
  keptSaleOpId?: string;
};
export type DateRec = {
  kind: "expiry" | "use_by" | "best_before" | "manufacture";
  /** exactly as typed / read ("12/2025", "2025-12-31", "251231"). Parsed again on every projection. */
  raw: string;
  source: "manual" | "scan" | "barcode" | "supplier" | "migration";
  verified: boolean;
};
/** Attached to the receipt that creates or tops up a batch: one event, so stock and batch can never disagree. */
export type BatchMeta = {
  batchId: string;
  /** the manufacturer's lot / batch number, if the pack shows one (GS1 AI 10) */
  lot?: string;
  expiry?: DateRec; bestBefore?: DateRec; manufactured?: DateRec;
  /** true when the person said "no date on this pack" (so the batch is tracked, but with no expiry) */
  noDate?: boolean;
  /** local receipt day, YYYY-MM-DD. Optional; falls back to the event's own day. */
  receivedOn?: string;
};
export type BatchAlloc = { batchId: string; qty: number };

export type SaleLine = {
  productId: string;
  qtyBase: number;
  /** price snapshot: today's rate is never applied to history */
  ratePaise: number;
  rateBase: number;
  linePaise: number;
  /** how the person said it, for read-back ("2 packet") */
  qtyLabel?: string;
  /** physical batches the packs were taken from, as CONFIRMED at the counter. Sum may be below qtyBase (the rest is unbatched stock). */
  alloc?: BatchAlloc[];
};

/** The three shopkeeper-facing payment modes. UPI covers Google Pay, PhonePe, Paytm and BHIM. Cards, bank transfers and wallets are not modes. */
export type PayMode = "cash" | "upi" | "udhaar";
/** How the money for this event arrived. `source` says who vouches for a UPI payment; a QR code or link shown to a customer is never a source. */
export type PayInfo = { method: PayMode; source?: "shopkeeper_attested" | "customer_screen_seen" | "app_notification_seen" | "bank_statement"; ref?: string };

export type ProductData = {
  productId: string; name: string; nameHi?: string; sku?: string; aliases: string[];
  baseUnit: BaseUnit; unitLabel: string; // what one base unit is called when selling by count ("packet", "piece")
  ratePaise: number; rateBase: number; lowStockBase: number;
  costPaise?: number; // owner only: cost per rateBase
  isNew?: boolean; openingBase?: number;
  /** catalogue structure: a category, and "this product is a variant (size, flavour) of that product". Each variant is its own product with its own stock. */
  categoryId?: string; variantOf?: string; variantLabel?: string;
  /** shop's own category. Public catalogue categories are NOT copied here; a person chooses. */
  category?: string;
  /** typical shelf life in days, only if the owner stated it. Never filled from a catalogue. */
  shelfLifeDays?: number;
  /** does this item normally carry a date the shop must track? */
  expiryTracked?: boolean;
};
export type SupplierData = { supplierId: string; name: string; phone?: string; note?: string; isNew?: boolean };
export type CategoryData = { categoryId: string; name: string; parentId?: string };
/** one purchase line; the cost fields are owner-only unless the owner grants "view_costs" */
export type PurchaseLine = { productId: string; qtyBase: number; /** how it was bought, for read-back ("2 carton") */ unit?: string; unitQty?: number; lineCostPaise?: number };

export type CustomerData = { customerId: string; name: string; /** owner-verified alternative names (English / Hindi / Roman Hindi), folded from CUSTOMER_ALIAS events; never written by CUSTOMER_SAVED */ aliases?: string[]; phone?: string; note?: string; isNew?: boolean; openingDuePaise?: number;
  /** profile fields only CUSTOMER_EDIT writes (never CUSTOMER_SAVED) */ altPhone?: string; address?: string };
/** the profile fields a CUSTOMER_EDIT may change. Nothing about money: dues, opening balance and history are never editable here. */
export type CustomerField = "name" | "phone" | "altPhone" | "address" | "note";
/** new value per changed field; null clears an optional field (a name can never be cleared) */
export type CustomerFieldValues = Partial<Record<CustomerField, string | null>>;

export type EventData =
  | ({ k: "PRODUCT_SAVED" } & ProductData)
  | ({ k: "CUSTOMER_SAVED" } & CustomerData)
  /** `pay` describes how `paidPaise` was settled (cash or upi); a sale with paidPaise 0 on credit is `udhaar`. Old events have no `pay`. */
  | { k: "SALE"; customerId?: string; lines: SaleLine[]; totalPaise: number; paidPaise: number; pay?: PayInfo }
  | { k: "STOCK_IN"; productId: string; qtyBase: number; costPaise?: number; supplier?: string; batch?: BatchMeta }
  | { k: "STOCK_ADJUST"; productId: string; deltaBase: number; why: "return" | "damaged" | "other" | "write_off" | "expired"; batchId?: string }
  | { k: "CREDIT_GIVEN"; customerId: string; amountPaise: number; note?: string }
  /** a repayment of old udhaar through cash or UPI. It is not a sale and moves no stock. */
  | { k: "PAYMENT"; customerId: string; amountPaise: number; ref?: string; pay?: PayInfo }
  | { k: "STOCK_COUNT"; productId: string; countedBase: number }
  | { k: "BALANCE_SET"; customerId: string; duePaise: number }
  | ({ k: "SUPPLIER_SAVED" } & SupplierData)
  | { k: "PURCHASE"; supplierId: string; lines: PurchaseLine[]; /** owner-only */ totalPaise?: number; paidPaise?: number; invoiceRef?: string }
  | { k: "SUPPLIER_PAYMENT"; supplierId: string; amountPaise: number; ref?: string }
  | ({ k: "CATEGORY_SAVED" } & CategoryData)
  /** explicit unit conversion: 1 `unit` of this product = `baseQty` base units (1 carton = 24 pc) */
  | { k: "UNIT_CONVERSION"; productId: string; unit: string; baseQty: number }
  /** this barcode means this product. `off` takes the code away again. */
  | { k: "BARCODE_SET"; productId: string; code: string; off?: boolean }
  | { k: "WITHHELD"; was: EventKind }
  | { k: "REVERSAL"; targetId: string; refund?: RefundRec }
  | { k: "RESOLUTION"; entity: string; decision: "value" | "keep_both" | "ack"; value?: number; resolves: string[] }
  /** this barcode (GTIN-14) is this product, in this shop. Confirmed by a person. */
  | { k: "BARCODE_LINKED"; gtin14: string; productId: string; symbology?: string; origin: "catalogue" | "manual" | "scan"; /** public catalogue snapshot id it was suggested from, if any */ catalogueRef?: string }
  /** migration: claim part of the stock already on the shelf as one lot. Moves no stock. */
  | { k: "BATCH_OPEN"; productId: string; batchId: string; qtyBase: number; meta?: Omit<BatchMeta, "batchId">; note?: string }
  /** correct or set one date of a batch. Concurrent corrections are kept side by side until the owner decides. */
  | { k: "BATCH_DATE_SET"; productId: string; batchId: string; which: "expiry" | "best_before" | "manufacture"; date: DateRec | null }
  /** hold units for a customer (positive) or release them (negative). Moves no stock. */
  | { k: "BATCH_RESERVE"; productId: string; batchId: string; qty: number; ref?: string }
  | { k: "POLICY_SET"; helperRefund: { enabled: boolean; maxPaise: number } }
  /** the owner checked a recorded UPI payment against the bank: it arrived (matched) or it did not (failed). A failed one is then corrected with a REVERSAL. */
  | { k: "CUSTOMER_ALIAS"; customerId: string; alias: string; op: "add" | "remove" }
  /** a correction of a customer profile (version 1): only the fields that changed, each with the value its author saw before (`was`), for the
   *  change review and history. The customer id never changes and no money moves. Fields merge one by one; two different values for the same
   *  field written without seeing each other are kept side by side until the owner chooses (see project.ts). */
  | { k: "CUSTOMER_EDIT"; ver: 1; customerId: string; set: CustomerFieldValues; was: CustomerFieldValues }
  | { k: "PAY_RECONCILE"; targetId: string; status: "matched" | "failed"; ref?: string; note?: string }
  | { k: "BATCH_STATUS"; productId: string; batchId: string; status: "available" | "quarantined" | "damaged" | "written_off" };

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
