// Mass test of the offline Tara rules on thousands of generated utterances (seeded, reproducible).
// Honest scope: these are TYPED sentences composed from templates and word pools written by the developer. They find parser
// bugs at scale; they do NOT measure accuracy on real shopkeeper speech or on speech recognition. Run: npx tsx scripts/mass-test.ts [count] [seed]
import { parseRules } from "../../../shared/ai/tara/rules";
import { amountPaise, quantityMilli } from "../../../shared/ai/tara/normalize";

const N = Number(process.argv[2] ?? 6000), SEED = Number(process.argv[3] ?? 1);
let st = SEED >>> 0 || 1;
const rnd = () => { st ^= st << 13; st >>>= 0; st ^= st >>> 17; st ^= st << 5; st >>>= 0; return st / 2 ** 32; };
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)];

const CUST = ["Ramesh", "Suresh", "Sunita", "Mohan", "Geeta", "Anwar", "Kishan", "Pooja", "Imran", "Neha", "Vikram", "Rina", "Dinesh", "Nisha", "Sanjay", "Hari", "Kamal", "Ahmed", "Lakshmi", "Prakash", "Farhan", "Meera", "Tarun", "Bablu", "Chotu", "रमेश", "सुरेश", "सुनीता", "मोहन", "गीता", "किशन", "पूजा", "अनवर", "नेहा", "विकास", "রহিম", "করিম"];
const PROD = ["Maggi", "Parle-G", "Lays", "bread", "chai patti", "atta", "cheeni", "namak", "tel", "dal", "chawal", "aloo", "pyaaz", "doodh", "anda", "haldi", "mirch", "biscuit", "sabun", "surf", "Tata Salt", "Fortune oil", "Good Day", "Kurkure", "Amul butter", "toothpaste", "shampoo", "pasta", "poha", "besan", "suji", "sugar", "rice", "salt", "milk", "onion", "oil", "मैगी", "चीनी", "आटा", "नमक", "तेल", "दाल", "चावल", "आलू", "प्याज", "दूध", "अंडा", "बिस्कुट", "साबुन"];
const NUMW = ["ek", "do", "teen", "char", "paanch", "chhe", "saat", "aath", "nau", "das", "bees", "pachees", "tees", "chalis", "pachas", "one", "two", "three", "five", "ten", "twenty"];
const NUMV: Record<string, number> = { ek: 1, do: 2, teen: 3, char: 4, paanch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, pachees: 25, tees: 30, chalis: 40, pachas: 50, one: 1, two: 2, three: 3, five: 5, ten: 10, twenty: 20 };
const HINUM = [["एक", 1], ["दो", 2], ["तीन", 3], ["चार", 4], ["पाँच", 5], ["सात", 7], ["दस", 10]] as const;
const FRAC = [["aadha", 0.5], ["dedh", 1.5], ["dhai", 2.5], ["आधा", 0.5], ["डेढ़", 1.5], ["half", 0.5]] as const;
const UNITS: { s: string; c: string; kind: "w" | "c" | "v" }[] = [
  { s: "kg", c: "kg", kind: "w" }, { s: "kilo", c: "kg", kind: "w" }, { s: "किलो", c: "kg", kind: "w" }, { s: "gram", c: "g", kind: "w" }, { s: "ग्राम", c: "g", kind: "w" },
  { s: "packet", c: "packet", kind: "c" }, { s: "packets", c: "packet", kind: "c" }, { s: "पैकेट", c: "packet", kind: "c" }, { s: "pkt", c: "packet", kind: "c" }, { s: "piece", c: "pc", kind: "c" }, { s: "pcs", c: "pc", kind: "c" }, { s: "dozen", c: "dozen", kind: "c" }, { s: "दर्जन", c: "dozen", kind: "c" },
  { s: "litre", c: "l", kind: "v" }, { s: "liter", c: "l", kind: "v" }, { s: "लीटर", c: "l", kind: "v" }, { s: "ltr", c: "l", kind: "v" },
];
type Q = { text: string; milli: number };
const qty = (u: typeof UNITS[number]): Q => {
  const r = rnd();
  if (r < 0.4) { const n = 1 + Math.floor(rnd() * (u.kind === "w" && u.c === "g" ? 900 : 24)); return { text: String(n), milli: n * 1000 }; }
  if (r < 0.7) { const w = pick(NUMW); return { text: w, milli: NUMV[w] * 1000 }; }
  if (r < 0.8) { const [w, v] = pick(HINUM); return { text: w, milli: v * 1000 }; }
  if (r < 0.9 && u.kind !== "c") { const [w, v] = pick(FRAC); return { text: w, milli: v * 1000 }; }
  const n = 1 + Math.floor(rnd() * 9); return { text: String(n).replace(/\d/g, (d) => "०१२३४५६७८९"[+d]), milli: n * 1000 };
};
const amt = (): { text: string; paise: number } => {
  const n = pick([50, 100, 120, 150, 200, 250, 300, 500, 750, 1000, 1200, 2000]);
  const r = rnd();
  if (r < 0.5) return { text: String(n), paise: n * 100 };
  if (r < 0.65 && n % 100 === 0) return { text: pick(["ek", "do", "teen", "paanch", "das"]) + " sau", paise: n * 100 }; // refined below
  if (r < 0.8) return { text: String(n).replace(/\d/g, (d) => "०१२३४५६७८९"[+d]), paise: n * 100 };
  return { text: String(n), paise: n * 100 };
};

type Case = { text: string; intent: string; cust?: string; amount?: number; amountText?: string; items?: { p: string; q?: number; u?: string; qt?: string }[]; tpl: string };
const gens: ((c: string, p: string, u: typeof UNITS[number], q: Q, a: ReturnType<typeof amt>) => Case)[] = [];
const g = (tpl: string, f: (c: string, p: string, u: typeof UNITS[number], q: Q, a: ReturnType<typeof amt>) => Omit<Case, "tpl">) => gens.push((c, p, u, q, a) => ({ ...f(c, p, u, q, a), tpl }));
const it = (p: string, q: Q, u: typeof UNITS[number]) => [{ p, q: q.milli, u: u.c, qt: q.text }];

// sale (cash)
g("sale-hi-becho", (_c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} becho`, intent: "sale", items: it(p, q, u) }));
g("sale-hi-bechna", (_c, p, u, q) => ({ text: `${p} ${q.text} ${u.s} becho`, intent: "sale", items: it(p, q, u) }));
g("sale-hi-nikalo", (_c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} nikalo`, intent: "sale", items: it(p, q, u) }));
g("sale-en-sell", (_c, p, u, q) => ({ text: `sell ${q.text} ${u.s} ${p}`, intent: "sale", items: it(p, q, u) }));
g("sale-en-sold", (_c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} sold`, intent: "sale", items: it(p, q, u) }));
g("sale-dev", (_c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} बेचो`, intent: "sale", items: it(p, q, u) }));
g("sale-cust-ko", (c, p, u, q) => ({ text: `${c} ko ${q.text} ${u.s} ${p} becho`, intent: "sale", cust: c, items: it(p, q, u) }));
g("sale-cust-en", (c, p, u, q) => ({ text: `sell ${q.text} ${u.s} ${p} to ${c}`, intent: "sale", cust: c, items: it(p, q, u) }));
g("sale-please", (_c, p, u, q) => ({ text: `please ${q.text} ${u.s} ${p} becho ji`, intent: "sale", items: it(p, q, u) }));
// credit
g("credit-ko-udhaar", (c, p, u, q) => ({ text: `${c} ko ${q.text} ${u.s} ${p} udhaar do`, intent: "credit_sale", cust: c, items: it(p, q, u) }));
g("credit-udhaar-mein", (c, p, u, q) => ({ text: `${c} ko ${q.text} ${u.s} ${p} udhaar mein dena`, intent: "credit_sale", cust: c, items: it(p, q, u) }));
g("credit-khate", (c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} ${c} ke khate mein likh do`, intent: "credit_sale", cust: c, items: it(p, q, u) }));
g("credit-naampe", (c, p, u, q) => ({ text: `${c} ke naam pe ${q.text} ${u.s} ${p} likh lo`, intent: "credit_sale", cust: c, items: it(p, q, u) }));
g("credit-en", (c, p, u, q) => ({ text: `give ${c} ${q.text} ${u.s} of ${p} on credit`, intent: "credit_sale", cust: c, items: it(p, q, u) }));
g("credit-dev", (c, p, u, q) => ({ text: `${c} को ${q.text} ${u.s} ${p} उधार दो`, intent: "credit_sale", cust: c, items: it(p, q, u) }));
g("credit-udhaar-last", (c, p, u, q) => ({ text: `${c} ko ${p} ${q.text} ${u.s} udhaar`, intent: "credit_sale", cust: c, items: it(p, q, u) }));
// stock in
g("stock-aaya", (_c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} aaya`, intent: "stock_in", items: it(p, q, u) }));
g("stock-aaye", (_c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} aaye`, intent: "stock_in", items: it(p, q, u) }));
g("stock-mangwaya", (_c, p, u, q) => ({ text: `${p} ${q.text} ${u.s} mangwaya`, intent: "stock_in", items: it(p, q, u) }));
g("stock-en", (_c, p, u, q) => ({ text: `received ${q.text} ${u.s} ${p}`, intent: "stock_in", items: it(p, q, u) }));
g("stock-en-arrived", (_c, p, u, q) => ({ text: `${q.text} ${u.s} of ${p} arrived`, intent: "stock_in", items: it(p, q, u) }));
g("stock-dev", (_c, p, u, q) => ({ text: `${q.text} ${u.s} ${p} आया`, intent: "stock_in", items: it(p, q, u) }));
g("stock-restock", (_c, p, u, q) => ({ text: `${p} restock ${q.text} ${u.s}`, intent: "stock_in", items: it(p, q, u) }));
// two items in one sentence
const two = (c: string, p: string, u: typeof UNITS[number], q: Q) => { let p2 = pick(PROD); while (p2 === p) p2 = pick(PROD); const u2 = pick(UNITS), q2 = qty(u2); return { p2, u2, q2, items: [...it(p, q, u), ...it(p2, q2, u2)] }; };
g("two-sale-hi", (c, p, u, q) => { const t = two(c, p, u, q); return { text: `${q.text} ${u.s} ${p} aur ${t.q2.text} ${t.u2.s} ${t.p2} becho`, intent: "sale", items: t.items }; });
g("two-sale-en", (c, p, u, q) => { const t = two(c, p, u, q); return { text: `sell ${q.text} ${u.s} ${p} and ${t.q2.text} ${t.u2.s} ${t.p2}`, intent: "sale", items: t.items }; });
g("two-credit-hi", (c, p, u, q) => { const t = two(c, p, u, q); return { text: `${c} ko ${q.text} ${u.s} ${p} aur ${t.q2.text} ${t.u2.s} ${t.p2} udhaar do`, intent: "credit_sale", cust: c, items: t.items }; });
g("two-credit-dev", (c, p, u, q) => { const t = two(c, p, u, q); return { text: `${c} को ${q.text} ${u.s} ${p} और ${t.q2.text} ${t.u2.s} ${t.p2} उधार दो`, intent: "credit_sale", cust: c, items: t.items }; });
// payments
g("pay-ne-diye", (c, _p, _u, _q, a) => ({ text: `${c} ne ${a.text} rupaye diye`, intent: "payment_received", cust: c, amount: a.paise }));
g("pay-ne-diye2", (c, _p, _u, _q, a) => ({ text: `${c} ne ${a.text} diye`, intent: "payment_received", cust: c, amount: a.paise }));
g("pay-mile", (c, _p, _u, _q, a) => ({ text: `${c} se ${a.text} rupaye mile`, intent: "payment_received", cust: c, amount: a.paise }));
g("pay-en-paid", (c, _p, _u, _q, a) => ({ text: `${c} paid ${a.text} rupees`, intent: "payment_received", cust: c, amount: a.paise }));
g("pay-en-received", (c, _p, _u, _q, a) => ({ text: `received ${a.text} rupees from ${c}`, intent: "payment_received", cust: c, amount: a.paise }));
g("pay-dev", (c, _p, _u, _q, a) => ({ text: `${c} ने ${a.text} रुपये दिए`, intent: "payment_received", cust: c, amount: a.paise }));
g("pay-rs-sign", (c, _p, _u, _q, a) => ({ text: `${c} ne ₹${a.text.replace(/\D/g, "") || a.paise / 100} diye`, intent: "payment_received", cust: c, amount: a.paise }));
// queries
g("dues-hi", (c) => ({ text: `${c} ka kitna baaki hai`, intent: "lookup_dues", cust: c }));
g("dues-en", (c) => ({ text: `how much does ${c} owe`, intent: "lookup_dues", cust: c }));
g("dues-dev", (c) => ({ text: `${c} का कितना उधार है`, intent: "lookup_dues", cust: c }));
g("dues-batao", (c) => ({ text: `${c} ka baaki batao`, intent: "lookup_dues", cust: c }));
g("stockq-hi", (_c, p) => ({ text: `${p} kitna bacha hai`, intent: "lookup_stock", items: [{ p }] }));
g("stockq-en", (_c, p) => ({ text: `how much ${p} is left`, intent: "lookup_stock", items: [{ p }] }));
g("stockq-dev", (_c, p) => ({ text: `${p} कितना बचा है`, intent: "lookup_stock", items: [{ p }] }));

const NOISE = !!process.env.NOISE;
const PRE = ["Tara", "tara", "Tara,", "bhaiya", "arre", "please", "haan", "suno", "ji", "तारा", "तारा,", "भैया"], POST = ["ji", "jaldi", "na", "please", "bhaiya", "thanks", "जी", "जल्दी"];
/** speech-like noise that must not change the meaning: openers, closers, punctuation, capitals, double spaces */
function perturb(t: string): string {
  let x = t;
  if (rnd() < 0.5) x = pick(PRE) + " " + x;
  if (rnd() < 0.4) x = x + " " + pick(POST);
  if (rnd() < 0.3) x = x + pick([".", "!", "?", " ।", ","]);
  if (rnd() < 0.2) x = x.replace(/ /, "  ");
  if (rnd() < 0.2) x = x.toUpperCase().replace(/İ/g, "I");
  return x;
}
import fs from "node:fs";
const EXPORT = process.env.EXPORT ? [] as string[] : null, seenText = new Set<string>();
const n = (s?: string | null) => (s ?? "").toLowerCase().trim();
const fails = new Map<string, { n: number; total: number; ex: string[] }>();
let ok = 0, intentOk = 0, wrongAuto = 0;
for (let i = 0; i < N; i++) {
  const f = pick(gens), u = pick(UNITS), q = qty(u), a = amt(), c = pick(CUST), p = pick(PROD);
  // a "sau" amount needs its own value: ek sau = 100, do sau = 200 ...
  if (/ sau$/.test(a.text)) { const w = a.text.split(" ")[0]; a.paise = (NUMV[w] ?? 1) * 100 * 100; }
  const k = f(c, p, u, q, a);
  if (k.amount !== undefined) k.amountText = a.text;
  if (NOISE) k.text = perturb(k.text);
  if (EXPORT && !seenText.has(k.text)) { seenText.add(k.text); EXPORT.push(JSON.stringify({ text: k.text, gold: { intent: k.intent, customerText: k.cust ?? null, items: (k.items ?? []).map((x) => ({ productText: x.p, quantityText: x.qt ?? null, unit: x.u ?? null })), amountText: k.amountText ?? null, needsClarification: false }, family: k.tpl, source: "synthetic-mass" + (NOISE ? "-noisy" : "") })); }
  const r = parseRules(k.text), pr = r.parsed;
  const e = fails.get(k.tpl) ?? { n: 0, total: 0, ex: [] }; e.total++; fails.set(k.tpl, e);
  const bad: string[] = [];
  if (pr.intent !== k.intent) bad.push(`intent ${pr.intent}`);
  else {
    if (k.cust !== undefined && n(pr.customerText) !== n(k.cust)) bad.push(`cust "${pr.customerText}"`);
    if (k.amount !== undefined && amountPaise(pr.amountText) !== k.amount) bad.push(`amt ${pr.amountText}`);
    if (k.items) {
      if (pr.items.length !== k.items.length) bad.push(`items ${pr.items.length}`);
      else k.items.forEach((x, j) => { const y = pr.items[j]; if (n(y.productText) !== n(x.p)) bad.push(`prod "${y.productText}"`); if (x.q !== undefined && quantityMilli(y.quantityText) !== x.q) bad.push(`qty ${y.quantityText}`); if (x.u !== undefined && n(y.unit) !== n(x.u)) bad.push(`unit ${y.unit}`); });
    }
  }
  if (pr.intent === k.intent) intentOk++;
  if (!bad.length) ok++;
  else { e.n++; if (e.ex.length < 2) e.ex.push(`${k.text}  =>  ${bad.join(", ")}`); if (r.confident) wrongAuto++; }
}
const rows = [...fails].map(([t, v]) => ({ t, ...v, pct: (100 * v.n) / v.total })).sort((a, b) => b.pct - a.pct);
console.log(`cases ${N} seed ${SEED}: intent ${((100 * intentOk) / N).toFixed(1)}%  all slots ${((100 * ok) / N).toFixed(1)}%  wrong-but-"confident" ${wrongAuto}`);
for (const r of rows.filter((x) => x.n)) console.log(`${r.pct.toFixed(0).padStart(3)}%  ${r.t.padEnd(20)} (${r.n}/${r.total})  e.g. ${r.ex[0]}`);
if (EXPORT) fs.appendFileSync(process.env.EXPORT!, EXPORT.join("\n") + "\n");
if (process.env.JSON) console.log(JSON.stringify({ N, SEED, intentOk, ok, wrongAuto }));
