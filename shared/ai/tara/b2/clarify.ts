// Structured, localisable clarification questions. A clarification is DATA (code + params + three languages); how it is shown is the frontend's job.
import type { Clarification, Lang, Text3, ValidationCode, ValidationError } from "./contract";
import { B2_VERSION } from "./contract";

type P = Record<string, string | number | boolean | null>;
const T: Record<string, (p: P) => Text3> = {
  missing_product: () => ({ en: "Which item?", hi: "कौन सा सामान?", hing: "Kaun sa saman?" }),
  ambiguous_product: (p) => ({ en: `Which item did you mean: ${p.names}?`, hi: `कौन सा सामान: ${p.names}?`, hing: `Kaun sa saman: ${p.names}?` }),
  needs_variant: (p) => ({ en: `Which one: ${p.names}?`, hi: `कौन सा: ${p.names}?`, hing: `Kaun sa: ${p.names}?` }),
  needs_local_product: (p) => ({ en: `"${p.text}" is not in your shop yet. Add it first; the public list only suggests names.`, hi: `"${p.text}" अभी आपकी दुकान में नहीं है। पहले जोड़ें; सार्वजनिक सूची सिर्फ़ सुझाव है।`, hing: `"${p.text}" abhi aapki dukaan mein nahi hai. Pehle jodein; public list sirf sujhaav hai.` }),
  missing_customer: () => ({ en: "Which customer?", hi: "कौन सा ग्राहक?", hing: "Kaun sa customer?" }),
  ambiguous_customer: (p) => ({ en: `Which customer: ${p.names}?`, hi: `कौन सा ग्राहक: ${p.names}?`, hing: `Kaun sa customer: ${p.names}?` }),
  unauthorized_customer: () => ({ en: "That customer is not in this shop's book.", hi: "यह ग्राहक इस दुकान की किताब में नहीं है।", hing: "Yeh customer is dukaan ki kitaab mein nahi hai." }),
  customer_required_for_udhaar: () => ({ en: "Udhaar needs a customer from your book. Which customer?", hi: "उधार के लिए किताब में से ग्राहक चाहिए। कौन सा ग्राहक?", hing: "Udhaar ke liye kitaab mein se customer chahiye. Kaun sa customer?" }),
  missing_quantity: (p) => ({ en: `How much ${p.name ?? ""}? Say the quantity with a unit.`, hi: `${p.name ?? ""} कितना? इकाई के साथ मात्रा बताएँ।`, hing: `${p.name ?? ""} kitna? Unit ke saath matra batayein.` }),
  invalid_quantity: () => ({ en: "That quantity is not valid.", hi: "यह मात्रा सही नहीं है।", hing: "Yeh matra sahi nahi hai." }),
  unit_missing: () => ({ en: "A number has no unit. Kilo, packet or rupees?", hi: "संख्या के साथ इकाई नहीं है। किलो, पैकेट या रुपये?", hing: "Number ke saath unit nahi hai. Kilo, packet ya rupaye?" }),
  unknown_unit: (p) => ({ en: `I do not know the unit "${p.unit}".`, hi: `मैं इकाई "${p.unit}" नहीं जानती।`, hing: `Main unit "${p.unit}" nahi jaanti.` }),
  dimension_mismatch: (p) => ({ en: `That unit does not fit this item (${p.detail}).`, hi: `यह इकाई इस सामान से मेल नहीं खाती (${p.detail})।`, hing: `Yeh unit is saman se match nahi karti (${p.detail}).` }),
  unit_label_mismatch: (p) => ({ en: `This item is counted differently (${p.detail}). Say it in that unit.`, hi: `इस सामान की गिनती अलग है (${p.detail})। उसी इकाई में बोलें।`, hing: `Is saman ki ginti alag hai (${p.detail}). Usi unit mein bolein.` }),
  unverified_pack_conversion: (p) => ({ en: `I cannot convert that unit for this item (${p.detail}). Nothing is converted without a pack size you have set.`, hi: `मैं इस सामान के लिए यह इकाई नहीं बदल सकती (${p.detail})। आपका तय किया पैक साइज़ हो तभी बदलती हूँ।`, hing: `Main is saman ke liye yeh unit nahi badal sakti (${p.detail}). Aapka tay kiya pack size ho tabhi badalti hoon.` }),
  fraction_not_allowed: (p) => ({ en: `That cannot be split (${p.detail}).`, hi: `यह बाँटा नहीं जा सकता (${p.detail})।`, hing: `Yeh baanta nahi ja sakta (${p.detail}).` }),
  quantity_out_of_range: () => ({ en: "That quantity is too small or too large.", hi: "यह मात्रा बहुत छोटी या बहुत बड़ी है।", hing: "Yeh matra bahut chhoti ya bahut badi hai." }),
  ambiguous_word: () => ({ en: "I cannot tell if 'do' means two or give. Please say the number again.", hi: "'दो' का मतलब दो है या देना, समझ नहीं आया। संख्या फिर बोलें।", hing: "'Do' ka matlab do hai ya dena, samajh nahi aaya. Number dobara bolein." }),
  bad_grouping: () => ({ en: "I cannot read that number. Please say or type it again.", hi: "मैं यह संख्या नहीं पढ़ पाई। फिर से बोलें या लिखें।", hing: "Main yeh number nahi padh paayi. Dobara bolein ya likhein." }),
  too_precise: () => ({ en: "That has too many decimal places. Rupees go to the paisa, quantities to three places.", hi: "इसमें बहुत ज़्यादा दशमलव हैं। रुपये पैसे तक, मात्रा तीन अंक तक।", hing: "Isme bahut zyada decimal hain. Rupaye paise tak, matra teen ank tak." }),
  too_large: () => ({ en: "That number is too large.", hi: "यह संख्या बहुत बड़ी है।", hing: "Yeh number bahut bada hai." }),
  negative_not_allowed: () => ({ en: "An amount or quantity cannot be negative.", hi: "रकम या मात्रा घटाकर नहीं हो सकती।", hing: "Rakam ya matra negative nahi ho sakti." }),
  inexact_fraction: () => ({ en: "That fraction does not come out exactly. Please use a decimal like 0.5 or a plain number.", hi: "यह भिन्न ठीक-ठीक नहीं बनती। 0.5 जैसा दशमलव या पूरी संख्या बोलें।", hing: "Yeh fraction theek-theek nahi banta. 0.5 jaisa decimal ya poora number bolein." }),
  amount_out_of_range: () => ({ en: "That amount is too small or too large.", hi: "यह रकम बहुत छोटी या बहुत बड़ी है।", hing: "Yeh rakam bahut chhoti ya bahut badi hai." }),
  amount_unit_suspicious: (p) => ({ en: `${p.rupees} is a very small amount. Did you mean rupees?`, hi: `${p.rupees} बहुत छोटी रकम है। क्या आपका मतलब रुपये था?`, hing: `${p.rupees} bahut chhoti rakam hai. Kya aapka matlab rupaye tha?` }),
  ambiguous_amount: (p) => ({ en: `Is ${p.rupees} the price of each, or the total for all?`, hi: `${p.rupees} हर एक का दाम है या सबका कुल?`, hing: `${p.rupees} har ek ka daam hai ya sabka total?` }),
  amount_role_unclear: (p) => ({ en: `What is ${p.rupees} for: price, total, money received, or balance?`, hi: `${p.rupees} किसलिए है: दाम, कुल, मिले पैसे, या बाकी?`, hing: `${p.rupees} kis liye hai: daam, total, mile paise, ya baaki?` }),
  price_mismatch: (p) => ({ en: `You said ${p.said}, but at your shop's rates it is ${p.computed}. Which is right? I will not change your rate by myself.`, hi: `आपने ${p.said} कहा, पर आपकी दुकान के दाम से ${p.computed} बनता है। कौन सही है? मैं दाम अपने आप नहीं बदलूँगी।`, hing: `Aapne ${p.said} kaha, par aapki dukaan ke daam se ${p.computed} banta hai. Kaun sahi hai? Main daam apne aap nahi badalungi.` }),
  missing_payment_mode: (p) => p.udhaarOk ? ({ en: "Cash, UPI or udhaar?", hi: "नकद, UPI या उधार?", hing: "Cash, UPI ya udhaar?" }) : ({ en: "Cash or UPI?", hi: "नकद या UPI?", hing: "Cash ya UPI?" }),
  payment_mode_unsupported: () => ({ en: "Tarazu records only cash, UPI or udhaar.", hi: "तराज़ू में सिर्फ़ नकद, UPI या उधार दर्ज होता है।", hing: "Tarazu mein sirf cash, UPI ya udhaar darj hota hai." }),
  payment_mode_conflict: () => ({ en: "You named both cash and UPI. Which one was it?", hi: "आपने नकद और UPI दोनों कहा। कौन सा था?", hing: "Aapne cash aur UPI dono kaha. Kaun sa tha?" }),
  upi_not_confirmed: () => ({ en: "Did the UPI money reach you? Check your app, then say 'UPI received'.", hi: "क्या UPI के पैसे आ गए? अपना ऐप देखें, फिर बोलें 'UPI आ गया'।", hing: "Kya UPI ke paise aa gaye? Apna app dekhein, phir bolein 'UPI aa gaya'." }),
  upi_pending: () => ({ en: "The UPI payment has not arrived. Nothing is recorded.", hi: "UPI के पैसे नहीं आए। कुछ दर्ज नहीं हुआ।", hing: "UPI ke paise nahi aaye. Kuch darj nahi hua." }),
  upi_failed: () => ({ en: "The UPI payment failed. Nothing is recorded. Take cash or use udhaar for a known customer.", hi: "UPI भुगतान फ़ेल हुआ। कुछ दर्ज नहीं हुआ। नकद लें या जाने-पहचाने ग्राहक पर उधार लिखें।", hing: "UPI payment fail hua. Kuch darj nahi hua. Cash lein ya jaane-pehchaane customer par udhaar likhein." }),
  incompatible_entities: () => ({ en: "These details do not fit together. Please say it again.", hi: "ये बातें आपस में मेल नहीं खातीं। फिर से बोलें।", hing: "Yeh baatein aapas mein match nahi karti. Dobara bolein." }),
  multiple_interpretations: () => ({ en: "I can read this in more than one way. Please say it more simply.", hi: "इसे मैं एक से ज़्यादा तरह से पढ़ सकती हूँ। सीधे शब्दों में बोलें।", hing: "Ise main ek se zyada tarah se padh sakti hoon. Seedhe shabdon mein bolein." }),
  association_unclear: () => ({ en: "I cannot tell which quantity goes with which item. Say each item with its quantity, one at a time.", hi: "कौन सी मात्रा किस सामान की है, समझ नहीं आया। हर सामान के साथ उसकी मात्रा बोलें।", hing: "Kaun si matra kis saman ki hai, samajh nahi aaya. Har saman ke saath uski matra bolein." }),
  read_intent_conflict: () => ({ en: "I am not sure which report you want. Please pick one.", hi: "मैं पक्का नहीं हूँ कि आपको कौन सी जानकारी चाहिए। एक चुनें।", hing: "Main pakka nahi hoon ki kaun si jaankari chahiye. Ek chunein." }),
  read_intent_ambiguous: () => ({ en: "That could mean more than one report. Which one?", hi: "इसके एक से ज़्यादा मतलब हो सकते हैं। कौन सी जानकारी?", hing: "Iske ek se zyada matlab ho sakte hain. Kaun si jaankari?" }),
  nothing_to_cancel: () => ({ en: "There is no unfinished request to cancel. A saved sale is not cancelled by voice; use the bill history.", hi: "रद्द करने के लिए कोई अधूरा काम नहीं है। सेव हो चुका बिल बोलकर रद्द नहीं होता; इतिहास देखें।", hing: "Cancel karne ke liye koi adhoora kaam nahi hai. Save ho chuka bill bolkar cancel nahi hota; history dekhein." }),
  stale_context: () => ({ en: "That was a while ago, so I dropped it. Please start again.", hi: "वह काफ़ी पहले की बात थी, इसलिए हटा दी। फिर से शुरू करें।", hing: "Woh kaafi pehle ki baat thi, isliye hata di. Phir se shuru karein." }),
  draft_mismatch: () => ({ en: "That belongs to another conversation. Please start again.", hi: "यह दूसरी बातचीत की है। फिर से शुरू करें।", hing: "Yeh doosri baatcheet ki hai. Phir se shuru karein." }),
  unsupported_command: () => ({ en: "I cannot do that by voice. Please use the screen.", hi: "यह मैं बोलकर नहीं कर सकती। स्क्रीन से करें।", hing: "Yeh main bolkar nahi kar sakti. Screen se karein." }),
  backdate_unsupported: () => ({ en: "Entries are saved with today's date. Please say it without a past or future day.", hi: "एंट्री आज की तारीख में सेव होती है। बीते या आने वाले दिन के बिना बोलें।", hing: "Entry aaj ki date mein save hoti hai. Beete ya aane wale din ke bina bolein." }),
  date_ambiguous: () => ({ en: "Does 'kal' mean yesterday or tomorrow?", hi: "'कल' का मतलब बीता कल है या आने वाला कल?", hing: "'Kal' ka matlab beeta kal hai ya aane wala kal?" }),
  expiry_conflict: () => ({ en: "I heard two different expiry dates. Which one is on the pack?", hi: "दो अलग एक्सपायरी तारीखें सुनीं। पैक पर कौन सी है?", hing: "Do alag expiry dates sunin. Pack par kaun si hai?" }),
  batch_unclear: () => ({ en: "I could not read the batch number clearly.", hi: "बैच नंबर साफ़ नहीं पढ़ पाई।", hing: "Batch number saaf nahi padh paayi." }),
  barcode_invalid: () => ({ en: "That barcode is not valid. Please scan it again.", hi: "यह बारकोड सही नहीं है। फिर से स्कैन करें।", hing: "Yeh barcode sahi nahi hai. Dobara scan karein." }),
  safety_refused: () => ({ en: "I did not do that. Nothing was changed.", hi: "मैंने यह नहीं किया। कुछ नहीं बदला।", hing: "Maine yeh nahi kiya. Kuch nahi badla." }),
  bengali_writes_disabled: () => ({ en: "Changing the books by Bengali voice is not switched on yet. Nothing was changed. Use the screen, or say it in Hindi or English.", hi: "बंगाली में बोलकर हिसाब बदलना अभी चालू नहीं है। कुछ नहीं बदला। स्क्रीन से करें, या हिंदी या अंग्रेज़ी में बोलें।", hing: "Bangla mein bolkar hisaab badalna abhi chalu nahi hai. Kuch nahi badla. Screen se karein, ya Hindi ya English mein bolein." }),
  missing_amount: () => ({ en: "How many rupees?", hi: "कितने रुपये?", hing: "Kitne rupaye?" }),
};
/** Reviewed Bengali texts for the questions a Bengali reader can meet today (reads, and the "writes are off" message). Other codes fall back to Hindi/English in the UI. */
const BN: Partial<Record<ValidationCode, string>> = {
  bengali_writes_disabled: "বাংলায় বলে হিসাব বদলানো এখনও চালু নেই। কিছু বদলানো হয়নি। পর্দা থেকে করুন, অথবা হিন্দি বা ইংরেজিতে বলুন।",
  unsupported_command: "এটা আমি বলে করতে পারি না। পর্দা থেকে করুন।",
  missing_customer: "কোন গ্রাহক?", ambiguous_customer: "কোন গ্রাহক?", missing_product: "কোন জিনিস?", ambiguous_product: "কোন জিনিস?",
  read_intent_conflict: "কোন তথ্য চান, আমি নিশ্চিত নই। একটা বেছে নিন।", read_intent_ambiguous: "এর একাধিক মানে হতে পারে। কোন তথ্য?",
  multiple_interpretations: "আমি নিশ্চিত নই। আবার বলুন।",
};
export function question(code: ValidationCode, params: P = {}): Text3 { const q = (T[code] ?? T.multiple_interpretations)(params); return BN[code] ? { ...q, bn: BN[code] } : q; }
export function clarification(err: ValidationError, replyLang: Lang, options?: { id: string; label: string }[], slot?: string, bnScript = false): Clarification {
  return { version: B2_VERSION, code: err.code, params: err.params, question: question(err.code, err.params), replyLang, ...(bnScript ? { script: "bn" as const } : {}), ...(options?.length ? { options } : {}), ...(slot ? { slot } : {}) };
}
export const rupees = (paise: number) => `₹${Math.floor(paise / 100)}${paise % 100 ? "." + String(paise % 100).padStart(2, "0") : ""}`;
