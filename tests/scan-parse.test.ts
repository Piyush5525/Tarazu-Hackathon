import { describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { project } from "@/core/ledger/project";
import { parseSheet } from "@/ai/scan/parse";
import { ident, maggi, sugar } from "./helpers";

const book = () => {
  const d = new DeviceCore(ident("owner", "owner", "Meena"), () => 1000);
  d.create({ k: "PRODUCT_SAVED", ...maggi, openingBase: 100 });
  d.create({ k: "PRODUCT_SAVED", ...sugar, openingBase: 20000, nameHi: "चीनी" });
  d.create({ k: "PRODUCT_SAVED", ...maggi, productId: "prod-tea", name: "Chai Patti", aliases: ["tea"], openingBase: 10, isNew: true });
  d.create({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true });
  return project(d.events.values());
};
const ids = (t: string) => parseSheet(book(), t).lines.map((l) => [l.productId, l.qtyBase, l.problem]);

describe("scan parser (text read from a photo of a paper list)", () => {
  it("reads name-then-number, number-then-name and x3 styles", () => {
    expect(ids("Maggi 3\n2 Maggi\nMaggi x4\nMaggi 5pkt")).toEqual([["prod-maggi", 3, undefined], ["prod-maggi", 2, undefined], ["prod-maggi", 4, undefined], ["prod-maggi", 5, undefined]]);
  });
  it("ignores a price after the quantity and a leading serial number", () => {
    expect(ids("1. Maggi 3 30\n2) Maggi - 2 - 20")).toEqual([["prod-maggi", 3, undefined], ["prod-maggi", 2, undefined]]);
  });
  it("converts units for weighed goods and understands Hindi names", () => {
    expect(ids("Sugar 2 kg\nचीनी 500 g\nsugar 1.5 kg")).toEqual([["prod-sugar", 2000, undefined], ["prod-sugar", 500, undefined], ["prod-sugar", 1500, undefined]]);
  });
  it("repairs OCR letter/digit mix-ups inside numbers", () => {
    expect(ids("Maggi l0\nMaggi 1O")).toEqual([["prod-maggi", 10, undefined], ["prod-maggi", 10, undefined]]);
  });
  it("reads a trailing stroke as 1 and Bengali/Hindi digits", () => {
    expect(ids("Maggi |\nMaggi ৩\nMaggi १२")).toEqual([["prod-maggi", 1, undefined], ["prod-maggi", 3, undefined], ["prod-maggi", 12, undefined]]);
  });
  it("finds the customer on a header line and does not turn it into an item", () => {
    const r = parseSheet(book(), "Ramesh ka hisab\nMaggi 2");
    expect(r.customerId).toBe("cust-ramesh"); expect(r.lines).toHaveLength(1);
  });
  it("never guesses: unknown items, weighed goods without a unit and missing quantities are flagged", () => {
    expect(ids("Biscuit 3\nSugar 2\nMaggi")).toEqual([[undefined, undefined, "no_match"], ["prod-sugar", undefined, "no_unit"], ["prod-maggi", undefined, "no_qty"]]);
  });
  it("skips headers, totals and lines with no words, without crashing on garbage", () => {
    const r = parseSheet(book(), "DATE 12/06\nTotal 340\n----\n@@@ ### \n\n");
    expect(r.lines).toEqual([]);
  });
  it("a fractional count of a piece item is flagged, not rounded", () => {
    expect(ids("Maggi 1.5")).toEqual([["prod-maggi", undefined, "fraction"]]);
  });
});
