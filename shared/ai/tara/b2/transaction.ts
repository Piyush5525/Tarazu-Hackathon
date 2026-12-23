// B2.6: the validated transaction contract. A typed, versioned summary of what a prepared proposal WOULD do, built only from validated slots and the
// shop's own book. Every number comes from the ledger's integer helpers (paise, base units, mulDiv). A field that the system does not know is null,
// never guessed. This is a description for review and for later consumers (ASR error recovery, audit); it is not an instruction. The ledger's own
// preview and the person's final confirmation remain the only path to a write. The cost price of an item is NEVER read from the catalogue here, so a
// helper never receives cost data through this object: only a cost the person said out loud (stock received) is echoed back.
import { lineTotal } from "@/core/ledger/money";
import type { Projection } from "@/core/ledger/project";

export const TX_VERSION = "tarazu.tx/1" as const;

export type TxDirection = "goods_out" | "goods_in" | "goods_back" | "money_in" | "none";
export type TxPaymentMode = "cash" | "upi" | "udhaar" | "split";
/** what the shopkeeper SAID about money. None of these is a bank check. */
export type TxReceiptStatus = "cash_said_received" | "upi_said_received" | "part_paid_rest_udhaar" | "not_received_udhaar" | "not_applicable" | "unknown";
export type TxConfirmationSource = "shopkeeper_said_cash" | "shopkeeper_attested" | "customer_screen_seen" | "app_notification_seen" | "bank_statement" | null;

export type TxLine = {
  productId: string; name: string;
  /** quantity in the item's base unit (pc, g or ml) */
  qtyBase: number; baseUnit: string; displayUnit: string;
  /** the shop's own price for `rateBase` base units, in paise */
  ratePaise: number; rateBase: number;
  /** ledger lineTotal(qtyBase, ratePaise, rateBase) */
  lineTotalPaise: number;
  /** "catalogue": the shop's price; "stated_and_matched": the person said a per-unit price and it equals the shop's price */
  unitPriceSource: "catalogue" | "stated_and_matched";
};

export type ValidatedTransaction = {
  version: typeof TX_VERSION;
  command: string;
  kind: "write" | "read" | "cancel";
  direction: TxDirection;
  customer: { id: string; name: string } | null;
  lines: TxLine[];
  /** sum of the line totals (sales and returns), or null where it does not apply */
  totalPaise: number | null;
  totalSource: "computed" | "stated_and_matched" | "not_applicable";
  paidPaise: number | null;
  outstandingPaise: number | null;
  /** the ledger computes a return's refund from the original bill at preview; it is not guessed here */
  refundPaise: null;
  repaymentPaise: number | null;
  /** only a cost the person stated for stock received; never the catalogue cost */
  stockCostPaise: number | null;
  paymentMode: TxPaymentMode | null;
  receiptStatus: TxReceiptStatus;
  confirmationSource: TxConfirmationSource;
  /** always false: nothing in Tarazu checks a bank */
  bankVerified: false;
  proposedStockChanges: { productId: string; deltaBase: number }[];
  proposedBalanceChange: { customerId: string; deltaPaise: number; beforePaise: number | null; disputed: boolean } | null;
  blocking: string[];
  warnings: string[];
  clarificationCodes: string[];
};

type Line = { productId: string; qtyBase: number };
const WRITE = new Set(["CREATE_SALE", "CREDIT_SALE", "RECORD_PAYMENT", "ADD_STOCK", "RETURN_SALE"]);
const DIR: Record<string, TxDirection> = { CREATE_SALE: "goods_out", CREDIT_SALE: "goods_out", ADD_STOCK: "goods_in", RETURN_SALE: "goods_back", RECORD_PAYMENT: "money_in" };
const SRC = new Set(["shopkeeper_attested", "customer_screen_seen", "app_notification_seen", "bank_statement"]);

/** Builds the contract from validated slots. Returns null fields where a value is not known; it never invents one. */
export function validatedTransaction(intent: string, slots: Record<string, unknown>, book: Projection, stated: { totalPaise?: number; unitPaise?: number } = {}): ValidatedTransaction {
  const kind = intent === "CANCEL" ? "cancel" : WRITE.has(intent) ? "write" : "read";
  const warnings: string[] = [], blocking: string[] = [];
  const cid = typeof slots.customerId === "string" ? slots.customerId : null, c = cid ? book.customers.get(cid) : undefined;
  const raw: Line[] = Array.isArray(slots.lines) ? (slots.lines as Line[]) : typeof slots.productId === "string" && typeof slots.qtyBase === "number" ? [{ productId: slots.productId, qtyBase: slots.qtyBase }] : [];
  const lines: TxLine[] = [];
  for (const l of raw) {
    const p = book.products.get(l.productId);
    if (!p) { blocking.push("unknown_product"); continue; }
    lines.push({ productId: p.productId, name: p.name, qtyBase: l.qtyBase, baseUnit: p.baseUnit, displayUnit: p.unitLabel, ratePaise: p.ratePaise, rateBase: p.rateBase, lineTotalPaise: lineTotal(l.qtyBase, p.ratePaise, p.rateBase), unitPriceSource: stated.unitPaise !== undefined && raw.length === 1 ? "stated_and_matched" : "catalogue" });
  }
  const priced = intent === "CREATE_SALE" || intent === "CREDIT_SALE";
  const sum = lines.reduce((a, l) => a + l.lineTotalPaise, 0);
  const totalPaise = priced ? sum : null;
  if (priced && stated.totalPaise !== undefined && stated.totalPaise !== sum) blocking.push("stated_total_mismatch"); // bind already refuses this; kept as a second check
  const payMethod = slots.payMethod === "cash" || slots.payMethod === "upi" ? slots.payMethod : null;
  const upiSource = typeof slots.upiSource === "string" && SRC.has(slots.upiSource) ? (slots.upiSource as Exclude<TxConfirmationSource, "shopkeeper_said_cash" | null>) : null;
  let paidPaise: number | null = null, outstandingPaise: number | null = null, repaymentPaise: number | null = null, paymentMode: TxPaymentMode | null = null, receiptStatus: TxReceiptStatus = "not_applicable", confirmationSource: TxConfirmationSource = null;
  const viaSource = (): TxConfirmationSource => (payMethod === "cash" ? "shopkeeper_said_cash" : payMethod === "upi" ? upiSource : null);
  if (intent === "CREATE_SALE") {
    paymentMode = payMethod; paidPaise = payMethod ? sum : null; outstandingPaise = payMethod ? 0 : null; confirmationSource = viaSource();
    receiptStatus = payMethod === "cash" ? "cash_said_received" : payMethod === "upi" ? (upiSource ? "upi_said_received" : "unknown") : "unknown";
    if (payMethod === "upi" && !upiSource) blocking.push("upi_receipt_unconfirmed");
  } else if (intent === "CREDIT_SALE") {
    const paid = typeof slots.paidPaise === "number" ? slots.paidPaise : 0;
    paidPaise = paid; outstandingPaise = sum - paid; paymentMode = paid > 0 ? "split" : "udhaar"; receiptStatus = paid > 0 ? "part_paid_rest_udhaar" : "not_received_udhaar"; confirmationSource = paid > 0 ? viaSource() : null;
    if (outstandingPaise < 0) blocking.push("paid_exceeds_total");
    if (!cid) blocking.push("customer_required_for_udhaar");
  } else if (intent === "RECORD_PAYMENT") {
    repaymentPaise = typeof slots.amountPaise === "number" ? slots.amountPaise : null; paidPaise = repaymentPaise; paymentMode = payMethod; confirmationSource = viaSource();
    receiptStatus = payMethod === "cash" ? "cash_said_received" : payMethod === "upi" ? (upiSource ? "upi_said_received" : "unknown") : "unknown";
    if (repaymentPaise === null) blocking.push("missing_amount");
    if (payMethod === "upi" && !upiSource) blocking.push("upi_receipt_unconfirmed");
  }
  const stockCostPaise = intent === "ADD_STOCK" && typeof slots.costPaise === "number" ? slots.costPaise : null;
  const sign = intent === "CREATE_SALE" || intent === "CREDIT_SALE" ? -1 : intent === "ADD_STOCK" || intent === "RETURN_SALE" ? 1 : 0;
  const proposedStockChanges = sign ? lines.map((l) => ({ productId: l.productId, deltaBase: sign * l.qtyBase })) : [];
  let proposedBalanceChange: ValidatedTransaction["proposedBalanceChange"] = null;
  const delta = intent === "CREDIT_SALE" && outstandingPaise !== null ? outstandingPaise : intent === "RECORD_PAYMENT" && repaymentPaise !== null ? -repaymentPaise : null;
  if (cid && delta !== null && delta !== 0) {
    const st = book.due.get(cid); // projection maps are keyed by the customer id itself
    proposedBalanceChange = { customerId: cid, deltaPaise: delta, beforePaise: st ? st.value : null, disputed: !!st?.disputed };
    if (st?.disputed) warnings.push("balance_disputed");
  }
  if (cid && !c) blocking.push("unknown_customer");
  if (intent === "RETURN_SALE") warnings.push("refund_computed_by_ledger_at_preview");
  return {
    version: TX_VERSION, command: intent, kind, direction: DIR[intent] ?? "none", customer: cid && c ? { id: cid, name: c.name } : null, lines,
    totalPaise, totalSource: !priced ? "not_applicable" : stated.totalPaise === sum ? "stated_and_matched" : "computed",
    paidPaise, outstandingPaise, refundPaise: null, repaymentPaise, stockCostPaise, paymentMode, receiptStatus, confirmationSource, bankVerified: false,
    proposedStockChanges, proposedBalanceChange, blocking, warnings, clarificationCodes: [],
  };
}
