"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import WhatChanged from "@/components/retail/WhatChanged";
import { useRouter } from "next/navigation";
import { useEffect, useMemo } from "react";
import { Reveal } from "@/components/motion";
import { Band, useWide } from "@/components/tarazu/Hero";
import { Banknote, BookUser, ChevronRight, PackagePlus, ShoppingBag } from "lucide-react";
import { isMac } from "@/components/tarazu/isMac";
import { useT } from "@/lib/i18n";
import { useShop } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import { moneyFlow } from "@/core/shop/payments";
import { useTxn, type TxnKind } from "@/components/retail/Txn";

const HomeMac = dynamic(() => import("@/components/desk/Home"), { ssr: false, loading: () => null }), HomeWin = dynamic(() => import("@/components/deskwin/Home"), { ssr: false, loading: () => null });

export default function Counter() {
  const wide = useWide();
  const t = useT(), book = useBook(), phase = useShop((s) => s.phase), router = useRouter(), { money, nd, lang } = useFmt(), open = useTxn((s) => s.open);
  useEffect(() => { if (phase === "unpaired") router.replace("/"); }, [phase, router]);
  const day = useMemo(() => { // same rule as the Report page: today's sales that still stand
    if (!book) return null;
    const d = new Date(); d.setHours(0, 0, 0, 0);
    let paise = 0, udhaar = 0, bills = 0;
    for (const e of book.events) if (e.data.k === "SALE" && e.at >= d.getTime() && book.status.get(e.id) === "applied") { paise += e.data.totalPaise; udhaar += e.data.totalPaise - e.data.paidPaise; bills++; }
    // UPI is not cash: it is counted on its own. Money given back today is taken out the way it was given back, so a UPI sale refunded in cash lowers the cash.
    const f = moneyFlow(book, d.getTime()), back = f.cash.refundedPaise + f.upi.refundedPaise > 0;
    return { paise, cash: f.cash.fromSalesPaise - f.cash.refundedPaise, upi: f.upi.fromSalesPaise - f.upi.refundedPaise, showUpi: f.upi.fromSalesPaise > 0 || f.upi.refundedPaise > 0, back, udhaar, bills };
  }, [book]);
  if (!book || !day) return null;
  if (wide) return isMac() ? <HomeMac /> : <HomeWin />; // computers get the wide first screen
  const A: { kind: TxnKind; icon: typeof Banknote; en: string; hi: string; bn: string }[] = [
    { kind: "sale", icon: ShoppingBag, en: "Sale", hi: "बेचा", bn: "বিক্রি" },
    { kind: "stockin", icon: PackagePlus, en: "Stock in", hi: "माल आया", bn: "মাল এলো" },
    { kind: "credit", icon: BookUser, en: "Gave credit", hi: "उधार दिया", bn: "বাকি দিলাম" },
    { kind: "payment", icon: Banknote, en: "Payment received", hi: "पैसे मिले", bn: "টাকা পেলাম" },
  ];
  const conflicts = book.conflicts.filter((c) => c.open), openN = conflicts.length, one = conflicts[0];
  const counted = openN === 1 && one.kind === "value" && one.entity.startsWith("stock:") && one.proposals.length === 2 ? productName(book.products.get(one.entity.slice(6)), lang) : null;
  const recentC: string[] = [], recentP: string[] = [], latest = [...book.events].reverse();
  for (const e of latest) {
    const d = e.data;
    if ((d.k === "SALE" || d.k === "PAYMENT" || d.k === "CREDIT_GIVEN") && d.customerId && !recentC.includes(d.customerId) && recentC.length < 6) recentC.push(d.customerId);
    if (d.k === "SALE") for (const l of d.lines) if (!recentP.includes(l.productId) && recentP.length < 6) recentP.push(l.productId);
  }
  const rows = latest.filter((e) => ["SALE", "PAYMENT", "CREDIT_GIVEN", "STOCK_IN", "STOCK_COUNT", "STOCK_ADJUST"].includes(e.data.k)).slice(0, 4);
  const when = (at: number) => nd(new Date(at).toLocaleString("en-IN", new Date(at).toDateString() === new Date().toDateString() ? { hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" }));
  const n = nd(String(day.bills));
  return (
    <div className="tz-counter mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
      <Band tone="counter" title={t({ en: "Sold today", hi: "आज की बिक्री", bn: "আজকের বিক্রি" })} big={money(day.paise)}
        sub={t({ en: `${n} ${day.bills === 1 ? "sale" : "sales"}, ${money(day.cash)} in cash${day.showUpi ? `, ${money(day.upi)} by UPI` : ""}${day.back ? ", after money given back" : ""}`, hi: `${n} बिक्री, ${money(day.cash)} नकद${day.showUpi ? `, ${money(day.upi)} UPI` : ""}${day.back ? ", लौटाए पैसे घटाकर" : ""}`, bn: `${n}টি বিক্রি, ${money(day.cash)} নগদ${day.showUpi ? `, ${money(day.upi)} UPI` : ""}${day.back ? ", ফেরত টাকা বাদে" : ""}` })}
        facts={[{ label: t({ en: "In cash", hi: "नकद", bn: "নগদ" }), value: money(day.cash) }, { label: t({ en: "On udhaar", hi: "उधार पर", bn: "বাকিতে" }), value: money(day.udhaar) }, { label: t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" }), value: n }]}
        mini={t({ en: `${money(day.paise)} today`, hi: `आज ${money(day.paise)}`, bn: `আজ ${money(day.paise)}` })} />
      <WhatChanged />
      <div className="tz-tiles grid grid-cols-2 gap-3 lg:grid-cols-4">
        {A.map((a, i) => (
          <button key={a.kind} type="button" onClick={() => open(a.kind)} className="tz-tile" data-tara={a.kind} data-main={i === 0 || undefined}><a.icon size={28} strokeWidth={1.8} /><span>{a[lang]}</span></button>
        ))}
      </div>
      {openN > 0 && <Link href="/review" className="tz-note"><span className="flex-1">{counted ? t({ en: `Two counts for ${counted}`, hi: `${counted} की दो गिनतियाँ`, bn: `${counted}-এর দুটো গোনা` }) : t({ en: `${openN} ${openN === 1 ? "entry needs" : "entries need"} the owner's decision`, hi: `${nd(String(openN))} एंट्री पर मालिक का फ़ैसला बाकी है`, bn: `${nd(String(openN))}টি এন্ট্রিতে মালিকের সিদ্ধান্ত বাকি` })}
        <span className="block text-sm font-normal text-[#5a4a20]">{t({ en: "Open to check it", hi: "जाँचने के लिए खोलो", bn: "দেখতে খোলো" })}</span></span><ChevronRight size={20} /></Link>}
      {rows.length > 0 && <section className="tz-latest"><h2 className="mb-2 px-1 text-base">{t({ en: "Latest entries", hi: "ताज़ा एंट्री", bn: "সাম্প্রতিক এন্ট্রি" })}</h2>
        <div className="card divide-y divide-[#102c23]/10 px-[18px] py-1">{rows.map((e) => { const d = describe(e, book, lang, nd), x = e.data, paise = x.k === "SALE" ? x.totalPaise : x.k === "PAYMENT" || x.k === "CREDIT_GIVEN" ? x.amountPaise : null; return (
          <div key={e.id} className={`flex items-baseline gap-3 py-3 ${book.reversedBy.has(e.id) ? "line-through opacity-50" : ""}`}><span className="min-w-0 flex-1 leading-snug">{d.title}<span className="block text-sm text-ink-3">{[when(e.at), d.detail].filter(Boolean).join(" · ")}</span></span>{paise !== null && <strong className="num shrink-0">{money(paise)}</strong>}</div>); })}</div></section>}
      {recentC.length > 0 && <Reveal as="section"><h2 className="mb-2 px-1 text-base">{t({ en: "Recent customers", hi: "हाल के ग्राहक", bn: "সাম্প্রতিক গ্রাহক" })}</h2>
        <div className="scroll-x -mx-3 -mb-3 flex gap-2 px-3 pb-6 [scrollbar-width:none]">{recentC.map((id) => { const c = book.customers.get(id), due = book.due.get(id)?.value ?? 0; return c && (
          <button key={id} type="button" onClick={() => open("payment", { customerId: id })} className="glass min-h-16 shrink-0 !rounded-[22px] px-4 text-left"><span className="block font-bold">{c.name}</span><span className={`num text-sm ${due > 0 ? "text-bahi" : "text-ink-3"}`}>{due > 0 ? money(due) : "—"}</span></button>); })}</div></Reveal>}
      {recentP.length > 0 && <Reveal as="section"><h2 className="mb-2 px-1 text-base">{t({ en: "Favourite items", hi: "ज़्यादा बिकने वाला माल", bn: "বেশি বিক্রি হওয়া মাল" })}</h2>
        <div className="scroll-x -mx-3 -mb-3 flex gap-2 px-3 pb-6 [scrollbar-width:none]">{recentP.map((id) => <button key={id} type="button" onClick={() => open("sale", { lines: [], customerId: undefined })} className="glass min-h-14 shrink-0 !rounded-full px-5 font-bold">{productName(book.products.get(id), lang)}</button>)}</div></Reveal>}
      {book.products.size === 0 && <p className="card p-4 text-lg">{t({ en: "Start by adding your items in Stock, then sell.", hi: "पहले “माल” में अपना सामान जोड़ो, फिर बेचो।", bn: "আগে “মাল”-এ জিনিস যোগ করো, তারপর বিক্রি করো।" })}</p>}
    </div>
  );
}
