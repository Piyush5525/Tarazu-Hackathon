// What a HELPER may do. Everything is allowed by default except the owner-only items below; the owner can switch individual
// abilities off per helper (stored as a "denied" list). The OWNER is never restricted. Enforced by the server and by the owner-phone hub,
// not by the screen.
import type { EventKind, Role } from "./types";

export const PERMISSIONS = ["sell", "stock_in", "stock_adjust", "stock_count", "give_credit", "receive_payment", "set_balance", "reverse", "edit_product", "edit_customer"] as const;
export type Permission = (typeof PERMISSIONS)[number];

/** Owner-only, never grantable: dispute decisions (RESOLUTION), cost prices, employee and device management, ownership, exports, permission changes. */
export const OWNER_ONLY = ["resolve_disputes", "see_cost_and_profit", "manage_people_and_devices", "change_permissions", "export_all_finances", "transfer_ownership"] as const;

const NEEDS: Record<EventKind, Permission | null> = {
  SALE: "sell", STOCK_IN: "stock_in", STOCK_ADJUST: "stock_adjust", STOCK_COUNT: "stock_count", CREDIT_GIVEN: "give_credit", PAYMENT: "receive_payment",
  BALANCE_SET: "set_balance", REVERSAL: "reverse", PRODUCT_SAVED: "edit_product", CUSTOMER_SAVED: "edit_customer", RESOLUTION: null,
};
export const permissionFor = (k: EventKind): Permission | null => NEEDS[k];
export const isPermission = (s: unknown): s is Permission => typeof s === "string" && (PERMISSIONS as readonly string[]).includes(s);

/** null = allowed, otherwise the reason. */
export function permissionCheck(role: Role, denied: readonly string[], kind: EventKind): string | null {
  if (role === "owner") return null;
  const need = NEEDS[kind];
  if (need && denied.includes(need)) return `the owner has switched off "${need}" for this person`;
  return null;
}
