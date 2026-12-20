import { zipSync, strToU8 } from "fflate";
import { describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { project } from "@/core/ledger/project";
import { autoMap } from "@/core/import/map";
import { fileId, stageRows, summarize, type Kind } from "@/core/import/stage";
import { decodeText, ImportError, readTabular } from "@/core/import/tabular";
import { ident, maggi, sugar } from "./helpers";

const enc = (s: string) => new TextEncoder().encode(s);
const book = () => {
  const d = new DeviceCore(ident("owner", "owner", "Meena"), () => 1000);
  d.create({ k: "PRODUCT_SAVED", ...maggi });
  d.create({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
  return { d, book: () => project(d.events.values()) };
};
async function run(bytes: Uint8Array, kind: Kind, b = book()) {
  const [g] = await readTabular("f.csv", bytes);
  const map = autoMap(g.rows)!;
  const rows = stageRows(b.book(), kind, g, map, fileId(bytes));
  return { rows, b, apply: () => { for (const r of rows) if (r.status === "valid") for (const p of r.plan) b.d.create(p.data, { opId: p.opId }); } };
}

describe("tabular reading", () => {
  it("detects delimiter, quotes and Hindi/Bengali digits", async () => {
    const [g] = await readTabular("a.tsv", enc("माल\tनग\nचीनी\t१२\n\"Tea, loose\"\t৫\n"));
    expect(g.rows).toEqual([["माल", "नग"], ["चीनी", "12"], ["Tea, loose", "5"]]);
  });
  it("falls back to Windows-1252 and honours a UTF-8 BOM", () => {
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, 0x41]))).toBe("A");
    expect(decodeText(new Uint8Array([0x52, 0xe9, 0x6e]))).toBe("Rén");
  });
  it("refuses legacy XLS, binary junk, empty and oversized files with recoverable codes", async () => {
    const code = async (b: Uint8Array) => (await readTabular("x", b).catch((e: ImportError) => e)) as ImportError;
    expect((await code(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1]))).code).toBe("unsupported_xls");
    expect((await code(new Uint8Array([1, 0, 2, 0, 3]))).code).toBe("unsupported");
    expect((await code(new Uint8Array(0))).code).toBe("empty");
    expect((await code(enc(" \n,\n"))).code).toBe("empty");
    expect((await code(new Uint8Array(16 * 1024 * 1024).fill(65))).code).toBe("too_big");
  });
  it("reads a real XLSX: shared strings, two sheets, hidden sheet skipped, formula keeps cached value, dates become ISO", async () => {
    const x = zipSync({
      "xl/workbook.xml": strToU8(`<workbook><sheets><sheet name="Stock" r:id="rId1"/><sheet name="Old" state="hidden" r:id="rId2"/><sheet name="Dues" r:id="rId3"/></sheets></workbook>`),
      "xl/_rels/workbook.xml.rels": strToU8(`<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="worksheets/sheet2.xml"/><Relationship Id="rId3" Target="/xl/worksheets/sheet3.xml"/></Relationships>`),
      "xl/sharedStrings.xml": strToU8(`<sst><si><t>Item</t></si><si><t>Qty</t></si><si><r><t>Chee</t></r><r><t>ni &amp; co</t></r></si><si><t>Name</t></si><si><t>Due</t></si><si><t>Meena</t></si></sst>`),
      "xl/styles.xml": strToU8(`<styleSheet><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>`),
      "xl/worksheets/sheet1.xml": strToU8(`<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><f>5+7</f><v>12.5</v></c><c r="D2" s="1"><v>45000</v></c></row></sheetData></worksheet>`),
      "xl/worksheets/sheet2.xml": strToU8(`<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>hidden</t></is></c></row></sheetData></worksheet>`),
      "xl/worksheets/sheet3.xml": strToU8(`<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>3</v></c><c r="B1" t="s"><v>4</v></c></row><row r="2"><c r="A2" t="s"><v>5</v></c><c r="B2"><v>750</v></c></row></sheetData></worksheet>`),
    });
    const g = await readTabular("book.xlsx", x);
    expect(g.map((s) => s.name)).toEqual(["Stock", "Dues"]);
    expect(g[0].rows).toEqual([["Item", "Qty", "", "1"], ["Cheeni & co", "12.5", "", "2023-03-15"]]);
    expect(g[1].rows[1]).toEqual(["Meena", "750"]);
  });
  it("rejects a corrupt zip and a zip bomb", async () => {
    expect(((await readTabular("x.xlsx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9, 9])).catch((e) => e)) as ImportError).code).toBe("corrupt");
    const bomb = zipSync({ "xl/workbook.xml": strToU8("<workbook/>"), "xl/worksheets/sheet1.xml": new Uint8Array(70 * 1024 * 1024) });
    expect(((await readTabular("x.xlsx", bomb).catch((e) => e)) as ImportError).code).toBe("too_big");
  });
});

describe("heading mapping", () => {
  it("maps English, Hindi and Roman-Hindi headings and finds a heading row below a title", () => {
    expect(autoMap([["Sharma General Store"], [], ["माल", "नग", "रेट"]])).toMatchObject({ headerRow: 2, columns: ["name", "qty", "price"] });
    expect(autoMap([["Item", "Closing stock", "Unit", "Rate (₹)"]])?.columns).toEqual(["name", "qty", "unit", "price"]);
    expect(autoMap([["Naam", "Baaki"]])?.columns).toEqual(["customer", "due"]);
  });
  it("returns null when no heading is recognisable, so the person maps by hand", () => {
    expect(autoMap([["foo", "bar"], ["1", "2"]])).toBeNull();
  });
});

describe("staging: nothing is posted until confirmed; meaning depends on what the person says the rows are", () => {
  const csv = enc("Item,Qty,Unit,Rate\nSugar,12.5,kg,44\nMaggi,24,pkt,10\nSalt,x,kg,20\nParle G,10,,5\nSugar,3,kg,44\n");
  it("opening stock: new items create product + opening qty; existing item is a duplicate, not extra stock", async () => {
    const { rows } = await run(csv, "stock_opening");
    expect(rows.map((r) => r.status)).toEqual(["valid", "duplicate", "rejected", "valid", "duplicate"]);
    expect(rows[0].plan[0].data).toMatchObject({ k: "PRODUCT_SAVED", baseUnit: "g", openingBase: 12500, ratePaise: 4400, rateBase: 1000 });
    expect(rows[1].why).toEqual(["exists_opening"]);
    expect(rows[4].why).toContain("dup_in_file");
  });
  it("'counted 24' and '24 arrived' are different events on the same row", async () => {
    const one = enc("Item,Qty,Unit\nMaggi,24,pkt\n");
    expect((await run(one, "stock_count")).rows[0].plan[0].data).toEqual({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 24 });
    expect((await run(one, "stock_incoming")).rows[0].plan[0].data).toEqual({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 24 });
  });
  it("never guesses a unit for a weighed item, a fractional packet count, or a price", async () => {
    const r = (await run(enc("Item,Qty,Rate\nSugar2,5,3\n"), "stock_opening")).rows[0];
    expect(r.status).toBe("valid"); // a new count item with no unit is pieces
    const bs = book();
    bs.d.create({ k: "PRODUCT_SAVED", ...sugar });
    const weighed = (await run(enc("Item,Qty\nSugar,5\n"), "stock_count", bs)).rows[0];
    expect(weighed).toMatchObject({ status: "uncertain", why: ["no_unit"] }); // 5 kg or 5 g? never guessed
    const frac = (await run(enc("Item,Qty,Unit\nMaggi,2.5,pkt\n"), "stock_count")).rows[0];
    expect(frac.status).toBe("uncertain");
    const noPrice = (await run(enc("Item,Qty\nBiscuit,5\n"), "stock_opening")).rows[0];
    expect(noPrice).toMatchObject({ status: "uncertain", why: ["no_price"] });
    expect(noPrice.plan[0].data).toMatchObject({ ratePaise: 0 });
  });
  it("flags a near-duplicate name instead of silently creating or merging", async () => {
    const b = book();
    b.d.create({ k: "PRODUCT_SAVED", ...maggi, productId: "p-lime", name: "Tata Salt Lime", aliases: [], openingBase: 5 });
    const r = (await run(enc("Item,Qty,Rate\nTata Salt Lite,5,10\n"), "stock_opening", b)).rows[0];
    expect(r.status).toBe("uncertain");
    expect(r.why).toContain("similar_name");
    expect(r.label.matched).toBe("Tata Salt Lime");
    // and a spelling variant with the same sound is shown as an existing item, never double-counted
    expect((await run(enc("Item,Qty,Rate\nMagi,5,10\n"), "stock_opening")).rows[0]).toMatchObject({ status: "duplicate", label: { matched: "Maggi" } });
  });
  it("opening dues are opening balances, never sales; existing customer is a duplicate; negative is uncertain", async () => {
    const dues = enc("Name,Baaki,Phone\nSuresh,750,99\nRamesh,500,\nGita,-200,\nSuresh,100,98\n");
    const { rows, b, apply } = await run(dues, "dues_opening");
    expect(rows.map((r) => r.status)).toEqual(["valid", "duplicate", "uncertain", "valid"]);
    expect(rows[2].why).toEqual(["negative_due"]);
    apply();
    const bk = b.book();
    expect(bk.due.get(rows[0].plan[0].data.k === "CUSTOMER_SAVED" ? (rows[0].plan[0].data as { customerId: string }).customerId : "")?.value).toBe(75000);
    expect(summarize(rows).valid).toBe(2);
  });
  it("retrying or resuming the same file never double-posts; Ramesh and totals are untouched", async () => {
    const { rows, b, apply } = await run(csv, "stock_opening");
    apply();
    const n = b.d.events.size, after = b.book().stock.get(rows[0].plan[0].data.k === "PRODUCT_SAVED" ? (rows[0].plan[0].data as { productId: string }).productId : "")?.value;
    expect(after).toBe(12500);
    apply(); // interrupted import resumed from the start
    expect(b.d.events.size).toBe(n);
    // restaging the same file on the new book now marks those rows as already present
    const again = await run(csv, "stock_opening", b);
    expect(again.rows.filter((r) => r.status === "valid")).toHaveLength(0);
    expect(b.book().due.get("cust-ramesh")?.value).toBe(100000);
  });
  it("incoming stock for a brand-new item creates it at zero first, then adds the delivery", async () => {
    const { rows, b, apply } = await run(enc("Item,Qty,Rate\nBournvita,6,250\n"), "stock_incoming");
    expect(rows[0].plan.map((p) => p.data.k)).toEqual(["PRODUCT_SAVED", "STOCK_IN"]);
    apply();
    expect([...b.book().stock.values()].some((s) => s.value === 6)).toBe(true);
  });
});

describe("downloadable templates import cleanly into an empty shop", () => {
  const fs = require("node:fs") as typeof import("node:fs");
  const empty = () => project(new DeviceCore(ident("owner", "owner", "Meena"), () => 1).events.values());
  it("stock template, as opening stock", async () => {
    const bytes = new Uint8Array(fs.readFileSync("frontend/public/templates/stock-template.csv"));
    const [g] = await readTabular("stock-template.csv", bytes);
    const rows = stageRows(empty(), "stock_opening", g, autoMap(g.rows)!, fileId(bytes));
    expect(rows.map((r) => r.status)).toEqual(["valid", "valid", "valid", "valid"]);
    expect(rows[0].plan[0].data).toMatchObject({ baseUnit: "g", openingBase: 25000, ratePaise: 4400 });
  });
  it("udhaar template, as old balances", async () => {
    const bytes = new Uint8Array(fs.readFileSync("frontend/public/templates/udhaar-template.csv"));
    const [g] = await readTabular("udhaar-template.csv", bytes);
    const rows = stageRows(empty(), "dues_opening", g, autoMap(g.rows)!, fileId(bytes));
    expect(rows.map((r) => r.status)).toEqual(["valid", "valid", "valid"]);
    expect(summarize(rows).totalDuePaise).toBe((750 + 300 + 1200) * 100);
  });
});
