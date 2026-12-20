"use client";
import Link from "next/link";
import WhatChanged from "@/components/retail/WhatChanged";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Banknote, BookUser, PackagePlus, ShoppingBag, TriangleAlert, ScanLine } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useShop } from "@/core/ledger/client";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import { useTxn, type TxnKind } from "@/components/retail/Txn";

export default function Counter() {
  const t = useT(), book = useBook(), phase = useShop((s) => s.phase), router = useRouter(), { money, lang } = useFmt(), open = useTxn((s) => s.open);
  useEffect(() => { if (phase === "unpaired") router.replace("/"); }, [phase, router]);
  if (!book) return null;
  const A: { kind: TxnKind; icon: typeof Banknote; en: string; hi: string; bn: string; cls: string }[] = [
    { kind: "sale", icon: ShoppingBag, en: "Sale", hi: "बेचा", bn: "বিক্রি", cls: "btn-yes" },
    { kind: "stockin", icon: PackagePlus, en: "Stock in", hi: "माल आया", bn: "মাল এলো", cls: "btn-ink" },
    { kind: "credit", icon: BookUser, en: "Gave credit", hi: "उधार दिया", bn: "বাকি দিলাম", cls: "btn-gold" },
    { kind: "payment", icon: Banknote, en: "Payment received", hi: "पैसे मिले", bn: "টাকা পেলাম", cls: "btn-ghost" },
  ];
  const openN = book.conflicts.filter((c) => c.open).length;
  const recentC: string[] = [], recentP: string[] = [];
  for (const e of [...book.events].reverse()) {
    const d = e.data;
    if ((d.k === "SALE" || d.k === "PAYMENT" || d.k === "CREDIT_GIVEN") && d.customerId && !recentC.includes(d.customerId) && recentC.length < 6) recentC.push(d.customerId);
    if (d.k === "SALE") for (const l of d.lines) if (!recentP.includes(l.productId) && recentP.length < 6) recentP.push(l.productId);
  }
  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <WhatChanged />
      {openN > 0 && <Link href="/review" className="flex min-h-14 items-center gap-3 rounded-2xl border-2 border-terracotta/50 bg-terracotta/10 px-4 font-bold text-terracotta"><TriangleAlert size={24} />{t({ en: `${openN} entries need the owner's decision`, hi: `${openN} एंट्री पर मालिक का फ़ैसला बाकी है`, bn: `${openN}টি এন্ট্রিতে মালিকের সিদ্ধান্ত বাকি` })}</Link>}
      <div className="grid grid-cols-2 gap-3 sm:gap-4">
        {A.map((a) => (
          <button key={a.kind} onClick={() => open(a.kind)} className={`btn ${a.cls} flex-col !min-h-[132px] gap-2 !rounded-3xl text-xl sm:!min-h-[160px] sm:text-2xl`} data-tara={a.kind}>
            <a.icon size={44} strokeWidth={2.2} /><span className="text-center leading-tight">{a[lang]}</span>{lang !== "en" && <span className="text-sm font-semibold opacity-70">{a.en}</span>}
          </button>
        ))}
      </div>
      <Link href="/scan" className="flex min-h-16 items-center gap-3 rounded-3xl border-2 border-dashed border-gold bg-white/70 px-5 text-lg font-bold text-gold-deep active:scale-[0.99]"><ScanLine size={30} /><span className="flex-1">{t({ en: "Scan a paper page", hi: "कागज़ का पन्ना स्कैन करो", bn: "কাগজের পাতা স্ক্যান করো" })}<span className="block text-sm font-semibold text-ink-3">{t({ en: "Photo of your written list goes into the book", hi: "लिखी सूची की फ़ोटो से बही में चढ़ाओ", bn: "লেখা তালিকার ছবি থেকে খাতায় তোলো" })}</span></span></Link>
      {recentC.length > 0 && <section><h2 className="mb-2 text-lg font-semibold">{t({ en: "Recent customers", hi: "हाल के ग्राहक", bn: "সাম্প্রতিক গ্রাহক" })}</h2>
        <div className="scroll-x flex gap-2 pb-1">{recentC.map((id) => { const c = book.customers.get(id), due = book.due.get(id)?.value ?? 0; return c && (
          <button key={id} onClick={() => open("payment", { customerId: id })} className="min-h-16 shrink-0 rounded-2xl border border-line bg-white px-4 text-left"><span className="block font-bold">{c.name}</span><span className={`num text-sm ${due > 0 ? "text-bahi" : "text-ink-3"}`}>{due > 0 ? money(due) : "—"}</span></button>); })}</div></section>}
      {recentP.length > 0 && <section><h2 className="mb-2 text-lg font-semibold">{t({ en: "Favourite items", hi: "ज़्यादा बिकने वाला माल", bn: "বেশি বিক্রি হওয়া মাল" })}</h2>
        <div className="scroll-x flex gap-2 pb-1">{recentP.map((id) => <button key={id} onClick={() => open("sale", { lines: [] , customerId: undefined })} className="min-h-14 shrink-0 rounded-full border border-line bg-white px-5 font-bold">{productName(book.products.get(id), lang)}</button>)}</div></section>}
      {book.products.size === 0 && <p className="rounded-2xl bg-ivory-2 p-4 text-lg">{t({ en: "Start by adding your items in Stock, then sell.", hi: "पहले “माल” में अपना सामान जोड़ो, फिर बेचो।", bn: "আগে “মাল”-এ জিনিস যোগ করো, তারপর বিক্রি করো।" })}</p>}
    </div>
  );
}
