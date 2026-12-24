// Fictional shop used by the internet-connection tests.
import type { EventData } from "@/core/ledger/types";
export const MAGGI = "prod-maggi", RAJU = "cust-raju";
export const maggi = (opening = 100): EventData => ({ k: "PRODUCT_SAVED", productId: MAGGI, name: "Maggi", aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 2000, rateBase: 1, lowStockBase: 10, isNew: true, openingBase: opening });
export const raju = (due = 100_000): EventData => ({ k: "CUSTOMER_SAVED", customerId: RAJU, name: "Raju", isNew: true, openingDuePaise: due });
export const sale = (qty: number, way: "cash" | "upi" | "udhaar", rate = 2000): EventData => ({ k: "SALE", lines: [{ productId: MAGGI, qtyBase: qty, ratePaise: rate, rateBase: 1, linePaise: qty * rate }], totalPaise: qty * rate, paidPaise: way === "udhaar" ? 0 : qty * rate, ...(way === "udhaar" ? { customerId: RAJU, pay: { method: "udhaar" as const } } : { pay: { method: way, ...(way === "upi" ? { source: "shopkeeper_attested" as const } : {}) } }) });
export const pay = (p: number, way: "cash" | "upi" = "cash"): EventData => ({ k: "PAYMENT", customerId: RAJU, amountPaise: p, pay: { method: way, ...(way === "upi" ? { source: "shopkeeper_attested" as const } : {}) } });
export const stockIn = (n: number): EventData => ({ k: "STOCK_IN", productId: MAGGI, qtyBase: n });

