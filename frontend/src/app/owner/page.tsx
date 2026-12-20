"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { AlertTriangle, Banknote, HandCoins, Receipt, ShoppingBag, TrendingUp } from "lucide-react";
import { useT } from "@/lib/i18n";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { mulDiv } from "@/core/ledger/money";
import { summarize } from "@/core/ledger/project";
import { Speak } from "@/components/ui";
import { PageHero, Reveal, StageChip } from "@/components/motion";

const DAY = 86_400_000;
export default function Owner() {
  const t = useT(), book = useBook(), role = useRole(), { money, qty, lang } = useFmt();
  const [range, setRange] = useState<"today" | "7" | "30" | "all">("today");
  const s = useMemo(() => {
    if (!book) return null;
    const mid = new Date(); mid.setHours(0, 0, 0, 0);
    const from = range === "today" ? mid.getTime() : range === "7" ? mid.getTime() - 6 * DAY : range === "30" ? mid.getTime() - 29 * DAY : -Infinity;
    return { ...summarize(book, from), from };
  }, [book, range]);
  const margin = useMemo(() => {
    if (!book || !s) return null;
    let m = 0, lines = 0, unknown = 0;
    for (const e of book.events) if (e.data.k === "SALE" && !book.reversedBy.has(e.id) && e.at >= s.from) for (const l of e.data.lines) {
      const c = book.products.get(l.productId)?.costPaise;
      lines++; if (c === undefined) { unknown++; continue; }
      m += l.linePaise - mulDiv(l.qtyBase, c, l.rateBase);
    }
    return { m, lines, unknown };
  }, [book, s]);
  if (!book || !s) return null;
  if (role !== "owner") return <p className="mx-auto max-w-xl rounded-2xl bg-ivory-2 p-4 text-lg font-semibold">{t({ en: "This page is for the owner only.", hi: "यह पन्ना सिर्फ़ मालिक के लिए है।", bn: "এই পাতা শুধু মালিকের জন্য।" })}</p>;
  const say = t({ en: `Sales ${money(s.salesPaise)}. Cash collected ${money(s.cashInPaise)}, of which ${money(s.collectedPaise)} was old udhaar paid back. New udhaar given ${money(s.newCreditPaise)}. Customers owe you ${money(s.outstandingPaise)} in all.`, hi: `बिक्री ${money(s.salesPaise)}। नकद मिला ${money(s.cashInPaise)}, जिसमें ${money(s.collectedPaise)} पुराना उधार वापस आया। नया उधार ${money(s.newCreditPaise)}। कुल ${money(s.outstandingPaise)} ग्राहकों से लेना है।`, bn: `বিক্রি ${money(s.salesPaise)}। নগদ ${money(s.cashInPaise)}।` });
  const Card = ({ icon: I, label, v, sub, tone = "" }: { icon: typeof Banknote; label: string; v: string; sub?: string; tone?: string }) => (
    <div className="card p-4"><p className="flex items-center gap-2 text-sm font-bold text-ink-3"><I size={18} />{label}</p><p className={`num mt-1 text-3xl font-bold ${tone}`}>{v}</p>{sub && <p className="text-sm text-ink-3">{sub}</p>}</div>
  );
  return (
    <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHero kind="scale" height={170} title={t({ en: "Owner overview", hi: "मालिक का हिसाब", bn: "মালিকের হিসাব" })} />
      <div className="flex flex-wrap items-center gap-2">
        {(["today", "7", "30", "all"] as const).map((r) => <button key={r} onClick={() => setRange(r)} aria-pressed={range === r} className={`min-h-12 rounded-full border-2 px-4 font-bold ${range === r ? "border-ink bg-ink text-ivory" : "border-line bg-white"}`}>{{ today: t({ en: "Today", hi: "आज", bn: "আজ" }), "7": t({ en: "7 days", hi: "7 दिन", bn: "৭ দিন" }), "30": t({ en: "30 days", hi: "30 दिन", bn: "৩০ দিন" }), all: t({ en: "All", hi: "सब", bn: "সব" }) }[r]}</button>)}</div>
      <Speak text={say} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <Card icon={ShoppingBag} label={t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" })} v={money(s.salesPaise)} sub={`${s.saleCount} ${t({ en: "bills", hi: "बिल", bn: "বিল" })}`} />
        <Card icon={Banknote} label={t({ en: "Cash collected", hi: "नकद मिला", bn: "নগদ পেয়েছি" })} v={money(s.cashInPaise)} sub={t({ en: `${money(s.cashSalesPaise)} sales + ${money(s.collectedPaise)} old dues`, hi: `${money(s.cashSalesPaise)} बिक्री + ${money(s.collectedPaise)} पुराना बाकी`, bn: `${money(s.cashSalesPaise)} বিক্রি + ${money(s.collectedPaise)} পুরনো বাকি` })} tone="text-verdigris" />
        <Card icon={HandCoins} label={t({ en: "New udhaar given", hi: "नया उधार दिया", bn: "নতুন বাকি" })} v={money(s.newCreditPaise)} tone="text-bahi" />
        <Card icon={Receipt} label={t({ en: "Old dues collected", hi: "पुराना बाकी वसूला", bn: "পুরনো বাকি আদায়" })} v={money(s.collectedPaise)} sub={`${s.paymentCount} ${t({ en: "payments (not counted as sales)", hi: "पेमेंट (बिक्री में नहीं गिने)", bn: "পেমেন্ট" })}`} />
        <Card icon={HandCoins} label={t({ en: "Customers owe you", hi: "ग्राहकों से लेना", bn: "গ্রাহকের কাছে পাবেন" })} v={money(s.outstandingPaise)} sub={s.advancePaise ? t({ en: `plus ${money(s.advancePaise)} advance you hold`, hi: `और ${money(s.advancePaise)} एडवांस आपके पास`, bn: `আর ${money(s.advancePaise)} অগ্রিম` }) : undefined} tone="text-bahi" />
        <Card icon={TrendingUp} label={t({ en: "Estimated profit", hi: "अंदाज़न मुनाफ़ा", bn: "আনুমানিক লাভ" })} v={margin && margin.lines > margin.unknown ? money(margin.m) : "—"} sub={margin && margin.unknown ? t({ en: `${margin.unknown} lines have no buying cost`, hi: `${margin.unknown} जगह ख़रीद भाव नहीं`, bn: `${margin.unknown}টিতে কেনা দাম নেই` }) : t({ en: "from today's buying cost", hi: "आज के ख़रीद भाव से", bn: "আজকের কেনা দামে" })} />
      </div>
      {s.openConflicts > 0 && <Link href="/review" className="flex min-h-14 items-center gap-3 rounded-2xl border-2 border-terracotta/50 bg-terracotta/10 px-4 font-bold text-terracotta"><AlertTriangle size={24} />{t({ en: `${s.openConflicts} open disputes`, hi: `${s.openConflicts} विवाद खुले हैं`, bn: `${s.openConflicts}টি বিবাদ খোলা` })}</Link>}
      <section className="card p-4"><h2 className="text-xl font-semibold">{t({ en: "Running low", hi: "कम बचा माल", bn: "কমে যাচ্ছে" })}</h2>
        {s.lowStock.length === 0 ? <p className="text-ink-3">{t({ en: "Nothing is low.", hi: "कुछ भी कम नहीं।", bn: "কিছু কম নয়।" })}</p> : <ul className="mt-2 grid gap-1">{s.lowStock.map((id) => { const p = book.products.get(id)!; return <li key={id} className="flex justify-between"><span className="font-semibold">{productName(p, lang)}</span><span className="num font-bold text-terracotta">{qty(book.stock.get(id)!.value, p)}</span></li>; })}</ul>}</section>
    </div>
  );
}
