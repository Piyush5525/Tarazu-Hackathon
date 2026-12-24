// Understanding QUESTIONS about the shop: which report, which days, which item or customer. It only ever returns a read; a sentence that
// could change the book gives null and goes to the safety layer and the binder as before.
// Rule of the file: an answer about the wrong day, item or person is worse than a question, so whatever was named must be used or reported as not found.
import type { Projection } from "@/core/ledger/project";
import type { B1Intent, Slots } from "@/core/shop/tara-intents";
import { any, P, pad, tokenize } from "../tok";
import { findEntities } from "./entities";
import { analyseNumeric } from "./numbers";

export type ReadAsk = {
  /** what the person asked to hear about, so the answer can put it first */
  focus?: "cash" | "upi" | "money" | "sales" | "credit"; expired?: boolean; worst?: boolean; productId?: string; summary?: boolean; greeting?: boolean; days?: DayName;
  /** a name that is in the question but not in this shop's book */
  unknown?: { what: "item" | "customer"; name: string };
};
export type DayName = "today" | "yesterday" | "before_yesterday" | "this_week" | "last_week" | "this_month" | "last_month" | "last_7";
export type ReadReading = { intent: B1Intent; slots: Slots; ask: ReadAsk };

const W = (s: string) => new Set(s.split(" ").flatMap((x) => tokenize(x)));
const ASK = P("kitna|kitni|kitne|kya|kaun|kaunsa|kaunsi|kaunse|konsa|kis|kiska|kiski|kisko|kisne|kisse|kin|kaisa|kaisi|kaise|batao|bata|bataiye|bolo|dikhao|dikha|dekhna|how|what|which|who|whose|show|tell|list|any|give me|कितना|कितनी|कितने|क्या|कौन|किस|किसका|किसकी|किसने|किन|कैसा|कैसी|बताओ|बता|बताइए|दिखाओ|दिखा|কত|কতটা|কতগুলো|কী|কি|কোন|কে|কার|কেমন|বলো|বলুন|দেখাও|দেখান");
/** words that ask Tara to DO something. With one of these and no question word, the sentence is never read as a question. */
const DO_IT = P("becho|bech do|bech de|bechna|jodo|jod do|jod|dalo|daalo|daal do|dal do|likho|likh do|likh|likhna|do|de do|dena|dedo|kar do|karo|kardo|add|sell|record|put|enter|make|give|save|hatao|hata do|mita|mitao|maaf|delete|badhao|bheje|diye|diya|di|paid|pay|jama|aaya|aayi|aaye|le gaya|received|बेचो|बेच दो|जोड़ो|जोड़|डालो|लिखो|लिख दो|दो|दे दो|देना|कर दो|करो|हटाओ|मिटाओ|माफ|दिए|दिया|दी|जमा|आया|आई|आए|বিক্রি করো|যোগ করো|দাও|লেখো|দিয়েছে|জমা");
const FUTURE = P("hogi|hoga|honge|karunga|karenge|will|tomorrow|होगी|होगा|aane wale kal|হবে");

const SALES = P("sale|sales|bikri|becha|bechi|beche|bika|biki|bike|sell|sold|turnover|revenue|dhandha|dhanda|business|बिक्री|बेचा|बेची|बेचे|बिका|बिकी|बिके|सेल|বিক্রি|বিক্রয়|বেচা");
const MONEY = P("paisa|paise|paisey|cash|nakad|nagad|upi|online|gpay|google pay|phonepe|phone pe|paytm|money|galla|galle|collection|rakam|rupaye|पैसा|पैसे|नकद|नगद|कैश|यूपीआई|ऑनलाइन|गल्ला|गल्ले|টাকা|নগদ|ক্যাশ");
const CAME = P("aaya|aaye|aayi|aya|aye|mila|mile|mili|received|receive|collected|collect|jama|hua|hui|आया|आए|आई|मिला|मिले|मिली|जमा|এসেছে|পেয়েছি|পেলাম|পাওয়া");
const UPI = P("upi|online|gpay|google pay|phonepe|phone pe|paytm|यूपीआई|ऑनलाइन"), CASH = P("cash|nakad|nagad|galla|galle|नकद|नगद|कैश|गल्ला|गल्ले|নগদ|ক্যাশ");
const PROFIT = P("profit|munafa|munaafa|nafa|kamai|kamaya|kamaai|fayda|faayda|margin|earning|earnings|मुनाफा|मुनाफ़ा|नफा|कमाई|कमाया|फायदा|লাভ|মুনাফা");
const BALANCE = P("baaki|baki|bakaya|udhaar|udhar|due|dues|owe|owes|outstanding|balance|khata|khaata|hisaab|hisab|lena hai|dega|degi|denge|dena hai|nahi diya|nahi diye|बाकी|बकाया|उधार|खाता|हिसाब|लेना है|देना है|নেওয়া|বাকি|বকেয়া|ধার|হিসাব|পাওনা");
const EXPIRY = P("expire|expires|expired|expiring|expiry|expair|kharab|date nikal|date nikalne|date nikli|best before|एक्सपायर|एक्सपायरी|खराब|ख़राब|डेट निकल|तारीख निकल|मियाद|মেয়াদ|এক্সপায়ার|নষ্ট");
const PAST = P("expired|ho gaya|ho gayi|ho gaye|ho chuka|ho chuke|nikal gayi|nikal gaya|nikal gaye|nikal chuki|already|हो गया|हो गए|हो गई|हो चुका|निकल गई|निकल गया|পেরিয়ে গেছে|শেষ হয়ে গেছে|হয়ে গেছে");
const REORDER = P("reorder|re order|order|mangwana|mangwani|mangwaye|mangwau|mangana|mangani|mangao|manga|mangau|what to buy|need to buy|should i buy|kharidna|restock|मंगाना|मँगाना|मंगवाना|मँगवाना|मंगानी|ऑर्डर|खरीदना|অর্ডার|আনতে হবে|কিনতে হবে");
const RUN_OUT = P("low|kam|khatam|khatm|khtm|run out|running out|running low|running short|short|about to finish|कम|खत्म|ख़त्म|কম|শেষ হয়ে|ফুরিয়ে");
const STOCK = P("stock|maal|mal|inventory|bacha|bachi|bache|bacha hai|pada|pade|padi|left|remaining|saman|samaan|item|items|cheez|cheezen|products|स्टॉक|माल|बचा|बची|बचे|पड़ा|पड़े|सामान|স্টক|মাল|জিনিস|আছে|বেঁচে");
const STOCK_ONLY = P("stock|bacha|bachi|bache|left|remaining|in stock|pada|pade|padi|स्टॉक|बचा|बची|बचे|স্টক");
const SELLING = P("bika|biki|bike|bikta|bikti|bikte|bik|bikne|selling|sells|sell|sold|seller|sellers|chalta|chalti|बिका|बिकता|बिकती|बिकते|बिक|बिकने|বিক্রি|চলে");
const BEST = P("sabse zyada|sabse jyada|sabse jada|sabse accha|sabse achha|zyada|jyada|best|top|most|fast|सबसे ज्यादा|सबसे ज़्यादा|सबसे अच्छा|ज्यादा|সবচেয়ে বেশি"), WORST = P("sabse kam|kam|least|worst|slow|not selling|nahi bik|nahi bikta|nahi bikti|nahi bikte|nahi bika|nahin bik|सबसे कम|कम|नहीं बिक|नहीं बिकता|नहीं बिका|সবচেয়ে কম");
const PRICE = P("price|rate|bhav|bhaav|daam|dam|kimat|keemat|mrp|kitne ka|kitne ki|kitne me|kitne mein|भाव|दाम|कीमत|रेट|कितने का|कितने की|দাম");
const SUMMARY = P("report|summary|kaisi chal|kaisa chal|kaisi rahi|kaisa raha|kaisi hai dukaan|shop doing|business doing|din ka hisaab|din ka hisab|aaj ka hisaab|aaj ka hisab|aaj ki hisaab|how is my shop|how is the shop|how is business|रिपोर्ट|कैसी चल|कैसा चल|कैसी रही|आज का हिसाब|दिन का हिसाब|রিপোর্ট|কেমন চলছে|আজকের হিসাব");
const HELP = P("help|madad|kya kar sakti|kya kar sakte|kya kya kar|kya kar sakta|what can you do|kaise use|मदद|क्या कर सकती|क्या कर सकते|সাহায্য|কী করতে পারো|কি করতে পারো");
const OTHER = P("sync|syncing|backup|reminder|remind|yaad dila|yaad dilao|sms|whatsapp|barcode|return|wapas|refund|सिंक|रिमाइंडर|वापस|সিঙ্ক");
const GREET = W("tara taara hello hi hey namaste namaskar namaskaar suno sunno hello ji are arre ok तारा नमस्ते नमस्कार सुनो हेलो हाय जी তারা নমস্কার হ্যালো শোনো");
const NAMEY = W("ka ki ke ne ko se par pe का की के ने को से पर");

/** words with no name in them: what is left after these is something the person named */
const FILL = W(`aaj kal parso abhi ab tak today yesterday now this last week month day days hafta hafte mahina mahine saptah din dino is us pichle pichhle pichla beete gaye bhar total kul poora pura poori sab sabhi sabka sabki saare sara all every overall
 ka ki ke ko se me mein mai par pe ne hai hain h tha thi the ho hua hui hue raha rahi rahe hone wala wali wale hoon hu and aur or ya to bhi hi na ji bhai please pls zara jara mujhe mujhko mera meri mere hamara hamari apna apni apne dukaan dukan shop store market customer customers grahak log logon logo naam
 of the a an in on is are am was were do does did have has had i my me we our you there for to from at it that be been so far get got soon much many some more about hue kar karna chahiye padega padegi padh pad ek kuch koi sahi paas pas liya li liye diya diye diyi di lena dena de dega degi gaya gayi gaye baat tum aap sakti sakte sakta kaam cheezon cheezein cheez cheezen
 kaun sa si wahi nahi nahin not no abhi most least best worst top zyada jyada jada accha achha sabse kam low short run running out finish khatam khatm hoga hogi hain kitna kitni kitne kya kaunsa kaunsi kaunse konsa kis kiska kiski kisko kisne kisse kin kaisa kaisi kaise batao bata bataiye bolo dikhao dikha show tell list any give how what which who whose suggest kholo dekho dekhna check dabba packet packets pkt packed kilo kg gram litre piece pieces bottle
 आज कल परसों अभी अब तक इस उस पिछले पिछली हफ्ते हफ़्ते सप्ताह महीने महीना दिन भर कुल पूरा सब सबका सारे सारा का की के को से में मे पर ने है हैं था थी थे हो हुआ हुई हुए रहा रही रहे होने वाला वाली वाले और या भी ही ना जी मुझे मेरा मेरी मेरे हमारी दुकान ग्राहक सा सी से कौन क्या कितना कितनी कितने किस किसका किसकी किसने किन कैसा कैसी बताओ बता दिखाओ ज्यादा ज़्यादा सबसे कम खत्म ख़त्म लेना देना दिया दिए चाहिए नहीं पैकेट किलो
 আজ আজকে আজকের কাল কালকে কালকের গতকাল গতকালের এই গত সপ্তাহ সপ্তাহে সপ্তাহের মাস মাসে মাসের মোট সব সবার এর র কে কার কত কতটা কতগুলো কী কি কোন কোনটা কেমন আছে হয়েছে হলো ছিল আমার আমাদের দোকান দোকানের দোকানে বলো বলুন দেখাও দেখান সবচেয়ে বেশি কম এবং আর ও না টা টি`);
const TOPIC = new Set([SALES, MONEY, CAME, PROFIT, BALANCE, EXPIRY, PAST, REORDER, RUN_OUT, STOCK, SELLING, BEST, WORST, PRICE, SUMMARY].flat().flatMap((p) => p.trim().split(" ")));
/** how a word sounds, for "chini" = "cheeni", "maggie" = "maggi". Only equal sounds count; near ones are never taken. */
const sound = (w: string) => w.replace(/ph/g, "f").replace(/h/g, "").replace(/ee|ea|ie|y/g, "i").replace(/oo|ou/g, "u").replace(/aa/g, "a").replace(/w/g, "v").replace(/z/g, "s").replace(/ck|q/g, "k").replace(/(.)\1+/g, "$1");

const iso = (t: number) => new Date(t).toISOString().slice(0, 10), DAY = 86_400_000;
/** The days a question is about. undefined = no day was named; null = a day in the future or one that cannot be answered. Weeks start on Monday. */
export function daysOf(H: string, today: string): { from: string; to: string; name: DayName } | null | undefined {
  const t = Date.parse(today + "T00:00:00Z"), dow = (new Date(t).getUTCDay() + 6) % 7, monday = t - dow * DAY, first = Date.parse(today.slice(0, 8) + "01T00:00:00Z");
  const r = (name: DayName, a: number, b: number) => ({ from: iso(a), to: iso(b), name });
  if (any(H, FUTURE)) return null;
  if (any(H, P("last 7 days|past 7 days|pichle 7 din|pichhle 7 din|pichle saat din|पिछले 7 दिन|गत 7 दिन"))) return r("last_7", t - 6 * DAY, t);
  if (any(H, P("pichle hafte|pichhle hafte|pichle hafta|last week|gaye hafte|पिछले हफ्ते|पिछले हफ़्ते|पिछले सप्ताह|গত সপ্তাহে|গত সপ্তাহের|গত সপ্তাহ"))) return r("last_week", monday - 7 * DAY, monday - DAY);
  if (any(H, P("pichle mahine|pichhle mahine|last month|पिछले महीने|গত মাসে|গত মাসের|গত মাস"))) { const end = first - DAY; return r("last_month", Date.parse(iso(end).slice(0, 8) + "01T00:00:00Z"), end); }
  if (any(H, P("hafte|hafta|week|saptah|हफ्ते|हफ़्ते|सप्ताह|সপ্তাহে|সপ্তাহের|সপ্তাহ"))) return r("this_week", monday, t);
  if (any(H, P("mahine|mahina|month|महीने|महीना|মাসে|মাসের|মাস"))) return r("this_month", first, t);
  if (any(H, P("parso|parson|day before yesterday|परसों|পরশু"))) return r("before_yesterday", t - 2 * DAY, t - 2 * DAY);
  if (any(H, P("kal|yesterday|कल|কাল|কালকে|কালকের|গতকাল|গতকালের"))) return r("yesterday", t - DAY, t - DAY);
  if (any(H, P("aaj|today|aajka|आज|আজ|আজকে|আজকের"))) return r("today", t, t);
  return undefined;
}

/** "Tara, aaj ki sale": the name at the start is a call, not a customer (unless a particle follows: "Tara ne 50 diye"). */
export function dropCall(text: string): string {
  const m = /^\s*(?:(?:hey|hello|hi|ok|are|arre|suno|हे|सुनो|अरे|ওহে|এই)[\s,]+)?(tara|taara|तारा|তারা)(?![\p{L}\p{M}])[\s,.!:-]*/iu.exec(text);
  if (!m) return text; const rest = text.slice(m[0].length), next = tokenize(rest)[0];
  return !rest.trim() || (next && NAMEY.has(next)) ? text : rest;
}

type Book = Projection;
/** Names in the sentence. An ordinary word that only sounds like a name ("महीने" and the customer Meena) is not a mention of that person. */
function mentions(text: string, book: Book) {
  const f = findEntities(text, book, {}), real = <T extends { resolution: string; span: { text: string } }>(xs: T[]) => xs.filter((m) => m.resolution === "exact" || !tokenize(m.span.text).every((t) => FILL.has(t) || TOPIC.has(t)));
  return { products: real(f.products), customers: real(f.customers) };
}
const bySound = (book: Book, words: string[]): string | null => {
  const want = new Set(words.filter((w) => /^[a-z]{4,}$/.test(w)).map(sound)); if (!want.size) return null; const hit = new Set<string>();
  for (const p of book.products.values()) for (const n of [p.name, ...p.aliases]) { const nt = tokenize(n); if (nt.length === 1 && want.has(sound(nt[0]))) { hit.add(p.productId); break; } }
  return hit.size === 1 ? [...hit][0] : null;
};

/** Bengali joins its endings to the name: "রমেশের" is "of Ramesh". Only for questions, and only when exactly one known customer is meant. */
function bengaliName(book: Book, words: string[]): string | null {
  if (!words.every((w) => /[\u0980-\u09ff]/.test(w))) return null; const last = words[words.length - 1], hit = new Set<string>();
  for (const end of ["\u09c7র", "\u09dfের", "র", "কে"]) if (last.length > end.length + 1 && last.endsWith(end)) for (const c of findEntities([...words.slice(0, -1), last.slice(0, -end.length)].join(" "), book, {}).customers) if (c.resolution === "exact" && c.chosen) hit.add(c.chosen.customerId);
  return hit.size === 1 ? [...hit][0] : null;
}

/** `wrote`: the safety layer found a data-changing request in the sentence. Then only a clear question is taken as one. */
export function readQuestion(text: string, book: Book, today: string, wrote: boolean): ReadReading | null {
  const toks = tokenize(text), H = pad(toks); if (!toks.length || toks.length > 24) return null;
  const has = (l: string[]) => any(H, l), asks = has(ASK), out = (intent: B1Intent, slots: Slots = {}, ask: ReadAsk = {}): ReadReading => ({ intent, slots, ask });
  if (toks.every((t) => GREET.has(t)) && toks.some((t) => t.length > 2)) return out("HELP", {}, { greeting: true });
  if (has(HELP)) return wrote ? null : out("HELP");
  if (has(OTHER)) return null;
  const day = daysOf(H, today); if (day === null) return null;
  const nums = analyseNumeric(text.replace(/\b7 (days|din)\b/gi, " ")); if (nums.quantities.length || nums.amounts.length || nums.bare.some((b) => /\d/.test(b.span.text))) return null; // a figure means an entry, not a question
  const f = mentions(text, book), cust = f.customers[0], custId = f.customers.length === 1 && cust.resolution === "exact" ? cust.chosen!.customerId : undefined;
  const items = f.products.filter((p) => p.resolution !== "unresolved" || p.candidates.length), known = items.filter((p) => p.resolution === "exact").map((p) => p.chosen!.productId);
  const selling = has(SELLING) && (has(BEST) || has(WORST)) && !items.length, does = has(DO_IT);
  // "Ramesh ka khata", "Ramesh balance": no question word, and nothing that asks for an entry
  const quiet = !does && !/\b(cash|upi|nakad)\b/.test(H);
  // "cash received today": a day, no figure, no name and no item. There is nothing to write down in it, so it is a question.
  const moneyIn = !!day && has(MONEY) && has(CAME) && !cust && !items.length && !toks.some((t) => !FILL.has(t) && !TOPIC.has(t) && !GREET.has(t));
  if (wrote && !asks && !moneyIn && !selling && !(quiet && cust && has(BALANCE)) && !(quiet && (has(SUMMARY) || has(EXPIRY)))) return null;
  if (!asks && !moneyIn && does && !selling && !(day && has(P("report|summary"))) && !(has(EXPIRY) && has(PAST))) return null;
  // what is left when every ordinary word is taken away: a name this shop may not know
  const nameWords = new Set([...items, ...f.customers].flatMap((e) => tokenize(e.span.text)));
  const left = toks.filter((t) => !FILL.has(t) && !TOPIC.has(t) && !nameWords.has(t) && !GREET.has(t) && !/^\d/.test(t));
  const range: Slots = day ? { from: day.from, to: day.to } : {}, days = day ? { days: day.name } : {};
  if (custId && items.length) return null;                                   // who took what: no such report here, so it is not guessed

  if (cust) {
    if (cust.resolution !== "exact" || f.customers.length > 1) return null;   // the usual "which one?" question
    return has(BALANCE) ? out("GET_BALANCE", { customerId: custId }) : null;
  }
  if (selling) return left.length ? null : out("GET_PRODUCT_PERFORMANCE", { ...range, maxRows: 100 }, { ...days, ...(has(WORST) && !has(P("sabse zyada|sabse jyada|best|top|most|सबसे ज्यादा|सबसे ज़्यादा")) ? { worst: true } : {}) });
  if (has(EXPIRY)) return known.length || !left.length || !items.length ? out("GET_EXPIRY", { maxRows: 100 }, has(PAST) ? { expired: true } : {}) : null;
  if (has(PROFIT)) return left.length ? null : out("GET_PROFIT", range, days);
  if (has(REORDER) && (asks || has(P("order list|reorder")))) return items.length ? null : out("GET_REORDER");
  if (has(SUMMARY) && !items.length && !left.length) return out("GET_SALES", range, { summary: true, ...days });
  if (known.length === 1 || (items.length === 0 && left.length && bySound(book, left))) {
    const productId = known[0] ?? bySound(book, left)!;
    if (has(SALES) || (has(SELLING) && !has(STOCK_ONLY))) return out("GET_PRODUCT_PERFORMANCE", { ...(day ? range : { from: today, to: today }), maxRows: 100 }, { productId, days: day?.name ?? "today" });
    if (has(PRICE)) return out("LOOKUP_PRODUCT", { productId }, { productId });
    if (has(MONEY) || (day && day.name !== "today")) return null;
    return has(STOCK) || asks ? out("GET_STOCK", { productId }) : null;
  }
  if (items.length) return null;                                             // several items, or one that is only half named: ask
  if (has(BALANCE) && !(day && has(P("diya|diye|gaya|gave|given|दिया|দিয়েছি")))) {
    // "Ganesh ka kitna baaki hai": the list of everybody is not the answer to a question about one person
    const owner = left.length ? bengaliName(book, left) : null; if (owner) return out("GET_BALANCE", { customerId: owner });
    return left.length ? out("GET_BALANCE", {}, { unknown: { what: "customer", name: left.join(" ") } }) : asks || has(P("total|kul|sab|sabka|dues|customer|market|कुल|सब|মোট|সব")) ? out("GET_BALANCE") : null;
  }
  if (has(BALANCE)) return left.length ? null : out("GET_SALES", range, { focus: "credit", ...days });
  const came = has(MONEY) && (has(CAME) || has(SALES));
  if (has(SALES) || (came && (asks || moneyIn))) {
    if (left.length) return null; // sales of something this shop does not know: never the total instead
    return out("GET_SALES", range, { focus: has(UPI) ? "upi" : has(CASH) ? "cash" : has(SALES) ? "sales" : "money", ...days });
  }
  if (has(PRICE)) return left.length ? out("LOOKUP_PRODUCT", {}, { unknown: { what: "item", name: left.join(" ") } }) : null;
  if (left.length) return has(STOCK_ONLY) && left.length <= 3 ? out("GET_STOCK", {}, { unknown: { what: "item", name: left.join(" ") } }) : null;
  if (has(RUN_OUT)) return out("GET_STOCK", { lowOnly: true });
  if (has(STOCK) && (asks || has(STOCK_ONLY))) return out("GET_STOCK", { lowOnly: false });
  return null;
}

/** "aur kal?", "aur biscuit", "what about Suresh": the same question about another day, item or person. Nothing else is carried over. */
export function followUp(text: string, last: ReadReading, book: Book, today: string): ReadReading | null {
  const toks = tokenize(text); if (!toks.length || toks.length > 6) return null;
  const H = pad(toks); if (!/^ (aur|and|or|phir|what about|how about|और|फिर|আর|এবং) /.test(H) || any(H, DO_IT)) return null;
  const rest = toks.filter((t) => !/^(aur|and|or|phir|what|how|about|और|फिर|আর|এবং)$/.test(t)), f = mentions(text, book);
  const named = new Set([...f.products, ...f.customers].flatMap((e) => tokenize(e.span.text))), left = rest.filter((t) => !named.has(t) && !FILL.has(t));
  const day = daysOf(H, today); if (day === null || f.products.length + f.customers.length > 1) return null;
  const p = f.products[0], c = f.customers[0];
  if (c && last.intent === "GET_BALANCE") return c.resolution === "exact" && !left.length ? { intent: "GET_BALANCE", slots: { customerId: c.chosen!.customerId }, ask: {} } : null;
  const itemId = p?.resolution === "exact" ? p.chosen!.productId : !p && !c && !day ? bySound(book, left) : null;
  if (itemId && (last.intent === "GET_STOCK" || last.intent === "LOOKUP_PRODUCT")) return { intent: last.intent, slots: { productId: itemId }, ask: last.intent === "LOOKUP_PRODUCT" ? { productId: itemId } : {} };
  if (itemId && last.ask.productId) return { ...last, ask: { ...last.ask, productId: itemId } };
  if (!p && !c && left.length && last.intent === "GET_STOCK") return { intent: "GET_STOCK", slots: {}, ask: { unknown: { what: "item", name: left.join(" ") } } };
  if (day && !p && !c && !left.length && ["GET_SALES", "GET_PROFIT", "GET_PRODUCT_PERFORMANCE"].includes(last.intent)) return { intent: last.intent, slots: { ...last.slots, from: day.from, to: day.to }, ask: { ...last.ask, days: day.name } };
  return null;
}

const NO = W("nahi nahin nhi no not galat sorry nope arre नहीं नही गलत ग़लत"), SOFT = W("hai hain h tha the bas sirf only actually matlab है हैं था सिर्फ़ सिर्फ rather it is was karo kar do please likho करो");
/** "nahi 15 nahi 50", "15 nahi 50", "nahi 3", "no, 20 packets": the figure to replace and the figure to use. Any other word means it is not such a correction. */
export function correction(text: string): { old?: string; now: string } | null {
  const toks = tokenize(text); if (toks.length < 2 || toks.length > 9 || !toks.some((t) => NO.has(t))) return null;
  // "not 5, 15" and "not 5 but 15" also have two halves (a comma inside 1,500 is not a break)
  const parts: string[][] = [[]]; for (const t of tokenize(text.replace(/[,;](?=\s)/g, " not ").replace(/(^|\s)(but|balki|बल्कि)(?=\s)/gi, " not "))) if (NO.has(t)) parts.push([]); else parts[parts.length - 1].push(t);
  const seg = parts.map((x) => { while (x.length > 1 && SOFT.has(x[x.length - 1])) x.pop(); return x.filter((t) => !["hai", "hain", "है", "bas", "sirf", "only"].includes(t)); }).filter((x) => x.length).map((x) => x.join(" "));
  if (!seg.length || seg.length > 2) return null;
  for (const s of seg) { const n = analyseNumeric(s), got = n.quantities.length + n.amounts.length + n.bare.length; if (got !== 1 || n.numbers.some((x) => x.problem)) return null; const used = n.quantities[0]?.span ?? n.amounts[0]?.span ?? n.bare[0].span; if (tokenize([...s.normalize("NFC")].filter((_, i) => i < used.start || i >= used.end).join("")).length) return null; }
  return seg.length === 2 ? { old: seg[0], now: seg[1] } : { now: seg[0] };
}
