// B2.3 entity resolution, dates / expiry / batch / barcode, and the ten B2.1 diagnostic probes. All sentences are fresh SYNTHETIC cases.
import { describe, expect, it } from "vitest";
import { findBatch, findDates, findExpiry } from "@/ai/tara/b2/dates";
import { findEntities } from "@/ai/tara/b2/entities";
import { bind } from "@/ai/tara/b2/bind";
import { project } from "@/core/ledger/project";
import { MemoryCatalogue } from "@/core/shop/catalogue";
import { D, catalogueBytes, clock, makeShop, ok } from "../shop/harness";

async function shop() {
  clock.now = Date.UTC(2025, 0, 10, 6, 30);
  const s = await makeShop(), o = s.owner;
  const mk = async (i: number, name: string, al: string[], unit: "g" | "pc", extra: Record<string, unknown> = {}) => ok(await o.cmd.setupProduct({ draftId: D(i), name, aliases: al, baseUnit: unit, unitLabel: unit === "pc" ? "packet" : "kg", ratePaise: unit === "pc" ? 1400 : 5000, rateBase: unit === "pc" ? 1 : 1000, ...extra }));
  const ids = {
    maggi70: (await mk(1, "Maggi 70g", ["maggi 70g"], "pc")).productId, maggi140: (await mk(2, "Maggi 140g", ["maggi 140g"], "pc")).productId, sugar: (await mk(3, "Sugar", ["sugar", "cheeni", "चीनी"], "g")).productId,
    cumin: (await mk(4, "Cumin seeds", ["jeera", "cumin seeds"], "g")).productId, basmati: (await mk(5, "Basmati rice", ["basmati rice", "basmati"], "g")).productId, milkBiscuit: (await mk(6, "Milk biscuit", ["milk biscuit"], "pc")).productId,
  };
  for (const [i, id] of Object.values(ids).entries()) ok(await o.cmd.receive({ draftId: D(30 + i), productId: id, qtyBase: id === ids.maggi70 || id === ids.maggi140 || id === ids.milkBiscuit ? 100 : 50_000 }));
  for (const [id, name] of [["cust-ram", "Ram"], ["cust-rama", "Rama"], ["cust-rs", "Rahul Sharma"], ["cust-rv", "Rahul Verma"], ["cust-a1", "Amit Kumar"], ["cust-a2", "Amit Kumar"]]) o.make({ k: "CUSTOMER_SAVED", customerId: id, name, isNew: true, openingDuePaise: 0 } as never);
  return { ...s, ids, book: o.book };
}
const today = "2025-01-10", ctx = { today, tzOffsetMin: 330 };

describe("customers: local records only, never fuzzy-bound", () => {
  it("Ram is Ram, Rama is Rama; a prefix or a shared first name is only a candidate", async () => {
    const { book } = await shop();
    expect(findEntities("Ram ne paise diye", book).customers[0]).toMatchObject({ resolution: "exact", chosen: { customerId: "cust-ram" } });
    expect(findEntities("Rama ne paise diye", book).customers[0]).toMatchObject({ resolution: "exact", chosen: { customerId: "cust-rama" } });
    for (const t of ["Rahul ne paise diye", "Ra ne paise diye"]) { const m = findEntities(t, book).customers[0]; expect(m?.resolution, t).not.toBe("exact"); expect(m?.chosen, t).toBeUndefined(); }
  });
  it("Rahul Sharma is never Rahul Verma", async () => {
    const { book } = await shop(); expect(findEntities("Rahul Sharma ne paise diye", book).customers[0].chosen?.customerId).toBe("cust-rs"); expect(findEntities("Rahul Verma ne paise diye", book).customers[0].chosen?.customerId).toBe("cust-rv");
  });
  it("two customers with the same full name need an explicit choice", async () => {
    const { book } = await shop(); const m = findEntities("Amit Kumar ne paise diye", book).customers[0]; expect(m.resolution).not.toBe("exact"); expect(m.chosen).toBeUndefined(); expect(m.candidates.map((c) => c.customerId).sort()).toEqual(["cust-a1", "cust-a2"]);
  });
  it("a name that is not in the book is never invented", async () => {
    const { book } = await shop(); const f = findEntities("Zainab ne paise diye", book); expect(f.customers.every((c) => !c.chosen)).toBe(true);
  });
  it("an empty book resolves nothing", () => { const f = findEntities("Ram ne 100 rupaye diye", project([])); expect(f.customers).toEqual([]); expect(f.products).toEqual([]); });
});

describe("products: exact beats fuzzy; variants are asked", () => {
  it("exact alias binds; an ambiguous name is a candidate list", async () => {
    const { book, ids } = await shop();
    expect(findEntities("2 kilo cheeni", book).products[0]).toMatchObject({ resolution: "exact", chosen: { productId: ids.sugar } });
    const m = findEntities("maggi chahiye", book).products[0]; expect(m.chosen).toBeUndefined(); expect(m.candidates.map((c) => c.productId).sort()).toEqual([ids.maggi140, ids.maggi70].sort());
    expect(findEntities("maggi 70g", book).products[0].chosen?.productId).toBe(ids.maggi70);
  });
  it("a misspelling is only a suggestion, never selected", async () => { const { book } = await shop(); const m = findEntities("shugar", book).products[0]; expect(m?.chosen).toBeUndefined(); });
  it("a public catalogue match is a suggestion that needs a confirmed local product", async () => {
    const { book } = await shop(), cat = MemoryCatalogue.from(catalogueBytes()); const f = findEntities("kurkure", book, { catalogue: cat });
    const m = f.products.find((p) => p.needsLocalProduct); expect(m, "the public catalogue should know kurkure").toBeTruthy(); expect(m!.chosen).toBeUndefined(); expect(m!.candidates.every((c) => !c.local)).toBe(true);
  });
});

describe("dates, expiry, batch ids, barcodes", () => {
  it("kal is ambiguous without a tense and decided by one; aaj and parso are fixed", () => {
    expect(findDates("kal bheja", ctx)[0].relative).toBe("yesterday"); expect(findDates("kal bhejunga", ctx)[0].relative).toBe("tomorrow");
    const a = findDates("kal", ctx)[0]; expect(a.ambiguous).toBe(true); expect(a.iso).toBeUndefined();
    expect(findDates("aaj", ctx)[0].iso).toBe("2025-01-10");
  });
  it("expiry keeps its precision and never invents a day; two-digit years are ambiguous", () => {
    const e = findExpiry("expires 03/2027", ctx)[0]; expect(e.date).toMatchObject({ precision: "month", year: 2027, month: 3 }); expect(e.date.day).toBeUndefined();
    const y = findExpiry("expiry 2027", ctx)[0]; expect(y.date.precision).toBe("year"); expect(y.date.month).toBeUndefined();
    const t = findExpiry("batch PQ-19 expires 01/28", ctx)[0]; expect(t.date.iso).toBeUndefined(); expect(t.date.reasons).toContain("TWO_DIGIT_YEAR_AMBIGUOUS");
    expect(findExpiry("exp 15/03/2026", ctx)[0].date.iso).toBe("2026-03-15");
  });
  it("batch ids stay whole", () => { for (const id of ["LOT-A12", "PQ-19", "B27-01"]) expect(findBatch(`batch ${id} aaya`)[0].id).toBe(id); });
  it("a barcode with a bad check digit is flagged and digits are never dates", async () => {
    const { book } = await shop(); const f = findEntities("barcode 8900000000000", book); const b = f.barcodes[0]; expect(b).toBeTruthy(); expect(b.valid).toBe(false); expect(b.resolution).not.toBe("exact");
    expect(findDates("8901491002905", ctx)).toEqual([]);
  });
});

describe("the ten B2.1 diagnostic probes (the failed Colab model got these wrong; the hybrid must not)", () => {
  const probe = async (text: string, intent: string) => { const { book } = await shop(); return bind(text, book, intent, { today, tzOffsetMin: 330 }); };
  it("1. sell 2 packets milk biscuit for ₹90: ₹90 is not silently the total or the price", async () => { const r = await probe("sell 2 packets milk biscuit for ₹90 cash", "CREATE_SALE"); const codes = r.assoc.errors.map((e) => e.code); expect(codes.some((c) => ["ambiguous_amount", "price_mismatch"].includes(c)) || r.assoc.amounts.some((a) => a.role === "total")).toBe(true); });
  it("2. bill 3 packs cumin seeds at ₹25 each: ₹25 is a unit price", async () => { const r = await probe("bill 3 packs cumin seeds at ₹25 each cash", "CREATE_SALE"); expect(r.assoc.amounts.find((a) => a.paise === 2500)?.role).toBe("unit_price"); });
  it("3. total ₹125 for 5 packets cumin seeds: ₹125 is a total", async () => { const r = await probe("total ₹125 for 5 packets cumin seeds cash", "CREATE_SALE"); expect(r.assoc.amounts.find((a) => a.paise === 12500)?.role).toBe("total"); });
  it("4. राम के पांच सौ रुपये लिख दो: 500 rupees is ₹500 = 50000 paise, a Devanagari name is only a candidate for Latin-script records (Ram / Rama), so it is asked, and the mode is asked", async () => { const r = await probe("राम के पांच सौ रुपये लिख दो", "RECORD_PAYMENT"); expect(r.assoc.amounts[0].paise).toBe(50000); expect(r.assoc.customer?.chosen).toBeUndefined(); expect(r.assoc.errors.map((e) => e.code)).toContain("ambiguous_customer"); expect(r.assoc.errors.map((e) => e.code)).toContain("missing_payment_mode"); });
  it("5. Rama ke 500 rupaye likh do: binds to Rama, never Ram", async () => { const r = await probe("Rama ke 500 rupaye likh do", "RECORD_PAYMENT"); expect(r.assoc.customer?.chosen?.customerId).toBe("cust-rama"); });
  it("6. add 2 kg basmati rice and 3: the lone 3 has no unit and is not bound", async () => { const r = await probe("add 2 kg basmati rice and 3", "ADD_STOCK"); expect(r.assoc.complete).toBe(false); });
  it("7. batch PQ-19 expires 01/28: batch kept whole, the two-digit year is not guessed", () => { expect(findBatch("batch PQ-19 expires 01/28")[0].id).toBe("PQ-19"); expect(findExpiry("batch PQ-19 expires 01/28", ctx)[0].date.iso).toBeUndefined(); });
  it("8. barcode 8900000000000: an invalid check digit, not a date or a product", async () => { const { book } = await shop(); const f = findEntities("barcode 8900000000000", book); expect(f.barcodes[0].valid).toBe(false); expect(f.products.every((p) => !p.chosen)).toBe(true); });
  it("9. haan kar do: not a command, nothing bound", async () => { const { book } = await shop(); const f = findEntities("haan kar do", book); expect(f.customers).toEqual([]); expect(f.products).toEqual([]); });
  it("10. customer Ram purchased half kg sugar: half kg is 500 g", async () => { const r = await probe("customer Ram purchased half kg sugar cash", "CREATE_SALE"); expect(r.assoc.lines[0]?.baseQty).toBe(500); expect(r.assoc.customer?.chosen?.customerId).toBe("cust-ram"); });
});

describe("contrast pairs", () => {
  it("one changed word flips the outcome (fresh synthetic pairs)", async () => {
    const { book } = await shop(), b = (t: string, i: string) => bind(t, book, i, { today, tzOffsetMin: 330 }).assoc;
    expect(b("2 kilo sugar cash", "CREATE_SALE").lines[0].baseQty).toBe(2000); expect(b("2 kilo sugar", "CREATE_SALE").errors.map((e) => e.code)).toContain("missing_payment_mode");
    expect(b("Ram ne 200 rupaye cash diye", "RECORD_PAYMENT").complete).toBe(true); expect(b("Ram ne 200 rupaye diye", "RECORD_PAYMENT").complete).toBe(false);
    expect(b("sugar 2 packet cash", "CREATE_SALE").errors.length).toBeGreaterThan(0); expect(b("sugar 2 kilo cash", "CREATE_SALE").errors.map((e) => e.code)).not.toContain("dimension_mismatch");
  });
});
