// Offline rules parser: works with no model, no server, no network (it runs on the phone). Produces the same Parsed shape as the SLM.
import type { Parsed } from "./schema";
import { UNIT_ALIASES, isQtyWord, quantityMilli, roman } from "./normalize";
import { asciiDigits } from "@/lib/retail/money";

const T = (s: string) => asciiDigits(s.toLowerCase()).replace(/[₹]/g, " ₹ ").replace(/[,.!?।]+(?=\s|$)/g, " ").replace(/\s+/g, " ").trim();
const has = (s: string, re: RegExp) => re.test(s);

const CANCEL = /\b(cancel|rehne do|rahne do|chhod do|chod do|ruko|stop|nahi chahiye|mat karo)\b|रद्द|रहने दो|रुको|छोड़ दो|रहने/;
const UDHAAR = /\b(udhaar|udhar|uddhar|baaki|baki|credit|khate|khata|khaate|on credit|later|baad me|baad mein|naam pe|naam par|naam se|ke naam)\b|उधार|उधर|बाकी|खाते|बाद में|नाम पे|नाम पर/;
const PAID = /\b(mile|mil gaye|mila|diye|diya|jama|received|paid|pay kiya|de gaya|de gayi|wapas diye|return kiye|laute|collected|payment)\b|मिले|मिला|दिए|जमा|वापस दिए|चुकाए/;
const STOCKIN = /\b(aaya|aaye|aayi|mangwaya|mangaya|mangwa|maal aaya|stock aaya|stock in|restock|received stock|add stock|delivery|laaya|laya|arrived|arrive|came in|aa gaya|aa gayi|aa gaye|pahunch gaya)\b|माल आया|आया|आए|आई|आयी|आये|मंगवाया|लाया|स्टॉक आया/;
const SELL = /\b(becho|beche|becha|bech|bechna|bikri|sold|sell|sale|de do|dena|de dena|dedo|do de|diya|dijiye|chahiye|nikalo|likh do|likh lo|likh de|likho)\b|बेचो|बेचा|बेचना|बिक्री|दे दो|दीजिए|चाहिए|निकालो|लिख दो|लिख लो|लिखो/;
const Q_DUES = /\b(baaki|baki|udhaar|udhar)\b.*\b(batao|bata do|bataiye|dikhao|dikha do|kitna)\b|(बाकी|उधार).*(बताओ|दिखाओ)|(kitna|kitne|how much|what).*(baaki|baki|udhaar|udhar|owe|owes|due)|(baaki|baki|udhaar|udhar).*(kitna|kitne|how much)|कितना.*(बाकी|उधार)|(बाकी|उधार).*कितना/;
const Q_STOCK = /\bwhat(?:'s| is) left\b|\bhow much .* left\b|(kitna|kitni|kitne|how many|how much).*(bacha|bachi|bache|left|stock|hai|in stock)|stock.*(kitna|kitni|how)|कितना.*(बचा|बची|स्टॉक)|(बचा|स्टॉक).*कितना/;
const Q_SUMMARY = /\b(kitna|kitni|how much)\b.*\b(bika|bikri|becha|sold)\b.*\b(aaj|today)\b|\b(aaj|today)\b.*\b(kitna|kitni|how much)\b.*\b(bika|bikri|becha|sold)\b|आज.*कितना.*(बिका|बिक्री)|\b(aaj|today|todays|today's|din ka|summary|hisaab|hisab|sales today)\b.*\b(bikri|sale|sales|hisaab|hisab|summary|collection|kamai)\b|\b(bikri|sales|collection|summary)\b.*\b(aaj|today)\b|आज.*(बिक्री|हिसाब)|दिन का हिसाब/;
const Q_LOW = /\b(low stock|kam bacha|kam hai|khatam|running low|kya kam|out of stock|stock kam)\b|कम बचा|खतम|ख़त्म|कम स्टॉक/;
const Q_CONFLICT = /\b(conflict|dispute|vivad|vivaad|farak|difference|kyu alag|kyon alag|explain|samjhao)\b|विवाद|फ़र्क|फर्क|अलग क्यों|समझाओ/;

const STOP = new Set(["aur", "and", "ko", "ne", "se", "ka", "ke", "ki", "ek", "to", "for", "of", "the", "on", "in", "me", "mein", "ye", "wo", "please", "kar", "karo", "de", "dena", "do", "dedo", "udhaar", "udhar", "credit", "khate", "bech", "becho", "sell", "sold", "baki", "baaki", "likh", "likho", "add", "ji", "bhai", "भाई", "जी", "और", "को", "ने", "से", "का", "के", "की", "में", "दे", "दो", "उधार", "बेचो", "लिख", "कर", "करो", "खाते"]);
const VERBS = new Set(["nikalo", "nikal", "arrived", "arrive", "sold", "paid", "hain", "hai", "आया", "आई", "आए", "आयी", "आये", "बेचा", "बेचो", "बेचना", "निकालो", "दिए", "मिले", "लिखो", "mangwaya", "mangaya", "gaya", "aa", "pahunch", "likh", "dena", "bech", "becho", "hui", "aaya", "aaye", "mile", "diye", "jama", "kiye"]);
const QTYW_OLD = /^(\d+([.,]\d+)?|ek|do|teen|char|chaar|paanch|panch|chhe|chhah|saat|sat|aath|nau|das|gyarah|barah|bees|pachees|tees|pachas|aadha|adha|aadhi|half|paav|pav|dedh|dhai|adhai|sawa|quarter|one|two|three|four|five|six|seven|eight|nine|ten|a|an|एक|दो|तीन|चार|पाँच|पांच|छह|सात|आठ|नौ|दस|बारह|पंद्रह|बीस|पच्चीस|तीस|पचास|आधा|आधी|आधे|पाव|डेढ़|डेढ|ढाई|सवा|सौ|sau|hundred|hazaar|हज़ार)$/;
const QTYW = { test: (w: string) => QTYW_OLD.test(w) || isQtyWord(w) };

export type Rule = { parsed: Parsed; confident: boolean };

export function parseRules(raw: string): Rule {
  const s = T(raw);
  const base: Parsed = { intent: "unknown", customerText: null, items: [], amountText: null, needsClarification: false };
  if (!s) return { parsed: base, confident: false };
  if (has(s, CANCEL) && s.split(" ").length <= 5) return { parsed: { ...base, intent: "cancel" }, confident: true };
  if (has(s, Q_SUMMARY)) return { parsed: { ...base, intent: "daily_summary" }, confident: true };
  if (has(s, Q_LOW)) return { parsed: { ...base, intent: "low_stock" }, confident: true };
  if (has(s, Q_CONFLICT) && !/\d/.test(s)) return { parsed: { ...base, intent: "explain_conflict" }, confident: true };

  const toks = s.split(" ");
  const isDo = (i: number) => toks[i] === "do" && /^(de|kar|karo|bech|becho|likh)$/.test(toks[i - 1] ?? "");
  // amount: a number with a rupee marker, or a number next to a "paid" verb and no unit
  let amountText: string | null = null;
  const rs = /(?:₹\s*|rs\.?\s*)(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:₹|rs|rupaye|rupaya|rupees?|रुपये|रुपया|रु)\b|(\d+(?:\.\d+)?)\s*(?:रुपये|रुपया)/.exec(s);
  if (rs) amountText = rs[1] ?? rs[2] ?? rs[3];

  const parseItems = (): Parsed["items"] => {
    const items: Parsed["items"] = [];
    for (let i = 0; i < toks.length; i++) {
      if (!QTYW.test(toks[i]) || isDo(i) || toks[i] === "₹") continue;
      if (amountText && toks[i] === amountText) continue;
      let j = i; const q: string[] = [];
      while (j < toks.length && QTYW.test(toks[j]) && !isDo(j)) { q.push(toks[j]); j++; }
      let unit: string | null = null;
      if (j < toks.length && UNIT_ALIASES[toks[j]] !== undefined) { unit = UNIT_ALIASES[toks[j]]; j++; }
      if (toks[j] === "ka" || toks[j] === "ke" || toks[j] === "of") j++;
      const name: string[] = [];
      while (j < toks.length && !STOP.has(toks[j]) && !VERBS.has(toks[j]) && !QTYW.test(toks[j]) && toks[j] !== "₹" && !has(toks[j], /^(udhaar|mile|diye|aaya|aaye)$/)) { name.push(toks[j]); j++; }
      if (name.length) items.push({ productText: name.join(" "), quantityText: q.join(" "), unit });
      i = j - 1;
    }
    if (!items.length) { // name first: "chai patti 500 g mangwaya", "Maggi 2 packet"
      let buf: string[] = [];
      for (let i = 0; i < toks.length; i++) {
        const w = toks[i];
        if (QTYW.test(w) && buf.length) {
          const q: string[] = []; let j = i;
          while (j < toks.length && QTYW.test(toks[j])) { q.push(toks[j]); j++; }
          const unit = toks[j] && UNIT_ALIASES[toks[j]] ? UNIT_ALIASES[toks[j]] : null;
          items.push({ productText: buf.join(" "), quantityText: q.join(" "), unit }); buf = []; i = unit ? j : j - 1;
        } else if (!STOP.has(w) && !VERBS.has(w) && !QTYW.test(w) && !UNIT_ALIASES[w] && w !== "₹") buf.push(w);
        else buf = [];
      }
    }
    return items;
  };

  const custBefore = (re: RegExp): string | null => {
    const m = re.exec(s); if (!m) return null;
    const left = s.slice(0, m.index).trim().split(" ").filter((w) => !STOP.has(w) && !QTYW.test(w) && w !== "₹" && !UNIT_ALIASES[w]);
    return left.length ? left.slice(-2).join(" ") : null;
  };
  const custAfter = (re: RegExp): string | null => {
    const m = re.exec(s); if (!m) return null;
    const right = s.slice(m.index + m[0].length).trim().split(" ").filter((w) => !STOP.has(w) && !QTYW.test(w) && !has(w, /^(on|udhaar|credit|rupaye|rs)$/));
    return right.length ? right[0] : null;
  };

  const items = parseItems();
  const lookupName = () => { const e = /\bdoes (\w+) owe\b/.exec(s); if (e) return e[1]; const m = /\b(?:of|for|ka|ki)\s+([a-z\u0900-\u097f]+)|^([a-z\u0900-\u097f]+)\s+(?:ka|ki|ke|ne|ko)\b/.exec(s); return m ? (m[1] ?? m[2]) : null; };

  if (has(s, Q_DUES)) return { parsed: { ...base, intent: "lookup_dues", customerText: lookupName() || custBefore(/\b(kitna|how much)\b|कितना/) || null }, confident: true };
  if (has(s, Q_STOCK)) { const it = items[0]?.productText ?? lookupName() ?? s.replace(/\b(kitna|kitni|kitne|bacha|bachi|bache|hai|stock|hain|how many|how much|left|in|is|are|the|of)\b|कितना|बचा|बची|स्टॉक|है/g, "").trim(); return { parsed: { ...base, intent: "lookup_stock", items: it ? [{ productText: it, quantityText: null, unit: null }] : [] }, confident: !!it }; }

  if (has(s, STOCKIN) && items.length && !has(s, UDHAAR)) return { parsed: { ...base, intent: "stock_in", items }, confident: true };

  const bareNum = (() => { const q: string[] = []; for (let i = 0; i < toks.length; i++) { if (QTYW.test(toks[i]) && !isDo(i)) { q.push(toks[i]); } else if (q.length) break; } return q.length ? q.join(" ") : null; })();
  if (has(s, PAID) && !items.some((i) => i.unit) && (amountText || bareNum)) {
    const amt = amountText ?? bareNum;
    const cust = custBefore(/\b(ne|se|ka|ki|paid|pays|gave)\b|को|ने|से/) ?? custAfter(/\bfrom\b/) ?? null;
    return { parsed: { ...base, intent: "payment_received", customerText: cust, amountText: amt, needsClarification: !cust }, confident: !!(amt && cust) };
  }
  if (items.length && (has(s, SELL) || has(s, UDHAAR))) {
    const udhaar = has(s, UDHAAR);
    const cust = custAfter(/\b(?:to|for|give|gave)\b/) ?? custBefore(/\bko\b|को/) ?? custBefore(/\bke (?:khate|khaate|khata|naam)\b|के खाते|के नाम/);
    return { parsed: { ...base, intent: udhaar ? "credit_sale" : "sale", customerText: cust, items, amountText, needsClarification: udhaar && !cust }, confident: items.every((i) => i.quantityText) };
  }
  if (udhaarOnly(s) && amountText) return { parsed: { ...base, intent: "credit_sale", customerText: custBefore(/\bko\b|को/), amountText }, confident: false };
  void roman;
  return { parsed: base, confident: false };
}
const udhaarOnly = (s: string) => has(s, UDHAAR);
export { quantityMilli };
