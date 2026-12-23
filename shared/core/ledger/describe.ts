// One plain sentence per event, in the reader's language: who did what, to whom, how much.
import type { Lang } from "@/lib/store";
import { qty } from "./money";
import { inr } from "./money";
import type { Projection } from "./project";
import type { Ev } from "./types";
import { unitWord } from "./fmt";
import { refundVia } from "../shop/returns";

type Fmt = (s: string) => string;
const pick = (lang: Lang, en: string, hi: string, bn: string) => (lang === "hi" ? hi : lang === "bn" ? bn : en);

export function qtyText(book: Projection, productId: string, base: number, lang: Lang, nd: Fmt = (s) => s) {
  const p = book.products.get(productId);
  if (!p) return nd(String(base));
  const raw = qty(p.baseUnit, base, p.unitLabel);
  const m = /^(-?[\d.]+)\s*(.*)$/.exec(raw);
  return m ? `${nd(m[1])} ${unitWord(m[2], lang)}` : raw;
}
const pname = (book: Projection, id: string, lang: Lang) => { const p = book.products.get(id); return !p ? "?" : lang === "hi" && p.nameHi ? p.nameHi : p.name; };
const cname = (book: Projection, id?: string) => (id ? book.customers.get(id)?.name ?? "?" : "");

export function describe(ev: Ev, book: Projection, lang: Lang, nd: Fmt = (s) => s): { title: string; detail?: string } {
  const who = ev.actorName, m = (p: number) => nd(inr(p)), x = ev.data;
  const items = (lines: { productId: string; qtyBase: number }[]) => lines.map((l) => `${qtyText(book, l.productId, l.qtyBase, lang, nd)} ${pname(book, l.productId, lang)}`).join(", ");
  switch (x.k) {
    case "SALE": {
      const credit = x.totalPaise - x.paidPaise, c = cname(book, x.customerId);
      // the smaller bill left after a part return: the goods the customer kept, not a new sale by whoever took the return
      const head = ev.opId.startsWith("op-keep_") ? pick(lang, `Bill after a return: ${items(x.lines)}${c ? ` to ${c}` : ""}`, `वापसी के बाद का बिल: ${items(x.lines)}${c ? `, ${c}` : ""}`, `ফেরতের পর বিল: ${items(x.lines)}${c ? `, ${c}` : ""}`) : c
        ? pick(lang, `${who} sold ${items(x.lines)} to ${c}`, `${who} ने ${c} को ${items(x.lines)} बेचा`, `${who} ${c}-কে ${items(x.lines)} বিক্রি করেছে`)
        : pick(lang, `${who} sold ${items(x.lines)}`, `${who} ने ${items(x.lines)} बेचा`, `${who} ${items(x.lines)} বিক্রি করেছে`);
      const upi = x.pay?.method === "upi"; // UPI is what the person at the counter said, not a bank check
      const tail = credit === 0 ? (upi ? pick(lang, `${m(x.totalPaise)} by UPI`, `${m(x.totalPaise)} UPI से`, `${m(x.totalPaise)} UPI-তে`) : pick(lang, `${m(x.totalPaise)} paid`, `${m(x.totalPaise)} नकद मिले`, `${m(x.totalPaise)} নগদ পেয়েছে`))
        : x.paidPaise === 0 ? pick(lang, `${m(x.totalPaise)} on credit`, `${m(x.totalPaise)} उधार`, `${m(x.totalPaise)} বাকি`)
        : pick(lang, `${m(x.paidPaise)} paid, ${m(credit)} on credit`, `${m(x.paidPaise)} मिले, ${m(credit)} उधार`, `${m(x.paidPaise)} পেয়েছে, ${m(credit)} বাকি`);
      return { title: head, detail: tail };
    }
    case "STOCK_IN": return { title: pick(lang, `${who} added stock: ${qtyText(book, x.productId, x.qtyBase, lang, nd)} ${pname(book, x.productId, lang)}`, `${who} ने माल जोड़ा: ${qtyText(book, x.productId, x.qtyBase, lang, nd)} ${pname(book, x.productId, lang)}`, `${who} মাল যোগ করেছে: ${qtyText(book, x.productId, x.qtyBase, lang, nd)} ${pname(book, x.productId, lang)}`) };
    case "STOCK_ADJUST": {
      const why = { return: pick(lang, "customer return", "वापसी", "ফেরত"), damaged: pick(lang, "damaged", "ख़राब माल", "নষ্ট মাল"), expired: pick(lang, "date passed, taken out", "तारीख़ निकली, हटाया", "তারিখ পেরিয়েছে, সরানো"), write_off: pick(lang, "lost, taken out", "खोया, हटाया", "হারানো, সরানো"), other: pick(lang, "adjustment", "सुधार", "সংশোধন") }[x.why];
      return { title: `${who}: ${pname(book, x.productId, lang)} ${x.deltaBase > 0 ? "+" : ""}${qtyText(book, x.productId, x.deltaBase, lang, nd)}`, detail: why };
    }
    case "CREDIT_GIVEN": return { title: pick(lang, `${who} gave ${cname(book, x.customerId)} ${m(x.amountPaise)} on credit`, `${who} ने ${cname(book, x.customerId)} को ${m(x.amountPaise)} उधार दिया`, `${who} ${cname(book, x.customerId)}-কে ${m(x.amountPaise)} ধার দিয়েছে`), detail: x.note };
    case "PAYMENT": return { title: pick(lang, `${cname(book, x.customerId)} paid ${m(x.amountPaise)} (entered by ${who})`, `${cname(book, x.customerId)} से ${m(x.amountPaise)} मिले (${who} ने लिखा)`, `${cname(book, x.customerId)} ${m(x.amountPaise)} দিয়েছে (${who} লিখেছে)`), detail: x.ref };
    case "STOCK_COUNT": return { title: pick(lang, `${who} counted ${pname(book, x.productId, lang)}: ${qtyText(book, x.productId, x.countedBase, lang, nd)}`, `${who} ने ${pname(book, x.productId, lang)} गिना: ${qtyText(book, x.productId, x.countedBase, lang, nd)}`, `${who} ${pname(book, x.productId, lang)} গুনেছে: ${qtyText(book, x.productId, x.countedBase, lang, nd)}`) };
    case "BALANCE_SET": return { title: pick(lang, `${who} set ${cname(book, x.customerId)}'s balance to ${m(x.duePaise)}`, `${who} ने ${cname(book, x.customerId)} का बाकी ${m(x.duePaise)} किया`, `${who} ${cname(book, x.customerId)}-এর বাকি ${m(x.duePaise)} করেছে`) };
    case "REVERSAL": {
      const t = book.byId.get(x.targetId);
      if (x.refund && t?.data.k === "SALE") {
        const from = cname(book, t.data.customerId), back = x.refund.lines.map((l) => `${qtyText(book, l.productId, l.qtyBase, lang, nd)} ${pname(book, l.productId, lang)}`).join(", ");
        const via = refundVia(ev), way = via === "upi" ? [" by UPI", " UPI से", " UPI-তে"] : via === "cash" ? [" in cash", " नकद", " নগদে"] : [" (cash or UPI not written)", " (नकद या UPI नहीं लिखा)", " (নগদ না UPI লেখা নেই)"];
        const due = -x.refund.dueChangePaise, money = [x.refund.amountPaise > 0 ? pick(lang, `${m(x.refund.amountPaise)} given back${way[0]}`, `${m(x.refund.amountPaise)}${way[1]} वापस दिए`, `${m(x.refund.amountPaise)}${way[2]} ফেরত দেওয়া`) : "", due > 0 ? pick(lang, `${m(due)} less udhaar`, `${m(due)} उधार घटा`, `${m(due)} বাকি কমেছে`) : ""].filter(Boolean).join(", ");
        return { title: pick(lang, `${who} took back ${back}${from ? ` from ${from}` : ""}`, `${who} ने ${from ? `${from} से ` : ""}${back} वापस लिया`, `${who} ${from ? `${from}-এর কাছ থেকে ` : ""}${back} ফেরত নিয়েছে`), detail: money || undefined };
      }
      return { title: pick(lang, `${who} cancelled an entry${t ? `: ${describe(t, book, lang, nd).title}` : ""}`, `${who} ने एक एंट्री रद्द की${t ? `: ${describe(t, book, lang, nd).title}` : ""}`, `${who} একটি এন্ট্রি বাতিল করেছে`) };
    }
    case "RESOLUTION": {
      const what = x.entity.startsWith("stock:") ? pname(book, x.entity.slice(6), lang) : x.entity.startsWith("due:") ? cname(book, x.entity.slice(4)) : "";
      const isStock = x.entity.startsWith("stock:"), val = x.value === undefined ? "" : isStock ? qtyText(book, x.entity.slice(6), x.value, lang, nd) : m(x.value);
      return { title: x.decision === "value" ? pick(lang, `Owner ${who} decided ${what} = ${val}`, `मालिक ${who} ने तय किया: ${what} = ${val}`, `মালিক ${who} ঠিক করেছে: ${what} = ${val}`) : pick(lang, `Owner ${who} reviewed ${what} and kept all entries`, `मालिक ${who} ने ${what} देखा, सब एंट्री रखीं`, `মালিক ${who} দেখে সব এন্ট্রি রেখেছে`) };
    }
    case "PRODUCT_SAVED": return { title: pick(lang, `${who} ${x.isNew ? "added" : "updated"} item ${x.name}`, `${who} ने सामान ${x.isNew ? "जोड़ा" : "बदला"}: ${x.nameHi ?? x.name}`, `${who} জিনিস ${x.isNew ? "যোগ" : "বদল"} করেছে: ${x.name}`) };
    case "SUPPLIER_SAVED": return { title: pick(lang, `${who} ${x.isNew ? "added" : "updated"} supplier ${x.name}`, `${who} ने सप्लायर ${x.isNew ? "जोड़ा" : "बदला"}: ${x.name}`, `${who} সরবরাহকারী ${x.isNew ? "যোগ" : "বদল"} করেছে: ${x.name}`) };
    case "PURCHASE": return { title: pick(lang, `${who} recorded a purchase: ${items(x.lines)}`, `${who} ने खरीद लिखी: ${items(x.lines)}`, `${who} কেনা লিখেছে: ${items(x.lines)}`) };
    case "SUPPLIER_PAYMENT": return { title: pick(lang, `${who} paid a supplier ${m(x.amountPaise)}`, `${who} ने सप्लायर को ${m(x.amountPaise)} दिए`, `${who} সরবরাহকারীকে ${m(x.amountPaise)} দিয়েছে`) };
    case "CATEGORY_SAVED": return { title: pick(lang, `${who} saved category ${x.name}`, `${who} ने श्रेणी सहेजी: ${x.name}`, `${who} বিভাগ সংরক্ষণ করেছে: ${x.name}`) };
    case "UNIT_CONVERSION": return { title: pick(lang, `${who} set 1 ${x.unit} = ${nd(String(x.baseQty))} of ${pname(book, x.productId, lang)}`, `${who} ने तय किया: 1 ${x.unit} = ${nd(String(x.baseQty))} ${pname(book, x.productId, lang)}`, `${who} ঠিক করেছে: 1 ${x.unit} = ${nd(String(x.baseQty))} ${pname(book, x.productId, lang)}`) };
    case "BARCODE_SET": return { title: x.off
      ? pick(lang, `${who} took a barcode off ${pname(book, x.productId, lang)}`, `${who} ने ${pname(book, x.productId, lang)} से बारकोड हटाया`, `${who} ${pname(book, x.productId, lang)} থেকে বারকোড সরিয়েছে`)
      : pick(lang, `${who} linked a barcode to ${pname(book, x.productId, lang)}`, `${who} ने ${pname(book, x.productId, lang)} का बारकोड जोड़ा`, `${who} ${pname(book, x.productId, lang)}-এর বারকোড যোগ করেছে`), detail: x.code };
    case "WITHHELD": return { title: pick(lang, `${who} made an entry only the owner can see`, `${who} की एक एंट्री सिर्फ़ मालिक देख सकता है`, `${who}-এর একটি এন্ট্রি শুধু মালিক দেখতে পারেন`) };
    case "BARCODE_LINKED": return { title: pick(lang, `${who} linked a barcode to ${pname(book, x.productId, lang)}`, `${who} ने बारकोड ${pname(book, x.productId, lang)} से जोड़ा`, `${who} বারকোড ${pname(book, x.productId, lang)}-এর সাথে জুড়েছে`) };
    case "BATCH_OPEN": return { title: pick(lang, `${who} set aside ${qtyText(book, x.productId, x.qtyBase, lang, nd)} of ${pname(book, x.productId, lang)} as one lot`, `${who} ने ${pname(book, x.productId, lang)} का ${qtyText(book, x.productId, x.qtyBase, lang, nd)} एक लॉट बनाया`, `${who} ${pname(book, x.productId, lang)}-এর ${qtyText(book, x.productId, x.qtyBase, lang, nd)} এক লট করেছে`) };
    case "BATCH_DATE_SET": return { title: pick(lang, `${who} ${x.date ? "set" : "cleared"} the ${x.which.replace("_", " ")} date of ${pname(book, x.productId, lang)}${x.date ? `: ${x.date.raw}` : ""}`, `${who} ने ${pname(book, x.productId, lang)} की तारीख ${x.date ? `तय की: ${x.date.raw}` : "हटाई"}`, `${who} ${pname(book, x.productId, lang)}-এর তারিখ ${x.date ? `ঠিক করেছে: ${x.date.raw}` : "মুছেছে"}`) };
    case "BATCH_RESERVE": return { title: pick(lang, `${who} ${x.qty > 0 ? "held" : "released"} ${qtyText(book, x.productId, Math.abs(x.qty), lang, nd)} of ${pname(book, x.productId, lang)}`, `${who} ने ${pname(book, x.productId, lang)} ${x.qty > 0 ? "रोका" : "छोड़ा"}`, `${who} ${pname(book, x.productId, lang)} ${x.qty > 0 ? "আটকেছে" : "ছেড়েছে"}`) };
    case "POLICY_SET": return { title: pick(lang, `Owner ${who} ${x.helperRefund.enabled ? `allowed helper refunds up to ${m(x.helperRefund.maxPaise)}` : "turned helper refunds off"}`, `मालिक ${who} ने ${x.helperRefund.enabled ? `हेल्पर रिफंड ${m(x.helperRefund.maxPaise)} तक चालू किया` : "हेल्पर रिफंड बंद किया"}`, `মালিক ${who} ${x.helperRefund.enabled ? `হেল্পার রিফান্ড ${m(x.helperRefund.maxPaise)} পর্যন্ত চালু করেছে` : "হেল্পার রিফান্ড বন্ধ করেছে"}`) };
    case "CUSTOMER_ALIAS": return { title: pick(lang, `Owner ${who} ${x.op === "add" ? "added" : "removed"} the name "${x.alias}" for ${book.customers.get(x.customerId)?.name ?? "a customer"}`, `मालिक ${who} ने "${x.alias}" नाम ${x.op === "add" ? "जोड़ा" : "हटाया"}`, `মালিক ${who} "${x.alias}" নাম ${x.op === "add" ? "যোগ করেছেন" : "সরিয়েছেন"}`) };
    case "PAY_RECONCILE": return { title: pick(lang, `Owner ${who} ${x.status === "matched" ? "confirmed a UPI payment in the bank" : "marked a UPI payment as not received"}`, `मालिक ${who} ने UPI भुगतान ${x.status === "matched" ? "बैंक में पक्का किया" : "नहीं मिला लिखा"}`, `মালিক ${who} UPI পেমেন্ট ${x.status === "matched" ? "ব্যাংকে নিশ্চিত করেছে" : "পাওয়া যায়নি লিখেছে"}`) };
    case "BATCH_STATUS": return { title: pick(lang, `${who} marked a lot of ${pname(book, x.productId, lang)} as ${x.status.replace("_", " ")}`, `${who} ने ${pname(book, x.productId, lang)} का लॉट ${x.status} किया`, `${who} ${pname(book, x.productId, lang)}-এর লট ${x.status} করেছে`) };
    case "CUSTOMER_SAVED": return { title: pick(lang, `${who} ${x.isNew ? "added" : "updated"} customer ${x.name}`, `${who} ने ग्राहक ${x.isNew ? "जोड़ा" : "बदला"}: ${x.name}`, `${who} গ্রাহক ${x.isNew ? "যোগ" : "বদল"} করেছে: ${x.name}`) };
    case "CUSTOMER_EDIT": {
      // the change itself, from the entry (never from today's profile), so the history keeps the old name even after later edits
      const label = (f: string) => ({ name: pick(lang, "name", "नाम", "নাম"), phone: pick(lang, "phone", "फ़ोन", "ফোন"), altPhone: pick(lang, "other phone", "दूसरा फ़ोन", "অন্য ফোন"), address: pick(lang, "address", "पता", "ঠিকানা"), note: pick(lang, "remember by", "पहचान", "চেনার উপায়") } as Record<string, string>)[f] ?? f;
      const none = pick(lang, "(empty)", "(खाली)", "(ফাঁকা)");
      const parts = Object.keys(x.set).map((f) => `${label(f)}: ${(x.was as Record<string, string | null>)[f] || none} → ${(x.set as Record<string, string | null>)[f] || none}`);
      // until the customer itself arrives (the edit is "waiting"), name him as the edit saw him
      const c = book.customers.get(x.customerId)?.name ?? x.was.name ?? cname(book, x.customerId);
      return { title: pick(lang, `${who} changed details of customer ${c}`, `${who} ने ग्राहक ${c} की जानकारी बदली`, `${who} গ্রাহক ${c}-এর তথ্য বদলেছে`), detail: parts.join(" · ") };
    }
  }
}
