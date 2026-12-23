// Payment modes. Tarazu has exactly three: CASH, UPI and UDHAAR. Google Pay, PhonePe, Paytm and BHIM are UPI apps, not modes.
// Cards, bank transfers, wallets and cheques are NOT offered: they are reported as "unsupported" and never become a payment.
// A mode word proves nothing by itself. For UPI, only a statement that the money arrived counts, and it is the shopkeeper's word (attested), not bank settlement.
import { lex } from "./numbers";
import type { PaymentEntity } from "./contract";

const P = (s: string) => s.split("|").map((x) => " " + lex(x).toks.map((t) => t.t).join(" ") + " ");
const CASH = P("cash|nakad|nagad|नकद|नगद|कैश|cash mein|cash me|नकद में");
const UPI: [string, string[]][] = [["upi", P("upi|यूपीआई|यू पी आई")], ["gpay", P("gpay|g pay|google pay|googlepay|गूगल पे|जीपे|गूगल पै")], ["phonepe", P("phonepe|phone pe|phonepay|फोनपे|फ़ोनपे|फोन पे")], ["paytm", P("paytm|पेटीएम|पे टीएम")], ["bhim", P("bhim|भीम")]];
const UDHAAR = P("udhaar|udhar|uddhar|udhari|udhaari|उधार|उधारी|credit|khata|khate|खाता|खाते|on credit|on account");
const UNSUPPORTED = P("card|cards|credit card|debit card|कार्ड|netbanking|net banking|neft|imps|rtgs|bank transfer|bank mein transfer|wallet|वॉलेट|cheque|check|चेक|gift card|emi|ईएमआई|swipe|pos machine");
const ATTEST = P("पैसे आ गए|पैसे आ गये|पैसा आ गया|पैसे मिल गए|आ गए|आ गये|मिल गए|प्राप्त हुए|প্রাপ্ত|এসে গেছে|পেয়েছি|পেয়ে গেছি|এসেছে|mil gaya|mil gayi|mil gaye|aa gaya|aa gayi|aa gaye|ho gaya|ho gayi|hua|hui|received|paid|done|success|successful|confirmed|credited|मिल गया|मिल गई|आ गया|आ गई|हो गया|हो गई|सफल|कंफर्म|मिले|आए|aaya|aaye|mila|mile");
const PENDING = P("link|qr|qr code|scan|scanner|send|bhej|bhejo|bhejna|bhejta|bhej do|request|collect request|pending|wait|waiting|abhi nahi|baad mein|लिंक|क्यूआर|स्कैन|भेज|भेजो|भेजता|पेंडिंग|इंतज़ार|इंतजार");
const FAILED = P("fail|failed|failure|declined|rejected|reversed|nahi aaya|nahi hua|nahi mila|nahi aayi|nahin aaya|not received|not done|not successful|did not go|फेल|नहीं आया|नहीं हुआ|नहीं मिला|नहीं आई|अटक गया|stuck|error|timeout|time out");
const has = (H: string, L: string[]) => L.some((p) => H.includes(p));

/** All payment-mode mentions with their honest status. Spans are code points into `text`. */
export function findPaymentModes(text: string): PaymentEntity[] {
  const { toks, src } = lex(text), H = " " + toks.map((t) => t.t).join(" ") + " ", out: PaymentEntity[] = [];
  const spanOf = (phr: string) => { const w = phr.trim().split(" "); for (let i = 0; i + w.length <= toks.length; i++) if (w.every((x, k) => toks[i + k].t === x)) return { start: toks[i].s, end: toks[i + w.length - 1].e, text: src.slice(toks[i].s, toks[i + w.length - 1].e).join("") }; return { start: 0, end: 0, text: "" }; };
  const failed = has(H, FAILED), pending = has(H, PENDING), attested = has(H, ATTEST);
  const found = (L: string[]) => L.find((p) => H.includes(p));
  const un = found(UNSUPPORTED);
  // "paytm wallet" is a wallet: the brand alone is UPI, the word wallet is not
  if (un) out.push({ type: "PAYMENT_MODE", span: spanOf(un), mode: "unsupported", status: "unknown", resolution: "deterministic" });
  for (const [brand, L] of UPI) { const f = found(L); if (f) out.push({ type: "PAYMENT_MODE", span: spanOf(f), mode: "upi", brand, status: failed ? "failed" : pending && !attested ? "pending" : attested ? "attested" : "stated", resolution: "deterministic" }); }
  // "purana udhaar 200 cash diya": the word names the old DEBT being paid, it is not the mode of this payment
  const OLDDEBT = P("old|purana|puraana|purani|puraani|pichla|pichhla|pichli|previous|earlier|existing|पुराना|पुरानी|पिछला|पिछली|पुराने"), SETTLES = P("wapas|chukaya|chukaye|chukta|settle|settled|clear|cleared|repaid|repay|वापस|चुकाया|चुकता");
  const oldDebt = (() => { const w = found(UDHAAR); if (!w) return false; const i = H.indexOf(w); const before = H.slice(Math.max(0, i - 24), i + 1), after = H.slice(i + w.length - 1, i + w.length + 20); return OLDDEBT.some((p) => before.includes(p)) || SETTLES.some((p) => after.includes(p)); })();
  const c = found(CASH); if (c) out.push({ type: "PAYMENT_MODE", span: spanOf(c), mode: "cash", status: "stated", resolution: "deterministic" });
  const u = found(UDHAAR); if (u && !oldDebt && !(un && /\bcredit card\b|\bcredit\b/.test(H) && has(H, P("card|cards|कार्ड")) && !has(H, P("udhaar|udhar|उधार|khata|khate")))) out.push({ type: "PAYMENT_MODE", span: spanOf(u), mode: "udhaar", status: "stated", resolution: "deterministic" });
  // several UPI brand words are still one UPI payment
  const upis = out.filter((x) => x.mode === "upi"); if (upis.length > 1) { const keep = upis[0]; return [...out.filter((x) => x.mode !== "upi"), { ...keep, brand: upis.map((x) => x.brand).join("+") }]; }
  return out;
}
export type ModeVerdict = { mode: "cash" | "upi" | "udhaar" | "split" | null; paidVia?: "cash" | "upi"; upiSource?: "shopkeeper_attested"; problem?: "payment_mode_unsupported" | "upi_not_confirmed" | "upi_pending" | "upi_failed" | "payment_mode_conflict"; brand?: string };
/** One decision from the mentions. Cash + UPI together, or any UPI that is not attested, is never a recorded payment. */
export function decideMode(ms: PaymentEntity[]): ModeVerdict {
  if (ms.some((m) => m.mode === "unsupported")) return { mode: null, problem: "payment_mode_unsupported" };
  const cash = ms.find((m) => m.mode === "cash"), upi = ms.find((m) => m.mode === "upi"), ud = ms.find((m) => m.mode === "udhaar");
  if (upi?.status === "failed") return { mode: null, problem: "upi_failed", brand: upi.brand };
  if (upi?.status === "pending") return { mode: null, problem: "upi_pending", brand: upi.brand };
  if (upi && upi.status !== "attested") return { mode: null, problem: "upi_not_confirmed", brand: upi.brand };
  if (cash && upi) return { mode: null, problem: "payment_mode_conflict" };
  if ((cash || upi) && ud) return { mode: "split", paidVia: cash ? "cash" : "upi", ...(upi ? { upiSource: "shopkeeper_attested" as const, brand: upi.brand } : {}) };
  if (upi) return { mode: "upi", paidVia: "upi", upiSource: "shopkeeper_attested", brand: upi.brand };
  if (cash) return { mode: "cash", paidVia: "cash" };
  if (ud) return { mode: "udhaar" };
  return { mode: null };
}
