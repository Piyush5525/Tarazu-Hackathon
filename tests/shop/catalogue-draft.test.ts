import { describe, expect, it } from "vitest";
import { MemoryCatalogue, type PublicProduct } from "@/core/shop/catalogue";
import { alreadyHere, draftFromList } from "@/core/shop/catalogue-draft";
import { catalogueBytes } from "./harness";
import { gunzipSync } from "node:zlib";

const P = (x: Partial<PublicProduct>): PublicProduct => ({ gtin14: "08901491002905", name: "", brand: "", categoryHint: "unknown", subcategoryHint: "unknown", packAmountHint: "", packUnitHint: "", totalAmountHint: "", totalUnitHint: "", ...x });
describe("filling in a new item from the public list", () => {
  it("puts brand and pack size in the name once", () => {
    expect(draftFromList(P({ name: "Tedhe Medhe", brand: "Bingo", packAmountHint: "90", packUnitHint: "g" })).name).toBe("Bingo Tedhe Medhe 90 g");
    expect(draftFromList(P({ name: "Bingo Tedhe Medhe 90g", brand: "Bingo", packAmountHint: "90", packUnitHint: "g" })).name).toBe("Bingo Tedhe Medhe 90g");
  });
  it("says what is missing and leaves odd units out", () => { expect(draftFromList(P({ name: "Chips", packAmountHint: "3", packUnitHint: "oz" }))).toMatchObject({ name: "Chips", pack: undefined, categoryHint: undefined, missing: ["brand", "pack"] }); });
  it("finds the item the shop already has, but not another item of the same brand", () => {
    const mine = [{ productId: "a", name: "Tede Mede", aliases: [] }, { productId: "b", name: "Bingo Mad Angles", aliases: [] }, { productId: "c", name: "Red Bull", aliases: [] }] as never;
    expect(alreadyHere(P({ name: "Tedhe Medhe", brand: "Bingo" }), mine).map((x) => x.productId)).toEqual(["a"]);
  });
  it("every one of the 22,008 entries gives a usable name and never a price, cost, stock or date", async () => {
    const c = await MemoryCatalogue.from(catalogueBytes()); void c; const rows = (JSON.parse(gunzipSync(catalogueBytes()).toString("utf8")) as { rows: string[][] }).rows; let bad = 0;
    for (const r of rows) { const d = draftFromList(P({ gtin14: r[0], name: r[1], brand: r[2], categoryHint: r[3], packAmountHint: r[5], packUnitHint: r[6] })); if (!d.name || d.name.length > 80) bad++; for (const k of Object.keys(d)) if (/price|mrp|cost|stock|date|expiry/i.test(k)) bad++; }
    expect(rows.length).toBe(22_008); expect(bad).toBe(0);
  });
});
