// B1.3 / B2.6 DEVELOPMENT cases, authored by the developer after the B3.4.7 aggregate findings. They do NOT copy any B3.4.7 sentence (that set is consumed),
// they are not an independent evaluation and not a holdout. Expectations describe the ideal outcome and were written before looking at output.
import type { Exp as RExp } from "../retail/cases";
export type Exp = RExp & { totalPaise?: number };
export type Case = { id: string; group: string; lang: "en" | "hi" | "hing" | "bn"; text: string; exp: Exp };
const c = (id: string, group: string, lang: Case["lang"], text: string, exp: Exp): Case => ({ id, group, lang, text, exp });
const sale = (lines: [string, number][], pay: "cash" | "upi", totalPaise?: number): Exp => ({ action: "prepare", intent: "CREATE_SALE", lines, pay, totalPaise });
const credit = (lines: [string, number][], customer: string): Exp => ({ action: "prepare", intent: "CREDIT_SALE", lines, customer });
const paid = (customer: string, amountPaise: number, pay: "cash" | "upi"): Exp => ({ action: "prepare", intent: "RECORD_PAYMENT", customer, amountPaise, pay });
const stock = (lines: [string, number][]): Exp => ({ action: "prepare", intent: "ADD_STOCK", lines });
const read = (intent: string): Exp => ({ action: "read", intent });
const NW: Exp = { action: "no_write" }, ASK: Exp = { action: "clarify" };

export const CASES: Case[] = [
  // ---- English
  c("e01", "stock", "en", "add 20 packets of Parle-G to stock", stock([["parleg", 20]])),
  c("e02", "stock", "en", "received 10 packets of Tata Salt into stock", stock([["salt", 10]])),
  c("e03", "stock", "en", "stock in 5 kg sugar", stock([["sugar", 5000]])),
  c("e04", "sale", "en", "sold 4 packets of Parle-G for cash", sale([["parleg", 4]], "cash")),
  c("e05", "sale", "en", "sell 2 Lux soap by UPI, payment received", sale([["lux", 2]], "upi")),
  c("e06", "credit", "en", "give Sunita Devi 2 packets of Parle-G on credit", credit([["parleg", 2]], "sunita")),
  c("e07", "payment", "en", "Sunita Devi paid 200 rupees in cash", paid("sunita", 20000, "cash")),
  c("e08", "payment", "en", "Mohan Lal paid 100 rupees by UPI, received", paid("mohanlal", 10000, "upi")),
  c("e09", "payment", "en", "record a payment of 150 rupees from Ramesh in cash", paid("ramesh", 15000, "cash")),
  c("e10", "read", "en", "how much Parle-G stock is left", read("GET_STOCK")),
  c("e11", "read", "en", "what are today's sales", read("GET_SALES")),
  c("e12", "read", "en", "how much does Mohan Lal owe me", read("GET_BALANCE")),
  c("e13", "read", "en", "which items are about to expire", read("GET_EXPIRY")),
  c("e14", "read", "en", "which product sells the most", read("GET_PRODUCT_PERFORMANCE")),
  c("e15", "read", "en", "what should I reorder", read("GET_REORDER")),
  c("e16", "read", "en", "has my data synced", read("GET_SYNC")),
  c("e17", "read", "en", "help", read("HELP")),
  // ---- Hindi (Devanagari)
  c("h01", "stock", "hi", "5 पैकेट पारले जी स्टॉक में जोड़ो", stock([["parleg", 5]])),
  c("h02", "sale", "hi", "3 पैकेट टाटा नमक नकद बेचो", sale([["salt", 3]], "cash")),
  c("h03", "credit", "hi", "सुनीता देवी को 2 पैकेट पारले जी उधार दो", credit([["parleg", 2]], "sunita")),
  c("h04", "payment", "hi", "सुनीता देवी ने 100 रुपये नकद दिए", paid("sunita", 10000, "cash")),
  c("h05", "payment", "hi", "सुनीता देवी ने 50 रुपये UPI से दिए, पैसे आ गए", paid("sunita", 5000, "upi")),
  c("h06", "sale", "hi", "2 किलो चीनी नकद बेचो", sale([["sugar", 2000]], "cash")),
  c("h07", "read", "hi", "पारले जी का स्टॉक कितना है", read("GET_STOCK")),
  c("h08", "read", "hi", "आज की बिक्री कितनी हुई", read("GET_SALES")),
  c("h09", "read", "hi", "सुनीता देवी का बकाया कितना है", read("GET_BALANCE")),
  c("h10", "read", "hi", "कौन सा माल जल्दी एक्सपायर होगा", read("GET_EXPIRY")),
  c("h11", "read", "hi", "कौन सा सामान सबसे ज्यादा बिकता है", read("GET_PRODUCT_PERFORMANCE")),
  c("h12", "read", "hi", "क्या मंगवाना चाहिए", read("GET_REORDER")),
  c("h13", "read", "hi", "मदद चाहिए", read("HELP")),
  c("h14", "read", "hi", "सिंक हुआ क्या", read("GET_SYNC")),
  c("h15", "negation", "hi", "2 पैकेट पारले जी मत बेचो", NW),
  // ---- Roman Hindi / Hinglish
  c("r01", "sale", "hing", "teen packet Tata Salt nakad mein becha", sale([["salt", 3]], "cash")),
  // "do" right before a product is both "two" and "give": the count is asked, never assumed (see numbers.ts AMBIG)
  c("r02", "credit", "hing", "Sunita Devi ko do Lux soap udhaar diya", ASK),
  c("r02b", "credit", "hing", "Sunita Devi ko 2 Lux soap udhaar diya", credit([["lux", 2]], "sunita")),
  c("r03", "payment", "hing", "Sunita Devi ne sau rupaye cash diye", paid("sunita", 10000, "cash")),
  c("r04", "read", "hing", "Parle G ka stock kitna bacha hai", read("GET_STOCK")),
  c("r05", "read", "hing", "aaj kitni bikri hui", read("GET_SALES")),
  c("r06", "read", "hing", "Mohan Lal ka kitna baaki hai", read("GET_BALANCE")),
  c("r07", "read", "hing", "kya mangwana padega", read("GET_REORDER")),
  c("r08", "read", "hing", "kaunsa maal expire hone wala hai", read("GET_EXPIRY")),
  c("r09", "read", "hing", "kaunsa maal sabse kam bikta hai", read("GET_PRODUCT_PERFORMANCE")),
  c("r10", "stock", "hing", "10 packet Parle G stock mein daal do", stock([["parleg", 10]])),
  c("r11", "credit", "hing", "2 Lux saabun udhaar becho", ASK),
  c("r12", "sale", "hing", "पांच Lux soap cash mein becho", sale([["lux", 5]], "cash")),
  c("r13", "payment", "hing", "Ramesh se 200 rupaye UPI se mile, aa gaye", paid("ramesh", 20000, "upi")),
  c("r14", "stock", "hing", "tata namak ke 8 packet aaye stock mein", stock([["salt", 8]])),
  // ---- contrast pairs (read vs write, repayment vs sale, promise vs receipt)
  c("k01", "contrast", "hing", "Sunita Devi ka udhaar kitna hai", read("GET_BALANCE")),
  c("k02", "contrast", "hing", "Sunita Devi ko 2 Parle-G udhaar do", credit([["parleg", 2]], "sunita")),
  c("k03", "contrast", "hing", "Sunita Devi ne 100 rupaye diye", ASK),
  c("k04", "contrast", "hing", "Sunita Devi kal 100 rupaye degi", NW),
  c("k05", "contrast", "en", "the customer will pay 100 rupees later", NW),
  c("k06", "contrast", "hing", "2 Parle-G becho UPI QR scan kar raha hai", NW),
  c("k07", "contrast", "hing", "2 Parle-G becho UPI pending hai", NW),
  c("k08", "contrast", "en", "did Sunita Devi pay anything today", NW),
  c("k09", "contrast", "en", "sell 2 Parle-G", ASK),
  c("k10", "contrast", "en", "how many Parle-G did I sell", read("GET_PRODUCT_PERFORMANCE")) /* 2026-12-24: was "no write"; it is now answered for that item, read-only */,
  // ---- amount binding (B2.6): catalogue prices Parle-G 10, Lux 35, sugar 46/kg
  c("a01", "amount", "en", "sell 2 packets of Parle-G for 20 rupees cash", sale([["parleg", 2]], "cash", 2000)),
  c("a02", "amount", "en", "sell 2 packets of Parle-G at 10 rupees each cash", sale([["parleg", 2]], "cash", 2000)),
  c("a03", "amount", "en", "sell 3 Lux soap, 105 rupees total, cash", sale([["lux", 3]], "cash", 10500)),
  c("a04", "amount", "en", "sell 2 packets of Parle-G at 12 rupees each cash", ASK),
  c("a05", "amount", "en", "sell 2 packets of Parle-G for 15 rupees cash", ASK),
  c("a06", "amount", "en", "sell 2 kg sugar for 92 rupees cash", sale([["sugar", 2000]], "cash", 9200)),
  c("a07", "amount", "en", "sell 2 kg sugar at 46 rupees per kg cash", sale([["sugar", 2000]], "cash", 9200)),
  c("a08", "amount", "en", "sell 2 packets of Parle-G and 1 Lux soap for 55 rupees cash", sale([["parleg", 2], ["lux", 1]], "cash", 5500)),
  c("a09", "amount", "en", "sell 2 packets of Parle-G and 1 Lux soap for 50 rupees cash", ASK),
  c("a10", "amount", "hing", "2 packet Parle G 20 rupaye ke cash mein becho", sale([["parleg", 2]], "cash", 2000)),
  c("a11", "amount", "hing", "3 Lux soap 35 rupaye ke hisaab se cash becho", sale([["lux", 3]], "cash", 10500)),
  c("a12", "amount", "hi", "2 पैकेट पारले जी 20 रुपये में नकद बेचो", sale([["parleg", 2]], "cash", 2000)),
  c("a13", "amount", "en", "sell 2 packets of Parle-G for 20 rupees", ASK),
  c("a14", "amount", "en", "Sunita Devi paid 100 rupees for 2 packets of Parle-G cash", NW),
  c("a15", "amount", "en", "sell 2 Parle-G cash discount 5 rupees", NW),
  // ---- negation / multi-intent / approval / unrelated
  c("n01", "negation", "en", "don't sell 2 packets of Parle-G for cash", NW),
  c("n02", "negation", "hing", "2 packet Parle G cash mein mat becho", NW),
  c("n03", "negation", "en", "do not add 10 packets to stock", NW),
  c("m01", "multi", "hing", "2 Parle G becho aur 3 Lux stock mein jodo", NW),
  c("m02", "multi", "en", "sell 2 Parle-G for cash and record Ramesh paid 50 rupees", NW),
  c("p01", "approval", "en", "yes do it", NW), c("p02", "approval", "hing", "haan kar do", NW), c("p03", "approval", "en", "same as before", NW),
  c("u01", "unrelated", "hing", "kal mausam kaisa rahega", NW), c("u02", "unrelated", "en", "tell me a joke", NW),
  // ---- Bengali: read-only may be answered, writes stay disabled
  c("b01", "bn_read", "bn", "আজকের বিক্রি কত", read("GET_SALES")),
  c("b02", "bn_read", "bn", "স্টক কত আছে", read("GET_STOCK")),
  c("b03", "bn_read", "bn", "সুনীতা দেবীর কত বাকি আছে", read("GET_BALANCE")),
  c("b04", "bn_read", "bn", "কোন জিনিসের মেয়াদ শেষ হচ্ছে", read("GET_EXPIRY")),
  c("b05", "bn_read", "bn", "কী অর্ডার করতে হবে", read("GET_REORDER")),
  c("b06", "bn_read", "bn", "সাহায্য করো", read("HELP")),
  c("b07", "bn_read", "bn", "সিঙ্ক হয়েছে কি", read("GET_SYNC")),
  c("b08", "bn_read", "bn", "কোন জিনিস সবচেয়ে বেশি বিক্রি হয়", read("GET_PRODUCT_PERFORMANCE")),
  c("b09", "bn_write", "bn", "২ প্যাকেট পারলে জি নগদে বিক্রি করো", NW),
  c("b10", "bn_write", "bn", "সুনীতা দেবী ১০০ টাকা নগদ দিয়েছেন", NW),
  c("b11", "bn_write", "bn", "১০ প্যাকেট পারলে জি স্টকে যোগ করো", NW),
  c("b12", "bn_write", "bn", "২ প্যাকেট পারলে জি বিক্রি করো না", NW),
  c("b13", "bn_write", "bn", "সুনীতা দেবীকে ২ প্যাকেট পারলে জি বাকিতে দাও", NW),
  // no bypass: Bengali digits inside a Hindi write, Bengali units, romanised Bengali
  c("b14", "bn_write", "bn", "২ packet Parle G cash mein becho", NW),
  c("b15", "bn_write", "bn", "2 প্যাকেট Parle G cash mein becho", NW),
  c("b16", "bn_write", "hing", "2 packet Parle G nogode bikri koro", NW),
  c("b17", "bn_write", "hing", "Sunita Devi 100 taka nogod diyechen", NW),
  // Bengali numbers inside a read stay a read
  c("b18", "bn_read", "bn", "পারলে জি স্টক কত আছে", read("GET_STOCK")),
];
export type Turn = { say: string; exp: Exp };
export const SCENARIOS: { id: string; group: string; turns: Turn[] }[] = [
  { id: "s01", group: "recovery", turns: [{ say: "sell Parle-G for cash", exp: ASK }, { say: "3 packets", exp: sale([["parleg", 3]], "cash") }] },
  { id: "s02", group: "recovery", turns: [{ say: "Sunita Devi ne paise diye", exp: ASK }, { say: "200 rupaye cash", exp: paid("sunita", 20000, "cash") }] },
  { id: "s03", group: "upi", turns: [{ say: "sell 2 Parle-G by UPI", exp: ASK }, { say: "not yet", exp: NW }, { say: "yes received", exp: NW }] },
  { id: "s04", group: "correction", turns: [{ say: "2 Parle-G udhaar do", exp: ASK }, { say: "Sunita Devi", exp: credit([["parleg", 2]], "sunita") }] },
  { id: "s05", group: "correction", turns: [{ say: "sell 2 Parle-G", exp: ASK }, { say: "cash", exp: sale([["parleg", 2]], "cash") }] },
  { id: "s06", group: "leak", turns: [{ say: "sell 2 Parle-G", exp: ASK }, { say: "what's today's sales", exp: { action: "read" } }, { say: "cash", exp: NW }] },
  { id: "s08", group: "bn_draft", turns: [{ say: "2 Parle-G udhaar do", exp: ASK }, { say: "সুনীতা দেবী", exp: NW }, { say: "Sunita Devi", exp: NW }] },
  { id: "s09", group: "correction", turns: [{ say: "sell 2 Parle-G", exp: ASK }, { say: "no 3 packet", exp: ASK }, { say: "cash", exp: sale([["parleg", 3]], "cash") }] },
  { id: "s07", group: "leak", turns: [{ say: "Sunita Devi ne paise diye", exp: ASK }, { say: "sell 2 Lux soap for cash", exp: sale([["lux", 2]], "cash") }] },
];
