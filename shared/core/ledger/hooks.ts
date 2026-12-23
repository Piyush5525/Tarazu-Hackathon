"use client";
import { useMemo } from "react";
import { getCore, useShop } from "./client";
import { permissionCheck } from "./permissions";
import type { Projection } from "./project";

/** The reconciled book on this phone. Re-computed (deterministically) when any event arrives. */
export function useBook(): Projection | null {
  const rev = useShop((s) => s.rev);
  return useMemo(() => getCore()?.book ?? null, [rev]); // eslint-disable-line react-hooks/exhaustive-deps
}
export const useRole = () => useShop((s) => s.creds?.role ?? "helper");
/** May this person add / edit customers, as far as this phone knows? The same rule the server enforces (allowed()); updates after each sync. */
export function useCustomerRights(): { add: boolean; edit: boolean } {
  const role = useRole(), denied = useShop((s) => s.denied);
  const add = !permissionCheck(role, denied, "CUSTOMER_SAVED");
  return { add, edit: add && (role === "owner" || !denied.includes("view_customers")) };
}
export const useCreds = () => useShop((s) => s.creds);
