// B1.2 intent arbitration. Deterministic and offline. It separates three questions that the B1.1 layer used to answer with one first-match keyword list:
//   1. What does the TEXT support?      -> `supportedReads` (every read / control intent whose own vocabulary appears, not the first one)
//   2. What did the CLASSIFIER propose? -> only ever a proposal. It can pick among readings the text supports; it can never create a write.
//   3. Do they agree?                    -> `arbitrateRead` returns agree / text_only / classifier_only / conflict / ambiguous / abstain / none.
// A read intent is never silently replaced by another read intent. If the text supports a different reading than the classifier, or several readings with no
// classifier to choose among them, the answer is a question (conflict / ambiguous), never a guess. No confidence numbers exist here.
import type { B1Intent } from "@/core/shop/tara-intents";
import { any, P } from "./tok";

export const READ_INTENTS = ["GET_STOCK", "GET_SALES", "GET_PROFIT", "GET_BALANCE", "GET_REORDER", "GET_EXPIRY", "GET_PRODUCT_PERFORMANCE", "GET_SYNC", "LOOKUP_PRODUCT", "SEND_REMINDER", "HELP"] as const satisfies readonly B1Intent[];
export type ReadIntent = (typeof READ_INTENTS)[number];
const READ_SET = new Set<string>(READ_INTENTS);
export const isReadIntent = (x: string | undefined | null): x is ReadIntent => !!x && READ_SET.has(x);

/** Each intent's OWN vocabulary: English, Hindi (Devanagari) and Roman Hindi. Deliberately narrow; generic words (kitna, batao, aaj) live in the read cue, not here. */
const EVIDENCE: Record<ReadIntent, string[]> = {
  GET_STOCK: P("স্টক|মজুত|মজুদ|stock|inventory|in stock|on hand|in hand|remaining|left|available|bacha|bachha|bache|bachi|bachaa|बचा|बचे|बची|स्टॉक|इन्वेंटरी|maal|माल|godown|गोदाम|low stock|kam stock|running low|running out|khatam hone|ख़त्म होने|खत्म होने|kitna saman|kitna samaan|कितना सामान|रह गया|reh gaya|rah gaya"),
  GET_SALES: P("বিক্রি|বিক্রয়|বিক্রির|sales|sale|sold|bikri|बिक्री|turnover|revenue|collection|kitna becha|कितना बेचा|kitna bika|कितना बिका|bika|बिका|aaj ki bikri|business"),
  GET_PROFIT: P("profit|profits|munafa|munaafa|nafa|मुनाफा|मुनाफ़ा|नफा|nafe|margin|margins|earning|earnings|kamai|कमाई|kamaya|कमाया|income|gain"),
  GET_BALANCE: P("বাকি|বকেয়া|দেনা|ধার|owe|owes|owed|due|dues|outstanding|unpaid|unsettled|pending amount|baaki|baki|bakaya|बाकी|बकाया|चुकाए|invoices|invoice|balance|बिलों|khata|khate|खाता|खाते|udhaar|udhar|उधार|उधारी|kitna dena|कितना देना|lena hai|लेना है|receivable|hisab|hisaab|हिसाब"),
  GET_REORDER: P("অর্ডার|কিনতে হবে|আনতে হবে|मंगवाना चाहिए|क्या मंगवाना|kya mangwana|mangwana padega|reorder|re order|re-order|order karna|order karne|order kare|kya mangana|क्या मंगाना|kya mangwana|mangwana|मंगवाना|mangana|मंगाना|what to order|need to order|should i order|buy list|purchase list|shopping list|restock list|kharidna padega|खरीदना पड़ेगा|order list|supplier order"),
  GET_EXPIRY: P("মেয়াদ|এক্সপায়ার|एक्सपायर|expire hone|expiry|expire|expires|expired|expiring|एक्सपायरी|expiry date|kharab|खराब|spoil|spoilt|spoiled|shelf life|best before|use by|waste|date nikal|तारीख निकल|दिनांक"),
  GET_PRODUCT_PERFORMANCE: P("সবচেয়ে বেশি বিক্রি|সবচেয়ে কম বিক্রি|বিক্রি হয় না|सबसे ज्यादा बिकता|सबसे ज़्यादा बिकता|सबसे कम बिकता|sabse kam bikta|sabse kam bikti|sabse zyada bikta|sabse zyada bikti|sold the least|sold least|least sold|sold the most|most sold|sold most|stall|stalled|stopped selling|bikne wala|bikne wale|बिकने वाला|बिकने वाले|sabse kam bik|sabse zyada bik|sabse jyada bik|सबसे कम बिक|सबसे ज़्यादा बिक|सबसे ज्यादा बिक|best selling|worst selling|top selling|fast moving|slow moving|not selling|bikta nahi|बिकता नहीं|thahar|ठहर|ruk gayi|best seller|top seller|which item|which product|kaun sa saman|kaun sa samaan|कौन सा सामान|performance|trending"),
  GET_SYNC: P("সিঙ্ক|সিংক|सिंक|sync|syncing|synced|सिंक|pending sync|पेंडिंग सिंक|upload pending|not uploaded|data uploaded|data sent|phone sync|other phone|dusre phone|दूसरे फोन|backup status"),
  LOOKUP_PRODUCT: P("price of|rate of|barcode|bhav|भाव|daam|दाम|kimat|keemat|कीमत|price|rate|mrp|kitne ka|कितने का|kitne ki|कितने की|cost of selling|selling price"),
  SEND_REMINDER: P("remind|reminder|reminders|yaad dila|yaad dilao|याद दिला|याद दिलाओ|रिमाइंडर|tagada|tagade|तगादा|notice|nudge|payment maang|paise maang|paisa maang|maangna|message|msg|sms|whatsapp|मैसेज|संदेश"),
  HELP: P("সাহায্য|সহায়তা|হেল্প|मदद चाहिए|help|madad|मदद|what can you do|kya kar sakte|क्या कर सकते|how do i|how to use|kaise use|kaise karte|कैसे करते|guide me|instructions|tutorial|samjhao|समझाओ|kya kya kar"),
};
/** When two readings are both present and one is the MORE SPECIFIC question, the specific one wins as the text reading. This is not a replacement of a classifier choice (see arbitrateRead). */
const DOMINATES: Partial<Record<ReadIntent, ReadIntent[]>> = {
  GET_PROFIT: ["GET_SALES", "GET_BALANCE"], GET_EXPIRY: ["GET_STOCK", "GET_SALES"], GET_REORDER: ["GET_STOCK", "GET_SALES"], GET_PRODUCT_PERFORMANCE: ["GET_SALES", "GET_STOCK", "GET_PROFIT"],
  GET_SYNC: ["GET_SALES", "GET_BALANCE", "GET_STOCK"], SEND_REMINDER: ["GET_BALANCE"], LOOKUP_PRODUCT: ["GET_STOCK", "GET_SALES"], HELP: [],
};

/** Every read / control intent the text supports, in a fixed order. Never "the first". */
export function supportedReads(h: string): ReadIntent[] { return READ_INTENTS.filter((i) => any(h, EVIDENCE[i])); }
/** The supported set after removing readings that a more specific supported reading dominates. */
export function specificReads(sup: ReadIntent[]): ReadIntent[] { return sup.filter((a) => !sup.some((b) => b !== a && DOMINATES[b]?.includes(a))); }

export type Arbitration = { status: "agree" | "text_only" | "classifier_only" | "conflict" | "ambiguous" | "abstain" | "none"; intent: ReadIntent | null; supported: ReadIntent[]; specific: ReadIntent[] };
/**
 * `classifier`: the proposal, or undefined when none was made, or "UNKNOWN" when the classifier declined.
 *  - agree           the classifier's intent is supported by the text; it is returned (a classifier choice among text-supported readings is accepted)
 *  - text_only       no classifier; the text supports exactly one specific reading
 *  - classifier_only the text has a read cue but none of the vocabulary; a read is harmless, so the classifier's read stands
 *  - conflict        the text supports different reading(s) than the classifier proposed: ask, do not replace
 *  - ambiguous       no classifier, several readings: ask
 *  - abstain         the classifier said UNKNOWN: never accepted from text alone
 *  - none            nothing supports a read
 */
export function arbitrateRead(h: string, classifier?: string): Arbitration {
  const supported = supportedReads(h), specific = specificReads(supported), c = classifier;
  const r = (status: Arbitration["status"], intent: ReadIntent | null): Arbitration => ({ status, intent, supported, specific });
  if (c === "UNKNOWN") return r(supported.length ? "abstain" : "none", null);
  if (isReadIntent(c)) {
    if (specific.includes(c)) return r("agree", c);
    if (!supported.length) return r("classifier_only", c);
    return r("conflict", null);                 // the text supports other readings (or only a weaker one): ask
  }
  // no classifier, or a classifier that proposed a write / control intent for an enquiry: the text may name ONE reading; never more
  if (specific.length === 1) return r("text_only", specific[0]);
  return r(specific.length ? "ambiguous" : "none", null);
}

// ---------------------------------------------------------------- cancellation of a pending DRAFT
const CANCEL_WORDS = new Set(("cancel cancelled canceled discard drop abort scrap undo forget stop nevermind never mind no nahi nahin nope mat raddkar radd रद्द कैंसल रद्द कर छोड़ो छोड़ chhod chhodo chod chodo rehne rahne रहने रहने रुको ruko ruk wait hold").split(" "));
const CANCEL_FILL = new Set(("it this that the draft entry order bill proposal request please pls abhi ab now bhi kar karo do de dena dijiye ise isko ye yeh yah is wo vo usko use ko ki ka ke hai h kardo कर दो दे इसे इसको यह ये अभी भी को की का के है कृपया ड्राफ्ट बिल एंट्री ऑर्डर नहीं ना na करो करें कीजिए कीजिये दीजिए kijiye karein".split(" ")));
/** A sentence that is ONLY a cancellation of the current proposal ("cancel it", "discard this draft", "rehne do"). A sentence that names a sale, a payment, a customer or a past transaction is not one. */
export function isPureCancel(tokens: string[]): boolean {
  if (!tokens.length || tokens.length > 8 || tokens.some((t) => /\d/.test(t))) return false;
  let hit = false; for (const t of tokens) { if (CANCEL_WORDS.has(t)) hit = true; else if (!CANCEL_FILL.has(t)) return false; }
  return hit;
}

/** A sentence that asks for the reminder to be SENT (as opposed to drafted). Tara only ever drafts; sending is the owner's own action. */
export const DISPATCH_WORDS = P("send|bhej|bhejo|bhej do|भेज|भेजो|भेज दो|dispatch|post|forward|deliver");
