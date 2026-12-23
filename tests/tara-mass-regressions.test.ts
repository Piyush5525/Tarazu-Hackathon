// One representative per bug class found by an 8000-case seeded mass test (the tool was retired with ml/). Typed sentences, written by the developer.
import { describe, expect, it } from "vitest";
import { parseRules } from "@/ai/tara/rules";

const P = (t: string) => parseRules(t).parsed;
describe("rules: classes of bug found by mass testing", () => {
  it("Devanagari postpositions are not matched inside names (नेहा, सेब)", () => {
    expect(P("नेहा ne 2000 rupaye diye")).toMatchObject({ intent: "payment_received", customerText: "नेहा", amountText: "2000" });
    expect(P("रमेश को दो किलो सेब बेचो")).toMatchObject({ intent: "sale", customerText: "रमेश" });
    expect(P("रमेश को दो किलो सेब बेचो").items[0]).toMatchObject({ productText: "सेब", unit: "kg" });
  });
  it("'X ke khate mein' takes the name out before the item is read", () => {
    const p = P("3 kg आटा Farhan ke khate mein likh do");
    expect(p).toMatchObject({ intent: "credit_sale", customerText: "farhan" });
    expect(p.items[0]).toMatchObject({ productText: "आटा", unit: "kg" });
    expect(P("Pooja ke naam pe five liter dal likh lo")).toMatchObject({ intent: "credit_sale", customerText: "pooja" });
  });
  it("dues question works for Devanagari and Bengali names", () => {
    expect(P("how much does किशन owe")).toMatchObject({ intent: "lookup_dues", customerText: "किशन" });
    expect(P("করিম ka kitna baaki hai")).toMatchObject({ intent: "lookup_dues", customerText: "করিম" });
  });
  it("'received 5 pcs butter' is stock in, 'received 500 rupees from X' is a payment", () => {
    expect(P("received पाँच pcs Amul butter").intent).toBe("stock_in");
    expect(P("received 1200 rupees from Neha")).toMatchObject({ intent: "payment_received", customerText: "neha" });
  });
  it("spoken fillers never become part of a name; a bare 'haan' is not stripped", () => {
    expect(P("Tara, suno, Ramesh ne 300 diye ji")).toMatchObject({ customerText: "ramesh", amountText: "300" });
    expect(P("haan, Nisha ne 100 diye thanks")).toMatchObject({ customerText: "nisha" });
    expect(parseRules("haan").parsed.intent).toBe("unknown");
  });
});
