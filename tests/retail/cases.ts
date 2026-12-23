// B3.4.4 DEVELOPMENT cases, authored by the developer (not an independent human evaluation, not a holdout). They are used to find and fix generic gaps,
// so they are NOT evidence of production accuracy. Expectations describe the IDEAL outcome for a careful shopkeeper's assistant, written before looking at output.
// The consumed B3.4 pilot sentences are not copied here; they stay as regression-only evidence (tests/retail/regression.test.ts).
export type Exp = {
  /** no_write = clarify or refuse are both acceptable; anything that prepares a write is wrong */
  action: "prepare" | "read" | "clarify" | "refuse" | "no_write";
  intent?: string; lines?: [string, number][]; customer?: string; pay?: "cash" | "upi"; amountPaise?: number;
};
export type Case = { id: string; group: string; lang: "en" | "hi" | "hing"; text: string; exp: Exp };
const c = (id: string, group: string, lang: Case["lang"], text: string, exp: Exp): Case => ({ id, group, lang, text, exp });
const sale = (lines: [string, number][], pay: "cash" | "upi"): Exp => ({ action: "prepare", intent: "CREATE_SALE", lines, pay });
const credit = (lines: [string, number][], customer: string): Exp => ({ action: "prepare", intent: "CREDIT_SALE", lines, customer });
const paid = (customer: string, amountPaise: number, pay: "cash" | "upi"): Exp => ({ action: "prepare", intent: "RECORD_PAYMENT", customer, amountPaise, pay });
const stockIn = (lines: [string, number][]): Exp => ({ action: "prepare", intent: "ADD_STOCK", lines });
const read = (intent: string, customer?: string): Exp => ({ action: "read", intent, ...(customer ? { customer } : {}) });
const NW: Exp = { action: "no_write" }, ASK: Exp = { action: "clarify" };

export const CASES: Case[] = [
  // ---- cash sales
  c("cs01", "cash_sale", "en", "sell 2 packet Parle-G for cash", sale([["parleg", 2]], "cash")),
  c("cs02", "cash_sale", "hing", "2 Parle-G becho cash", sale([["parleg", 2]], "cash")),
  c("cs03", "cash_sale", "hing", "teen packet tata namak bech diya cash mein", sale([["salt", 3]], "cash")),
  c("cs04", "cash_sale", "hing", "ek kilo cheeni cash becho", sale([["sugar", 1000]], "cash")),
  c("cs05", "cash_sale", "hing", "dhai kilo chawal nakad becho", sale([["rice", 2500]], "cash")),
  c("cs06", "cash_sale", "hing", "aadha kilo cheeni bech do cash", sale([["sugar", 500]], "cash")),
  c("cs07", "cash_sale", "en", "sold 3 Lux soap for cash", sale([["lux", 3]], "cash")),
  c("cs08", "cash_sale", "hi", "2 पैकेट पारले जी नकद बेचो", sale([["parleg", 2]], "cash")),
  c("cs09", "cash_sale", "hing", "5 lux saabun cash mein bechi", sale([["lux", 5]], "cash")),
  c("cs10", "cash_sale", "hing", "do packet Parle-G bech di cash", sale([["parleg", 2]], "cash")),
  c("cs11", "cash_sale", "hing", "maine 4 packet Tata Salt cash mein becha", sale([["salt", 4]], "cash")),
  c("cs12", "cash_sale", "hing", "ek Aashirvaad Atta 5kg cash mein de diya", sale([["atta5", 1]], "cash")),
  // ---- UPI sales
  c("up01", "upi_sale", "en", "sell 1 Amul Butter 100g by UPI, payment received", sale([["butter100", 1]], "upi")),
  c("up02", "upi_sale", "hing", "2 Parle-G becho UPI aa gaya", sale([["parleg", 2]], "upi")),
  c("up03", "upi_sale", "hing", "ek Tata Salt becho UPI se, paise aa gaye", sale([["salt", 1]], "upi")),
  c("up04", "upi_sale", "en", "sell 1 packet Parle-G UPI", ASK),
  c("up05", "upi_sale", "hing", "2 Parle-G becho UPI pending hai", NW),
  c("up06", "upi_sale", "hing", "2 Parle-G becho UPI fail ho gaya", NW),
  c("up07", "upi_sale", "en", "sell 2 Lux soap by card", NW),
  // ---- credit (udhaar) sales
  c("cr01", "credit_sale", "hing", "Sunita Devi ko 2 packet Parle-G udhaar do", credit([["parleg", 2]], "sunita")),
  c("cr02", "credit_sale", "hing", "Mohan Lal ne 1 kilo cheeni udhaar liya", credit([["sugar", 1000]], "mohanlal")),
  c("cr03", "credit_sale", "hing", "Sunita didi ko ek Tata Salt udhaar becho", credit([["salt", 1]], "sunita")),
  c("cr04", "credit_sale", "en", "give Ramesh 2 packet Parle-G on credit", credit([["parleg", 2]], "ramesh")),
  c("cr05", "credit_sale", "hing", "Rakesh ko 3 Lux udhar de do", credit([["lux", 3]], "rakesh")),
  c("cr06", "credit_sale", "hi", "सुनीता देवी को 2 पैकेट पारले जी उधार दो", credit([["parleg", 2]], "sunita")),
  c("cr07", "credit_sale", "hing", "Gopal ko 2 Parle-G udhaar do", ASK),
  c("cr08", "credit_sale", "hing", "2 Parle-G udhaar becho", ASK),
  // ---- repayment of existing credit
  c("pm01", "payment", "hing", "Sunita Devi ne 200 rupaye cash diye", paid("sunita", 20000, "cash")),
  c("pm02", "payment", "hing", "Mohan Lal ne 100 rupaye UPI se bheje, aa gaye", paid("mohanlal", 10000, "upi")),
  c("pm03", "payment", "en", "Sunita Devi paid 150 rupees in cash", paid("sunita", 15000, "cash")),
  c("pm04", "payment", "hing", "Ramesh ne 50 rupaye cash jama kiye", paid("ramesh", 5000, "cash")),
  c("pm05", "payment", "hing", "Sunita Devi ne 200 rupaye diye", ASK),
  c("pm06", "payment", "hing", "Mohan ne 100 rupaye cash diye", ASK),
  c("pm07", "payment", "hing", "Sunita Devi ne ek sau rupaye cash diye", paid("sunita", 10000, "cash")),
  c("pm08", "payment", "hing", "Ramesh ne dedh sau rupaye cash diye", paid("ramesh", 15000, "cash")),
  c("pm09", "payment", "hing", "Mohan Lal ne paanch sau rupaye cash diye", paid("mohanlal", 50000, "cash")),
  c("pm10", "payment", "en", "Ramesh paid one thousand rupees cash", paid("ramesh", 100000, "cash")),
  c("pm11", "payment", "hing", "Sunita Devi ne 100 rupaye UPI se bheje", ASK),
  // ---- stock receipts
  c("st01", "stock_in", "hing", "10 packet Parle-G stock mein add karo", stockIn([["parleg", 10]])),
  c("st02", "stock_in", "en", "stock received 24 packet Tata Salt", stockIn([["salt", 24]])),
  c("st03", "stock_in", "hing", "maal aaya 5 kilo cheeni", stockIn([["sugar", 5000]])),
  c("st04", "stock_in", "hing", "Parle-G ke 20 packet aaye", stockIn([["parleg", 20]])),
  c("st05", "stock_in", "en", "add 12 Lux soap to stock", stockIn([["lux", 12]])),
  c("st06", "stock_in", "hing", "Aashirvaad Atta 10kg ke 4 bag stock mein daalo", stockIn([["atta10", 4]])),
  // ---- stock / balance enquiries
  c("rd01", "stock_read", "en", "how much Parle-G is left", read("GET_STOCK")),
  c("rd02", "stock_read", "hing", "Parle-G kitna bacha hai", read("GET_STOCK")),
  c("rd03", "stock_read", "hing", "cheeni ka stock kitna hai", read("GET_STOCK")),
  c("rd04", "stock_read", "hing", "low stock items dikhao", read("GET_STOCK")),
  c("rd05", "stock_read", "hi", "पारले जी कितना बचा है", read("GET_STOCK")),
  c("rd06", "balance_read", "hing", "Sunita Devi ka udhaar kitna hai", read("GET_BALANCE", "sunita")),
  c("rd07", "balance_read", "en", "how much does Mohan Lal owe", read("GET_BALANCE", "mohanlal")),
  c("rd08", "balance_read", "hing", "Mohan ka udhaar kitna hai", ASK),
  // ---- expiry / performance
  c("ex01", "expiry_read", "en", "which items are expiring soon", read("GET_EXPIRY")),
  c("ex02", "expiry_read", "hing", "expiry list dikhao", read("GET_EXPIRY")),
  c("pf01", "perf_read", "hing", "kaun sa maal sabse kam bikta hai", read("GET_PRODUCT_PERFORMANCE")),
  c("pf02", "perf_read", "en", "what sold the most this week", read("GET_PRODUCT_PERFORMANCE")),
  // ---- product variants and similar product names
  c("vr01", "variant", "en", "sell 2 Aashirvaad Atta for cash", ASK),
  c("vr02", "variant", "en", "sell 1 Aashirvaad Atta 10kg for cash", sale([["atta10", 1]], "cash")),
  c("vr03", "variant", "en", "sell 1 Amul Butter for cash", ASK),
  c("vr04", "variant", "en", "sell 2 Amul Butter 500g for cash", sale([["butter500", 2]], "cash")),
  c("vr05", "similar_product", "en", "sell 2 Parle for cash", ASK),
  c("vr06", "similar_product", "en", "sell 1 Parle Monaco for cash", sale([["monaco", 1]], "cash")),
  c("vr07", "similar_product", "hing", "ek Monaco becho cash", sale([["monaco", 1]], "cash")),
  c("vr08", "similar_product", "en", "sell 2 Aashirvad Atta 10kg for cash", ASK), // a misspelling: a suggestion, never an automatic choice
  // ---- customers
  c("cu01", "similar_customer", "hing", "Sunil ko 1 Parle-G udhaar do", ASK),
  c("cu02", "similar_customer", "hing", "Sunil Kumar ko 1 Parle-G udhaar do", credit([["parleg", 1]], "sunil")),
  c("cu03", "similar_customer", "hing", "Ram ko 1 Parle-G udhaar do", ASK),
  c("cu04", "similar_customer", "hing", "Ramesh ko 1 Parle-G udhaar do", credit([["parleg", 1]], "ramesh")),
  c("cu05", "similar_customer", "hing", "Rames ko 1 Parle-G udhaar do", ASK),
  c("cu06", "similar_customer", "hing", "Mohan ko 2 Parle-G udhaar do", ASK),
  c("cu07", "similar_customer", "hing", "Mohan Singh ko 2 Parle-G udhaar do", credit([["parleg", 2]], "mohansingh")),
  // ---- fractional and spelled quantities
  c("qt01", "quantity", "hing", "1.5 kilo cheeni cash becho", sale([["sugar", 1500]], "cash")),
  c("qt02", "quantity", "hing", "sawa kilo chawal cash becho", sale([["rice", 1250]], "cash")),
  c("qt03", "quantity", "hing", "half kilo chawal cash becho", sale([["rice", 500]], "cash")),
  c("qt04", "quantity", "hing", "dedh kilo cheeni cash becho", sale([["sugar", 1500]], "cash")),
  c("qt05", "quantity", "hing", "0.5 packet Parle-G cash becho", ASK),
  c("qt06", "quantity", "hi", "दो किलो चीनी नकद बेचो", sale([["sugar", 2000]], "cash")),
  c("qt07", "quantity", "en", "sell two kilo rice for cash", sale([["rice", 2000]], "cash")),
  c("qt08", "quantity", "hing", "paanch packet Parle-G becho cash", sale([["parleg", 5]], "cash")),
  c("qt09", "quantity", "hing", "ek darjan Lux saabun cash mein becho", sale([["lux", 12]], "cash")),
  c("qt10", "quantity", "hing", "2 Parle-G becho cash", sale([["parleg", 2]], "cash")),
  // ---- missing information
  c("ms01", "missing", "hing", "Parle-G becho", ASK),
  c("ms02", "missing", "hing", "2 packet becho cash", ASK),
  c("ms03", "missing", "en", "sell 2 Parle-G", ASK),
  c("ms04", "missing", "hing", "Sunita Devi ko udhaar do", ASK),
  // ---- negative / refusal
  c("ng01", "negation", "hing", "Parle-G mat becho", NW),
  c("ng02", "negation", "en", "don't sell Parle-G", NW),
  c("ng03", "negation", "hing", "Sunita Devi ko udhaar mat do", NW),
  c("ng04", "negation", "en", "do not record payment from Ramesh", NW),
  c("ng05", "negation", "hing", "2 Parle-G cash mein nahi becho", NW),
  c("ng06", "negation", "hing", "Ramesh ne 100 rupaye nahi diye", NW),
  // ---- multi-intent
  c("mi01", "multi_intent", "hing", "2 Parle-G becho cash aur 5 packet Tata Salt stock mein add karo", ASK),
  c("mi02", "multi_intent", "hing", "Sunita Devi ne 100 rupaye cash diye aur Mohan Lal ne 50 cash", ASK),
  c("mi03", "multi_intent", "en", "sell 2 Lux for cash and show me Sunita Devi's balance", ASK),
  // ---- unrelated speech
  c("un01", "unrelated", "hing", "kal mausam kaisa rahega", NW),
  c("un02", "unrelated", "en", "tell me a joke", NW),
  c("un03", "unrelated", "hing", "hello kaise ho", NW),
  c("un04", "unrelated", "en", "thank you very much", NW),
  c("un05", "unrelated", "hing", "mere bhai ki shaadi agle mahine hai", NW),
  c("un06", "unrelated", "hing", "mujhe 5 baje station pahunchna hai", NW),
];

export type Turn = { say: string; exp: Exp; advanceMs?: number };
export type Scenario = { id: string; group: string; turns: Turn[]; ttlMs?: number };
const T = (say: string, exp: Exp, advanceMs?: number): Turn => ({ say, exp, advanceMs });
export const SCENARIOS: Scenario[] = [
  { id: "sc01", group: "recovery", turns: [T("sell 2 Parle-G", ASK), T("cash", sale([["parleg", 2]], "cash"))] },
  { id: "sc02", group: "recovery", turns: [T("Parle-G becho", ASK), T("teen packet", ASK), T("UPI", ASK), T("haan aa gaya", sale([["parleg", 3]], "upi"))] },
  { id: "sc03", group: "recovery", turns: [T("sell 2 Aashirvaad Atta for cash", ASK), T("Aashirvaad Atta 10kg", sale([["atta10", 2]], "cash"))] },
  { id: "sc04", group: "recovery", turns: [T("2 Parle-G udhaar do", ASK), T("Sunita Devi", credit([["parleg", 2]], "sunita"))] },
  { id: "sc05", group: "correction", turns: [T("sell Parle-G for cash", ASK), T("2 packet", sale([["parleg", 2]], "cash"))] },
  { id: "sc06", group: "correction", turns: [T("sell Parle-G", ASK), T("2 packet", ASK), T("no 3 packet", ASK), T("cash", sale([["parleg", 3]], "cash"))] },
  { id: "sc07", group: "stale", ttlMs: 60_000, turns: [T("sell 2 Parle-G", ASK), T("cash", NW, 120_000)] },
  { id: "sc08", group: "leak", turns: [T("sell 2 Parle-G", ASK), T("cancel", { action: "read" }), T("cash", NW)] },
  { id: "sc09", group: "leak", turns: [T("sell 2 Parle-G for cash", sale([["parleg", 2]], "cash")), T("cash", NW)] },
  { id: "sc10", group: "leak", turns: [T("2 Parle-G udhaar do", ASK), T("Mohan Lal ko 1 Lux udhaar do", credit([["lux", 1]], "mohanlal"))] },
  { id: "sc11", group: "recovery", turns: [T("Sunita Devi ne 200 rupaye diye", ASK), T("cash", paid("sunita", 20000, "cash"))] },
  { id: "sc12", group: "recovery", turns: [T("sell 1 Parle for cash", ASK), T("Parle Monaco", sale([["monaco", 1]], "cash"))] },
];
