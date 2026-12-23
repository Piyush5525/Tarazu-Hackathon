import type { Analysis } from "./analyze";
/** Defence in depth: a helper table never holds cost, so these are already empty; this also removes every profit-derived field if an owner analysis is handed to a helper screen. */
export function redactAnalysis(a: Analysis): Analysis {
  if (a.viewer === "helper") return a;
  const blank = { grossProfitPaise: null, grossMarginBps: null, cogsPaise: null, costedRevenuePaise: 0, costCoverageBps: null, reliable: false, reasons: ["OWNER_ONLY"], avgInventoryCostPaise: null, gmroiX100: null, turnoverCost: null };
  return { ...a, viewer: "helper", products: a.products.map((p) => ({ ...p, abcByProfit: null, profit: blank,
    recommendation: { ...p.recommendation, actions: p.recommendation.actions.filter((x) => !x.ownerOnly), primary: p.recommendation.actions.find((x) => !x.ownerOnly)?.code ?? "INSUFFICIENT_HISTORY", suppressed: p.recommendation.suppressed } })),
    totals: { ...a.totals, grossProfitPaise: null, actions: a.totals.actions } };
}
