"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertTriangle, Banknote, ChevronRight, HandCoins, Receipt, ShoppingBag, Smartphone, TrendingUp } from "lucide-react";
import { useT } from "@/lib/i18n";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { summarize } from "@/core/ledger/project";
import { Speak } from "@/components/ui";
import { PageHero } from "@/components/motion";
import { Field, inputCls } from "@/components/retail/primitives";
import MoneyReport, { HelperRefund } from "@/components/retail/MoneyReport";
import { profitReport } from "@/core/shop/profit";
import { moneyFlow, upiReconciliation } from "@/core/shop/payments";
import { shopDay, tzOffsetMin } from "@/lib/shop";

const DAY = 86_400_000;
export default function Owner() {
  const t = useT(), book = useBook(), role = useRole(), { money, qty, lang, nd } = useFmt();
  const [range, setRange] = useState<"today" | "7" | "30" | "month" | "all" | "pick">("today"), [from, setFrom] = useState(""), [to, setTo] = useState("");
  const local = (d: string) => new Date(d + "T00:00:00").getTime(), wrong = !!from && !!to && from > to, from0 = wrong ? "" : from, to0 = wrong ? "" : to;
  const s = useMemo(() => {
    if (!book) return null;
    const mid = new Date(); mid.setHours(0, 0, 0, 0);
    const from = range === "today" ? mid.getTime() : range === "7" ? mid.getTime() - 6 * DAY : range === "30" ? mid.getTime() - 29 * DAY : range === "month" ? new Date(mid.getFullYear(), mid.getMonth(), 1).getTime() : range === "pick" ? (from0 ? local(from0) : mid.getTime()) : -Infinity;
    const to = range === "pick" && to0 ? local(to0) + DAY : Infinity; // the last day chosen is counted whole
    return { ...summarize(book, from, to), money: moneyFlow(book, from, to), from, to };
  }, [book, range, from0, to0]);
  const rep = useMemo(() => (book && s ? profitReport(book, role, s.from === -Infinity ? 0 : s.from, s.to, tzOffsetMin()) : null), [book, s, role]);
  const waiting = useMemo(() => (book && role === "owner" ? upiReconciliation(book).filter((x) => x.status === "unreconciled" || x.status === "conflicting") : []), [book, role]);
  if (!book || !s) return null;
  if (role !== "owner") return <p className="mx-auto max-w-xl rounded-2xl bg-ivory-2 p-4 text-lg font-semibold">{t({ en: "This page is for the owner only.", hi: "यह पन्ना सिर्फ़ मालिक के लिए है।", bn: "এই পাতা শুধু মালিকের জন্য।" })}</p>;
  const M = s.money.total; // cash and UPI together, from the same count Tara uses
  const back = M.refundedPaise ? t({ en: ` ${money(M.refundedPaise)} was given back, so ${money(M.netPaise)} is left.`, hi: ` ${money(M.refundedPaise)} लौटाए, तो ${money(M.netPaise)} बचे।`, bn: ` ${money(M.refundedPaise)} ফেরত গেছে, তাই ${money(M.netPaise)} থাকল।` }) : "";
  const say = t({ en: `Sales ${money(s.salesPaise)}. Money received, cash and UPI, ${money(M.receivedPaise)}, of which ${money(M.repaidPaise)} was old udhaar paid back.${back} New udhaar given ${money(s.newCreditPaise)}. Customers owe you ${money(s.outstandingPaise)} in all.`, hi: `बिक्री ${money(s.salesPaise)}। नकद और UPI मिलाकर ${money(M.receivedPaise)} मिले, जिसमें ${money(M.repaidPaise)} पुराना उधार वापस आया।${back} नया उधार ${money(s.newCreditPaise)}। कुल ${money(s.outstandingPaise)} ग्राहकों से लेना है।`, bn: `বিক্রি ${money(s.salesPaise)}। নগদ ও UPI মিলিয়ে ${money(M.receivedPaise)} পাওয়া।${back}` });
  const Card = ({ icon: I, label, v, sub, tone = "" }: { icon: typeof Banknote; label: string; v: string; sub?: string; tone?: string }) => (
    <div className="card min-w-0 p-4 max-[359px]:p-3"><p className="flex items-center gap-2 text-sm font-bold text-ink-3"><I size={18} />{label}</p><p className={`num mt-1 text-3xl font-bold max-[429px]:text-2xl max-[359px]:text-xl ${tone}`}>{v}</p>{sub && <p className="text-sm text-ink-3">{sub}</p>}</div>
  );
  return (
    <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHero kind="scale" height={170} title={t({ en: "Owner overview", hi: "मालिक का हिसाब", bn: "মালিকের হিসাব" })} />
      <div className="flex flex-wrap items-center gap-2">
        {(["today", "7", "30", "month", "all", "pick"] as const).map((r) => <button key={r} onClick={() => setRange(r)} aria-pressed={range === r} className={`min-h-12 rounded-full border-2 px-4 font-bold ${range === r ? "border-ink bg-ink text-ivory" : "border-line bg-white"}`}>{{ today: t({ en: "Today", hi: "आज", bn: "আজ" }), "7": t({ en: "7 days", hi: "7 दिन", bn: "৭ দিন" }), "30": t({ en: "30 days", hi: "30 दिन", bn: "৩০ দিন" }), month: t({ en: "This month", hi: "इस महीने", bn: "এই মাস" }), all: t({ en: "All", hi: "सब", bn: "সব" }), pick: t({ en: "Choose dates", hi: "तारीख़ चुनो", bn: "তারিখ বাছো" }) }[r]}</button>)}</div>
      {range === "pick" && <div className="grid grid-cols-2 gap-2"><Field label={t({ en: "From", hi: "कब से", bn: "কবে থেকে" })}><input type="date" className={`${inputCls} !px-3`} value={from} max={shopDay()} onChange={(e) => setFrom(e.target.value)} /></Field><Field label={t({ en: "To", hi: "कब तक", bn: "কবে পর্যন্ত" })}><input type="date" className={`${inputCls} !px-3`} value={to} max={shopDay()} onChange={(e) => setTo(e.target.value)} /></Field>
        {wrong && <p role="alert" className="col-span-2 font-semibold text-terracotta">{t({ en: "The first date must come before the last date.", hi: "पहली तारीख़ आख़िरी से पहले होनी चाहिए।", bn: "প্রথম তারিখ শেষ তারিখের আগে হতে হবে।" })}</p>}</div>}
      <Speak text={say} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Card icon={ShoppingBag} label={t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" })} v={money(s.salesPaise)} sub={`${s.saleCount} ${t({ en: "bills", hi: "बिल", bn: "বিল" })}`} />
        <Card icon={Banknote} label={t({ en: "Money received", hi: "पैसे मिले", bn: "টাকা পেয়েছি" })} v={money(M.receivedPaise)} sub={t({ en: `${money(M.fromSalesPaise)} sales + ${money(M.repaidPaise)} old dues`, hi: `${money(M.fromSalesPaise)} बिक्री + ${money(M.repaidPaise)} पुराना बाकी`, bn: `${money(M.fromSalesPaise)} বিক্রি + ${money(M.repaidPaise)} পুরনো বাকি` }) + (M.refundedPaise ? t({ en: `. Gave back ${money(M.refundedPaise)}, left ${money(M.netPaise)}`, hi: `। लौटाए ${money(M.refundedPaise)}, बचे ${money(M.netPaise)}`, bn: `। ফেরত ${money(M.refundedPaise)}, থাকল ${money(M.netPaise)}` }) : "")} tone="text-verdigris" />
        <Card icon={HandCoins} label={t({ en: "New udhaar given", hi: "नया उधार दिया", bn: "নতুন বাকি" })} v={money(s.newCreditPaise)} tone="text-bahi" />
        <Card icon={Receipt} label={t({ en: "Old dues collected", hi: "पुराना बाकी वसूला", bn: "পুরনো বাকি আদায়" })} v={money(M.repaidPaise)} sub={`${s.paymentCount} ${t({ en: "payments (not counted as sales)", hi: "पेमेंट (बिक्री में नहीं गिने)", bn: "পেমেন্ট" })}`} />
        <Card icon={HandCoins} label={t({ en: "Customers owe you", hi: "ग्राहकों से लेना", bn: "গ্রাহকের কাছে পাবেন" })} v={money(s.outstandingPaise)} sub={s.advancePaise ? t({ en: `plus ${money(s.advancePaise)} advance you hold`, hi: `और ${money(s.advancePaise)} एडवांस आपके पास`, bn: `আর ${money(s.advancePaise)} অগ্রিম` }) : undefined} tone="text-bahi" />
        <Card icon={TrendingUp} label={t({ en: "Gross profit", hi: "सकल मुनाफ़ा", bn: "মোট লাভ" })} v={rep && rep.costedRevenuePaise > 0 ? money(rep.grossProfitPaise) : "—"} sub={!rep || rep.bills === 0 ? t({ en: "no sales in these days", hi: "इन दिनों बिक्री नहीं", bn: "এই দিনে বিক্রি নেই" }) : rep.complete ? t({ en: "sales minus buying cost", hi: "बिक्री में से ख़रीद घटाकर", bn: "বিক্রি থেকে কেনা দাম বাদ" }) : t({ en: "not complete: some buying costs are missing", hi: "पूरा नहीं: कुछ ख़रीद भाव नहीं लिखे", bn: "সম্পূর্ণ নয়: কিছু কেনা দাম নেই" })} tone={rep && rep.grossProfitPaise < 0 ? "text-terracotta" : ""} />
      </div>
      <Link href="/owner/upi" className="card flex min-h-[72px] items-center gap-3 p-4"><Smartphone size={26} className="shrink-0 text-gold-deep" /><span className="min-w-0 flex-1"><b className="block text-lg">{t({ en: "Check UPI payments", hi: "UPI पेमेंट जाँचो", bn: "UPI পেমেন্ট দেখো" })}</b><span className={`text-sm ${waiting.length ? "font-bold text-terracotta" : "text-ink-3"}`}>{waiting.length ? t({ en: `${waiting.length} not settled, ${money(waiting.reduce((a, x) => a + x.amountPaise, 0))}`, hi: `${nd(String(waiting.length))} जाँचना बाकी, ${money(waiting.reduce((a, x) => a + x.amountPaise, 0))}`, bn: `${nd(String(waiting.length))}টি দেখা বাকি, ${money(waiting.reduce((a, x) => a + x.amountPaise, 0))}` }) : t({ en: "Nothing left to check", hi: "जाँचने को कुछ नहीं बचा", bn: "দেখার কিছু বাকি নেই" })}</span></span><ChevronRight size={22} className="shrink-0" /></Link>
      {rep && <MoneyReport rep={rep} />}
      <HelperRefund />
      {s.openConflicts > 0 && <Link href="/review" className="flex min-h-14 items-center gap-3 rounded-2xl border-2 border-terracotta/50 bg-terracotta/10 px-4 font-bold text-terracotta"><AlertTriangle size={24} />{t({ en: `${s.openConflicts} open ${s.openConflicts === 1 ? "dispute" : "disputes"}`, hi: `${s.openConflicts} विवाद खुले हैं`, bn: `${s.openConflicts}টি বিবাদ খোলা` })}</Link>}
      <section className="card p-4"><h2 className="text-xl font-semibold">{t({ en: "Running low", hi: "कम बचा माल", bn: "কমে যাচ্ছে" })}</h2>
        {s.lowStock.length === 0 ? <p className="text-ink-3">{t({ en: "Nothing is low.", hi: "कुछ भी कम नहीं।", bn: "কিছু কম নয়।" })}</p> : <ul className="mt-2 grid gap-1">{s.lowStock.map((id) => { const p = book.products.get(id)!; return <li key={id} className="flex justify-between"><span className="font-semibold">{productName(p, lang)}</span><span className="num font-bold text-terracotta">{qty(book.stock.get(id)!.value, p)}</span></li>; })}</ul>}</section>
    </div>
  );
}
