// B2.2: numbers, money and quantities. Written from what the phrases mean in each language; synthetic, not real-user speech.
import { describe, expect, it } from "vitest";
import { analyseNumeric, parseDigits, toBaseQty } from "@/ai/tara/b2/numbers";

const nums = (t: string) => analyseNumeric(t).numbers.map((n) => (n.problem ? n.problem : n.milli / 1000));
const money = (t: string) => analyseNumeric(t).amounts.map((m) => (m.problem ? m.problem : m.paise));
const qty = (t: string) => analyseNumeric(t).quantities.map((q) => (q.problem ? q.problem : `${q.milli / 1000} ${q.unit}`));

describe("numbers: digits, grouping, decimals, fractions", () => {
  it.each([["25", 25], ["500", 500], ["१", 1], ["२५", 25], ["५००", 500], ["1,25,000", 125000], ["1,000,000", 1000000], ["12,34,56,789", 123456789], ["20.50", 20.5], ["0.5", 0.5], ["1.25", 1.25]])("%s -> %s", (t, v) => expect(nums(t)).toEqual([v]));
  it.each(["12,3", "1,2345", "1,00", "1,2,3", "12345678901234"])("%s is refused, never reinterpreted", (t) => { const r = parseDigits(t); expect("problem" in r).toBe(true); });
  it("more than three decimals is too precise", () => expect(nums("1.2345")).toEqual(["too_precise"]));
  it.each([["1/2", 0.5], ["3/4", 0.75], ["1/4", 0.25], ["1 1/2", 1.5], ["2 3/4", 2.75], ["½", 0.5], ["1½", 1.5], ["¾", 0.75]])("fraction %s -> %s", (t, v) => expect(nums(t)).toEqual([v]));
  it("1/3 is not exact, so it is refused", () => expect(nums("1/3")).toEqual(["inexact_fraction"]));
});

describe("numbers: English, Hindi and Roman Hindi words", () => {
  it.each([["five", 5], ["twenty one", 21], ["one hundred and fifty", 150], ["two thousand five hundred", 2500], ["one lakh", 100000], ["three crore", 30000000], ["ninety nine", 99],
    ["paanch", 5], ["panch", 5], ["bees", 20], ["pachchis", 25], ["pachas", 50], ["ninyanave", 99], ["paanch sau", 500], ["do hazaar", 2000], ["ek lakh", 100000], ["do hazaar paanch sau", 2500], ["ek lakh paanch hazaar", 105000], ["teen sau pachas", 350],
    ["पाँच", 5], ["पांच", 5], ["पच्चीस", 25], ["निन्यानवे", 99], ["पाँच सौ", 500], ["दो हज़ार", 2000], ["एक लाख", 100000], ["दो हज़ार पाँच सौ", 2500], ["सौ", 100], ["तीन करोड़", 30000000],
  ])("%s -> %s", (t, v) => expect(nums(t)).toEqual([v]));
  it.each([["aadha", 0.5], ["dedh", 1.5], ["dhai", 2.5], ["sawa", 1.25], ["paune", 0.75], ["sawa teen", 3.25], ["paune do kilo", 1.75], ["sade teen", 3.5], ["dedh sau", 150], ["dhai sau", 250], ["dedh hazaar", 1500], ["sawa lakh", 125000], ["sawa sau", 125], ["paune sau", 75], ["डेढ़", 1.5], ["ढाई", 2.5], ["सवा", 1.25], ["पौने", 0.75], ["साढ़े तीन", 3.5], ["आधा", 0.5], ["डेढ़ सौ", 150], ["half", 0.5], ["one and a half", 1.5]])("%s -> %s", (t, v) => expect(nums(t)[0]).toBe(v));
  it("digits with a multiplier word", () => { expect(nums("5 lakh")).toEqual([500000]); expect(nums("2 hazaar")).toEqual([2000]); expect(nums("1.5 lakh")).toEqual([150000]); expect(nums("2 hazaar 5 sau")).toEqual([2500]); expect(nums("2 सौ")).toEqual([200]); });
  it("two separate small numbers stay two numbers", () => expect(nums("five three")).toEqual([5, 3]));
  it("'do' is a number only when a unit or currency follows; as a verb it is not a number", () => {
    expect(nums("2 packet de do")).toEqual([2]); expect(nums("maggi de do")).toEqual([]); expect(nums("kar do")).toEqual([]);
    expect(nums("do packet maggi")).toEqual([2]); expect(nums("do kilo chawal")).toEqual([2]); expect(nums("दो किलो चावल")).toEqual([2]);
    expect(nums("de do kilo")).toEqual(["ambiguous_word"]);
  });
  it("an unknown word is not a number", () => expect(nums("maggi ke paanchh")).toEqual([]));
});

describe("money -> integer paise", () => {
  it.each([["₹500", 50000], ["Rs 500", 50000], ["Rs. 500", 50000], ["INR 500", 50000], ["500 rupees", 50000], ["500 rupaye", 50000], ["500 रुपये", 50000], ["पाँच सौ रुपये", 50000], ["paanch sau rupaye", 50000], ["1,25,000 rupees", 12500000], ["₹1,25,000", 12500000], ["₹20.50", 2050], ["rupees 20.5", 2050], ["₹५००", 50000], ["50 paise", 50], ["पचास पैसे", 50], ["20 rupaye 50 paise", 2050], ["₹0.50", 50], ["dedh sau rupaye", 15000], ["ek lakh rupaye", 10000000]])("%s -> %s paise", (t, v) => expect(money(t)).toEqual([v]));
  it("sub-paisa precision, zero, negative and absurd amounts are refused", () => {
    expect(money("₹20.505")).toEqual(["too_precise"]); expect(money("0 rupees")).toEqual(["amount_out_of_range"]); expect(money("-500 rupees")).toEqual(["negative_not_allowed"]); expect(money("minus 500 rupees")).toEqual(["negative_not_allowed"]);
    expect(money("999999999999 rupees")).toEqual(["too_large"]); expect(money("99999999999 rupees")).toEqual(["amount_out_of_range"]); expect(money("1000000000 rupees")).toEqual(["amount_out_of_range"]);
  });
  it("money is exact integers for 10,000 random rupee/paise pairs (property)", () => {
    let seed = 12345; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    for (let i = 0; i < 10000; i++) { const r = 1 + rnd(9_999_999), p = rnd(100), t = `₹${r}.${String(p).padStart(2, "0")}`; expect(money(t)).toEqual([r * 100 + p]); }
  });
  it("Indian grouping of random numbers round-trips (property)", () => {
    let seed = 99; const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const indian = (n: number) => { const s = String(n); if (s.length <= 3) return s; const last = s.slice(-3); let rest = s.slice(0, -3), out = ""; while (rest.length > 2) { out = "," + rest.slice(-2) + out; rest = rest.slice(0, -2); } return rest + out + "," + last; };
    for (let i = 0; i < 5000; i++) { const n = rnd(900_000_000) + 1; expect(nums(indian(n))).toEqual([n]); expect(nums(String(n).replace(/\d/g, (d) => "०१२३४५६७८९"[Number(d)]))).toEqual([n]); }
  });
});

describe("amount roles are never assumed", () => {
  const role = (t: string) => analyseNumeric(t).amounts[0].role;
  it.each([["₹25 each", "unit_price"], ["₹25 per packet", "unit_price"], ["₹25 प्रति पैकेट", "unit_price"], ["total ₹125", "total"], ["कुल 125 रुपये", "total"], ["Ramesh paid 500 rupees", "received"], ["रमेश ने 500 रुपये दिए", "received"], ["ramesh ne 500 rupaye diye", "received"],
    ["500 rupaye baaki hai", "outstanding"], ["₹500 due", "outstanding"], ["refund ₹100", "refund"], ["100 रुपये वापस", "refund"], ["₹20 discount", "discount"], ["20 rupaye chhoot", "discount"], ["maggi 5 packet ₹100 mein", "price_or_total"], ["₹100", "unspecified"], ["500 rupaye", "unspecified"]])("%s -> %s", (t, r) => expect(role(t)).toBe(r));
  it("price_or_total and conflicting amounts are ambiguous, not resolved", () => { expect(analyseNumeric("5 packet maggi ₹100 mein").amounts[0].resolution).toBe("ambiguous"); expect(role("₹100 total per packet")).toBe("conflicting"); });
  it("a bare number with no unit is not money and not a quantity", () => { const a = analyseNumeric("maggi 100 de do"); expect(a.amounts).toEqual([]); expect(a.quantities).toEqual([]); expect(a.bare.map((n) => n.milli)).toEqual([100000]); });
});

describe("quantities and units", () => {
  it.each([["1.5 kg", "1.5 kg"], ["डेढ़ किलो", "1.5 kg"], ["dedh kilo", "1.5 kg"], ["aadha litre", "0.5 l"], ["500 gram", "500 g"], ["500 ग्राम", "500 g"], ["2 dozen", "2 dozen"], ["2 दर्जन", "2 dozen"], ["5 packet", "5 packet"], ["पाँच पैकेट", "5 packet"], ["paanch packet", "5 packet"], ["do dabba", "2 box"], ["250 ml", "250 ml"], ["3 bottle", "3 bottle"], ["sawa kilo", "1.25 kg"], ["paune do kilo", "1.75 kg"], ["एक किलो", "1 kg"], ["2 pcs", "2 piece"], ["10 nag", "10 piece"]])("%s -> %s", (t, v) => expect(qty(t)).toEqual([v]));
  it("an unknown unit is not guessed", () => expect(qty("5 xyz")).toEqual([]));
  it("negative or fractional-impossible quantities are refused", () => { expect(qty("-2 kg")).toEqual(["negative_not_allowed"]); });
});

describe("conversion to a product's base units (only compatible dimensions)", () => {
  const rice = { baseUnit: "g" as const, unitLabel: "kg" }, milk = { baseUnit: "ml" as const, unitLabel: "litre" }, maggi = { baseUnit: "pc" as const, unitLabel: "packet" }, egg = { baseUnit: "pc" as const, unitLabel: "piece" };
  const q = (t: string) => analyseNumeric(t).quantities[0];
  const base = (t: string, p: { baseUnit: "pc" | "g" | "ml"; unitLabel: string }) => { const r = toBaseQty(q(t), p); return r.ok ? r.baseQty : r.problem; };
  it("weight and volume convert exactly", () => { expect(base("1.5 kg", rice)).toBe(1500); expect(base("500 gram", rice)).toBe(500); expect(base("डेढ़ किलो", rice)).toBe(1500); expect(base("aadha litre", milk)).toBe(500); expect(base("250 ml", milk)).toBe(250); expect(base("2 l", milk)).toBe(2000); expect(base("0.001 kg", rice)).toBe(1); });
  it("a dozen is 12 of the product's own unit", () => { expect(base("2 dozen", egg)).toBe(24); expect(base("2 dozen", maggi)).toBe(24); });
  it("packets never become kilograms, kilograms never become packets, litres never become grams", () => {
    expect(base("2 packet", rice)).toBe("dimension_mismatch"); expect(base("2 kg", maggi)).toBe("dimension_mismatch"); expect(base("1 litre", rice)).toBe("dimension_mismatch"); expect(base("1 kg", milk)).toBe("dimension_mismatch"); expect(base("500 gram", maggi)).toBe("dimension_mismatch");
  });
  it("a packet is not a piece or a box unless a verified conversion exists", () => {
    expect(base("2 piece", maggi)).toBe("unit_label_mismatch"); expect(base("2 box", maggi)).toBe("unit_label_mismatch"); expect(base("5 packet", maggi)).toBe(5); expect(base("5 pc", egg)).toBe(5);
    const r = toBaseQty(q("2 box"), maggi, [{ unit: "box", baseUnitsPer: 24 }]); expect(r.ok && r.baseQty).toBe(48);
  });
  it("a count cannot be split and a gram cannot be fractional", () => { expect(base("aadha packet", maggi)).toBe("fraction_not_allowed"); expect(base("1.5 piece", egg)).toBe("fraction_not_allowed"); expect(base("0.5 g", rice)).toBe("fraction_not_allowed"); });
  it("zero and out-of-range quantities are refused", () => { expect(base("0 kg", rice)).toBe("quantity_out_of_range"); expect(base("99999999 kg", rice)).toBe("quantity_out_of_range"); });
});

describe("spans keep the original text and code-point offsets", () => {
  it("offsets are code points even after an emoji", () => {
    const t = "😀 ₹500 mein 2 kilo chawal"; const a = analyseNumeric(t); const cps = [...t];
    for (const m of a.amounts) expect(cps.slice(m.span.start, m.span.end).join("")).toBe(m.span.text);
    for (const m of a.quantities) expect(cps.slice(m.span.start, m.span.end).join("")).toBe(m.span.text);
    expect(a.amounts[0].span.text).toBe("₹500"); expect(a.quantities[0].span.text).toBe("2 kilo");
  });
  it("Devanagari text keeps its original characters", () => { const a = analyseNumeric("रमेश ने ५०० रुपये दिए"); expect(a.amounts[0].span.text).toBe("५०० रुपये"); expect(a.amounts[0].paise).toBe(50000); });
  it("a very long input is bounded and does not crash", () => { expect(() => analyseNumeric("5 ".repeat(100000))).not.toThrow(); expect(() => analyseNumeric("\u0000\uD800💥")).not.toThrow(); });
});
