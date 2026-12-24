// The test's own shop book. It knows nothing of the app's code: plain counters that are moved by hand as things happen.
import { expect } from "vitest";
import { moneyFlow } from "@/core/shop/payments";
import type { Phone } from "./world";
export class Expected {
  stock = new Map<string, number>(); due = new Map<string, number>(); cash = 0; upi = 0; net = 0; gross = 0; repaid = 0;
  sold(item: string, qty: number, total: number, way: "cash" | "upi" | "udhaar", who?: string) { this.stock.set(item, (this.stock.get(item) ?? 0) - qty); this.net += total; this.gross += total; if (way === "udhaar") this.owe(who!, total); else this[way] += total; }
  owe(who: string, p: number) { this.due.set(who, (this.due.get(who) ?? 0) + p); }
  came(item: string, qty: number) { this.stock.set(item, (this.stock.get(item) ?? 0) + qty); }
  paid(who: string, p: number, way: "cash" | "upi") { this.owe(who, -p); this[way] += p; this.repaid += p; }
  cancelled(item: string, qty: number, total: number, way: "cash" | "upi") { this.came(item, qty); this.net -= total; this.gross -= total; this[way] -= total; }
  check(p: Phone) {
    const b = p.book, f = moneyFlow(b, 0, Number.MAX_SAFE_INTEGER), got = { stock: {} as Record<string, number>, due: {} as Record<string, number> }, want = { stock: {} as Record<string, number>, due: {} as Record<string, number> };
    for (const [k, v] of this.stock) { want.stock[k] = v; got.stock[k] = b.stock.get(k)?.value ?? NaN; } for (const [k, v] of this.due) { want.due[k] = v; got.due[k] = b.due.get(k)?.value ?? NaN; }
    expect({ who: p.name, ...got, cash: f.cash.netPaise, upi: f.upi.netPaise, net: f.netSalesPaise }).toEqual({ who: p.name, ...want, cash: this.cash, upi: this.upi, net: this.net });
  }
}
