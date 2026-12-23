// What a camera reading means and when it is believed. Regression: a packet of one item opened another item.
import { beforeAll, describe, expect, it } from "vitest";
import { barcodesOf, findByBarcode } from "@/core/ledger/barcode";
import { DeviceCore } from "@/core/ledger/device";
import { MemoryCatalogue } from "@/core/shop/catalogue";
import { GS } from "@/core/shop/gs1";
import { namesAgree } from "@/core/shop/name-check";
import { readScan, readTyped, ScanGate, type RawRead } from "@/core/shop/scan-read";
import { ident, maggi } from "../helpers";
import { catalogueBytes } from "./harness";

const A: RawRead = { text: "8901725118914", format: "EAN13" }, B: RawRead = { text: "90162602", format: "EAN8" };
const feed = (g: ScanGate, frames: RawRead[][], from = 0, step = 110) => frames.map((f, i) => g.push(f, from + i * step));

describe("one reading", () => {
  it("retail codes need a correct check digit and get one spelling", () => {
    expect(readScan(A)).toMatchObject({ code: "8901725118914", gtin14: "08901725118914", checked: true });
    expect(readScan({ text: "8901725118915", format: "EAN13" })).toBeNull();
    expect(readScan({ text: "012345678905", format: "upc_a" })?.code).toBe("0012345678905");
    expect(readScan({ text: "0012345678905", format: "UPCA" })?.code).toBe("0012345678905");
    expect(readScan(B)?.code).toBe("90162602"); // EAN-8 stays 8 digits, as printed
  });
  it("a UPC-E is marked doubtful: the left half of a longer barcode reads as one, with a correct check digit", () => {
    expect(readScan({ text: "01234565", format: "upc_e" })).toMatchObject({ code: "0012345000065", doubtful: true });
    expect(readScan({ text: "0190897000068", format: "UPCE" })?.doubtful).toBe(true); // seen in tests/bench/bench-barcode.mts for a drawn 8908976811700
  });
  it("a carton code counts only with 14 digits and a correct check digit", () => {
    expect(readScan({ text: "18901725118911", format: "ITF" })?.code).toBe("18901725118911");
    for (const x of ["890172", "18901725118912", "8901725118914"]) expect(readScan({ text: x, format: "ITF" })).toBeNull();
  });
  it("GS1 codes give the item, lot and dates; the dates stay unverified", () => {
    const r = readScan({ text: `]d2010890172511891417270131${"10"}LOT7${GS}21X`, format: "DataMatrix" });
    expect(r).toMatchObject({ code: "8901725118914", lot: "LOT7", expiry: { kind: "expiry", source: "barcode", verified: false } });
  });
  it("links, UPI codes and wrong numbers in a square code are not items", () => {
    for (const x of ["upi://pay?pa=x@y&am=10", "https://example.com/offer", "HELLO", "8901725118915"]) expect(readScan({ text: x, format: "QRCode" })).toBeNull();
    expect(readScan({ text: "SHOP-0042", format: "Code128" })).toMatchObject({ code: "SHOP-0042", checked: false, restricted: true });
  });
  it("a typed number with a wrong last digit is flagged, not refused silently and not trusted", () => {
    expect(readTyped("8901725 118914")).toMatchObject({ checked: true, code: "8901725118914" });
    expect(readTyped("8901725118915")).toMatchObject({ checked: false }); expect(readTyped("maggi")).toBeNull();
  });
});

describe("believing a reading", () => {
  it("needs different pictures that agree, and one packet counts once until it is taken away", () => {
    const g = new ScanGate(), out = feed(g, Array(20).fill([A]));
    expect(out.map((o) => o.read?.code ?? "").filter(Boolean)).toEqual([A.text]); expect(out[1].read?.code).toBe(A.text);
    expect(g.push([], 2300).read).toBeNull(); expect(feed(g, [[A], [A]], 3600).at(-1)?.read?.code).toBe(A.text);
  });
  it("two reads far apart, or with another code between them, do not add up", () => {
    const g = new ScanGate(); g.push([A], 0); expect(g.push([A], 5000).read).toBeNull();
    const h = new ScanGate(); expect(feed(h, [[A], [{ text: "8901058000290", format: "EAN13" }], [A]]).every((o) => !o.read)).toBe(true);
  });
  it("never chooses between two codes", () => { expect(feed(new ScanGate(), Array(9).fill([A, B])).every((o) => !o.read && o.seen === "several")).toBe(true); });
  it("the same item as a line code and a square code is one item, with its dates", () => {
    const sq = { text: "(01)08901725118914(17)270131(10)L1", format: "DataMatrix" }, out = feed(new ScanGate(), [[A, sq], [A, sq]]);
    expect(out[1].read).toMatchObject({ code: A.text, lot: "L1" });
  });
  it("a full code beside its own misread half wins; short and unchecked codes need more agreement", () => {
    const half = { text: "0190897000068", format: "UPCE" };
    expect(feed(new ScanGate(), [[A, half], [A, half]])[1].read?.code).toBe(A.text);
    expect(feed(new ScanGate(), Array(3).fill([B])).map((o) => !!o.read)).toEqual([false, false, true]);
    expect(feed(new ScanGate(), Array(4).fill([{ text: "SHOP-0042", format: "Code39" }])).map((o) => !!o.read)).toEqual([false, false, false, true]);
  });
  it("a packet still in front of the camera while a question was open is not counted again", () => {
    const g = new ScanGate(); feed(g, [[A], [A]]); for (let t = 300; t < 9000; t += 110) g.hold(t);
    expect(feed(g, [[A], [A], [A]], 9000).every((o) => !o.read)).toBe(true);
  });
});

describe("which item a code opens", () => {
  it("a 14-digit spelling finds the 13-digit link, and two items on two spellings are never guessed", () => {
    const d = new DeviceCore(ident("d1", "owner", "Asha"));
    d.create({ k: "PRODUCT_SAVED", ...maggi }); d.create({ k: "PRODUCT_SAVED", ...maggi, productId: "p2", name: "Other", aliases: [] });
    d.create({ k: "BARCODE_SET", productId: maggi.productId, code: A.text });
    expect(findByBarcode(d.book, "0" + A.text)).toBe(maggi.productId);
    expect(barcodesOf(d.book, maggi.productId)).toEqual([A.text]);
    d.create({ k: "BARCODE_SET", productId: "p2", code: "0" + A.text });
    expect(findByBarcode(d.book, "0" + A.text)).toBe("p2"); expect(findByBarcode(d.book, A.text)).toBe(maggi.productId); // each exact link still opens its own item
  });
});

describe("the public list disagrees with the shop's link", () => {
  let cat: MemoryCatalogue; beforeAll(() => { cat = MemoryCatalogue.from(catalogueBytes()); });
  const shop = (name: string, aliases: string[] = [], nameHi?: string) => ({ name, aliases, nameHi });
  it("notices the reported case (one item's code linked to another) and accepts ordinary spellings", async () => {
    const tedhe = (await cat.get("08901725118914"))!; expect(tedhe).toBeTruthy();
    expect(namesAgree(shop("Red Bull"), tedhe)).toBe("no");
    for (const n of ["Tede Mede", "Tedhe Medhe masala", "bingo", "Bingo tede mede 5rs"]) expect(namesAgree(shop(n), tedhe), n).toBe("yes");
  });
  it("does not accuse a name it cannot compare", async () => {
    const tedhe = (await cat.get("08901725118914"))!;
    expect(namesAgree(shop("टेढ़े मेढ़े"), tedhe)).toBe("unknown"); expect(namesAgree(shop("New pack"), tedhe)).toBe("unknown");
  });
});
