"use client";
import { useMemo } from "react";
import { getCore, useShop } from "./client";
import type { Projection } from "./project";

/** The reconciled book on this phone. Re-computed (deterministically) when any event arrives. */
export function useBook(): Projection | null {
  const rev = useShop((s) => s.rev);
  return useMemo(() => getCore()?.book ?? null, [rev]); // eslint-disable-line react-hooks/exhaustive-deps
}
export const useRole = () => useShop((s) => s.creds?.role ?? "helper");
export const useCreds = () => useShop((s) => s.creds);
