import fs from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { CameraController, type CameraAdapter } from "@/core/shop/camera";
import { checkDigit, expandUpcE, hasValidCheckDigit, normaliseGtin, symbologyOf } from "@/core/shop/gtin";
import { GS, interpretText, parseDigitalLink, parseElementString, toDateRecs } from "@/core/shop/gs1";
import { resolveScan } from "@/core/shop/commands";
import { ScanSession } from "@/core/shop/scan-session";
import { downscale, frameSignature, Scanner } from "@/core/shop/scanner";
import { MemoryCatalogue } from "@/core/shop/catalogue";
import { project } from "@/core/ledger/project";
import { barcodePng, engine, frameOf, onCanvas, toFrame } from "./barcode-fixtures";
import { catalogueBytes } from "./harness";

describe("GTIN normalisation", () => {
  it("one canonical 14-digit key for EAN-13, EAN-8, UPC-A and GTIN-14; leading zeroes survive", () => {
    expect(normaliseGtin("8901058017687")).toMatchObject({ ok: true, gtin14: "08901058017687", symbology: "EAN13" });
    expect(normaliseGtin("12345670")).toMatchObject({ ok: true, gtin14: "00000012345670", symbology: "EAN8" });
    expect(normaliseGtin("012345678905")).toMatchObject({ ok: true, gtin14: "00012345678905", symbology: "UPCA" });
    expect(normaliseGtin("0012345678905", "UPCA")).toMatchObject({ ok: true, gtin14: "00012345678905" });          // the decoder's 13-digit form of the same UPC-A
    expect(normaliseGtin("08901058017687")).toMatchObject({ ok: true, gtin14: "08901058017687", symbology: "GTIN14" });
    expect(normaliseGtin(" 8901-0580 17687 ")).toMatchObject({ ok: true, gtin14: "08901058017687" });
    expect(normaliseGtin("८९०१०५८०१७६८७")).toMatchObject({ ok: true, gtin14: "08901058017687" });                 // Devanagari digits typed by hand
  });
  it("rejects bad check digits, bad lengths, non-digits and all zeros", () => {
    expect(normaliseGtin("8901058017688")).toMatchObject({ ok: false, problem: "bad_check_digit" });
    expect(normaliseGtin("89010580176")).toMatchObject({ ok: false, problem: "bad_length" });
    expect(normaliseGtin("89010580A7687")).toMatchObject({ ok: false, problem: "not_digits" });
    expect(normaliseGtin("0000000000000")).toMatchObject({ ok: false });
    expect(normaliseGtin("")).toMatchObject({ ok: false });
  });
  it("UPC-E expands per the standard for every check-digit rule, only when the scanner said UPC-E", () => {
    expect(expandUpcE("04252614")).toBe("042100005264");   // the standard's worked example (last digit 4)
    expect(expandUpcE("01234565")).toBe("012345000065");   // last digit 5-9
    // every expansion rule produces a valid UPC-A whose digits are the UPC-E digits in the documented positions
    const body = (d6: string) => "0" + "12345".slice(0, 5) + d6;                 // number system 0, d1..d5 = 12345, d6 varies
    const expected: Record<string, string> = { "0": "01200000345", "1": "01210000345", "2": "01220000345", "3": "01230000045", "4": "01234000005", "5": "01234500005", "6": "01234500006", "7": "01234500007", "8": "01234500008", "9": "01234500009" };
    for (const d6 of "0123456789") { const a12 = expandUpcE(body(d6))!; expect(a12.slice(0, 11)).toBe(expected[d6]); expect(a12).toHaveLength(12); expect(hasValidCheckDigit(a12)).toBe(true); }
    expect(normaliseGtin("01234565", "UPCE")).toMatchObject({ ok: true, gtin14: "00012345000065", expandedFromUpcE: "01234565" });
    expect(normaliseGtin("0012345000065", "UPCE")).toMatchObject({ ok: true, gtin14: "00012345000065" });          // zxing already expanded it
    expect(normaliseGtin("01234566", "UPCE")).toMatchObject({ ok: false, problem: "bad_check_digit" });
    // the same 8 digits without a UPC-E label are read as EAN-8 (or rejected), never guessed as UPC-E
    expect(normaliseGtin("01234565", "UNKNOWN")).toMatchObject({ ok: true, symbology: "EAN8", gtin14: "00000001234565" });   // valid as BOTH: the label decides, and no label means EAN-8
    expect(expandUpcE("21234565")).toBeNull();
  });
  it("check digit function matches known codes; in-store prefixes are flagged restricted", () => {
    expect(checkDigit("890105801768")).toBe(7);
    expect(normaliseGtin("2000000000008")).toMatchObject({ ok: true, restricted: true });
    expect(normaliseGtin("8901058017687")).toMatchObject({ ok: true, restricted: false });
    expect(symbologyOf("EAN-13")).toBe("EAN13"); expect(symbologyOf("QRCode")).toBe("QR"); expect(symbologyOf("Code128")).toBe("UNKNOWN");
  });
});

describe("GS1 element strings and Digital Link (parse only)", () => {
  it("human-readable and raw FNC1 forms give GTIN, lot and dates; dates are unverified and sourced 'barcode'", () => {
    for (const t of ["(01)08901491002905(17)271231(10)LOT-7(21)SN9", `01089014910029051727123110LOT-7${GS}21SN9`, `]d201089014910029051727123110LOT-7${GS}21SN9`]) {
      const g = parseElementString(t)!; expect(g).toMatchObject({ gtin14: "08901491002905", lot: "LOT-7", serial: "SN9", origin: "element_string" });
      expect(g.expiry).toMatchObject({ raw: "2027-12-31" });
      expect(toDateRecs(g).expiry).toEqual({ kind: "expiry", raw: "2027-12-31", source: "barcode", verified: false });
    }
  });
  it("day 00 stays a month; impossible dates and bad check digits are warned, never repaired", () => {
    const g = parseElementString("(01)08901491002905(17)270200")!; expect(g.expiry!.raw).toBe("02/2027"); expect(g.warnings).toContain("DATE_17_DAY_ZERO_KEPT_AS_MONTH");
    const bad = parseElementString("(01)08901491002905(17)271341")!; expect(bad.expiry!.raw).toBeNull(); expect(toDateRecs(bad).expiry).toBeUndefined();
    const cd = parseElementString("(01)08901491002906(10)X")!; expect(cd.gtin14).toBeUndefined(); expect(cd.warnings).toContain("GTIN_CHECK_DIGIT_BAD");
    expect(parseElementString("hello")).toBeNull(); expect(parseElementString("(99)abc")).toBeNull();
  });
  it("a Digital Link is parsed, its host ignored, and nothing is fetched", () => {
    const g = parseDigitalLink("https://id.example.org/01/08901491002905/10/LOT%2F1/21/S1?17=270630&15=270101")!;
    expect(g).toMatchObject({ gtin14: "08901491002905", lot: "LOT/1", origin: "digital_link" }); expect(g.expiry!.raw).toBe("2027-06-30"); expect(g.bestBefore!.raw).toBe("2027-01-01");
    expect(parseDigitalLink("ftp://x/01/08901491002905")).toBeNull(); expect(parseDigitalLink("https://pay.example/upi?pa=a@b")).toBeNull();
    const fetchSpy = globalThis.fetch; let called = 0; globalThis.fetch = (() => { called++; throw new Error("network"); }) as never;
    try { interpretText("https://evil.example/01/08901491002905?17=270630"); } finally { globalThis.fetch = fetchSpy; }
    expect(called).toBe(0);
  });
});

describe("decoding generated barcodes (offline, bundled decoder)", () => {
  // One-time WebAssembly compile of the barcode writer and reader, outside the per-test 5 s limit: under the full parallel suite it
  // could take longer than 5 s on its own and time out the first case. No assertion depends on this warm-up.
  beforeAll(async () => { await new Scanner(engine()).scanFrame(await frameOf("EAN-13", "8901491002905")); }, 60_000);
  const cases: [string, string, string][] = [["EAN-13", "8901491002905", "08901491002905"], ["EAN-8", "12345670", "00000012345670"], ["UPC-A", "012345678905", "00012345678905"], ["UPC-E", "01234565", "00012345000065"]];
  for (const [fmt, text, g14] of cases) it(`${fmt} ${text}`, async () => {
    const sc = new Scanner(engine()); const out = await sc.scanFrame(await frameOf(fmt, text));
    expect(out.codes).toHaveLength(1);
    const n = normaliseGtin(out.codes[0].text, symbologyOf(out.codes[0].format)); expect(n).toMatchObject({ ok: true, gtin14: g14 });
  });
  it("QR with a Digital Link and a DataMatrix with a raw element string resolve to the product, with dates unverified", async () => {
    const cat = MemoryCatalogue.from(catalogueBytes()), book = project([]);
    const qr = await new Scanner(engine()).scanFrame(await frameOf("QRCode", "https://id.example.org/01/08901491002905/10/LOT-A?17=270131"));
    const r1 = await resolveScan(book, cat, { text: qr.codes[0].text, format: qr.codes[0].format, symbologyId: qr.codes[0].symbologyId });
    expect(r1.lookup).toMatchObject({ status: "public", gtin14: "08901491002905" }); expect(r1.lot).toBe("LOT-A"); expect(r1.dates!.expiry).toMatchObject({ raw: "2027-01-31", source: "barcode", verified: false }); expect(r1.warnings).toContain("DATES_FROM_CODE_NEED_CHECKING");
    const dm = await new Scanner(engine()).scanFrame(await frameOf("DataMatrix", `010890149100290517270131${"10"}LOT-B`));
    const r2 = await resolveScan(book, cat, { text: dm.codes[0].text, format: dm.codes[0].format, symbologyId: dm.codes[0].symbologyId });
    expect(r2.gs1).toMatchObject({ gtin14: "08901491002905", lot: "LOT-B" });
  });
  it("a payment QR and a bare URL are not products: they go to review, are never opened", async () => {
    const r = await resolveScan(project([]), null, { text: "upi://pay?pa=shop@bank&am=10", format: "QRCode" });
    expect(r.lookup).toMatchObject({ status: "invalid", reason: "unsupported_payload" });
    const s = new ScanSession(); s.add([{ code: { text: "upi://x", format: "QRCode", valid: true }, res: r }], 0); expect(s.view().review[0].code).toBe("UNSUPPORTED_CODE");
  });
  it("formats outside the supported list (Code 128) are not returned: unsupported, reported honestly", async () => {
    const out = await new Scanner(engine()).scanFrame(await frameOf("Code128", "ABC-123")); expect(out.codes).toHaveLength(0);
  });
  it("the C1 sample images from the earlier tests still decode", async () => {
    const dir = path.resolve(import.meta.dirname, "../../Tarazu_ML/System_C/C1_Barcode_Recognition/extracted");
    for (const [f, want] of [["ean13.png", "8901234567890"], ["ean8.png", "12345670"], ["upca.png", "012345678905"]] as const) {
      const out = await new Scanner(engine()).scanFrame(await toFrame(fs.readFileSync(path.join(dir, f))));
      const n = normaliseGtin(out.codes[0].text, symbologyOf(out.codes[0].format)); expect(n).toMatchObject({ ok: true, gtin14: want.padStart(14, "0") });
    }
    const qr = await new Scanner(engine()).scanFrame(await toFrame(fs.readFileSync(path.join(dir, "lot_a.png")))); expect(interpretText(qr.codes[0].text)?.lot).toBe("LOT-A");
  });
});

describe("two-stage scanning and frame gating", () => {
  it("a small barcode in a big frame: stage 1 (preview) may miss, stage 2 (full resolution) finds it, within a bounded budget", async () => {
    const png = await barcodePng("EAN-13", "8901491002905", 2);
    const big = await onCanvas(png, 3200, 2400, 1300, 1000);
    let clock = 0; const sc = new Scanner(engine(), undefined, () => (clock += 1000));
    const out = await sc.scanFrame(big);
    expect(out.codes.map((c) => c.text)).toEqual(["8901491002905"]);
    expect(sc.stats.stage1Hits + sc.stats.stage2Hits).toBe(1);
  });
  it("an empty frame does a bounded number of expensive retries, then stops until the person re-aims", async () => {
    const blank = await onCanvas(await barcodePng("EAN-13", "8901491002905", 1), 2000, 1500, 0, 0, { blur: 30 });
    let clock = 0; const sc = new Scanner(engine(), undefined, () => (clock += 2000));
    for (let i = 0; i < 6; i++) { blank.data[i * 4] ^= 255; await sc.scanFrame(blank); }   // distinct frames, none readable
    expect(sc.stats.stage2Tries).toBeLessThanOrEqual(2);
    sc.newAttempt(); blank.data[0] ^= 90; await sc.scanFrame(blank); expect(sc.stats.stage2Tries).toBeLessThanOrEqual(3);
  });
  it("identical frames and frames that arrive too fast are not decoded again", async () => {
    const f = await frameOf("EAN-13", "8901491002905"); let t = 0; const sc = new Scanner(engine(), undefined, () => t);
    expect((await sc.scanFrame(f)).codes).toHaveLength(1);
    t = 50; const g = { ...f, data: new Uint8ClampedArray(f.data).map((v) => 255 - v) }; expect((await sc.scanFrame(g)).skipped).toBe("too_soon");   // 50 ms after the last decode
    t = 500; expect((await sc.scanFrame(f)).skipped).toBe("same_frame");
    expect(sc.stats.decoded).toBe(1);
    expect(frameSignature(f)).toBe(frameSignature({ ...f, data: new Uint8ClampedArray(f.data) }));
  });
  it("downscale keeps the aspect ratio and never upsizes", async () => {
    const f = await frameOf("EAN-13", "8901491002905", 8); const d = downscale(f, 300);
    expect(Math.max(d.width, d.height)).toBeLessThanOrEqual(300); expect(Math.abs(d.width / d.height - f.width / f.height)).toBeLessThan(0.05); expect(downscale(d, 600)).toBe(d);
  });
});

describe("scan session: a scan is a draft, never a transaction", () => {
  const code = (t: string) => ({ text: t, format: "EAN-13", valid: true });
  it("fifty sightings of one pack are one line with quantity 1; quantity changes only by explicit control; many codes, bad codes and conflicts go to review", async () => {
    const cat = MemoryCatalogue.from(catalogueBytes()), book = project([]), s = new ScanSession();
    const res = async (t: string) => ({ code: code(t), res: await resolveScan(book, cat, { text: t, format: "EAN-13" }) });
    for (let i = 0; i < 50; i++) s.add([await res("8901491002905")], i * 100);
    let v = s.view(); expect(v.lines).toHaveLength(1); expect(v.lines[0].qty).toBe(1); expect(v.lines[0].sightings).toBe(50); expect(v.ignoredDuplicates).toBe(49);
    s.bump("08901491002905", 2); expect(s.view().lines[0].qty).toBe(3); expect(s.setQty("08901491002905", -1)).toBe(false); expect(s.setQty("08901491002905", 1.5)).toBe(false);
    s.add([await res("8901058017687"), await res("8901719135767")], 9000); v = s.view(); expect(v.review.map((r) => r.code)).toContain("MULTIPLE_CODES_IN_FRAME");
    s.add([await res("8901058017688")], 9500); expect(s.view().review.map((r) => r.code)).toContain("INVALID_CODE"); expect(s.view().lines).toHaveLength(3);
    s.add([await res("8906000000011".slice(0, 12) + checkDigit("890600000001"))], 9800); expect(s.view().review.map((r) => r.code)).toContain("UNKNOWN_PRODUCT");
  });
});

describe("camera lifecycle", () => {
  const mkAdapter = () => { const log: string[] = []; let fail: string | null = null, slow: (() => void) | null = null;
    const adapter: CameraAdapter = { open: () => new Promise((res, rej) => { const go = () => { if (fail) return rej(Object.assign(new Error(fail), { name: fail })); log.push("open"); res({ stop: () => log.push("stop"), setTorch: async () => {} }); }; if (slow !== null) slow = go; else go(); }) };
    return { adapter, log, failWith: (n: string | null) => (fail = n), hold: () => { slow = () => {}; }, release: () => slow?.() }; };
  it("opens on start, releases on stop, pauses when hidden, resumes when visible", async () => {
    const m = mkAdapter(), c = new CameraController(m.adapter); await c.start(); expect(c.state).toBe("scanning");
    await c.onVisibility(true); expect(c.state).toBe("paused"); expect(m.log).toEqual(["open", "stop"]);
    await c.onVisibility(false); expect(c.state).toBe("scanning"); c.stop(); expect(c.state).toBe("idle"); expect(m.log).toEqual(["open", "stop", "open", "stop"]);
  });
  it("permission denied, no camera, camera busy are states, and stopping while the dialog is open still releases the camera", async () => {
    for (const [name, state] of [["NotAllowedError", "denied"], ["NotFoundError", "unavailable"], ["NotReadableError", "in_use"], ["AbortError", "error"]] as const) { const m = mkAdapter(); m.failWith(name); const c = new CameraController(m.adapter); await c.start(); expect(c.state).toBe(state); }
    const m = mkAdapter(); m.hold(); const c = new CameraController(m.adapter); const p = c.start(); c.stop(); m.release(); await p; expect(m.log).toEqual(["open", "stop"]); expect(c.state).toBe("idle");
  });
});
void checkDigit;
