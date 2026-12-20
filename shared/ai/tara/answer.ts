// Read-only answers for Tara. Text is built from templates and book facts only; a model never phrases a number.
import type { Lang } from "@/lib/store";
import { inr, qty } from "@/core/ledger/money";
import { summarize, type Projection } from "@/core/ledger/project";
import type { Resolved } from "./resolve";
import { groundedNumbers } from "./guard";
import { unitWord } from "@/core/ledger/fmt";

const P = (l: Lang, en: string, hi: string, bn?: string) => (l === "hi" ? hi : l === "bn" ? bn ?? en : en);
const q = (b: Projection, id: string, v: number, l: Lang) => { const p = b.products.get(id)!; const raw = qty(p.baseUnit, v, p.unitLabel); const m = /^(-?[\d.]+)\s*(.*)$/.exec(raw); return m ? `${m[1]} ${unitWord(m[2], l)}` : raw; };

export function answer(book: Projection, r: Extract<Resolved, { status: "query" }>, lang: Lang, syncNote: string): { text: string; ok: boolean } {
  const facts: (string | number)[] = [];
  const nums = (...n: (string | number)[]) => { facts.push(...n); };
  let text = "";
  if (r.intent === "lookup_dues" && r.customerId) {
    const c = book.customers.get(r.customerId)!, st = book.due.get(r.customerId), v = st?.value ?? 0;
    nums(...String(inr(Math.abs(v))).match(/\d[\d,]*/g) ?? [], inr(Math.abs(v)));
    text = v > 0 ? P(lang, `${c.name} owes you ${inr(v)}.`, `${c.name} को आपको ${inr(v)} देने हैं।`, `${c.name} আপনাকে ${inr(v)} দেবে।`) : v < 0 ? P(lang, `You owe ${c.name} ${inr(-v)} as advance.`, `आपको ${c.name} को ${inr(-v)} एडवांस लौटाना है।`) : P(lang, `${c.name} owes nothing.`, `${c.name} का कुछ बाकी नहीं।`);
    if (st?.disputed) text += " " + P(lang, "This balance is disputed; the owner has to decide.", "इस पर विवाद है; मालिक को तय करना है।");
  } else if (r.intent === "lookup_stock" && r.productId) {
    const p = book.products.get(r.productId)!, v = book.stock.get(r.productId)?.value ?? 0;
    text = P(lang, `${p.name}: ${q(book, r.productId, v, lang)} left.`, `${p.nameHi ?? p.name}: ${q(book, r.productId, v, lang)} बचा है।`);
    nums(...(text.match(/\d[\d.]*/g) ?? []));
    if (book.stock.get(r.productId)?.disputed) text += " " + P(lang, "Counts disagree; this is the last agreed figure.", "गिनतियाँ अलग हैं; यह आख़िरी सहमत आँकड़ा है।");
  } else if (r.intent === "daily_summary") {
    const mid = new Date(); mid.setHours(0, 0, 0, 0);
    const s = summarize(book, mid.getTime());
    text = P(lang, `Today: sales ${inr(s.salesPaise)} in ${s.saleCount} bills. Cash collected ${inr(s.cashInPaise)}, including ${inr(s.collectedPaise)} of old udhaar. New udhaar ${inr(s.newCreditPaise)}.`, `आज: ${s.saleCount} बिल में बिक्री ${inr(s.salesPaise)}। नकद मिला ${inr(s.cashInPaise)}, जिसमें ${inr(s.collectedPaise)} पुराना उधार। नया उधार ${inr(s.newCreditPaise)}।`);
    nums(...(text.match(/\d[\d,]*/g) ?? []));
  } else if (r.intent === "low_stock") {
    const low = summarize(book).lowStock;
    text = low.length ? P(lang, "Running low: ", "कम बचा है: ") + low.map((id) => `${book.products.get(id)!.name} ${q(book, id, book.stock.get(id)!.value, lang)}`).join(", ") + "." : P(lang, "Nothing is running low.", "कुछ भी कम नहीं है।");
    nums(...(text.match(/\d[\d.]*/g) ?? []));
  } else if (r.intent === "explain_conflict") {
    const open = book.conflicts.filter((c) => c.open);
    if (!open.length) text = P(lang, "Nothing is in dispute. Both phones agree.", "कोई विवाद नहीं। दोनों फ़ोन एक जैसे हैं।");
    else {
      const c = open[0], what = c.entity.startsWith("stock:") ? book.products.get(c.entity.slice(6))?.name : book.customers.get(c.entity.slice(4))?.name;
      const isS = c.entity.startsWith("stock:"), f = (n: number) => (isS ? q(book, c.entity.slice(6), n, lang) : inr(n));
      text = P(lang, `${open.length} open. First: ${what}. ${c.proposals.map((p) => `${p.by} says ${f(p.value)}`).join(" and ")}. Last agreed figure ${f(c.baseValue)}. Only the owner can decide.`, `${open.length} खुले हैं। पहला: ${what}। ${c.proposals.map((p) => `${p.by} कहता/कहती है ${f(p.value)}`).join(" और ")}। आख़िरी सहमत आँकड़ा ${f(c.baseValue)}। फ़ैसला सिर्फ़ मालिक करेगा।`);
      nums(...(text.match(/\d[\d.,]*/g) ?? []));
    }
  } else text = P(lang, "I could not find that.", "यह नहीं मिला।");
  text += " " + syncNote;
  const allowed = [...facts, ...(syncNote.match(/\d+/g) ?? [])];
  return { text, ok: groundedNumbers(text, allowed) };
}
