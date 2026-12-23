// What a HELPER may do and see. The owner is never restricted. Enforced by the server, the owner-phone hub and nearby peers, not by the screen.
//  - WRITE abilities are on by default; the owner switches individual ones OFF (stored as a "denied" list).
//  - VIEW abilities: customers / balances / inventory are on by default (owner can switch off); costs / profit / export are OFF by default
//    (owner can switch them ON, stored as a "granted" list).
import type { EventKind, Role } from "./types";

export const WRITE_PERMISSIONS = ["sell", "stock_in", "stock_adjust", "stock_count", "give_credit", "receive_payment", "set_balance", "reverse", "edit_product", "edit_customer", "edit_supplier", "record_purchase"] as const;
export const VIEW_DEFAULT_ON = ["view_customers", "view_balances", "view_inventory"] as const;
export const VIEW_DEFAULT_OFF = ["view_costs", "view_profit", "export_records"] as const;
export const PERMISSIONS = [...WRITE_PERMISSIONS, ...VIEW_DEFAULT_ON] as const;       // can be switched OFF
export const OPT_IN = VIEW_DEFAULT_OFF;                                               // can be switched ON
export type Permission = (typeof PERMISSIONS)[number];
export type OptIn = (typeof OPT_IN)[number];

/** Owner-only, never grantable: dispute decisions (RESOLUTION), supplier payments, employee/device management, ownership, permission changes. */
export const OWNER_ONLY = ["resolve_disputes", "pay_suppliers", "manage_people_and_devices", "change_permissions", "transfer_ownership"] as const;

const NEEDS: Record<EventKind, Permission | null> = {
  SALE: "sell", STOCK_IN: "stock_in", STOCK_ADJUST: "stock_adjust", STOCK_COUNT: "stock_count", CREDIT_GIVEN: "give_credit", PAYMENT: "receive_payment",
  BALANCE_SET: "set_balance", REVERSAL: "reverse", PRODUCT_SAVED: "edit_product", CUSTOMER_SAVED: "edit_customer", CUSTOMER_EDIT: "edit_customer", RESOLUTION: null,
  SUPPLIER_SAVED: "edit_supplier", PURCHASE: "record_purchase", SUPPLIER_PAYMENT: null, CATEGORY_SAVED: "edit_product", UNIT_CONVERSION: "edit_product", BARCODE_SET: "edit_product", WITHHELD: null,
  // System C product / batch layer and System B payment settings
  BARCODE_LINKED: "edit_product", BATCH_DATE_SET: "stock_in", BATCH_RESERVE: "sell", BATCH_STATUS: "stock_adjust",
  BATCH_OPEN: null, POLICY_SET: null, PAY_RECONCILE: null, CUSTOMER_ALIAS: null, // owner-only, enforced in allowed()
};
export const permissionFor = (k: EventKind): Permission | null => NEEDS[k];
export const isPermission = (s: unknown): s is Permission => typeof s === "string" && (PERMISSIONS as readonly string[]).includes(s);
export const isOptIn = (s: unknown): s is OptIn => typeof s === "string" && (OPT_IN as readonly string[]).includes(s);

/** One person's effective rights. `denied` and `granted` come from the owner's settings. */
export type Policy = { denied: readonly string[]; granted: readonly string[] };
export const OPEN_POLICY: Policy = { denied: [], granted: [] };
export const canSee = (role: Role, p: Policy, v: Permission | OptIn): boolean =>
  role === "owner" ? true : (OPT_IN as readonly string[]).includes(v) ? p.granted.includes(v) : !p.denied.includes(v);

/** null = allowed, otherwise the reason. */
export function permissionCheck(role: Role, denied: readonly string[], kind: EventKind): string | null {
  if (role === "owner") return null;
  const need = NEEDS[kind];
  if (need && denied.includes(need)) return `the owner has switched off "${need}" for this person`;
  return null;
}
