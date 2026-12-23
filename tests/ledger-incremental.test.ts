// The incremental path of DeviceCore.create (extendProjection) must give exactly the book a full replay gives, after every single event,
// including when it has to fall back (counts, reversals, payments, oversold, conflicts, events from another phone).
import { describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { extendProjection, project } from "@/core/ledger/project";
import type { EventData } from "@/core/ledger/types";

const ser = (p: ReturnType<typeof project>) => JSON.stringify({
  ev: p.events.map((e) => e.id), by: [...p.byId.keys()].sort(), pr: [...p.products].sort(), cu: [...p.customers].sort(),
  st: [...p.stock].sort(([a], [b]) => (a < b ? -1 : 1)), du: [...p.due].sort(([a], [b]) => (a < b ? -1 : 1)), cf: p.conflicts,
  status: [...p.status].sort(([a], [b]) => (a < b ? -1 : 1)), fx: [...p.effects].sort(([a], [b]) => (a < b ? -1 : 1)), rb: [...p.reversedBy].sort(),
});
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

function run(seed: number, steps: number) {
  const r = rng(seed); let t = 1_700_000_000_000;
  const mk = (id: string, role: "owner" | "helper") => new DeviceCore({ deviceId: id, deviceName: id, actorId: "m_" + id, actorName: id, role }, () => (t += 1000));
  const a = mk("d_aaaaaaaa", "owner"), b = mk("d_bbbbbbbb", "helper");
  const P = ["p_one", "p_two", "p_three"], C = ["c_ann", "c_bob"];
  for (const p of P) a.create({ k: "PRODUCT_SAVED", productId: p, name: p, aliases: [], baseUnit: "pc", unitLabel: "pc", ratePaise: 1000, rateBase: 1, lowStockBase: 1, isNew: true, openingBase: 5 } as EventData);
  for (const c of C) a.create({ k: "CUSTOMER_SAVED", customerId: c, name: c, isNew: true, openingDuePaise: 0 } as EventData);
  b.ingest(a.events.values());
  let fast = 0, total = 0;
  for (let i = 0; i < steps; i++) {
    const core = r() < 0.7 ? a : b, other = core === a ? b : a, pick = <T,>(xs: T[]) => xs[Math.floor(r() * xs.length)];
    void core.book; // make sure a book exists so the fast path can be used
    const x = r(), p = pick(P), c = pick(C), q = 1 + Math.floor(r() * 4);
    let d: EventData;
    if (x < 0.40) d = { k: "SALE", lines: [{ productId: p, qtyBase: q, ratePaise: 1000, rateBase: 1, linePaise: q * 1000 }], totalPaise: q * 1000, paidPaise: r() < 0.5 ? q * 1000 : 0, customerId: r() < 0.5 ? c : undefined } as EventData;
    else if (x < 0.55) d = { k: "STOCK_IN", productId: p, qtyBase: q * 3 } as EventData;
    else if (x < 0.62) d = { k: "STOCK_ADJUST", productId: p, deltaBase: r() < 0.5 ? -1 : 2, why: "damaged" } as EventData;
    else if (x < 0.70) d = { k: "CREDIT_GIVEN", customerId: c, amountPaise: q * 100 } as EventData;
    else if (x < 0.78) d = { k: "PAYMENT", customerId: c, amountPaise: q * 100 } as EventData;
    else if (x < 0.84) d = { k: "STOCK_COUNT", productId: p, countedBase: Math.floor(r() * 20) } as EventData;
    else if (x < 0.88) d = { k: "BALANCE_SET", customerId: c, duePaise: Math.floor(r() * 500) } as EventData;
    else if (x < 0.92) { const target = pick([...core.events.values()].filter((e) => ["SALE", "STOCK_IN", "PAYMENT"].includes(e.data.k))); if (!target) continue; d = { k: "REVERSAL", targetId: target.id } as EventData; }
    else if (x < 0.96) d = { k: "BARCODE_LINKED", gtin14: "0" + String(1e12 + Math.floor(r() * 1e9)).padStart(13, "0"), productId: p, origin: "manual" } as EventData;
    else { other.ingest(core.events.values()); core.ingest(other.events.values()); continue; }
    const prev = core.book;
    const ev = core.create(d);
    total++;
    if (extendProjection(prev, ev)) fast++;
    const incremental = core.book, full = project(core.events.values());
    if (ser(incremental) !== ser(full)) throw new Error(`seed ${seed} step ${i} (${d.k}): incremental book differs from a full replay`);
    if (incremental !== core.book) throw new Error("memo not stable");
  }
  return { total, fast };
}

describe("incremental book == full replay", () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])("seed %i, two phones, every event kind", (seed) => { const r = run(seed, 400); expect(r.total).toBeGreaterThan(100); expect(r.fast).toBeGreaterThan(r.total * 0.08); });
  it("takes the fast path for ordinary sales and falls back when stock would go negative", () => {
    const core = new DeviceCore({ deviceId: "d_aaaaaaaa", deviceName: "a", actorId: "m_a", actorName: "a", role: "owner" });
    core.create({ k: "PRODUCT_SAVED", productId: "p_x", name: "x", aliases: [], baseUnit: "pc", unitLabel: "pc", ratePaise: 100, rateBase: 1, lowStockBase: 0, isNew: true, openingBase: 2 } as EventData);
    const b1 = core.book;
    core.create({ k: "SALE", lines: [{ productId: "p_x", qtyBase: 1, ratePaise: 100, rateBase: 1, linePaise: 100 }], totalPaise: 100, paidPaise: 100 } as EventData);
    expect(core.book.stock.get("p_x")!.value).toBe(1);
    expect(core.book).not.toBe(b1); expect(b1.stock.get("p_x")!.value).toBe(2); // an older snapshot is never changed
    core.create({ k: "SALE", lines: [{ productId: "p_x", qtyBase: 5, ratePaise: 100, rateBase: 1, linePaise: 500 }], totalPaise: 500, paidPaise: 500 } as EventData);
    expect(core.book.stock.get("p_x")!.value).toBe(-4);
    expect(core.book.conflicts.some((c) => c.kind === "oversold" && c.open)).toBe(true);
  });
});
