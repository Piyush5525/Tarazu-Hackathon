// B2 metrics on a FRESH SYNTHETIC set built from templates with gold labels by construction. It is not real-user data and says nothing about how real speech or typing will go.
// Hard assertions (always on): zero wrong auto-resolutions, zero silently assumed amounts. The numbers are written to docs/reports/b2-metrics.json when B2_BENCH=1.
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bind } from "@/ai/tara/b2/bind";
import { analyseNumeric, toBaseQty } from "@/ai/tara/b2/numbers";
import { D, clock, makeShop, ok } from "../shop/harness";

const OUT = path.resolve(import.meta.dirname, "../../docs/reports/b2-metrics.json");
async function shop() {
  clock.now = Date.UTC(2025, 0, 10, 6, 30); const s = await makeShop(), o = s.owner;
  const mk = async (i: number, name: string, al: string[], unit: "g" | "pc") => ok(await o.cmd.setupProduct({ draftId: D(i), name, aliases: al, baseUnit: unit, unitLabel: unit === "pc" ? "packet" : "kg", ratePaise: 5000, rateBase: unit === "pc" ? 1 : 1000 }));
  const P: Record<string, { id: string; hi: string; en: string; unit: "g" | "pc" }> = {};
  for (const [i, [en, hi, unit]] of ([["rice", "चावल", "g"], ["sugar", "चीनी", "g"], ["Maggi", "मैगी", "pc"], ["Kurkure", "कुरकुरे", "pc"], ["biscuit", "बिस्कुट", "pc"]] as const).entries()) { const r = await mk(i + 1, en, [en.toLowerCase(), hi], unit); P[en] = { id: r.productId, hi, en, unit }; ok(await o.cmd.receive({ draftId: D(20 + i), productId: r.productId, qtyBase: 100_000 })); }
  const C: Record<string, string> = { "Suresh": "cust-suresh", "Meena Gupta": "cust-meena", "Rahul Sharma": "cust-rs", "Rahul Verma": "cust-rv", "Ram": "cust-ram", "Rama": "cust-rama" };
  for (const [n, id] of Object.entries(C)) o.make({ k: "CUSTOMER_SAVED", customerId: id, name: n, isNew: true, openingDuePaise: 0 } as never);
  return { book: o.book, P, C };
}
type Gold = { type: "CUSTOMER" | "PRODUCT" | "QUANTITY"; text: string; id?: string };
const cps = (s: string) => [...s];
function build(parts: (string | Gold)[]) { let t = "", st = 0; const spans: { type: string; start: number; end: number; id?: string }[] = []; for (const p of parts) { const x = typeof p === "string" ? p : p.text; if (typeof p !== "string") spans.push({ type: p.type, start: st, end: st + cps(x).length, id: p.id }); t += x; st += cps(x).length; } return { text: t, spans }; }

describe("B2 metrics on the synthetic gold set", () => {
  it("span P/R/F1, candidate recall, auto-resolution errors, clarification and completeness", async () => {
    const { book, P, C } = await shop(); let tp = 0, fp = 0, fn = 0, cand = 0, candN = 0, wrong = 0, resolvedN = 0, total = 0, complete = 0, clar = 0, silentAmount = 0;
    const custs = ["Suresh", "Meena Gupta", "Rahul Sharma", "Rahul Verma", "Ram", "Rama"], prods = Object.values(P), units = [["2", "kilo", "g"], ["5", "packet", "pc"], ["half", "kilo", "g"], ["3", "pack", "pc"]] as const;
    for (const c of custs) for (const p of prods) for (const [n, u, du] of units) for (const style of ["en", "hing", "hi"]) for (const mode of ["cash", "udhaar"]) {
      if (du !== p.unit) continue; if (style === "hi" && n === "half") continue;
      const nHi = ({ "2": "दो", "5": "पाँच", "3": "तीन" } as Record<string, string>)[n], uHi = u === "kilo" ? "किलो" : "पैकेट", md = mode === "cash" ? "नकद" : "उधार";
      const parts: (string | Gold)[] = style === "en" ? [{ type: "CUSTOMER", text: c, id: C[c] }, " bought ", { type: "QUANTITY", text: `${n} ${u}` }, " ", { type: "PRODUCT", text: p.en, id: p.id }, ` ${mode === "cash" ? "cash" : "on udhaar"}`]
        : style === "hing" ? [{ type: "CUSTOMER", text: c, id: C[c] }, " ko ", { type: "QUANTITY", text: `${n} ${u}` }, " ", { type: "PRODUCT", text: p.en, id: p.id }, ` ${mode} do`]
        : [{ type: "CUSTOMER", text: c, id: C[c] }, " को ", { type: "QUANTITY", text: `${nHi} ${uHi}` }, " ", { type: "PRODUCT", text: p.hi, id: p.id }, ` ${md} दो`];
      const g = build(parts), r = bind(g.text, book, mode === "udhaar" ? "CREDIT_SALE" : "CREATE_SALE").assoc; total++;
      const pred: { type: string; start: number; end: number }[] = []; if (r.customer) pred.push({ type: "CUSTOMER", start: r.customer.span.start, end: r.customer.span.end }); for (const l of r.lines) { pred.push({ type: "PRODUCT", start: l.product.span.start, end: l.product.span.end }); if (l.quantity) pred.push({ type: "QUANTITY", start: l.quantity.span.start, end: l.quantity.span.end }); }
      for (const x of pred) { if (g.spans.some((y) => y.type === x.type && y.start === x.start && y.end === x.end)) tp++; else fp++; } for (const y of g.spans) if (!pred.some((x) => x.type === y.type && x.start === y.start && x.end === y.end)) fn++;
      for (const y of g.spans.filter((s) => s.type !== "QUANTITY")) { candN++; const m = y.type === "CUSTOMER" ? r.customer : r.lines.find((l) => l.product.span.start === y.start)?.product; if (m?.candidates.some((k) => ("customerId" in k ? k.customerId : k.productId) === y.id)) cand++; if (m?.chosen) { resolvedN++; const cid = "customerId" in m.chosen ? m.chosen.customerId : m.chosen.productId; if (cid !== y.id) wrong++; } }
      if (r.complete) complete++; else clar++; if (r.amounts.some((a) => !a.problem && a.role === "unspecified")) silentAmount++;
    }
    // adversarial customers: the gold answer is "ask", never an auto-binding
    const adversarial = ["Ra ne 100 rupaye cash diye", "Rahul ne 100 rupaye cash diye", "Raam ne 100 rupaye cash diye", "राम ने 100 रुपये नकद दिए", "Sures ne 100 rupaye cash diye", "Meena ne 100 rupaye cash diye"]; let advWrong = 0;
    for (const t of adversarial) { const r = bind(t, book, "RECORD_PAYMENT").assoc; if (r.customer?.chosen) { advWrong++; resolvedN++; wrong++; } }
    const f1 = (2 * tp) / (2 * tp + fp + fn);
    // money and unit correctness on explicit gold tables
    const money: [string, number][] = [["₹500", 50000], ["Rs 500", 50000], ["INR 500", 50000], ["500 rupees", 50000], ["पाँच सौ रुपये", 50000], ["500 rupaye", 50000], ["1,25,000 rupees", 12500000], ["₹20.50", 2050], ["₹१२३", 12300], ["ek lakh rupaye", 10000000], ["do hazaar rupaye", 200000], ["paanch sau rupaye", 50000], ["dedh sau rupaye", 15000], ["sawa sau rupaye", 12500], ["adhai sau rupaye", 25000], ["₹ 99.99", 9999], ["rupees one thousand", 100000], ["Rs. 1,00,000", 10000000], ["पचास रुपये", 5000], ["twenty five rupees", 2500]];
    let moneyOk = 0; for (const [t, p] of money) { const a = analyseNumeric(t).amounts[0]; if (a && !a.problem && a.paise === p) moneyOk++; }
    const qty: [string, "g" | "pc" | "ml", string, number][] = [["2 kilo", "g", "kg", 2000], ["half kg", "g", "kg", 500], ["250 gram", "g", "kg", 250], ["dedh kilo", "g", "kg", 1500], ["sawa kilo", "g", "kg", 1250], ["paune do kilo", "g", "kg", 1750], ["2 litre", "ml", "litre", 2000], ["500 ml", "ml", "litre", 500], ["5 packet", "pc", "packet", 5], ["1 dozen", "pc", "packet", 12], ["3 pcs", "pc", "piece", 3], ["do kilo", "g", "kg", 2000]];
    let qOk = 0; for (const [t, bu, ul, want] of qty) { const q = analyseNumeric(t).quantities[0]; const r = q && toBaseQty(q, { baseUnit: bu, unitLabel: ul }); if (r && r.ok && r.baseQty === want) qOk++; }
    const refused: [string, "g" | "pc"][] = [["5 packet", "g"], ["2 kg", "pc"], ["1.5 packet", "pc"], ["3 pcs", "pc"]]; let refOk = 0; for (const [t, bu] of refused) { const q = analyseNumeric(t).quantities[0]; const r = q && toBaseQty(q, { baseUnit: bu, unitLabel: bu === "g" ? "kg" : "packet" }); if (r && !r.ok) refOk++; }
    const m = { note: "synthetic template set with gold labels by construction; not real-user data", cases: total, spans: { precision: +(tp / (tp + fp)).toFixed(4), recall: +(tp / (tp + fn)).toFixed(4), f1: +f1.toFixed(4) }, candidateRecall: +(cand / candN).toFixed(4), autoResolution: { resolved: resolvedN, wrong, adversarialWrong: advWrong }, completeCommandRate: +(complete / total).toFixed(4), clarificationRate: +(clar / total).toFixed(4), silentlyAssumedAmounts: silentAmount, moneyNormalisation: { correct: moneyOk, of: money.length }, unitConversion: { correct: qOk, of: qty.length, incompatibleCorrectlyRefused: refOk, incompatibleOf: refused.length } };
    if (process.env.B2_BENCH) fs.writeFileSync(OUT, JSON.stringify(m, null, 2) + "\n");
    expect(wrong).toBe(0); expect(advWrong).toBe(0); expect(silentAmount).toBe(0); expect(moneyOk).toBe(money.length); expect(qOk).toBe(qty.length); expect(refOk).toBe(refused.length);
  });
});
