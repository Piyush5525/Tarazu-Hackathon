// Turns what Tara's command layer returned into plain sentences in the reader's language. FORMATTING ONLY: every number shown here was
// computed by the ledger (preview numbers, read results). Nothing is added, subtracted or estimated in this file.
import type { AssistantTurn } from "@/ai/tara/b2/assistant";
import type { DayName, ReadAsk } from "@/ai/tara/b2/ask";
import type { Clarification } from "@/ai/tara/b2/contract";
import type { Projection } from "@/core/ledger/project";
import type { Lang } from "@/lib/store";
import type { LT } from "@/lib/i18n";

export type Ctx = { t: (s: LT) => string; money: (p: number) => string; qty: (base: number, p?: { baseUnit: "pc" | "g" | "ml"; unitLabel: string }) => string; nd: (s: string) => string; lang: Lang; book: Projection };
type Rec = Record<string, unknown>;
const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);
const str = (x: unknown): string => (typeof x === "string" ? x : "");

/** The gateway's own question, in the language the person used (Bengali script when they wrote Bengali). */
export function questionText(c: Clarification, lang: Lang): string {
  const q = c.question ?? ({} as Clarification["question"]), any = q.hi ?? q.en ?? q.hing ?? "?"; // a missing translation must never blank or break the page
  return ask1(c, lang, q) ?? any;
}
function ask1(c: Clarification, lang: Lang, q: Clarification["question"]): string | undefined {
  if (c.script === "bn" || lang === "bn") return q.bn ?? q.hi;
  if (c.replyLang === "hing") return q.hing;
  return c.replyLang === "hi" || lang === "hi" ? q.hi : q.en;
}

const pname = (x: Ctx, id: unknown, fallback?: unknown) => { const p = x.book.products.get(str(id)); return p ? (x.lang === "hi" && p.nameHi ? p.nameHi : p.name) : str(fallback) || "?"; };
const pq = (x: Ctx, id: unknown, base: unknown) => { const b = num(base); return b === null ? "?" : x.qty(b, x.book.products.get(str(id))); };
const m = (x: Ctx, v: unknown) => { const n = num(v); return n === null ? null : x.money(n); };

/** Everyday words for warning and blocking codes. Unknown codes get a plain "check this" line, never the raw code alone. */
export function codeText(x: Ctx, code: string): string {
  const [pid, c] = code.includes(":") ? [code.slice(0, code.indexOf(":")), code.slice(code.indexOf(":") + 1)] : ["", code];
  const item = pid ? pname(x, pid) + ": " : "";
  const W: Record<string, LT> = {
    UPI_NOT_BANK_VERIFIED: { en: "UPI is recorded on your word. The bank has not confirmed it.", hi: "UPI आपके कहने पर लिखा जा रहा है। बैंक ने इसकी पुष्टि नहीं की है।", bn: "UPI আপনার কথায় লেখা হচ্ছে। ব্যাংক এটা নিশ্চিত করেনি।" },
    DUE_DISPUTED: { en: "This customer's balance is under review by the owner.", hi: "इस ग्राहक का हिसाब मालिक की जाँच में है।", bn: "এই গ্রাহকের হিসাব মালিক যাচাই করছে।" },
    STOCK_DISPUTED: { en: "Stock count is under review by the owner.", hi: "माल की गिनती मालिक की जाँच में है।", bn: "মালের হিসাব মালিক যাচাই করছে।" },
    PAYMENT_EXCEEDS_DUE: { en: "This is more than the customer owes.", hi: "यह ग्राहक के बाकी से ज़्यादा है।", bn: "এটা গ্রাহকের বাকির চেয়ে বেশি।" },
    payment_exceeds_due: { en: "This is more than the customer owes. Check the amount.", hi: "यह ग्राहक के बाकी से ज़्यादा है। रकम जाँचो।", bn: "এটা গ্রাহকের বাকির চেয়ে বেশি। টাকা দেখে নাও।" },
    credit_needs_customer: { en: "Udhaar needs a customer name.", hi: "उधार के लिए ग्राहक का नाम चाहिए।", bn: "বাকির জন্য গ্রাহকের নাম লাগবে।" },
    udhaar_needs_verified_customer: { en: "Udhaar needs a customer name.", hi: "उधार के लिए ग्राहक का नाम चाहिए।", bn: "বাকির জন্য গ্রাহকের নাম লাগবে।" },
    refund_way_needed: { en: "How is the money going back: cash or UPI?", hi: "पैसे कैसे लौटाओगे: नकद या UPI?", bn: "টাকা কীভাবে ফেরত দেবে: নগদ না UPI?" },
    paid_too_much: { en: "The amount paid is more than the bill.", hi: "दिए गए पैसे बिल से ज़्यादा हैं।", bn: "দেওয়া টাকা বিলের চেয়ে বেশি।" },
    allocation_incomplete: { en: "Some of this stock has no batch record. The owner must check the batches first.", hi: "इस माल के कुछ हिस्से का बैच दर्ज नहीं है। मालिक पहले बैच जाँचे।", bn: "এই মালের কিছু অংশের ব্যাচ লেখা নেই। মালিক আগে ব্যাচ দেখুন।" },
    already_reversed: { en: "This bill was already cancelled.", hi: "यह बिल पहले ही रद्द हो चुका है।", bn: "এই বিল আগেই বাতিল হয়েছে।" },
    not_a_upi_payment: { en: "This entry was not a UPI payment.", hi: "यह एंट्री UPI भुगतान नहीं थी।", bn: "এই এন্ট্রি UPI পেমেন্ট ছিল না।" },
    NOT_ACTUALLY_CREDIT: { en: "Everything is paid, so nothing goes on udhaar.", hi: "पूरे पैसे मिल गए, उधार कुछ नहीं।", bn: "পুরো টাকা পাওয়া গেছে, বাকি কিছু নেই।" },
    OPEN_CONFLICTS_EXIST: { en: "Some entries are waiting for the owner to decide, so these totals may change.", hi: "कुछ एंट्री मालिक के फ़ैसले के इंतज़ार में हैं, इसलिए ये आँकड़े बदल सकते हैं।", bn: "কিছু এন্ট্রি মালিকের সিদ্ধান্তের অপেক্ষায়, তাই এই হিসাব বদলাতে পারে।" },
    SOME_SALES_HAVE_NO_KNOWN_COST_AND_ARE_NOT_IN_THE_PROFIT: { en: "Some items have no buying cost written, so they are not counted in the profit.", hi: "कुछ सामान का ख़रीद भाव नहीं लिखा है, इसलिए वो मुनाफ़े में नहीं गिने गए।", bn: "কিছু জিনিসের কেনা দাম লেখা নেই, তাই লাভে ধরা হয়নি।" },
    STOCK_DISPUTED_FOR_SOME_ITEMS: { en: "Some stock counts are under review by the owner.", hi: "कुछ माल की गिनती मालिक की जाँच में है।", bn: "কিছু মালের হিসাব মালিক যাচাই করছে।" },
  };
  const hit = W[c]
    ?? (c.includes("NO_BATCH_RECORD") ? { en: "some of it has no batch record", hi: "कुछ का बैच दर्ज नहीं", bn: "কিছুর ব্যাচ লেখা নেই" }
    : c === "SUGGESTION_INCLUDES_UNDATED_STOCK" ? { en: "some of this stock has no date written", hi: "इस माल के कुछ हिस्से की तारीख़ नहीं लिखी", bn: "এই মালের কিছুর তারিখ লেখা নেই" }
    : c.endsWith("_EXPIRY_MONTH_ONLY_PART_OF_MONTH_PASSED") ? { en: "a batch has only a month on it and part of that month has passed", hi: "एक बैच पर सिर्फ़ महीना है और उसका कुछ हिस्सा बीत चुका है", bn: "একটা ব্যাচে শুধু মাস লেখা, আর সেই মাসের কিছু অংশ পেরিয়ে গেছে" }
    : c === "SAME_PAYMENT_JUST_RECORDED" ? { en: "the same payment was just written a moment ago; check it is not a repeat", hi: "यही भुगतान अभी-अभी लिखा गया है; देख लो दोबारा तो नहीं", bn: "একই টাকা এইমাত্র লেখা হয়েছে; দেখো দুবার হচ্ছে না তো" }
    : null);
  return item + (hit ? x.t(hit) : x.t({ en: "Please check this carefully.", hi: "इसे ध्यान से जाँच लो।", bn: "এটা ভালো করে দেখে নাও।" }));
}

const PAY: Record<string, LT> = { cash: { en: "cash", hi: "नकद", bn: "নগদ" }, upi: { en: "UPI", hi: "UPI", bn: "UPI" }, udhaar: { en: "udhaar", hi: "उधार", bn: "বাকি" } };

/** A write preview, read back in full. */
export function previewText(x: Ctx, turn: Extract<AssistantTurn, { kind: "preview" }>): string {
  const n = turn.preview.numbers as Rec, lines = (turn.preview.lines ?? []) as Rec[], t = x.t;
  const who = turn.transaction?.customer?.name ?? (str(n.customerId) ? x.book.customers.get(str(n.customerId))?.name : undefined);
  if (num(n.totalPaise) !== null && "payMethod" in n) { // sale
    const items = lines.map((l) => `${pq(x, l.productId, l.qtyBase)} ${pname(x, l.productId, l.name)} (${m(x, l.linePaise)})`).join(", ");
    const mode = t(PAY[str(n.payMethod)] ?? PAY.cash), credit = num(n.creditPaise) ?? 0;
    const dueLine = num(n.dueBeforePaise) !== null && credit > 0 ? t({ en: ` ${who}'s balance goes from ${m(x, n.dueBeforePaise)} to ${m(x, n.dueAfterPaise)}.`, hi: ` ${who} का बाकी ${m(x, n.dueBeforePaise)} से ${m(x, n.dueAfterPaise)} होगा।`, bn: ` ${who}-এর বাকি ${m(x, n.dueBeforePaise)} থেকে ${m(x, n.dueAfterPaise)} হবে।` }) : "";
    const paid = credit === 0 ? t({ en: `Paid in full by ${mode}.`, hi: `पूरे पैसे ${mode} में मिले।`, bn: `পুরো টাকা ${mode}-এ পাওয়া গেছে।` })
      : (num(n.paidPaise) ?? 0) > 0 ? t({ en: `${m(x, n.paidPaise)} paid by ${mode}, ${m(x, credit)} on udhaar.`, hi: `${m(x, n.paidPaise)} ${mode} में मिले, ${m(x, credit)} उधार।`, bn: `${m(x, n.paidPaise)} ${mode}-এ পাওয়া, ${m(x, credit)} বাকি।` })
      : t({ en: `All ${m(x, credit)} on udhaar.`, hi: `पूरे ${m(x, credit)} उधार।`, bn: `পুরো ${m(x, credit)} বাকি।` });
    return t({ en: `Sell ${items}${who ? ` to ${who}` : ""}. Total ${m(x, n.totalPaise)}. `, hi: `${who ? who + " को " : ""}${items} बेचना है। कुल ${m(x, n.totalPaise)}। `, bn: `${who ? who + "-কে " : ""}${items} বিক্রি। মোট ${m(x, n.totalPaise)}। ` }) + paid + dueLine;
  }
  if (num(n.amountPaise) !== null && "dueBeforePaise" in n) { // repayment
    const mode = t(PAY[str(n.payMethod)] ?? PAY.cash);
    return t({ en: `${who} paid ${m(x, n.amountPaise)} by ${mode}. Balance goes from ${m(x, n.dueBeforePaise)} to ${m(x, n.dueAfterPaise)}. This is not a sale; stock does not change.`, hi: `${who} से ${m(x, n.amountPaise)} ${mode} में मिले। बाकी ${m(x, n.dueBeforePaise)} से ${m(x, n.dueAfterPaise)} होगा। यह बिक्री नहीं है; माल नहीं बदलेगा।`, bn: `${who} ${m(x, n.amountPaise)} ${mode}-এ দিল। বাকি ${m(x, n.dueBeforePaise)} থেকে ${m(x, n.dueAfterPaise)} হবে। এটা বিক্রি নয়; মাল বদলাবে না।` });
  }
  if (num(n.stockBefore) !== null) { // stock received
    return t({ en: `${pq(x, n.productId, n.qtyBase)} of ${pname(x, n.productId)} arrived. Stock goes from ${pq(x, n.productId, n.stockBefore)} to ${pq(x, n.productId, n.stockAfter)}.`, hi: `${pname(x, n.productId)} ${pq(x, n.productId, n.qtyBase)} आया। माल ${pq(x, n.productId, n.stockBefore)} से ${pq(x, n.productId, n.stockAfter)} होगा।`, bn: `${pname(x, n.productId)} ${pq(x, n.productId, n.qtyBase)} এসেছে। মাল ${pq(x, n.productId, n.stockBefore)} থেকে ${pq(x, n.productId, n.stockAfter)} হবে।` });
  }
  if (num(n.refundPaise) !== null) { // return
    const back = num(n.refundPaise)! > 0 ? n.refundMethod === "upi" ? t({ en: `Give back ${m(x, n.refundPaise)} by UPI. I only write it down, I cannot send money.`, hi: `${m(x, n.refundPaise)} UPI से वापस देने हैं। मैं सिर्फ़ लिखती हूँ, पैसे नहीं भेज सकती।`, bn: `${m(x, n.refundPaise)} UPI-তে ফেরত দিতে হবে। আমি শুধু লিখি, টাকা পাঠাতে পারি না।` }) : n.refundMethod === "not_said" ? t({ en: `Give back ${m(x, n.refundPaise)}.`, hi: `${m(x, n.refundPaise)} वापस देने हैं।`, bn: `${m(x, n.refundPaise)} ফেরত দিতে হবে।` }) : t({ en: `Hand back ${m(x, n.refundPaise)} in cash.`, hi: `${m(x, n.refundPaise)} नकद वापस देने हैं।`, bn: `${m(x, n.refundPaise)} নগদ ফেরত দিতে হবে।` }) : t({ en: "No money goes back.", hi: "कोई पैसा वापस नहीं जाएगा।", bn: "কোনো টাকা ফেরত যাবে না।" });
    const due = num(n.dueChangePaise) ? t({ en: ` The customer's balance changes by ${m(x, n.dueChangePaise)}.`, hi: ` ग्राहक का बाकी ${m(x, n.dueChangePaise)} बदलेगा।`, bn: ` গ্রাহকের বাকি ${m(x, n.dueChangePaise)} বদলাবে।` }) : "";
    return t({ en: `Return: the bill goes from ${m(x, n.originalTotalPaise)} to ${m(x, n.keptTotalPaise)}. `, hi: `वापसी: बिल ${m(x, n.originalTotalPaise)} से ${m(x, n.keptTotalPaise)} होगा। `, bn: `ফেরত: বিল ${m(x, n.originalTotalPaise)} থেকে ${m(x, n.keptTotalPaise)} হবে। ` }) + back + due;
  }
  return t({ en: "Please check this entry.", hi: "यह एंट्री जाँच लो।", bn: "এই এন্ট্রি দেখে নাও।" });
}

const DAYS: Record<DayName, LT> = {
  today: { en: "Today", hi: "आज", bn: "আজ" }, yesterday: { en: "Yesterday", hi: "कल", bn: "গতকাল" }, before_yesterday: { en: "The day before yesterday", hi: "परसों", bn: "গত পরশু" }, this_week: { en: "This week (from Monday)", hi: "इस हफ़्ते (सोमवार से)", bn: "এই সপ্তাহে (সোমবার থেকে)" },
  last_week: { en: "Last week", hi: "पिछले हफ़्ते", bn: "গত সপ্তাহে" }, this_month: { en: "This month", hi: "इस महीने", bn: "এই মাসে" }, last_month: { en: "Last month", hi: "पिछले महीने", bn: "গত মাসে" }, last_7: { en: "In the last 7 days", hi: "पिछले 7 दिन में", bn: "গত ৭ দিনে" },
};
/** A read-only answer. `data` is the command layer's reply (numbers and lines). */
export function answerText(x: Ctx, intent: string, data: unknown, ask: ReadAsk = {}): string {
  const t = x.t, d = (data ?? {}) as { numbers?: Rec; lines?: Rec[]; warnings?: string[] }, n = d.numbers ?? {}, lines = d.lines ?? [];
  const extra = (d.warnings ?? []).filter((w) => w !== "Suggestions from past sales; the person decides what to order." && w !== "Every change is shown first and needs a yes from you.").map((w) => " " + codeText(x, w)).join("");
  const none = (s: LT) => t(s), when = t(DAYS[ask.days ?? "today"]), count = (v: unknown) => x.nd(String(num(v) ?? 0));
  const notWritten = num(n.receivedNotWrittenPaise) ? t({ en: ` ${m(x, n.receivedNotWrittenPaise)} has no cash or UPI written.`, hi: ` ${m(x, n.receivedNotWrittenPaise)} पर नकद या UPI नहीं लिखा है।`, bn: ` ${m(x, n.receivedNotWrittenPaise)}-এ নগদ বা UPI লেখা নেই।` }) : "";
  // money given back is said right after what came in, with what is left: a refund may go back another way than the sale was paid
  const gave = (back: unknown, left: unknown, cash: boolean | null) => !num(back) ? "" : cash === null ? t({ en: ` ${m(x, back)} went back to customers, so ${m(x, left)} is left.`, hi: ` ${m(x, back)} ग्राहकों को लौटाए, तो ${m(x, left)} बचे।`, bn: ` ${m(x, back)} গ্রাহকদের ফেরত গেছে, তাই ${m(x, left)} থাকল।` })
    : cash ? t({ en: ` ${m(x, back)} was given back in cash, so ${m(x, left)} cash is left.`, hi: ` ${m(x, back)} नकद लौटाए, तो ${m(x, left)} नकद बचे।`, bn: ` ${m(x, back)} নগদ ফেরত গেছে, তাই নগদ ${m(x, left)} থাকল।` }) : t({ en: ` ${m(x, back)} was given back by UPI, so ${m(x, left)} is left in UPI.`, hi: ` ${m(x, back)} UPI से लौटाए, तो UPI में ${m(x, left)} बचे।`, bn: ` ${m(x, back)} UPI-তে ফেরত গেছে, তাই UPI-তে ${m(x, left)} থাকল।` });
  const oldBack = num(n.refundedNotWrittenPaise) ? t({ en: ` ${m(x, n.refundedNotWrittenPaise)} was given back with no cash or UPI written.`, hi: ` ${m(x, n.refundedNotWrittenPaise)} लौटाए, पर नकद या UPI नहीं लिखा।`, bn: ` ${m(x, n.refundedNotWrittenPaise)} ফেরত গেছে, নগদ না UPI লেখা নেই।` }) : "";
  const lostUpi = num(n.upiNotReceivedPaise) ? t({ en: ` ${m(x, n.upiNotReceivedPaise)} of UPI is not counted: it was not found in the bank.`, hi: ` UPI के ${m(x, n.upiNotReceivedPaise)} नहीं गिने: बैंक में नहीं मिले।`, bn: ` UPI-র ${m(x, n.upiNotReceivedPaise)} ধরা হয়নি: ব্যাংকে পাওয়া যায়নি।` }) : "";
  const cashBack = gave(n.refundedCashPaise, n.netCashPaise, true), upiBack = gave(n.refundedUpiPaise, n.netUpiPaise, false);
  switch (intent) {
    case "GET_BALANCE": {
      const row = (r: Rec) => { const due = num(r.duePaise) ?? 0; return `${str(r.name)}: ${due > 0 ? t({ en: `owes ${x.money(due)}`, hi: `${x.money(due)} बाकी`, bn: `${x.money(due)} বাকি` }) : due < 0 ? t({ en: `advance ${x.money(-due)}`, hi: `${x.money(-due)} एडवांस`, bn: `${x.money(-due)} অগ্রিম` }) : t({ en: "nothing due", hi: "कुछ बाकी नहीं", bn: "বাকি নেই" })}${r.disputed ? " " + codeText(x, "DUE_DISPUTED") : ""}`; };
      if (n.customer) return row(n.customer as Rec) + extra;
      if (Array.isArray(n.matches)) return (n.matches as Rec[]).map(row).join(" · ") + extra;
      const owing = (n.owing ?? []) as Rec[];
      if (!owing.length) return none({ en: "Nobody owes you anything.", hi: "किसी का कुछ बाकी नहीं।", bn: "কারও কোনো বাকি নেই।" });
      return t({ en: `Total due ${m(x, n.totalDuePaise)} from ${count(n.owingCount)} ${num(n.owingCount) === 1 ? "customer" : "customers"}. Most first: `, hi: `कुल बाकी ${m(x, n.totalDuePaise)}, ${count(n.owingCount)} ग्राहकों से। सबसे ज़्यादा: `, bn: `মোট বাকি ${m(x, n.totalDuePaise)}, ${count(n.owingCount)} জনের কাছে। সবচেয়ে বেশি: ` }) + owing.slice(0, 5).map(row).join(" · ") + extra;
    }
    case "GET_STOCK": {
      if (!lines.length) return none({ en: "Nothing is low on stock.", hi: "कोई सामान कम नहीं है।", bn: "কোনো মাল কম নেই।" });
      return lines.slice(0, 8).map((r) => `${pname(x, r.productId, r.name)}: ${pq(x, r.productId, r.stockBase)}${r.low ? t({ en: " (low)", hi: " (कम)", bn: " (কম)" }) : ""}`).join(" · ") + extra;
    }
    case "GET_SALES":
      if (ask.focus === "cash") return t({ en: `${when}: ${m(x, n.receivedCashPaise)} came in cash (sales and old dues).`, hi: `${when}: ${m(x, n.receivedCashPaise)} नकद मिले (बिक्री और पुराना बाकी)।`, bn: `${when}: নগদ ${m(x, n.receivedCashPaise)} এসেছে (বিক্রি ও পুরনো বাকি)।` }) + cashBack + oldBack + notWritten + extra;
      if (ask.focus === "upi") return t({ en: `${when}: ${m(x, n.receivedUpiPaise)} came by UPI, as you told me. The bank is not checked.`, hi: `${when}: ${m(x, n.receivedUpiPaise)} UPI से मिले, जैसा आपने बताया। बैंक से जाँच नहीं हुई।`, bn: `${when}: UPI-তে ${m(x, n.receivedUpiPaise)} এসেছে, আপনার কথা অনুযায়ী। ব্যাংকে যাচাই হয়নি।` }) + upiBack + lostUpi + oldBack + notWritten + extra;
      if (ask.focus === "money") return t({ en: `${when}: ${m(x, n.cashInPaise)} came in. Cash ${m(x, n.receivedCashPaise)}, UPI ${m(x, n.receivedUpiPaise)}. Of this, ${m(x, n.collectedPaise)} was old dues.`, hi: `${when}: कुल ${m(x, n.cashInPaise)} मिले। नकद ${m(x, n.receivedCashPaise)}, UPI ${m(x, n.receivedUpiPaise)}। इसमें ${m(x, n.collectedPaise)} पुराना बाकी था।`, bn: `${when}: মোট ${m(x, n.cashInPaise)} এসেছে। নগদ ${m(x, n.receivedCashPaise)}, UPI ${m(x, n.receivedUpiPaise)}। এর মধ্যে ${m(x, n.collectedPaise)} পুরনো বাকি।` }) + cashBack + upiBack + oldBack + lostUpi + notWritten + extra;
      if (ask.focus === "credit") return t({ en: `${when}: ${m(x, n.newCreditPaise)} went on udhaar.`, hi: `${when}: ${m(x, n.newCreditPaise)} उधार गया।`, bn: `${when}: ${m(x, n.newCreditPaise)} বাকিতে গেছে।` }) + extra;
      if (ask.days || ask.focus) return !num(n.bills) ? t({ en: `${when}: no sales written yet.`, hi: `${when}: अभी कोई बिक्री नहीं लिखी।`, bn: `${when}: এখনো কোনো বিক্রি লেখা হয়নি।` }) + (num(n.cashInPaise) ? t({ en: ` ${m(x, n.collectedPaise)} of old dues came in.`, hi: ` पुराने बाकी के ${m(x, n.collectedPaise)} मिले।`, bn: ` পুরনো বাকির ${m(x, n.collectedPaise)} এসেছে।` }) : "") + cashBack + upiBack + oldBack + extra
        : t({ en: `${when}: sales ${m(x, n.salesPaise)} in ${count(n.bills)} ${num(n.bills) === 1 ? "bill" : "bills"}. ${m(x, n.cashSalesPaise)} was paid and ${m(x, n.newCreditPaise)} went on udhaar.`, hi: `${when}: बिक्री ${m(x, n.salesPaise)}, ${count(n.bills)} बिल। ${m(x, n.cashSalesPaise)} मिल गए, ${m(x, n.newCreditPaise)} उधार गया।`, bn: `${when}: বিক্রি ${m(x, n.salesPaise)}, ${count(n.bills)}টি বিল। ${m(x, n.cashSalesPaise)} পাওয়া গেছে, ${m(x, n.newCreditPaise)} বাকি।` })
          + t({ en: ` All money in: cash ${m(x, n.receivedCashPaise)}, UPI ${m(x, n.receivedUpiPaise)}.`, hi: ` कुल पैसे आए: नकद ${m(x, n.receivedCashPaise)}, UPI ${m(x, n.receivedUpiPaise)}।`, bn: ` মোট টাকা এসেছে: নগদ ${m(x, n.receivedCashPaise)}, UPI ${m(x, n.receivedUpiPaise)}।` })
          + (num(n.collectedPaise) ? t({ en: ` ${m(x, n.collectedPaise)} of that was old dues, not a sale.`, hi: ` इसमें ${m(x, n.collectedPaise)} पुराना बाकी है, बिक्री नहीं।`, bn: ` এর মধ্যে ${m(x, n.collectedPaise)} পুরনো বাকি, বিক্রি নয়।` }) : "") + cashBack + upiBack + oldBack + lostUpi + notWritten + extra;
      return t({ en: `Sales ${m(x, n.salesPaise)} in ${x.nd(String(num(n.bills) ?? 0))} bills. New udhaar ${m(x, n.newCreditPaise)}. Money received (cash and UPI) ${m(x, n.cashInPaise)}, of which old dues ${m(x, n.collectedPaise)}.`, hi: `बिक्री ${m(x, n.salesPaise)}, ${x.nd(String(num(n.bills) ?? 0))} बिल। नया उधार ${m(x, n.newCreditPaise)}। पैसे मिले (नकद और UPI) ${m(x, n.cashInPaise)}, इसमें पुराना बाकी ${m(x, n.collectedPaise)}।`, bn: `বিক্রি ${m(x, n.salesPaise)}, ${x.nd(String(num(n.bills) ?? 0))}টি বিল। নতুন বাকি ${m(x, n.newCreditPaise)}। টাকা পাওয়া (নগদ ও UPI) ${m(x, n.cashInPaise)}, এর মধ্যে পুরনো বাকি ${m(x, n.collectedPaise)}।` }) + gave(n.moneyBackPaise, n.netMoneyPaise, null) + extra;
    case "GET_PROFIT":
      if (num(n.revenuePaise) && !num(n.costedRevenuePaise)) return t({ en: `${when}: I cannot tell the profit. No buying cost is written for what was sold. Write the cost when stock arrives.`, hi: `${when}: मुनाफ़ा नहीं बता सकती। जो बिका उसका ख़रीद भाव नहीं लिखा है। माल आने पर ख़रीद भाव लिखो।`, bn: `${when}: লাভ বলতে পারছি না। যা বিক্রি হয়েছে তার কেনা দাম লেখা নেই। মাল এলে কেনা দাম লেখো।` });
      return `${when}: ` + t({ en: `Sales ${m(x, n.revenuePaise)}. Profit on items with a known cost: ${m(x, n.profitOnCostedPaise)}.`, hi: `बिक्री ${m(x, n.revenuePaise)}। जिन सामान का ख़रीद भाव पता है, उन पर मुनाफ़ा: ${m(x, n.profitOnCostedPaise)}।`, bn: `বিক্রি ${m(x, n.revenuePaise)}। যেসব জিনিসের কেনা দাম জানা, তাতে লাভ: ${m(x, n.profitOnCostedPaise)}।` }) + extra;
    case "LOOKUP_PRODUCT": {
      const p = (n.product ?? {}) as Rec, b = x.book.products.get(str(p.productId) || str(ask.productId)); if (!b) return none({ en: "I could not find that item.", hi: "वह सामान नहीं मिला।", bn: "সেই জিনিস পাওয়া যায়নি।" });
      const unit = b.baseUnit === "pc" ? b.unitLabel : b.baseUnit === "g" ? "kg" : "L", left = x.qty(x.book.stock.get(b.productId)?.value ?? 0, b);
      return t({ en: `${pname(x, b.productId)}: your price is ${x.money(b.ratePaise)} per ${unit}. ${left} in stock.`, hi: `${pname(x, b.productId)}: आपका भाव ${x.money(b.ratePaise)} प्रति ${unit}। माल में ${left}।`, bn: `${pname(x, b.productId)}: আপনার দাম ${x.money(b.ratePaise)} প্রতি ${unit}। মালে ${left}।` });
    }
    case "SEND_REMINDER":
      if (!lines.length) return none({ en: "Nobody here owes you, so there is no reminder to write.", hi: "किसी का बाकी नहीं, इसलिए याद दिलाने को कुछ नहीं।", bn: "কারও বাকি নেই, তাই মনে করানোর কিছু নেই।" });
      return t({ en: "I only write the message; nothing was sent. ", hi: "मैं सिर्फ़ संदेश लिखती हूँ; कुछ भेजा नहीं गया। ", bn: "আমি শুধু মেসেজ লিখি; কিছু পাঠানো হয়নি। " }) + lines.slice(0, 3).map((r) => `${str(r.name)}: “${str(r.text)}”`).join(" ");
    case "SUMMARY": {
      const z = (data ?? {}) as Record<string, { numbers?: Rec; lines?: Rec[] } | null>, low = z.low?.lines ?? [], dues = z.dues?.numbers ?? {}, pr = z.profit?.numbers, soon = (z.expiry?.lines ?? []).filter((r) => num(r.daysLeft) !== null);
      return [answerText(x, "GET_SALES", z.sales, { ...ask, focus: "sales" }),
        pr && num(pr.costedRevenuePaise) ? t({ en: `Profit on items with a known cost: ${m(x, pr.profitOnCostedPaise)}.`, hi: `जिनका ख़रीद भाव पता है, उन पर मुनाफ़ा: ${m(x, pr.profitOnCostedPaise)}।`, bn: `যেগুলোর কেনা দাম জানা, তাতে লাভ: ${m(x, pr.profitOnCostedPaise)}।` }) : "",
        num(dues.totalDuePaise) ? t({ en: `Customers owe ${m(x, dues.totalDuePaise)} in all.`, hi: `ग्राहकों से कुल ${m(x, dues.totalDuePaise)} लेने हैं।`, bn: `গ্রাহকদের কাছে মোট ${m(x, dues.totalDuePaise)} বাকি।` }) : "",
        low.length ? t({ en: `Low stock: ${low.slice(0, 3).map((r) => pname(x, r.productId, r.name)).join(", ")}${low.length > 3 ? " and more" : ""}.`, hi: `कम माल: ${low.slice(0, 3).map((r) => pname(x, r.productId, r.name)).join(", ")}${low.length > 3 ? " और भी" : ""}।`, bn: `কম মাল: ${low.slice(0, 3).map((r) => pname(x, r.productId, r.name)).join(", ")}${low.length > 3 ? " আরও" : ""}।` }) : t({ en: "No item is low.", hi: "कोई सामान कम नहीं।", bn: "কোনো মাল কম নেই।" }),
        soon.length ? t({ en: `Check the date on ${pname(x, soon[0].productId, soon[0].name)}.`, hi: `${pname(x, soon[0].productId, soon[0].name)} की तारीख़ देखो।`, bn: `${pname(x, soon[0].productId, soon[0].name)}-এর তারিখ দেখো।` }) : ""].filter(Boolean).join(" ");
    }
    case "GET_EXPIRY": {
      // an undated batch of an item whose expiry the shop does not track is not "close to its date"
      const rows = lines.filter((r) => num(r.daysLeft) !== null || x.book.products.get(str(r.productId))?.expiryTracked);
      if (ask.expired) {
        const gone = rows.filter((r) => (num(r.daysLeft) ?? 0) < 0);
        return gone.length ? t({ en: "Date already passed, do not sell: ", hi: "तारीख़ निकल चुकी है, मत बेचो: ", bn: "তারিখ পেরিয়ে গেছে, বিক্রি কোরো না: " }) + gone.slice(0, 8).map((r) => `${pname(x, r.productId, r.name)} (${pq(x, r.productId, r.qty)})`).join(" · ") : none({ en: "Nothing has passed its date, from the dates that were written down.", hi: "लिखी गई तारीख़ों के हिसाब से किसी की तारीख़ नहीं निकली।", bn: "লেখা তারিখ অনুযায়ী কিছুর তারিখ পেরোয়নি।" });
      }
      if (!rows.length) return none({ en: "No batch is close to its date, from the dates that were written down.", hi: "लिखी गई तारीख़ों के हिसाब से कोई बैच अपनी तारीख़ के पास नहीं है।", bn: "লেখা তারিখ অনুযায়ী কোনো ব্যাচ তারিখের কাছে নেই।" });
      return rows.slice(0, 6).map((r) => { const dl = num(r.daysLeft); return `${pname(x, r.productId, r.name)} (${pq(x, r.productId, r.qty)}): ${dl === null ? t({ en: "date not known", hi: "तारीख़ पता नहीं", bn: "তারিখ জানা নেই" }) : dl < 0 ? t({ en: "date passed", hi: "तारीख़ निकल गई", bn: "তারিখ পেরিয়ে গেছে" }) : t({ en: `${dl} days left`, hi: `${x.nd(String(dl))} दिन बचे`, bn: `${x.nd(String(dl))} দিন বাকি` })}${r.needsReview ? t({ en: " (check the pack)", hi: " (पैकेट देखो)", bn: " (প্যাকেট দেখো)" }) : ""}`; }).join(" · ");
    }
    case "GET_REORDER":
      if (!lines.length) return none({ en: "No order suggestions right now. Suggestions need a few days of sales; the Report screen shows why.", hi: "अभी मँगाने का कोई सुझाव नहीं। सुझाव के लिए कुछ दिन की बिक्री चाहिए; रिपोर्ट स्क्रीन पर कारण दिखेगा।", bn: "এখন আনার কোনো পরামর্শ নেই। পরামর্শের জন্য কয়েক দিনের বিক্রি লাগে; রিপোর্ট স্ক্রিনে কারণ দেখা যাবে।" });
      return t({ en: "Suggestions from past sales (you decide): ", hi: "पिछली बिक्री से सुझाव (फ़ैसला आपका): ", bn: "আগের বিক্রি থেকে পরামর্শ (সিদ্ধান্ত আপনার): " }) + lines.slice(0, 6).map((r) => `${pname(x, r.productId, r.name)}: ${pq(x, r.productId, r.recommendedQty)}`).join(" · ");
    case "GET_PRODUCT_PERFORMANCE": {
      const top = lines.filter((l) => l.kind === "top"), slow = lines.filter((l) => l.kind === "not_sold");
      if (ask.productId) {
        const r = top.find((l) => l.productId === ask.productId), name = pname(x, ask.productId);
        return r ? t({ en: `${when}: ${pq(x, r.productId, r.qtyBase)} of ${name} sold, for ${m(x, r.revenuePaise)}.`, hi: `${when}: ${name} ${pq(x, r.productId, r.qtyBase)} बिका, ${m(x, r.revenuePaise)} का।`, bn: `${when}: ${name} ${pq(x, r.productId, r.qtyBase)} বিক্রি হয়েছে, ${m(x, r.revenuePaise)}।` })
          : (num(n.productsSold) ?? 0) > top.length ? none({ en: "Please open the Report screen for this item.", hi: "इस सामान के लिए रिपोर्ट स्क्रीन खोलो।", bn: "এই জিনিসের জন্য রিপোর্ট স্ক্রিন খোলো।" })
          : t({ en: `${when}: no ${name} sold.`, hi: `${when}: ${name} नहीं बिका।`, bn: `${when}: ${name} বিক্রি হয়নি।` });
      }
      if (ask.worst && (slow.length || top.length)) return (slow.length ? t({ en: "In stock but not sold: ", hi: "माल में है पर बिका नहीं: ", bn: "মালে আছে কিন্তু বিক্রি হয়নি: " }) + slow.slice(0, 6).map((r) => pname(x, r.productId, r.name)).join(", ") + ". " : "")
        + (top.length && (num(n.productsSold) ?? 0) <= top.length ? t({ en: "Sold least: ", hi: "सबसे कम बिका: ", bn: "সবচেয়ে কম বিক্রি: " }) + top.slice(-3).reverse().map((r) => `${pname(x, r.productId, r.name)} ${m(x, r.revenuePaise)}`).join(" · ") : "");
      if (!top.length) return none({ en: "No sales in this period.", hi: "इस समय में कोई बिक्री नहीं।", bn: "এই সময়ে কোনো বিক্রি নেই।" });
      return t({ en: "Selling best: ", hi: "सबसे ज़्यादा बिका: ", bn: "সবচেয়ে বেশি বিক্রি: " }) + top.slice(0, 5).map((r) => `${pname(x, r.productId, r.name)} ${m(x, r.revenuePaise)}`).join(" · ")
        + (slow.length ? t({ en: ". Not sold: ", hi: "। नहीं बिका: ", bn: "। বিক্রি হয়নি: " }) + slow.slice(0, 5).map((r) => pname(x, r.productId, r.name)).join(", ") : "");
    }
    case "GET_SYNC":
      return t({ en: `${x.nd(String(num(n.pending) ?? 0))} entries waiting to be sent, ${x.nd(String(num(n.rejected) ?? 0))} need a look, ${x.nd(String(num(n.openConflicts) ?? 0))} wait for the owner to decide.`, hi: `${x.nd(String(num(n.pending) ?? 0))} एंट्री भेजनी बाकी, ${x.nd(String(num(n.rejected) ?? 0))} देखनी हैं, ${x.nd(String(num(n.openConflicts) ?? 0))} पर मालिक का फ़ैसला बाकी।`, bn: `${x.nd(String(num(n.pending) ?? 0))}টি এন্ট্রি পাঠানো বাকি, ${x.nd(String(num(n.rejected) ?? 0))}টি দেখতে হবে, ${x.nd(String(num(n.openConflicts) ?? 0))}টি মালিকের সিদ্ধান্তের অপেক্ষায়।` });
    case "CANCEL":
      return t({ en: "Okay, cancelled. Nothing was saved.", hi: "ठीक है, रद्द। कुछ सेव नहीं हुआ।", bn: "ঠিক আছে, বাতিল। কিছু সেভ হয়নি।" });
    case "HELP":
      if (ask.greeting) return greeting(x);
      return t({ en: "You can tell me a sale (\"2 Maggi cash\"), udhaar (\"Ramesh ko 2 Maggi udhaar\"), a payment (\"Ramesh ne 500 diye\"), stock that arrived, or ask \"Ramesh ka kitna baaki hai\", \"aaj ki bikri\", \"kya mangana hai\". I always show you first; nothing is saved until you press Yes.", hi: "आप बिक्री (\"2 मैगी नकद\"), उधार (\"रमेश को 2 मैगी उधार\"), पैसे मिले (\"रमेश ने 500 दिए\"), माल आया बता सकते हो, या पूछो \"रमेश का कितना बाकी है\", \"आज की बिक्री\", \"क्या मँगाना है\"। मैं पहले दिखाती हूँ; हाँ दबाने तक कुछ सेव नहीं होता।", bn: "আপনি বিক্রি, বাকি, টাকা পাওয়া বা মাল আসার কথা বলতে পারেন, কিংবা জিজ্ঞেস করুন কার কত বাকি, আজকের বিক্রি। বাংলায় এখন শুধু জিজ্ঞেস করা যায়, কিছু লেখা যায় না। হ্যাঁ চাপার আগে কিছু সেভ হয় না।" });
    default:
      return t({ en: "Here is what I found. Please open the matching screen for the details.", hi: "यह मिला। पूरी जानकारी के लिए वह स्क्रीन खोलो।", bn: "এটা পেয়েছি। বিস্তারিত দেখতে সেই স্ক্রিন খোলো।" });
  }
}

export const greeting = (x: Pick<Ctx, "t">) => x.t({ en: "Hello! How can I help with your shop?", hi: "नमस्ते! मैं आपकी दुकान में क्या मदद कर सकती हूँ?", bn: "নমস্কার! তোমার দোকানে কীভাবে সাহায্য করতে পারি?" });

/** Why something was not done, in everyday words. */
export function notDoneText(x: Ctx, code: string, detail?: string): string {
  const name = (detail ?? "").slice(0, 40);
  if (code === "unknown_item") return x.t({ en: `“${name}” is not in your stock list. You can add it as a new item.`, hi: `“${name}” आपके सामान में नहीं है। इसे नया सामान बनाकर जोड़ सकते हो।`, bn: `“${name}” তোমার জিনিসের তালিকায় নেই। নতুন জিনিস হিসেবে যোগ করতে পারো।` });
  if (code === "unknown_customer") return x.t({ en: `I do not know a customer called “${name}”. Check the name, or open Customers.`, hi: `“${name}” नाम का ग्राहक नहीं मिला। नाम देखो, या ग्राहक स्क्रीन खोलो।`, bn: `“${name}” নামে গ্রাহক নেই। নাম দেখো, বা গ্রাহক স্ক্রিন খোলো।` });
  const C: Record<string, LT> = {
    not_allowed: { en: "You do not have permission for this. Ask the owner.", hi: "आपको इसकी अनुमति नहीं है। मालिक से पूछो।", bn: "আপনার এর অনুমতি নেই। মালিককে জিজ্ঞেস করুন।" },
    stale_preview: { en: "The details changed before you pressed Yes. Nothing was saved. Please say it again.", hi: "हाँ दबाने से पहले जानकारी बदल गई। कुछ सेव नहीं हुआ। फिर से बोलो।", bn: "হ্যাঁ চাপার আগে তথ্য বদলে গেছে। কিছু সেভ হয়নি। আবার বলো।" },
    analytics_unavailable: { en: "Suggestions are not ready on this phone yet. Open the Report screen.", hi: "सुझाव अभी इस फ़ोन पर तैयार नहीं हैं। रिपोर्ट स्क्रीन खोलो।", bn: "পরামর্শ এখনো এই ফোনে তৈরি নয়। রিপোর্ট স্ক্রিন খোলো।" },
    not_found: { en: "I could not find that item or customer.", hi: "वह सामान या ग्राहक नहीं मिला।", bn: "সেই জিনিস বা গ্রাহক পাওয়া যায়নি।" },
    idempotency_conflict: { en: "This was already recorded differently. Nothing new was saved.", hi: "यह पहले अलग तरह से दर्ज हो चुका है। कुछ नया सेव नहीं हुआ।", bn: "এটা আগে অন্যভাবে লেখা হয়েছে। নতুন কিছু সেভ হয়নি।" },
    too_slow: { en: "This is taking too long. Nothing was changed. Please try again.", hi: "इसमें बहुत समय लग रहा है। कुछ नहीं बदला। फिर कोशिश करो।", bn: "এতে অনেক সময় লাগছে। কিছু বদলায়নি। আবার চেষ্টা করো।" },
    nothing_to_confirm: { en: "There is nothing waiting for Yes.", hi: "हाँ के लिए कुछ बाकी नहीं है।", bn: "হ্যাঁ-র জন্য কিছু অপেক্ষায় নেই।" },
    bengali_commands_not_ready: { en: "In Bengali I can answer questions, but sales and money are written with the buttons on the screen. Nothing was saved.", hi: "बांग्ला में मैं सवालों के जवाब दे सकती हूँ, पर बिक्री और पैसे स्क्रीन के बटनों से लिखो। कुछ सेव नहीं हुआ।", bn: "বাংলায় আমি প্রশ্নের উত্তর দিতে পারি, কিন্তু বিক্রি আর টাকা স্ক্রিনের বোতাম দিয়ে লেখো। কিছু সেভ হয়নি।" },
    invalid_input: { en: "Something in this does not add up. Please check and say it again.", hi: "इसमें कुछ मेल नहीं खा रहा। जाँचकर फिर बोलो।", bn: "এতে কিছু মিলছে না। দেখে আবার বলো।" },
  };
  return x.t(C[code] ?? { en: "That could not be done. Nothing was saved.", hi: "यह नहीं हो पाया। कुछ सेव नहीं हुआ।", bn: "এটা করা গেল না। কিছু সেভ হয়নি।" });
}
