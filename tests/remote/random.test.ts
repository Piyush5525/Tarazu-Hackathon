// Random work by an owner and three helpers with outages, restarts and lost answers, checked against the test's own ledger.
import "fake-indexeddb/auto"; // before anything that loads Dexie
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fingerprint as bookPrint } from "@/core/ledger/project";
import { Expected } from "./ledger";
import { MAGGI, maggi, pay, raju, RAJU, sale, stockIn } from "./shop";
import { join, ownerPhone, Relay, type Phone } from "./world";

let relay: Relay, O: Phone, want: Expected;
// a test that runs out of time keeps running into the next one and spoils its shop, so these whole-shop runs get room on a busy computer
vi.setConfig({ testTimeout: 60_000 });
beforeEach(async () => { relay = new Relay(); O = await ownerPhone(relay); await O.make(maggi()); await O.make(raju()); want = new Expected(); want.stock.set(MAGGI, 100); want.due.set(RAJU, 100_000); });
const settle = async (...p: Phone[]) => { for (let i = 0; i < 3; i++) for (const x of p) expect((await x.sync()).state).toBe("ok"); };
const same = (...p: Phone[]) => { for (const x of p) want.check(x); };
const on = (...p: Phone[]) => { for (const x of p) x.online = true; };

describe("many random days", () => {
  const rng = (s: number) => () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
  for (const seed of [1, 2, 3, 4, 5, 6]) it(`seed ${seed}: the owner and three helpers, random work, random outages, restarts and lost answers`, async () => {
    const r = rng(seed * 7919), pick = (n: number) => Math.floor(r() * n), hs: Phone[] = []; for (const n of ["A", "B", "C"]) hs.push(await join(O, n)); const all = [O, ...hs], bills: { id: string; qty: number; way: "cash" | "upi" }[] = [];
    relay.onReply = (_p, x) => { if (r() < 0.08) throw new TypeError("Failed to fetch"); return x; };
    for (let i = 0; i < 90; i++) {
      const p = all[pick(4)], q = 1 + pick(5), way = r() < 0.5 ? "cash" as const : "upi" as const, k = pick(10);
      if (k < 4) { const e = await p.make(sale(q, way)); want.sold(MAGGI, q, q * 2000, way); if (p === O) bills.push({ id: e.id, qty: q, way }); }
      else if (k < 6) { await p.make(sale(q, "udhaar")); want.sold(MAGGI, q, q * 2000, "udhaar", RAJU); } else if (k === 6) { await p.make(stockIn(q)); want.came(MAGGI, q); } else if (k === 7) { await p.make(pay(q * 700, way)); want.paid(RAJU, q * 700, way); }
      else if (k === 8 && bills.length) { const b = bills.splice(pick(bills.length), 1)[0]; await O.make({ k: "REVERSAL", targetId: b.id }); want.cancelled(MAGGI, b.qty, b.qty * 2000, b.way); }
      if (r() < 0.4) { const x = all[pick(4)]; x.online = r() < 0.6; } if (r() < 0.5) await all[pick(4)].sync(); if (r() < 0.05) await all[pick(4)].restart();
    }
    relay.onReply = undefined; on(...all); for (const p of all) p.skew += 11 * 60_000; await settle(...hs, O, ...hs); same(...all); for (const h of hs) expect((await h.counts()).local).toBe(0);
    const prints = all.map((p) => bookPrint(p.book)); expect(new Set(prints).size).toBe(1);
  }, 60_000);
});
