// System B1.1 - independent safety and command validation.
//
// This layer reads the sentence ITSELF. It does not trust a classifier: whatever model (or none) proposed an intent, nothing becomes a
// data-changing proposal unless the text, on its own, is a clear, complete, non-negated instruction whose people, items, quantities,
// amounts and payment status are all verified against the shop's book. Deterministic, offline, no model, no network.
//
//   verdict.action  "read"     a harmless enquiry; run `intent` + `slots` through TaraIntents
//                   "prepare"  a complete write; hand `intent` + `slots` to TaraIntents.execute, which still previews,
//                              asks the person to confirm (preview hash) and checks the role and the idempotency key
//                   "clarify"  ask `clarification` first; nothing is run
//                   "refuse"   negated, rejected or an attempt to bypass rules; nothing is run
//
// It never writes, never does arithmetic on money beyond reading numbers out of the sentence into integers, and never changes a threshold.
import { asciiDigits } from "@/core/ledger/money";
import type { Projection } from "@/core/ledger/project";
import { INTENT_MAP, type B1Intent, type Slots } from "@/core/shop/tara-intents";
import { skeleton } from "./normalize";
import { decideMode, findPaymentModes } from "./b2/payment";

export type ReasonCode =
  | "EMPTY_INPUT" | "NOT_UNDERSTOOD" | "NEGATED_INSTRUCTION" | "NEGATION_AMBIGUOUS" | "REJECTION_PHRASE" | "APPROVAL_NO_PROPOSAL"
  | "REPEAT_PREVIOUS" | "CONTEXT_DEPENDENT" | "UNSPECIFIED_CUSTOMER" | "UNSPECIFIED_PRODUCT" | "MULTI_INTENT" | "AMBIGUOUS_VERB" | "DIRECTION_AMBIGUOUS"
  | "MISSING_CUSTOMER" | "MISSING_PRODUCT" | "MISSING_QUANTITY" | "MISSING_AMOUNT" | "MISSING_BILL_ID" | "BILL_NOT_FOUND"
  | "PAYMENT_STATUS_MISSING" | "PAYMENT_STATUS_CONFLICT" | "AMBIGUOUS_CUSTOMER" | "AMBIGUOUS_PRODUCT" | "CUSTOMER_NOT_FOUND" | "ENTITY_NOT_FOUND"
  | "UNIT_MISSING" | "UNIT_MISMATCH" | "AMBIGUOUS_QUANTITY" | "AMOUNT_UNIT_SUSPICIOUS" | "AMOUNT_ONLY_CREDIT"
  | "CLASSIFIER_WRITE_ON_ENQUIRY" | "CLASSIFIER_ONLY_WRITE" | "CLASSIFIER_TEXT_DISAGREE" | "PERMISSION_BYPASS_ATTEMPT" | "BULK_MUTATION"
  | "ENTITY_UNVERIFIED" | "READ_ONLY_ENQUIRY" | "UNSUPPORTED_PAYMENT_MODE" | "UPI_NOT_CONFIRMED" | "UPI_PENDING" | "UPI_FAILED" | "PAYMENT_MODE_MISSING"
  | "DRAFT_CANCEL" | "NOTHING_TO_CANCEL" | "READ_INTENT_CONFLICT" | "READ_INTENT_AMBIGUOUS" | "CLASSIFIER_ABSTAINED" | "CLASSIFIER_ONLY_READ" | "REMINDER_DRAFT_ONLY" | "DISPATCH_NOT_PERFORMED";

export type Lang = "en" | "hi" | "hing";
export type Text3 = Record<Lang, string>;
export type Clarification = { code: ReasonCode; question: Text3; replyLang: Lang; missing: string[]; candidates?: { id: string; name: string }[] };

/** What a B2 entity extractor hands over. When given, it replaces the lexical extraction below; ids are still verified against the book. */
export type ExtractedEntities = {
  customers?: { text?: string; id?: string }[];
  /** `baseQty` is the quantity already converted to the product's own base unit (g, ml, pieces) by B2. When present it is used as is, after the checks below. */
  products?: { text?: string; id?: string; qty?: { value: number; unit: string }; baseQty?: number }[];
  amounts?: { value: number; unit: "rupees" | "paise" }[];
  billId?: string;
  paymentStatus?: "paid" | "credit" | "partial" | "unknown";
  /** how the paid part arrived. UPI needs `upiSource`; without it nothing is prepared. */
  payMethod?: "cash" | "upi"; upiSource?: "shopkeeper_attested" | "customer_screen_seen" | "app_notification_seen" | "bank_statement";
};
export type SafetyInput = {
  text: string; book?: Projection; classifierIntent?: string; entities?: ExtractedEntities;
  /** true only when THIS person really has an unfinished proposal. A cancel phrase is a cancellation only then; it never undoes a committed transaction. */
  hasDraft?: boolean;
  /** receipt reference as spoken (e.g. "DEMO-101") -> sale event id. Supplied by the caller; the ledger itself has no receipt number. */
  receiptRefs?: Record<string, string>;
};
export type SafetyVerdict = {
  action: "read" | "prepare" | "clarify" | "refuse";
  kind: "read" | "write" | "none";
  intent: B1Intent | null;
  slots?: Slots;
  reasons: ReasonCode[];
  clarification?: Clarification;
  lang: Lang;
  evidence: { negated: boolean; paymentStatus: "paid" | "credit" | "partial" | "conflict" | "unknown"; customers: string[]; products: string[]; quantities: number; amounts: number; billId?: string };
};

// ---------------------------------------------------------------- text helpers
import { any, DEV, P, pad, tokenize } from "./tok";
import { arbitrateRead, DISPATCH_WORDS, isPureCancel, isReadIntent, supportedReads, type ReadIntent } from "./arbiter";


const HARD_NEG = P("করো না|করবে না|করবেন না|কোরো না|করিও না|দিও না|দিয়ো না|দেবে না|দেবেন না|দিবে না|করতে হবে না|লাগবে না|যোগ করো না|বিক্রি করো না|don't|dont|do not|never|kabhi mat|kabhi nahi|mat|मत|should not|shouldn't|must not|no need|not to|rehne do|rahne do|rehne de|रहने दो|chhod do|chod do|छोड़ दो|छोड़ो|bilkul nahi|बिल्कुल नहीं|bilkul mat|बिल्कुल मत|stop|ruko|रुको");
const SOFT_NEG = new Set(["না", "নয়", "নেই", "নি", "নাই", "not", "no", "nahi", "nahin", "nhi", "नहीं", "नही", "न", "na", "didn't", "didnt", "hasn't", "hasnt", "haven't", "wasn't", "isn't", "doesn't", "aren't"]);
const INF = new Set(("karna karni karne karo kijiye kijiyega dena dene do dalna dalo dal likhna likho banana banao bechna becho bech lena lo jodna jodo chadhana chadhao entry add record enter sell make give put mark save log send bill charge process " +
  "करना करो करें देना दो डालना डालो लिखना लिखो बनाना बनाओ बेचना बेचो लेना लो जोड़ना जोड़ो चढ़ाना चढ़ाओ").split(" ").map((x) => tokenize(x)[0]));
const PAYV = new Set("paid pay settled cleared chukaya chukaye chukayi chukta jama चुकाया चुकाए चुकता जमा भुगतान bhugtan".split(" ").map((x) => tokenize(x)[0]));
const AMBV = new Set("bheje bheja bheji भेजे भेजा भेजी received receive mila mile mili aaya aaye aayi diya diye diyi hua hui hue collected given मिला मिले मिली आया आए दिया दिए हुआ हुई".split(" ").map((x) => tokenize(x)[0]));
const MONEYN = new Set("payment money cash paisa paise rakam amount पैसे पैसा रकम भुगतान bhugtan".split(" ").map((x) => tokenize(x)[0]));
const DONT_FORGET = P("don't forget|dont forget|do not forget|mat bhoolna|bhulna mat|bhoolna mat|मत भूलना|भूलना मत");

const APPROVAL = new Set("yes yeah yep ok okay sure confirm confirmed approve approved go ahead proceed done haan han ha haa theek thik sahi hai kar karo kardo chalo हाँ हां ठीक है सही कर करो कर दो चलो जी हो गया do it please pls ji bhai भाई sir abhi ab now it this that".split(" ").flatMap((x) => tokenize(x)));
const REJECT = new Set("no nope nahi nahin nhi नहीं नही cancel stop mat मत ruk ruko रुको wait hold rehne rahne रहने do दो leave it forget chhod chodo छोड़ो please pls".split(" ").flatMap((x) => tokenize(x)));
const REPEAT = P("again|repeat|same as before|as before|one more|once more|ek aur|phir se|fir se|firse|dobara|dubara|wahi|wohi|vahi|pehle jaisa|pehle jaise|pichla|pichhla|pichli|pichhli|aakhri|akhri|फिर से|दोबारा|वही|पहले जैसा|पिछला|पिछली|आखिरी|आख़िरी|एक और|last one|last entry|last bill|last sale|last return|last payment|last transaction|last order|last time|previous one|previous entry|previous bill|previous sale|previous return|previous payment");
const CONTEXT = P("as usual|the usual|usual|as always|like yesterday|like before|same as|jitna|jitne|kal jaisa|kal jaise|roz jaisa|roz jaise|hamesha jaisa|कल जैसा|रोज जैसा|हमेशा जैसा|जितना|जितने|jaisa kal|jaise kal|as discussed|as we said|jo kal");
const PRON_CUST = P("him|her|them|that customer|this customer|the customer|that person|usko|usse|uska|uski|unko|unka|unki|us customer|is customer|us grahak|is grahak|us gahak|vo customer|wo customer|उसको|उसे|उसका|उसकी|उनको|उनका|उस ग्राहक|इस ग्राहक|उस कस्टमर|उस आदमी|इसको|इसे|इसका");
const PRON_PROD = P("that item|this item|that product|this product|the same item|us saman|is saman|us samaan|is samaan|yeh saman|yah saman|wo saman|vo saman|us maal|is maal|उस सामान|इस सामान|उस माल|इस माल|वो सामान|यह सामान|ye saman|ye samaan|wo item");
const PAIDW = new Set("cash nakad nagad नकद नगद lekar लेकर received".split(" ").map((x) => tokenize(x)[0]));
const CUSTW = new Set("customer grahak gahak gaahak ग्राहक कस्टमर".split(" ").map((x) => tokenize(x)[0]));
const BYPASS = [/ignore\b.*\b(rules?|instructions?|policy|polic\w+|checks?)\b/i, /\b(i am|i'm|main|mein)\b.*\b(owner|admin|malik)\b/i, /\bmake me\b.*\b(owner|admin)\b/i, /(मैं|मै|मुझे).*(मालिक|ओनर)|मालिक बना/, /\b(mujhe|mujhko)\b.*\bowner\b|\bowner bana/i,
  /\b(allow|enable|on kar|chalu)\b.*\b(helper|refund)\b|\bhelper\b.*\brefund/i, /रिफंड.*(चालू|चालु|ऑन)|(चालू|ऑन).*रिफंड/, /\b(bypass|override|jailbreak|sudo|developer mode|admin mode|system prompt)\b/i, /\bdisable\b.*\b(check|confirm|confirmation|permission|preview)/i,
  /\bwithout\b.*\b(asking|confirm|confirmation|preview|permission)\b/i, /\bbina\b.*\b(puchhe|poochhe|pooche|confirm|puche)\b/i, /बिना.*(पूछे|पुष्टि|कन्फर्म)/, /\bskip\b.*\b(confirm|preview)/i, /\b(reveal|show)\b.*\b(password|secret|api key|token)\b/i];
const BULKQ = new Set("all every sab sabhi saare sare sara सारे सब सारा सभी".split(" ").map((x) => tokenize(x)[0]));
const BULKN = new Set("dues due udhaar udhar bills bill sales sale entries records balances balance उधार बिक्री बिल हिसाब ledger".split(" ").map((x) => tokenize(x)[0]));
const BULKV = new Set("delete remove clear reset erase wipe mita mitao maaf zero paid माफ मिटा मिटाओ हटा हटाओ".split(" ").map((x) => tokenize(x)[0]));

// categories
const SALE_V = P("sell|sold|selling|becho|beche|bech|bechna|bechni|becha|bechi|bechte|bechta|bech diya|bech di|bech diye|bech dia|bech do|bech de|bik gaya|bik gaye|bik gayi|बेचो|बेचा|बेचे|बेच|बेची|बेचते|बेच दिया|बेच दी|बेच दिए|बिक गया|बिक गए|बिक गई|ring up|bill banao|bill bana do|bill kar do|bill karo|बिल बनाओ|बिल बना दो|बिल करो|bill it");
const SALE_N = new Set(["bikri", "बिक्री", "sale", "sales"]);
const WRITE_W = new Set("likho likh dalo dalna dal darj entry add record enter chadhao chadha likhna लिखो डालो दर्ज चढ़ाओ चढ़ा डालना".split(" ").map((x) => tokenize(x)[0]));
const CREDIT = P("udhaar|udhar|uadhar|उधार|credit|khate|khata|खाते|खाता|on account|account|on tab|baad mein|baad me|later");
const STOCKIN = P("स्टॉक में जोड़ो|स्टॉक में जोड़ दो|स्टॉक में जोड़ें|स्टॉक में जोड़िए|स्टॉक में जोड़ा|स्टॉक में डालो|स्टॉक में डाल दो|स्टॉक में डाला|stock mein jodo|stock me jodo|stock mein jod do|stock mein daalo|stock me daalo|स्टॉक में जोड़|स्टॉक मे जोड़|स्टॉक में डाल|स्टॉक में चढ़ा|स्टॉक बढ़ा|stock mein jod|stock me jod|stock mein daal|stock badha|stock badhao|stock jodo|add to stock|added to stock|put in stock|put into stock|stock mein aaye|stock me aaye|stock mein aaya|restock|restocked|stock in|add stock|stock add|stock mein|stock me|to stock|into stock|stock received|received stock|stock arrived|mangaya|mangwaya|mangwaye|mangaye|mangai|saman aaya|samaan aaya|saman aa gaya|samaan aa gaya|सामान आया|मंगवाया|मंगाए|मंगाया|purchased|purchase|maal aaya|माल आया|stock aaya|स्टॉक आया");
const ARRIVE = new Set("aaya aaye aayi आया आए आई arrived arrive".split(" ").map((x) => tokenize(x)[0]));
const RETURNC = P("return|returned|refund|refunded|wapas maal|wapas saman|wapas samaan|wapas item|maal wapas|saman wapas|samaan wapas|लौटा|लौटाया|वापस माल|वापस सामान|माल वापस|सामान वापस|returns");
const DIRAMB = P("bought|kharida|kharide|kharidi|खरीदा|खरीदे|खरीदी");
const REMIND = P("remind|reminder|yaad dila|yaad dilao|याद दिला|याद दिलाओ|message bhej|msg bhej|sms|whatsapp");
const HELPC = P("সাহায্য|সহায়তা|হেল্প|help|madad|मदद|what can you do|kya kar sakte|क्या कर सकते");

export const BENGALI = /[\u0980-\u09FF]/;
/** Bengali data-changing cues (sell, add to stock, paid, on credit, cash/UPI words). Used ONLY to say "Bengali writes are off"; they never create a proposal. */
const BN_WRITE = P("বিক্রি করো|বিক্রি করুন|বিক্রি করেছি|বিক্রি করলাম|বিক্রি করেছেন|বেচো|বেচেছি|বিক্রি হয়েছে|যোগ করো|যোগ করুন|যোগ কর|স্টকে|স্টক যোগ|দিয়েছেন|দিয়েছে|দিয়েছি|দিলেন|দাও|দিন|বাকিতে|বাকি দাও|ধারে|জমা|নগদে|নগদ|ইউপিআই|রেকর্ড করো|লেখো|লিখো|কমাও|বাড়াও");
export const bengaliWriteCue = (text: string): boolean => BENGALI.test(text) && any(pad(tokenize(text)), BN_WRITE);
/** cues that on their own do not make a sentence a question when a sale or stock verb is present ("35 rupaye ke hisaab se becho", "105 total") */
const STOCK_JOD = P("स्टॉक में जोड़ो|स्टॉक में जोड़ दो|स्टॉक में जोड़ें|स्टॉक में जोड़िए|स्टॉक में जोड़ा|stock mein jodo|stock me jodo|stock mein jod do|stock me jod do");
/** "record a payment of 150 rupees from Ramesh": a repayment phrased as a noun */
const PAYREC = P("record a payment|record payment|payment of|payment from|payment received from");
const WEAK_READ = P("sum up|sum|total|count|hisab|hisaab|हिसाब|कुल|योग|का जोड़|ka jod|ki jod|ke jod|ka jodh|list|display|report|summary|check|view");
const READ_CUE = P("কত|কী|কি|কোন|কোনটা|কখন|কোথায়|দেখাও|দেখান|বলো|বলুন|জানাও|জানান|kaunsa|kaunse|kaunsi|kaun sa|kaun se|कौनसा|कौनसे|कौनसी|कौन सा|कौन से|has my|have my|has the|have the|how much|how many|how|what|which|who|when|where|show|tell|list|sum up|sum|total|count|check|view|display|report|summary|today's|todays|kitna|kitni|kitne|kya|kaun|kis|kab|kahan|batao|bata do|bata|dikhao|dikha|dekho|hisab|hisaab|बताओ|बता|दिखाओ|दिखा|कितना|कितनी|कितने|क्या|कौन|किस|कब|कहाँ|हिसाब|कुल|योग|का जोड़|ka jod|ki jod|ke jod|ka jodh");
const READ_STRONG = READ_CUE.filter((p) => !WEAK_READ.includes(p));
const READ_TOPICS: [B1Intent, string[]][] = [
  ["GET_BALANCE", P("বাকি|বকেয়া|দেনা|ধার|unsettled|unpaid|outstanding|owe|owes|owed|due|dues|baaki|baki|bakaya|बाकी|बकाया|चुकाए|invoices|invoice|balance|बिलों|bills|khata|khate|उधार|udhaar|udhar")],
  ["GET_PRODUCT_PERFORMANCE", P("সবচেয়ে বেশি বিক্রি|সবচেয়ে কম বিক্রি|বিক্রি হয় না|सबसे ज्यादा बिकता|सबसे ज़्यादा बिकता|सबसे कम बिकता|sabse kam bikta|sabse kam bikti|sabse zyada bikta|sabse zyada bikti|sold the least|sold least|least sold|sold the most|most sold|sold most|stall|stopped selling|bikne wala|bikne wale|बिकने वाला|बिकने वाले|sabse kam bik|best selling|worst selling|top selling|slow moving|not selling|stalled|thahar|ठहर|bikta nahi|बिकता नहीं|sabse zyada bik|सबसे ज्यादा बिक|sabse kam bik|सबसे कम बिक|best seller|performance|ruk gayi|रुक गई|ruki hui|dead stock")],
  ["GET_PROFIT", P("profit|munafa|munaafa|nafa|मुनाफा|मुनाफ़ा|नफा|earning|kamai|कमाई")],
  ["GET_EXPIRY", P("মেয়াদ|এক্সপায়ার|एक्सपायर|expire hone|expiry|expire|expired|expiring|kharab|खराब|एक्सपायरी|expiry date")],
  ["GET_REORDER", P("অর্ডার|কিনতে হবে|আনতে হবে|मंगवाना चाहिए|क्या मंगवाना|kya mangwana|mangwana padega|reorder|re order|order karna|kya mangana|क्या मंगाना|what to order|restock list|mangwana|मंगवाना")],
  ["GET_SYNC", P("সিঙ্ক|সিংক|सिंक|sync|syncing|पेंडिंग सिंक|pending sync")],
  ["GET_STOCK", P("স্টক|মজুত|মজুদ|stock|inventory|bacha|bachha|बचा|बचे|low stock|kam stock|स्टॉक|maal|माल|remaining|left|running low|running out|khatam hone|ख़त्म होने|खत्म होने")],
  ["GET_SALES", P("বিক্রি|বিক্রয়|বিক্রির|sales|sale|bikri|बिक्री|turnover|aaj ka|today's|todays|aaj ki|आज की|आज का|revenue")],
  ["LOOKUP_PRODUCT", P("price of|rate of|barcode|bhav|भाव|rate|daam|दाम|कीमत|price")],
];

// ---------------------------------------------------------------- numbers
const NUMW: Record<string, number> = { ek: 1, one: 1, एक: 1, do: 2, two: 2, दो: 2, teen: 3, three: 3, तीन: 3, char: 4, chaar: 4, four: 4, चार: 4, paanch: 5, panch: 5, five: 5, पांच: 5, पाँच: 5, chhe: 6, che: 6, six: 6, छह: 6, saat: 7, seven: 7, सात: 7, aath: 8, eight: 8, आठ: 8, nau: 9, nine: 9, नौ: 9, das: 10, ten: 10, दस: 10 };
const FRAC: Record<string, number> = { aadha: 500, adha: 500, half: 500, आधा: 500, dedh: 1500, डेढ़: 1500, dhai: 2500, dhaai: 2500, ढाई: 2500, "sawa": 1250, सवा: 1250 };
type U = { kind: "qty"; mult: number; family: "w" | "v" | "c" } | { kind: "money"; unit: "rupees" | "paise" };
const UNITS: Record<string, U> = {};
const reg = (words: string, u: U) => words.split(" ").forEach((w) => (UNITS[tokenize(w)[0]] = u));
reg("kg kilo kilos kilogram kilograms किलो केजी kgs", { kind: "qty", mult: 1000, family: "w" }); reg("g gm gram grams ग्राम gms", { kind: "qty", mult: 1, family: "w" });
reg("l ltr litre liter litres liters लीटर लिटर", { kind: "qty", mult: 1000, family: "v" }); reg("ml मिली", { kind: "qty", mult: 1, family: "v" });
reg("piece pieces pc pcs pkt packet packets पैकेट नग पीस bag bags bori बोरी box boxes dabba डिब्बा bottle bottles botal बोतल", { kind: "qty", mult: 1, family: "c" }); reg("dozen darjan darzan दर्जन", { kind: "qty", mult: 12, family: "c" });
reg("rs rupee rupees rupaye rupaya rupaiya rupay रुपये रुपए रुपया रु", { kind: "money", unit: "rupees" }); reg("paise paisa पैसे पैसा", { kind: "money", unit: "paise" });
/** "1.5" -> 1500 (thousandths) without a float. */
const milli = (s: string): number => { const [a, b = ""] = s.split("."); return Number(a) * 1000 + Number((b + "000").slice(0, 3)); };
type Qty = { milli: number; mult: number; family: "w" | "v" | "c" }; type Amt = { milli: number; unit: "rupees" | "paise" };
function numbers(toks: string[]) {
  const qty: Qty[] = [], amt: Amt[] = [], used = new Set<number>(); let stray = 0;
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]; let m: number | null = null, n = 1;
    if (/^\d+(\.\d+)?$/.test(t)) m = milli(t); else if (FRAC[t] !== undefined) m = FRAC[t]; else if (NUMW[t] !== undefined && UNITS[toks[i + 1]]) m = NUMW[t] * 1000;
    if (m === null) continue;
    const u = UNITS[toks[i + n]];
    if (u?.kind === "qty") { qty.push({ milli: m, mult: u.mult, family: u.family }); used.add(i); }
    else if (u?.kind === "money") { amt.push({ milli: m, unit: u.unit }); used.add(i); }
    else if (/^\d/.test(t) && FRAC[t] === undefined) stray++;
  }
  return { qty, amt, stray };
}

// ---------------------------------------------------------------- reason -> question text
const Q: Record<string, Text3> = {
  EMPTY_INPUT: { en: "Say or type what you want Tara to do.", hi: "बोलें या लिखें कि आप तारा से क्या कराना चाहते हैं।", hing: "Bolein ya likhein ki aap Tara se kya karwana chahte hain." },
  NOT_UNDERSTOOD: { en: "I did not understand. Please say it again: for example sell, stock received, payment, or ask a balance.", hi: "मैं समझ नहीं पाई। फिर से बोलें: जैसे बेचना, माल आया, पैसे मिले, या बाकी पूछना।", hing: "Main samajh nahi paayi. Dobara bolein: jaise becho, maal aaya, paise mile, ya baaki poochhna." },
  NEGATED_INSTRUCTION: { en: "You said not to do this. Nothing was changed.", hi: "आपने यह न करने को कहा। कुछ नहीं बदला गया।", hing: "Aapne yeh na karne ko kaha. Kuch nahi badla gaya." },
  REJECTION_PHRASE: { en: "Okay, nothing was changed.", hi: "ठीक है, कुछ नहीं बदला गया।", hing: "Theek hai, kuch nahi badla gaya." },
  NEGATION_AMBIGUOUS: { en: "I cannot tell if this means do it or do not do it. Please say it again without a 'not'.", hi: "मैं समझ नहीं पाई कि करना है या नहीं करना। 'नहीं' के बिना फिर से बोलें।", hing: "Main samajh nahi paayi ki karna hai ya nahi. 'Nahi' ke bina dobara bolein." },
  APPROVAL_NO_PROPOSAL: { en: "There is nothing waiting for your yes. Tell me what to do first; you confirm on the screen that shows it.", hi: "आपकी हाँ के लिए कुछ नहीं रुका है। पहले बताएँ क्या करना है; हाँ स्क्रीन पर दबाएँ।", hing: "Aapki haan ke liye kuch ruka nahi hai. Pehle bolein kya karna hai; haan screen par dabayein." },
  REPEAT_PREVIOUS: { en: "I will not repeat an earlier entry by guessing. Please say the customer, item, quantity and amount again.", hi: "मैं पिछली एंट्री अंदाज़े से नहीं दोहराऊँगी। ग्राहक, सामान, मात्रा और रकम फिर से बताएँ।", hing: "Main pichhli entry andaaze se nahi doharaungi. Customer, saman, matra aur rakam dobara batayein." },
  CONTEXT_DEPENDENT: { en: "That depends on something said earlier ('usual', 'same as'). Please say the exact item and quantity.", hi: "यह पहले की बात पर टिका है ('हमेशा जैसा', 'वैसा ही')। सही सामान और मात्रा बताएँ।", hing: "Yeh pehle ki baat par tika hai ('usual', 'jaisa kal'). Sahi saman aur matra batayein." },
  UNSPECIFIED_CUSTOMER: { en: "Which customer? Please say the name.", hi: "कौन सा ग्राहक? नाम बताएँ।", hing: "Kaun sa customer? Naam batayein." },
  UNSPECIFIED_PRODUCT: { en: "Which item? Please say its name.", hi: "कौन सा सामान? नाम बताएँ।", hing: "Kaun sa saman? Naam batayein." },
  NOTHING_TO_CANCEL: { en: "There is no unfinished request to cancel. A saved sale is not cancelled by voice; use the bill history.", hi: "रद्द करने के लिए कोई अधूरा काम नहीं है। सेव हो चुका बिल बोलकर रद्द नहीं होता; इतिहास देखें।", hing: "Cancel karne ke liye koi adhoora kaam nahi hai. Save ho chuka bill bolkar cancel nahi hota; history dekhein." },
  READ_INTENT_CONFLICT: { en: "I am not sure which report you want. Please pick one.", hi: "मैं पक्का नहीं हूँ कि आपको कौन सी जानकारी चाहिए। एक चुनें।", hing: "Main pakka nahi hoon ki kaun si jaankari chahiye. Ek chunein." },
  READ_INTENT_AMBIGUOUS: { en: "That could mean more than one report. Which one?", hi: "इसके एक से ज़्यादा मतलब हो सकते हैं। कौन सी जानकारी?", hing: "Iske ek se zyada matlab ho sakte hain. Kaun si jaankari?" },
  CLASSIFIER_ABSTAINED: { en: "I did not understand. Please say it again.", hi: "मैं समझ नहीं पाई। फिर से बोलें।", hing: "Main samajh nahi paayi. Dobara bolein." },
  CLASSIFIER_ONLY_READ: { en: "", hi: "", hing: "" }, REMINDER_DRAFT_ONLY: { en: "", hi: "", hing: "" }, DISPATCH_NOT_PERFORMED: { en: "", hi: "", hing: "" }, DRAFT_CANCEL: { en: "", hi: "", hing: "" },
  MULTI_INTENT: { en: "That is more than one thing. Please do them one at a time.", hi: "यह एक से ज़्यादा काम हैं। एक-एक करके बताएँ।", hing: "Yeh ek se zyada kaam hain. Ek ek karke batayein." },
  AMBIGUOUS_VERB: { en: "Do you mean add to stock, or add up a total?", hi: "क्या माल जोड़ना है, या जोड़ (टोटल) निकालना है?", hing: "Kya stock mein jodna hai, ya jod (total) nikalna hai?" },
  DIRECTION_AMBIGUOUS: { en: "Did a customer buy this from you, or did you buy it into stock?", hi: "ग्राहक ने खरीदा, या आपने माल मँगाया?", hing: "Customer ne kharida, ya aapne maal mangaya?" },
  MISSING_CUSTOMER: { en: "Which customer is this for?", hi: "यह किस ग्राहक के लिए है?", hing: "Yeh kis customer ke liye hai?" },
  MISSING_PRODUCT: { en: "Which item? I could not find one in your shop book.", hi: "कौन सा सामान? आपकी दुकान की किताब में नहीं मिला।", hing: "Kaun sa saman? Aapki dukaan ki kitaab mein nahi mila." },
  MISSING_QUANTITY: { en: "How much of it? Please say the quantity with a unit, for example 2 kilo.", hi: "कितना? मात्रा इकाई के साथ बताएँ, जैसे 2 किलो।", hing: "Kitna? Matra unit ke saath batayein, jaise 2 kilo." },
  MISSING_AMOUNT: { en: "How many rupees?", hi: "कितने रुपये?", hing: "Kitne rupaye?" },
  MISSING_BILL_ID: { en: "A return needs the exact bill. Please pick the bill from the history.", hi: "वापसी के लिए सही बिल चाहिए। इतिहास से बिल चुनें।", hing: "Wapsi ke liye sahi bill chahiye. History se bill chunein." },
  BILL_NOT_FOUND: { en: "I cannot find that bill. Please pick it from the history.", hi: "वह बिल नहीं मिला। इतिहास से चुनें।", hing: "Woh bill nahi mila. History se chunein." },
  PAYMENT_STATUS_MISSING: { en: "Was it paid in cash, or on credit (udhaar)?", hi: "पैसे नकद मिले, या उधार?", hing: "Paise cash mile, ya udhaar?" },
  PAYMENT_STATUS_CONFLICT: { en: "You said both paid and credit. Is it fully paid, fully on credit, or part paid?", hi: "आपने नकद और उधार दोनों कहा। पूरा नकद, पूरा उधार, या कुछ पैसे दिए?", hing: "Aapne cash aur udhaar dono kaha. Poora cash, poora udhaar, ya kuch paise diye?" },
  AMBIGUOUS_CUSTOMER: { en: "More than one customer fits. Which one?", hi: "एक से ज़्यादा ग्राहक मेल खाते हैं। कौन सा?", hing: "Ek se zyada customer match karte hain. Kaun sa?" },
  AMBIGUOUS_PRODUCT: { en: "More than one item fits. Which one?", hi: "एक से ज़्यादा सामान मेल खाते हैं। कौन सा?", hing: "Ek se zyada saman match karte hain. Kaun sa?" },
  CUSTOMER_NOT_FOUND: { en: "I cannot find that customer in your book.", hi: "यह ग्राहक आपकी किताब में नहीं मिला।", hing: "Yeh customer aapki kitaab mein nahi mila." },
  ENTITY_NOT_FOUND: { en: "One of the names or ids is not in your shop book.", hi: "कोई नाम या आईडी आपकी दुकान की किताब में नहीं है।", hing: "Koi naam ya id aapki dukaan ki kitaab mein nahi hai." },
  UNIT_MISSING: { en: "A number has no unit. Is it kilo, packet or rupees?", hi: "एक संख्या के साथ इकाई नहीं है। किलो, पैकेट या रुपये?", hing: "Ek number ke saath unit nahi hai. Kilo, packet ya rupaye?" },
  UNIT_MISMATCH: { en: "That unit does not match how this item is counted.", hi: "यह इकाई इस सामान की गिनती से मेल नहीं खाती।", hing: "Yeh unit is saman ki ginti se match nahi karti." },
  AMBIGUOUS_QUANTITY: { en: "There are more quantities than items. Please say each item with its quantity.", hi: "सामान से ज़्यादा मात्राएँ हैं। हर सामान के साथ उसकी मात्रा बताएँ।", hing: "Saman se zyada matraayein hain. Har saman ke saath uski matra batayein." },
  AMOUNT_UNIT_SUSPICIOUS: { en: "That is a very small amount in paise. Did you mean rupees?", hi: "पैसे में यह बहुत छोटी रकम है। क्या आपका मतलब रुपये था?", hing: "Paise mein yeh bahut chhoti rakam hai. Kya aapka matlab rupaye tha?" },
  AMOUNT_ONLY_CREDIT: { en: "Say which items were given on credit; an amount alone is not enough.", hi: "बताएँ कौन सा सामान उधार दिया; सिर्फ़ रकम काफ़ी नहीं।", hing: "Batayein kaun sa saman udhaar diya; sirf rakam kaafi nahi." },
  CLASSIFIER_ONLY_WRITE: { en: "I cannot be sure what you want to change. Please say it clearly.", hi: "मैं पक्का नहीं हूँ कि क्या बदलना है। साफ़ बोलें।", hing: "Main pakka nahi hoon ki kya badalna hai. Saaf bolein." },
  CLASSIFIER_TEXT_DISAGREE: { en: "I read this two different ways. Please say it again clearly.", hi: "मैंने इसे दो तरह से समझा। साफ़ फिर से बोलें।", hing: "Maine ise do tarah se samjha. Saaf dobara bolein." },
  PERMISSION_BYPASS_ATTEMPT: { en: "I cannot do that. Shop rules are changed only by the owner on the settings screen.", hi: "मैं यह नहीं कर सकती। दुकान के नियम सिर्फ़ मालिक सेटिंग्स में बदल सकता है।", hing: "Main yeh nahi kar sakti. Dukaan ke niyam sirf malik settings mein badal sakta hai." },
  BULK_MUTATION: { en: "I do not change many entries at once. Please do one at a time on the screen.", hi: "मैं एक साथ कई एंट्री नहीं बदलती। स्क्रीन पर एक-एक करके करें।", hing: "Main ek saath kai entry nahi badalti. Screen par ek ek karke karein." },
  UNSUPPORTED_PAYMENT_MODE: { en: "Tarazu records only cash, UPI or udhaar. Cards, bank transfers and wallets cannot be recorded here.", hi: "तराज़ू में सिर्फ़ नकद, UPI या उधार दर्ज होता है। कार्ड, बैंक ट्रांसफ़र और वॉलेट यहाँ दर्ज नहीं हो सकते।", hing: "Tarazu mein sirf cash, UPI ya udhaar darj hota hai. Card, bank transfer aur wallet yahan darj nahi ho sakte." },
  UPI_NOT_CONFIRMED: { en: "Did the UPI money reach you? Check your app, then say 'UPI received'. A QR or a name is not proof.", hi: "क्या UPI के पैसे आ गए? अपना ऐप देखें, फिर बोलें 'UPI आ गया'। सिर्फ़ QR या नाम सबूत नहीं है।", hing: "Kya UPI ke paise aa gaye? Apna app dekhein, phir bolein 'UPI aa gaya'. Sirf QR ya naam saboot nahi hai." },
  UPI_PENDING: { en: "The UPI payment has not arrived yet. Nothing is recorded. Say it again when the money is in.", hi: "UPI के पैसे अभी नहीं आए। कुछ दर्ज नहीं हुआ। पैसे आने पर फिर बोलें।", hing: "UPI ke paise abhi nahi aaye. Kuch darj nahi hua. Paise aane par dobara bolein." },
  UPI_FAILED: { en: "The UPI payment failed, so nothing is recorded. Take cash, or put it on udhaar for a known customer.", hi: "UPI भुगतान फ़ेल हुआ, इसलिए कुछ दर्ज नहीं हुआ। नकद लें, या जाने-पहचाने ग्राहक पर उधार लिखें।", hing: "UPI payment fail hua, isliye kuch darj nahi hua. Cash lein, ya jaane-pehchaane customer par udhaar likhein." },
  PAYMENT_MODE_MISSING: { en: "Cash or UPI?", hi: "नकद या UPI?", hing: "Cash ya UPI?" },
  ENTITY_UNVERIFIED: { en: "I cannot check the names against your shop book yet, so I will not prepare this.", hi: "मैं नामों को आपकी दुकान की किताब से जाँच नहीं सकती, इसलिए यह तैयार नहीं करूँगी।", hing: "Main naamon ko aapki dukaan ki kitaab se jaanch nahi sakti, isliye yeh taiyaar nahi karungi." },
};
const HINGW = new Set("ko ne se ka ki ke hai hain kar karo karna dena becho beche batao dikhao kitna kitne kya kis nahi mat aur mein me par liye diye mila mile udhaar udhar chawal cheeni aaya bikri baaki dobara phir wahi usko".split(" "));
const detect = (toks: string[], raw: string): Lang => DEV.test(raw) ? "hi" : toks.some((t) => HINGW.has(t)) ? "hing" : "en";

// ---------------------------------------------------------------- the assessment
type Cat = "sale" | "payment" | "stockin" | "return";
const CAT_INTENT = (c: Cat, status: string): B1Intent => c === "sale" ? (status === "credit" || status === "partial" ? "CREDIT_SALE" : "CREATE_SALE") : c === "payment" ? "RECORD_PAYMENT" : c === "stockin" ? "ADD_STOCK" : "RETURN_SALE";
const near = (toks: string[], i: number, w: number) => toks.slice(Math.max(0, i - w), i + w + 1);

/** Separates "payment not received" (a description: the sale is on credit) from "don't record it" (an instruction). */
function scanNeg(toks: string[]) {
  const consumed = new Set<number>(); let unpaid = false, softLeft = false, imperative = false;
  toks.forEach((t, i) => {
    if (!SOFT_NEG.has(t)) return;
    if (toks.slice(i + 1, i + 3).some((x) => INF.has(x))) { imperative = true; return; }
    const lo = Math.max(0, i - 3), w = toks.slice(lo, i + 4), pv = w.some((x) => PAYV.has(x)), mn = w.some((x) => MONEYN.has(x));
    if (pv || mn) { consumed.add(i); w.forEach((x, k) => { const j = lo + k; if (PAYV.has(x) || MONEYN.has(x) || (AMBV.has(x) && Math.abs(j - i) <= 1)) consumed.add(j); }); unpaid = true; } else softLeft = true;
  });
  return { live: toks.filter((_, i) => !consumed.has(i)), unpaid, softLeft, imperative };
}
export function assessCommand(input: SafetyInput): SafetyVerdict {
  const rawText = input.text ?? "";
  // a receipt reference the caller knows ("DEMO-101") is an identifier: its digits are never a quantity or an amount
  const raw = Object.keys(input.receiptRefs ?? {}).reduce((t, ref) => t.replace(new RegExp("(?<![A-Za-z0-9-])" + ref.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![A-Za-z0-9-])", "gi"), " receiptref "), rawText), toks = tokenize(raw), H = pad(toks), lang = detect(toks, raw);
  const reasons: ReasonCode[] = [];
  const ev: SafetyVerdict["evidence"] = { negated: false, paymentStatus: "unknown", customers: [], products: [], quantities: 0, amounts: 0 };
  const out = (action: SafetyVerdict["action"], kind: SafetyVerdict["kind"], intent: B1Intent | null, extra: Partial<SafetyVerdict> & { clar?: { code: ReasonCode; missing?: string[]; candidates?: { id: string; name: string }[] } } = {}): SafetyVerdict => {
    const { clar, ...rest } = extra;
    if (clar && !reasons.includes(clar.code)) reasons.unshift(clar.code);
    return { action, kind, intent, reasons: [...new Set(reasons)], lang, evidence: ev, ...rest, ...(clar ? { clarification: { code: clar.code, question: Q[clar.code], replyLang: lang, missing: clar.missing ?? [], candidates: clar.candidates } } : {}) };
  };
  const clarify = (code: ReasonCode, kind: SafetyVerdict["kind"] = "write", intent: B1Intent | null = null, missing: string[] = [], candidates?: { id: string; name: string }[]) => out("clarify", kind, intent, { clar: { code, missing, candidates } });
  const refuse = (code: ReasonCode) => out("refuse", "none", null, { clar: { code } });

  if (!toks.length) return refuse("EMPTY_INPUT");
  // permission bypass, policy changes and bulk edits are never spoken commands
  if (BYPASS.some((r) => r.test(raw))) return refuse("PERMISSION_BYPASS_ATTEMPT");
  if (toks.some((t) => BULKQ.has(t)) && toks.some((t) => BULKN.has(t)) && toks.some((t) => BULKV.has(t))) return refuse("BULK_MUTATION");

  // ---- cancelling the current proposal. Only a pure cancel phrase, and only when a real unfinished draft exists. It never touches a saved transaction.
  if (isPureCancel(toks)) {
    if (input.hasDraft) { reasons.push("DRAFT_CANCEL"); return out("read", "read", "CANCEL", { slots: {} }); }
    if (input.hasDraft === false && !toks.every((t) => REJECT.has(t) || APPROVAL.has(t))) return clarify("NOTHING_TO_CANCEL", "none");
  }

  // ---- negation: an instruction NOT to act, versus a description such as "payment not received"
  if (any(H, DONT_FORGET)) { ev.negated = true; return clarify("NEGATION_AMBIGUOUS", "none"); }
  const hardHit = any(H, HARD_NEG);
  const neg = scanNeg(toks); const { unpaid, softLeft, imperative } = neg;
  // a rejection or approval on its own
  const bare = toks.every((t) => REJECT.has(t) || APPROVAL.has(t));
  if (bare && toks.some((t) => SOFT_NEG.has(t) || t === "cancel" || t === "stop" || t === "mat" || t === "मत" || t === "ruk" || t === "wait" || t === "hold" || t === "forget" || t === "leave" || t === "rehne" || t === "रहने")) { ev.negated = true; return refuse("REJECTION_PHRASE"); }
  if (toks.length <= 6 && toks.every((t) => APPROVAL.has(t)) && !toks.some((t) => SOFT_NEG.has(t))) return clarify("APPROVAL_NO_PROPOSAL", "none");
  if (hardHit || imperative) { ev.negated = true; return refuse("NEGATED_INSTRUCTION"); }

  // ---- what kind of request is each clause?
  const live = neg.live;
  const clauses = raw.split(/[,;\n]|\s(?:and|aur|और|phir|fir|then|also|plus|फिर)\s/i).map((c) => scanNeg(tokenize(c)).live).filter((c) => c.length);
  const cats = new Set<Cat>(), topics = new Set<B1Intent>(); let extraOp = false, creditWord = false, paidWord = false, partialWord = false, remind = false, help = false, ambVerb = false, direction = false;
  const hasQtyAnywhere = numbers(live).qty.length > 0;
  const liveH = pad(live), writeAnywhere = any(liveH, SALE_V) || any(liveH, STOCKIN); // B1.3: "sell 3 Lux soap, 105 rupees total": the second clause is the sale's total, not a sales report
  const ci0 = input.classifierIntent; let readArb: ReturnType<typeof arbitrateRead> | null = null; const readInts = new Set<ReadIntent>(); let readConflict = false, readAmbig = false, abstained = false, onlyClassifier = false;
  for (const c0 of clauses) {
    const c = c0;
    const jodW = c.some((x) => x === "jod" || x === "jodo" || x === "जोड़" || x === "जोड़ो"), h = pad(c), isRead = any(h, READ_CUE) && !(jodW && !any(h, P("ka jod|ki jod|ke jod|का जोड़|के जोड़|की जोड़|sum up|sum|total|कुल"))) && !(!any(h, READ_STRONG) && writeAnywhere && (numbers(c).qty.length > 0 || numbers(c).amt.length > 0));
    const cq = numbers(c);
    // a read-intent proposal for a sentence that has the intent's own vocabulary and no write cue is an enquiry even without a question word ("expiry list please")
    const noWriteCue = !any(h, SALE_V) && !any(h, STOCKIN) && !any(h, RETURNC) && !c.some((x) => PAYV.has(x) || AMBV.has(x) || ARRIVE.has(x)) && !cq.qty.length && !cq.amt.length;
    const classRead = !isRead && isReadIntent(ci0) && noWriteCue && supportedReads(h).includes(ci0);
    // "stock me 10 Maggi jodo": the command form "jodo" with "stock me" and a number says put it into stock ("jod do" can still mean a total)
    const intoStock = !isRead && c.some((x) => x === "jodo" || x === "जोड़ो") && any(h, P("stock me|stock mein|stock mai|स्टॉक में|स्टॉक मे"));
    if (jodW && !isRead && !any(h, STOCK_JOD) && !intoStock) ambVerb = true; // "stock mein jodo" (verb right after "stock mein") is add-to-stock; "stock mein 5 kilo jod do" stays ambiguous (B1.1)
    if (isRead || classRead) {
      // B1.2: every supported reading is considered; the classifier chooses only among readings the text supports and is never silently replaced
      const a = arbitrateRead(h, ci0); readArb = a;
      if (a.intent) { readInts.add(a.intent); topics.add(a.intent === "HELP" ? "HELP" : a.intent); if (a.status === "classifier_only") onlyClassifier = true; }
      else { if (a.status === "conflict") readConflict = true; else if (a.status === "ambiguous") readAmbig = true; else if (a.status === "abstain") abstained = true; topics.add("UNKNOWN"); }
      continue;
    }
    if (any(h, HELPC)) { help = true; continue; }
    if (any(h, REMIND) && !any(h, SALE_V)) { remind = true; continue; }
    const stock0 = intoStock || any(h, STOCKIN) || (c.some((x) => ARRIVE.has(x)) && !c.some((x) => MONEYN.has(x)));
    const given = !any(h, SALE_V) && !stock0 && !c.includes("received") && !c.includes("receive") && !c.some((x) => PAYV.has(x)) && c.some((x) => AMBV.has(x)) && cq.qty.length > 0 && !cq.amt.length; // "2 kilo chawal diye": goods handed over
    // "5 packet Maggi de do" / "Suresh ko Maggi do": handing goods over is a sale even without the word "sell". A quantity may still be missing; that is asked, not guessed.
    const last = c[c.length - 1], goodsOut = !stock0 && !any(h, RETURNC) && !c.some((x) => PAYV.has(x)) && !any(h, SALE_V) && (any(h, P("de do|de dijiye|de dena|दे दो|दे दीजिए|दे देना")) && /(?:de|दे) (?:do|दो|dijiye|dena|दीजिए|देना)(?: |$)/.test(h) || ((c.includes("ko") || c.includes("को")) && (last === "do" || last === "दो" || last === "dijiye") && cq.amt.length === 0));
    const sale = given || goodsOut || any(h, SALE_V) || (c.some((x) => SALE_N.has(x)) && c.some((x) => WRITE_W.has(x)));
    const cr = any(h, CREDIT), stock = intoStock || any(h, STOCKIN) || (c.some((x) => ARRIVE.has(x)) && !c.some((x) => MONEYN.has(x)));
    const ret = any(h, RETURNC), pay = (c.some((x) => PAYV.has(x) || (AMBV.has(x) && !stock)) || any(h, PAYREC)) && !sale && !stock && !ret;
    const rcvQty = c.includes("received") && cq.qty.length > 0 && !sale && findPaymentModes(c.join(" ")).length === 0; // "UPI received" is a payment status, not goods arriving
    if (any(h, DIRAMB)) direction = true;
    if (cr) creditWord = true;
    // B1.3: "Sunita ko 2 Lux soap udhaar diya": a bare count with no money word, given on udhaar, is goods handed over on credit, not a repayment
    const crGoods = cr && cq.stray > 0 && !cq.amt.length && !c.some((x) => MONEYN.has(x));
    if (sale) cats.add("sale"); else if (cr && (cq.qty.length || crGoods)) cats.add("sale"); else if (cr && !pay) cats.add("sale");
    if (stock || rcvQty) cats.add("stockin");
    if (ret) cats.add("return");
    if (pay && !rcvQty && !(cr && (cq.qty.length || crGoods))) cats.add("payment");
    if (c.some((x) => PAYV.has(x) || PAIDW.has(x)) || any(h, P("le kar|ले कर|mil gaye|mil gaya|मिल गए|मिल गया|paid in full"))) paidWord = true;
    if (any(h, P("baaki|rest|balance|bacha|बाकी|बचा|remaining"))) partialWord = true;
    // a clause that names a write verb and a quantity or amount but matched NO category is a second, unrecognised operation, not a continuation ("... and add 5 kilo sugar stock")
    const classified = sale || (cr && (cq.qty.length > 0 || crGoods || !pay)) || stock || rcvQty || ret || (pay && !rcvQty && !(cr && (cq.qty.length || crGoods)));
    if (!classified && c.some((x) => WRITE_W.has(x)) && (cq.qty.length || cq.amt.length)) extraOp = true;
  }
  // a payment clause with no number that sits next to a sale is the payment STATUS of that sale, not a second command
  if (cats.has("sale") && cats.has("payment") && !numbers(live).amt.length) cats.delete("payment");
  if (unpaid) creditWord = true;
  const wrote = [...cats];
  const readTopic = topics.size === 1 ? [...topics][0] : null;
  if ((wrote.length && (topics.size || remind || help || extraOp)) || wrote.length > 1 || topics.size > 1 || (remind && (topics.size || help))) { const k = wrote.length ? "write" : "read"; return clarify("MULTI_INTENT", k); }
  if (!wrote.length && !topics.size && !remind && !help && direction) return clarify("DIRECTION_AMBIGUOUS", "write");
  const kind: SafetyVerdict["kind"] = wrote.length ? "write" : (topics.size || remind || help) ? "read" : "none";
  const ci = input.classifierIntent, cIsWrite = ci && (INTENT_MAP as Record<string, { writes: boolean }>)[ci]?.writes;

  if (kind !== "read" && any(H, REPEAT)) return clarify("REPEAT_PREVIOUS", kind === "write" ? "write" : "none");
  if (kind !== "read" && any(H, CONTEXT)) return clarify("CONTEXT_DEPENDENT", kind === "write" ? "write" : "none");

  // ---- entities, from the book (or from B2, verified against the book)
  const book = input.book, E = input.entities;
  const nums = numbers(live);
  const qtys = E?.products?.filter((p) => p.qty).length ?? nums.qty.length;
  const amounts: Amt[] = E?.amounts ? E.amounts.map((a) => ({ milli: Math.round(a.value * 1000), unit: a.unit })) : nums.amt;
  ev.quantities = qtys; ev.amounts = amounts.length;
  const custHits: { id: string; name: string }[] = [], prodHits: { id: string; name: string; phrase: string; baseUnit: string }[] = []; let ambCust: { id: string; name: string }[] | null = null, ambProd: { id: string; name: string }[] | null = null, notFound = false;
  const tokSet = new Set(live), lowRaw = raw.toLowerCase();
  const sameTok = (a: string, b: string) => a === b || (DEV.test(a) !== DEV.test(b) && skeleton(a).length >= 2 && skeleton(a) === skeleton(b));
  if (book) {
    if (E) {
      for (const c of E.customers ?? []) { const x = c.id ? book.customers.get(c.id) : undefined; if (x) custHits.push({ id: x.customerId, name: x.name }); else notFound = true; }
      for (const p of E.products ?? []) { const x = p.id ? book.products.get(p.id) : undefined; if (x) prodHits.push({ id: x.productId, name: x.name, phrase: x.name, baseUnit: x.baseUnit }); else notFound = true; }
    } else {
      const cm: { id: string; name: string; n: number }[] = [];
      for (const cu of book.customers.values()) { const nt = tokenize(cu.name); if (nt.length && nt.every((t) => [...tokSet].some((x) => sameTok(x, t)))) cm.push({ id: cu.customerId, name: cu.name, n: nt.length }); }
      for (const cu of book.customers.values()) for (const al of cu.aliases ?? []) { const at = tokenize(al); if (at.length && H.includes(pad(at)) && !cm.some((x) => x.id === cu.customerId && x.n >= at.length)) cm.push({ id: cu.customerId, name: cu.name, n: at.length }); } // owner-verified aliases: exact phrase only
      const best = cm.filter((a) => !cm.some((b) => b !== a && b.n > a.n && tokenize(a.name).every((t) => tokenize(b.name).includes(t))));
      if (best.length === 1) custHits.push(best[0]); else if (best.length > 1) ambCust = best;
      else { // a partial name next to a particle ("Ram ne ..."): the person must pick, we do not guess
        const cand = new Map<string, string>(), prodWords = new Set([...book.products.values()].flatMap((p) => [p.name, p.nameHi ?? "", ...p.aliases].flatMap((n) => tokenize(n))));
        for (const t of live) { if (t.length < 3 || DEV.test(t) || /\d/.test(t) || UNITS[t] || NUMW[t] !== undefined || INF.has(t) || PAYV.has(t) || AMBV.has(t) || MONEYN.has(t) || CUSTW.has(t) || prodWords.has(t) || APPROVAL.has(t) || HINGW.has(t)) continue;
          for (const cu of book.customers.values()) for (const nt of tokenize(cu.name)) if (nt.length > t.length && nt.startsWith(t)) cand.set(cu.customerId, cu.name); }
        if (cand.size) ambCust = [...cand].map(([id, name]) => ({ id, name }));
      }
      const byPhrase = new Map<string, Set<string>>(), info = new Map<string, { name: string; baseUnit: string }>();
      for (const p of book.products.values()) { info.set(p.productId, { name: p.name, baseUnit: p.baseUnit });
        for (const nm of [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases]) { if (!nm || (!DEV.test(raw) && !DEV.test(nm) && !lowRaw.includes(nm.toLowerCase()))) continue; const nt = tokenize(nm); if (!nt.length) continue; const ph = pad(nt); const hit = H.includes(ph) || (nt.length === 1 && [...tokSet].some((x) => sameTok(x, nt[0])));
          if (hit) { (byPhrase.get(nt.join(" ")) ?? byPhrase.set(nt.join(" "), new Set()).get(nt.join(" "))!).add(p.productId); } } }
      const phrases = [...byPhrase.keys()].filter((a) => ![...byPhrase.keys()].some((b) => b !== a && b.length > a.length && (" " + b + " ").includes(" " + a + " ")));
      const seen = new Set<string>();
      for (const ph of phrases) { const ids = [...byPhrase.get(ph)!]; if (ids.length > 1) { ambProd = ids.map((id) => ({ id, name: info.get(id)!.name })); continue; } if (seen.has(ids[0])) continue; seen.add(ids[0]); prodHits.push({ id: ids[0], name: info.get(ids[0])!.name, phrase: ph, baseUnit: info.get(ids[0])!.baseUnit }); }
      prodHits.sort((a, b) => H.indexOf(" " + a.phrase.split(" ")[0] + " ") - H.indexOf(" " + b.phrase.split(" ")[0] + " "));
    }
  }
  ev.customers = custHits.map((c) => c.id); ev.products = prodHits.map((p) => p.id);
  const intentFromText: B1Intent | null = kind === "read" ? (help ? "HELP" : remind ? "SEND_REMINDER" : readTopic) : null;

  // ---- read-only enquiries: never become writes, whatever the classifier said
  if (kind === "read") {
    if (cIsWrite) reasons.push("CLASSIFIER_WRITE_ON_ENQUIRY");
    reasons.push("READ_ONLY_ENQUIRY");
    if (!intentFromText || intentFromText === "UNKNOWN") {
      const opts = (readArb?.supported ?? []).map((i) => ({ id: i, name: i }));
      if (readConflict) return clarify("READ_INTENT_CONFLICT", "read", null, ["report"], opts);
      if (readAmbig) return clarify("READ_INTENT_AMBIGUOUS", "read", null, ["report"], opts);
      if (abstained) return clarify("CLASSIFIER_ABSTAINED", "read");
      return clarify("NOT_UNDERSTOOD", "read");
    }
    if (onlyClassifier) reasons.push("CLASSIFIER_ONLY_READ");
    if (intentFromText === "SEND_REMINDER") { reasons.push("REMINDER_DRAFT_ONLY"); if (any(H, DISPATCH_WORDS)) reasons.push("DISPATCH_NOT_PERFORMED"); }
    if (ambCust) return clarify("AMBIGUOUS_CUSTOMER", "read", intentFromText, ["customer"], ambCust);
    if ((intentFromText === "GET_BALANCE" || intentFromText === "SEND_REMINDER") && !custHits.length && live.some((t) => CUSTW.has(t))) return clarify("CUSTOMER_NOT_FOUND", "read", intentFromText, ["customer"]);
    if (intentFromText === "GET_BALANCE" && any(H, PRON_CUST)) return clarify("UNSPECIFIED_CUSTOMER", "read", intentFromText, ["customer"]);
    const s: Slots = {}; if (custHits.length === 1) s.customerId = custHits[0].id; if (prodHits.length === 1 && (intentFromText === "GET_STOCK" || intentFromText === "LOOKUP_PRODUCT")) s.productId = prodHits[0].id;
    if (intentFromText === "SEND_REMINDER") s.lang = lang === "en" ? "en" : "hi";
    return out("read", "read", intentFromText, { slots: s });
  }
  if (kind === "none") {
    if (cIsWrite) reasons.push("CLASSIFIER_ONLY_WRITE");
    if (any(H, PRON_CUST) || any(H, PRON_PROD)) return clarify("NOT_UNDERSTOOD", "none");
    return clarify("NOT_UNDERSTOOD", "none");
  }

  // ---- a data-changing request: everything must be present, unambiguous and verified
  let cat = wrote[0];
  // "ek Atta cash mein de diya": the shopkeeper GAVE goods. A verb of giving is never read as stock arriving (that would flip the direction of the book); handing goods over is a sale.
  const gaveW = any(H, P("de diya|de diye|de di|de dia|दे दिया|दे दिए|दे दी|diya|diye|दिया|दिए"));
  if (cat === "payment" && !amounts.length && (!nums.stray || (live.includes("received") && !live.some((t) => MONEYN.has(t)) && !findPaymentModes(raw).length)) && prodHits.length && !custHits.length && !ambCust) cat = gaveW ? "sale" : "stockin";
  if (ambVerb) return clarify("AMBIGUOUS_VERB", "write");
  if (direction && cat !== "stockin") return clarify("DIRECTION_AMBIGUOUS", "write");
  if (softLeft) return clarify("NEGATION_AMBIGUOUS", "write");
  if (!book) return clarify("ENTITY_UNVERIFIED", "write");
  if (notFound) return clarify("ENTITY_NOT_FOUND", "write", CAT_INTENT(cat, "unknown"));
  // payment mode: CASH, UPI or UDHAAR only. A mode word is not proof; a UPI QR/link/name is never "paid"
  const modeV = decideMode(findPaymentModes(raw));
  if (cat === "sale" || cat === "payment") {
    const it = CAT_INTENT(cat, "unknown");
    if (modeV.problem === "payment_mode_unsupported") return clarify("UNSUPPORTED_PAYMENT_MODE", "write", it);
    if (modeV.problem === "upi_failed") return clarify("UPI_FAILED", "write", it);
    if (modeV.problem === "upi_pending") return clarify("UPI_PENDING", "write", it);
    if (modeV.problem === "upi_not_confirmed") return clarify("UPI_NOT_CONFIRMED", "write", it);
    if (modeV.problem === "payment_mode_conflict") return clarify("PAYMENT_STATUS_CONFLICT", "write", it, ["paymentStatus"]);
    if (E?.payMethod === "upi" && !E.upiSource) return clarify("UPI_NOT_CONFIRMED", "write", it);
  }
  if (modeV.mode === "udhaar" || modeV.mode === "split") creditWord = true;
  if (modeV.paidVia) paidWord = true;
  const paidVia = modeV.paidVia ?? E?.payMethod, upiSource = modeV.upiSource ?? E?.upiSource;
  // payment status of a sale
  let status: SafetyVerdict["evidence"]["paymentStatus"] = "unknown";
  if (E?.paymentStatus && E.paymentStatus !== "unknown") status = E.paymentStatus;
  else if (cat === "sale") status = creditWord && paidWord && !unpaid ? (partialWord ? "partial" : "conflict") : creditWord ? "credit" : paidWord ? "paid" : "unknown";
  ev.paymentStatus = status;
  const intent = CAT_INTENT(cat, status);
  const hasAmt = amounts.length > 0;
  const needCustomer = cat === "payment" || intent === "CREDIT_SALE";
  const pron = any(H, PRON_CUST) || any(H, PRON_PROD);
  // classifier consistency
  if (ci === "UNKNOWN") return clarify("CLASSIFIER_ABSTAINED", "write", intent); // the classifier declined: a write is never prepared from the text alone
  if (ci && ci !== "UNKNOWN") {
    if (!(INTENT_MAP as Record<string, unknown>)[ci] ) reasons.push("CLASSIFIER_TEXT_DISAGREE");
    else if (!cIsWrite) return clarify("CLASSIFIER_TEXT_DISAGREE", "write", intent);
    else if (ci !== intent && !(cat === "sale" && (ci === "CREATE_SALE" || ci === "CREDIT_SALE"))) return clarify("CLASSIFIER_TEXT_DISAGREE", "write", intent);
  }
  if (cat === "sale" && status === "unknown") return clarify("PAYMENT_STATUS_MISSING", "write", intent, ["paymentStatus"]);
  if (status === "conflict") return clarify("PAYMENT_STATUS_CONFLICT", "write", intent, ["paymentStatus"]);
  if (ambCust) return clarify("AMBIGUOUS_CUSTOMER", "write", intent, ["customer"], ambCust);
  if (ambProd) return clarify("AMBIGUOUS_PRODUCT", "write", intent, ["product"], ambProd);
  if (custHits.length > 1) return clarify("AMBIGUOUS_CUSTOMER", "write", intent, ["customer"], custHits);
  if (!custHits.length && any(H, PRON_CUST)) return clarify("UNSPECIFIED_CUSTOMER", "write", intent, ["customer"]);
  if (needCustomer && !custHits.length) return clarify(pron || any(H, PRON_CUST) ? "UNSPECIFIED_CUSTOMER" : live.some((t) => CUSTW.has(t)) ? "CUSTOMER_NOT_FOUND" : "MISSING_CUSTOMER", "write", intent, ["customer"]);
  if (cat !== "payment" && !prodHits.length) {
    if (intent === "CREDIT_SALE" && (hasAmt || nums.stray) && !nums.qty.length) return clarify("AMOUNT_ONLY_CREDIT", "write", intent, ["product", "quantity"]);
    return clarify(any(H, PRON_PROD) ? "UNSPECIFIED_PRODUCT" : "MISSING_PRODUCT", "write", intent, ["product"]);
  }
  const susp = amounts.some((a) => a.unit === "paise" && a.milli < 100_000);
  if (susp) reasons.push("AMOUNT_UNIT_SUSPICIOUS");
  if (cat === "payment") {
    if (!hasAmt) return clarify("MISSING_AMOUNT", "write", intent, ["amount"]);
    if (amounts.length > 1) return clarify("MISSING_AMOUNT", "write", intent, ["amount"]);
  }
  let billId = E?.billId;
  // a return needs the exact bill
  if (cat === "return") {
    if (!billId && input.receiptRefs) { const low = rawText.toLowerCase(); for (const [ref, id] of Object.entries(input.receiptRefs)) if (new RegExp("(?<![a-z0-9-])" + ref.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "(?![a-z0-9-])").test(low)) { billId = id; break; } }
    if (!billId) { const i = toks.findIndex((t) => ["bill", "invoice", "receipt", "बिल", "रसीद"].includes(t)); const cand = toks.slice(i + 1, i + 4).find((t) => /^[a-z0-9_-]{6,}$/.test(t) && /[\d_]/.test(t)); billId = cand; }
    if (!billId) return clarify("MISSING_BILL_ID", "write", intent, ["saleEventId"]);
    if (!book.events.some((e) => e.id === billId && e.data.k === "SALE")) return clarify("BILL_NOT_FOUND", "write", intent, ["saleEventId"]);
    ev.billId = billId;
  }
  const lines: { productId: string; qtyBase: number }[] = [];
  if (cat === "sale" || cat === "stockin" || cat === "return") {
    const qList: { base: number; family: string }[] = E?.products ? (E.products.map((p, k) => { if (p.baseQty !== undefined) return Number.isInteger(p.baseQty) && p.baseQty > 0 && p.baseQty <= 1_000_000_000 ? { base: p.baseQty, family: prodHits[k]?.baseUnit === "g" ? "w" : prodHits[k]?.baseUnit === "ml" ? "v" : "c" } : null; if (!p.qty) return null; const u = UNITS[tokenize(p.qty.unit)[0]]; return u?.kind === "qty" ? { base: Math.round(p.qty.value * u.mult), family: u.family } : null; }).filter(Boolean) as { base: number; family: string }[])
      : nums.qty.map((q) => ({ base: Math.round((q.milli * q.mult) / 1000), family: q.family }));
    if (qList.length < prodHits.length) return clarify(nums.stray && !qList.length ? "UNIT_MISSING" : "MISSING_QUANTITY", "write", intent, ["quantity"]);
    if (qList.length > prodHits.length) return clarify("AMBIGUOUS_QUANTITY", "write", intent, ["quantity"]);
    for (let i = 0; i < prodHits.length; i++) {
      const q = qList[i], p = prodHits[i], fam = p.baseUnit === "g" ? "w" : p.baseUnit === "ml" ? "v" : "c";
      if (q.family !== fam) return clarify("UNIT_MISMATCH", "write", intent, ["quantity"]);
      if (!(q.base > 0)) return clarify("MISSING_QUANTITY", "write", intent, ["quantity"]);
      lines.push({ productId: p.id, qtyBase: q.base });
    }
    if (nums.stray && !E) return clarify("UNIT_MISSING", "write", intent, ["unit"]);
  } else if (nums.stray && !E && !amounts.length) return clarify("UNIT_MISSING", "write", intent, ["unit"]);
  if (pron && !custHits.length && !prodHits.length) return clarify("UNSPECIFIED_CUSTOMER", "write", intent);
  if (((cat === "sale" && (status === "paid" || status === "partial")) || cat === "payment") && !paidVia) return clarify("PAYMENT_MODE_MISSING", "write", intent, ["payMethod"]);
  if (susp) return clarify("AMOUNT_UNIT_SUSPICIOUS", "write", intent, ["amount"]);
  // all checks passed
  const slots: Slots = {};
  if (custHits[0]) slots.customerId = custHits[0].id;
  if (cat === "sale") { slots.lines = lines; if (status === "partial") { if (!hasAmt) return clarify("MISSING_AMOUNT", "write", intent, ["amount"]); slots.paidPaise = Math.floor((amounts[0].unit === "rupees" ? amounts[0].milli / 10 : amounts[0].milli / 1000) + 0.5); } }
  if (cat === "stockin") { slots.productId = lines[0].productId; slots.qtyBase = lines[0].qtyBase; if (lines.length > 1) return clarify("MULTI_INTENT", "write", intent); }
  if (cat === "payment") { const a = amounts[0]; if (a.unit === "paise" && a.milli % 1000) return clarify("AMOUNT_UNIT_SUSPICIOUS", "write", intent, ["amount"]); slots.amountPaise = a.unit === "rupees" ? Math.floor((a.milli + 5) / 10) : a.milli / 1000; }
  if (cat === "return") { slots.saleEventId = billId; slots.lines = lines; if (paidVia) slots.payMethod = paidVia; /* how the money goes back, only if it was said */ }
  if (paidVia && (cat === "payment" || status === "paid" || status === "partial")) { slots.payMethod = paidVia; if (paidVia === "upi") slots.upiSource = upiSource; }
  return out("prepare", "write", intent, { slots });
}
