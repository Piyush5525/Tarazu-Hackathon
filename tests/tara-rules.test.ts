import { describe, expect, it } from "vitest";
import { parseRules } from "@/lib/tara/rules";
import { amountPaise, quantityMilli, similar } from "@/lib/tara/normalize";
import { verifyAgainstUtterance } from "@/lib/tara/guard";

describe("normalisation", () => {
  it("quantities", () => {
    expect(quantityMilli("do")).toBe(2000); expect(quantityMilli("aadha")).toBe(500); expect(quantityMilli("1.5")).toBe(1500);
    expect(quantityMilli("paanch sau")).toBe(500000); expect(quantityMilli("डेढ़")).toBe(1500); expect(quantityMilli("२")).toBe(2000);
  });
  it("amounts", () => { expect(amountPaise("500")).toBe(50000); expect(amountPaise("₹1,200")).toBe(120000); expect(amountPaise("paanch sau rupaye")).toBe(50000); expect(amountPaise("५०० रुपये")).toBe(50000); });
  it("names across scripts", () => { expect(similar("मैगी", "Maggi")).toBeGreaterThan(0.8); expect(similar("cheeni", "चीनी")).toBeGreaterThan(0.8); expect(similar("Ramesh", "रमेश")).toBeGreaterThan(0.7); expect(similar("Ramesh", "Suresh")).toBeLessThan(0.8); });
});
describe("rules parser", () => {
  it("the brief's example", () => {
    const { parsed } = parseRules("Ramesh ko do packet Maggi aur aadha kilo cheeni udhaar de do.");
    expect(parsed).toMatchObject({ intent: "credit_sale", customerText: "ramesh" });
    expect(parsed.items).toEqual([{ productText: "maggi", quantityText: "do", unit: "packet" }, { productText: "cheeni", quantityText: "aadha", unit: "kg" }]);
  });
  it("payment with and without a name", () => {
    expect(parseRules("Ramesh ne 500 diye").parsed).toMatchObject({ intent: "payment_received", customerText: "ramesh", amountText: "500" });
    const p = parseRules("₹500 मिले").parsed; expect(p.intent).toBe("payment_received"); expect(p.customerText).toBeNull(); expect(p.needsClarification).toBe(true);
  });
  it("english", () => {
    expect(parseRules("sell 3 packets of maggi to ramesh on credit").parsed).toMatchObject({ intent: "credit_sale", customerText: "ramesh" });
    expect(parseRules("100 packets maggi aaya").parsed).toMatchObject({ intent: "stock_in" });
  });
  it("queries and cancel", () => {
    expect(parseRules("Ramesh ka kitna baaki hai").parsed).toMatchObject({ intent: "lookup_dues", customerText: "ramesh" });
    expect(parseRules("maggi kitna bacha hai").parsed.intent).toBe("lookup_stock");
    expect(parseRules("aaj ki bikri kitni hui").parsed.intent).toBe("daily_summary");
    expect(parseRules("rehne do").parsed.intent).toBe("cancel");
  });
  it("guard rejects slots not in the utterance", () => {
    const p = parseRules("Ramesh ko do packet Maggi udhaar").parsed;
    expect(verifyAgainstUtterance(p, "Ramesh ko do packet Maggi udhaar").ok).toBe(true);
    expect(verifyAgainstUtterance({ ...p, items: [{ productText: "Parle-G", quantityText: "do", unit: "packet" }] }, "Ramesh ko do packet Maggi udhaar").ok).toBe(false);
  });
});
