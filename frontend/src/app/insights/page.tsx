"use client";
import Link from "next/link";
import { useMemo } from "react";
import dynamic from "next/dynamic";
import { Ban, Banknote, ChevronRight, IndianRupee, BookOpen, CalendarClock, Flame, HandCoins, PackageMinus, Smartphone, TrendingDown, TrendingUp } from "lucide-react";
import { Speak } from "@/components/ui";
import { useT } from "@/lib/i18n";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { insights, SLOW_DAYS } from "@/core/ledger/insights";
import { PageHero } from "@/components/motion";
import SalesChart from "@/components/tarazu/SalesChart";
import { moneyFlow, paymentSummary } from "@/core/shop/payments";

// System A runs in a Web Worker; its code is only fetched when this page opens.
const SystemAPanel = dynamic(() => import("@/components/tarazu/SystemA"), { ssr: false });

const OutlookPanel = dynamic(() => import("@/components/tarazu/Outlook"), { ssr: false });

const DAY = 86_400_000;
export default function Insights() {
  const t = useT(), book = useBook(), role = useRole(), { money, qty, nd, lang } = useFmt();
  const i = useMemo(() => (book ? insights(book, Date.now()) : null), [book]);
  const pm = useMemo(() => { if (!book) return null; const d = new Date(); d.setHours(0, 0, 0, 0); return { ...paymentSummary(book, d.getTime()), flow: moneyFlow(book, d.getTime()) }; }, [book]);
  if (!book || !i || !pm) return null;
  const name = (id: string) => productName(book.products.get(id), lang);
  const cust = (id: string) => book.customers.get(id)?.name ?? "?";
  const ago = (at: number | null) => { if (at === null) return t({ en: "never", hi: "कभी नहीं", bn: "কখনো না" }); const d = Math.max(0, Math.floor((Date.now() - at) / DAY)); return d === 0 ? t({ en: "today", hi: "आज", bn: "আজ" }) : t({ en: `${d} days ago`, hi: `${nd(String(d))} दिन पहले`, bn: `${nd(String(d))} দিন আগে` }); };
  const maxTop = Math.max(1, ...i.top.map((x) => x.paise));
  const wkChange = i.week.prevPaise > 0 ? Math.round(((i.week.paise - i.week.prevPaise) * 100) / i.week.prevPaise) : null;
  const say = t({
    en: `Today you sold ${money(i.today.paise)}. This week ${money(i.week.paise)}. ${i.top[0] ? `Best seller: ${name(i.top[0].productId)}. ` : ""}${i.runout[0] ? `${name(i.runout[0].productId)} may run out in ${i.runout[0].daysLeft} days. ` : ""}${i.chase[0] ? `${cust(i.chase[0].customerId)} owes the most: ${money(i.chase[0].duePaise)}.` : ""}`,
    hi: `आज ${money(i.today.paise)} की बिक्री हुई। इस हफ़्ते ${money(i.week.paise)}। ${i.top[0] ? `सबसे ज़्यादा बिका: ${name(i.top[0].productId)}। ` : ""}${i.runout[0] ? `${name(i.runout[0].productId)} ${nd(String(i.runout[0].daysLeft))} दिन में ख़त्म हो सकता है। ` : ""}${i.chase[0] ? `${cust(i.chase[0].customerId)} का सबसे ज़्यादा बाकी है: ${money(i.chase[0].duePaise)}।` : ""}`,
    bn: `আজ ${money(i.today.paise)} বিক্রি হয়েছে। এই সপ্তাহে ${money(i.week.paise)}। ${i.top[0] ? `সবচেয়ে বেশি বিক্রি: ${name(i.top[0].productId)}। ` : ""}${i.runout[0] ? `${name(i.runout[0].productId)} ${nd(String(i.runout[0].daysLeft))} দিনে শেষ হতে পারে। ` : ""}${i.chase[0] ? `${cust(i.chase[0].customerId)}-এর সবচেয়ে বেশি বাকি: ${money(i.chase[0].duePaise)}।` : ""}`,
  });
  const H = ({ icon: I, children }: { icon: typeof Flame; children: React.ReactNode }) => <h2 className="flex items-center gap-2 text-xl font-semibold"><I size={22} className="text-gold-deep" />{children}</h2>;
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHero kind="bars" title={t({ en: "How the shop is doing", hi: "दुकान कैसी चल रही है", bn: "দোকান কেমন চলছে" })} right={<Speak text={say} />} />

      <div className="grid grid-cols-2 gap-3">
        <div className="card min-w-0 p-4 max-[359px]:p-3"><p className="text-sm font-bold text-ink-3">{t({ en: "Sold today", hi: "आज की बिक्री", bn: "আজকের বিক্রি" })}</p><p className="num mt-1 text-3xl font-bold max-[389px]:text-2xl max-[359px]:text-xl">{money(i.today.paise)}</p><p className="text-sm text-ink-3">{t({ en: `${i.today.bills} bills`, hi: `${nd(String(i.today.bills))} बिल`, bn: `${nd(String(i.today.bills))}টি বিল` })}</p></div>
        <div className="card min-w-0 p-4 max-[359px]:p-3"><p className="text-sm font-bold text-ink-3">{t({ en: "Last 7 days", hi: "पिछले 7 दिन", bn: "গত ৭ দিন" })}</p><p className="num mt-1 text-3xl font-bold max-[389px]:text-2xl max-[359px]:text-xl">{money(i.week.paise)}</p>
          {wkChange !== null && <p className={`flex items-center gap-1 text-sm font-bold ${wkChange >= 0 ? "text-verdigris" : "text-terracotta"}`}>{wkChange >= 0 ? <TrendingUp size={16} /> : <TrendingDown size={16} />}{t({ en: `${Math.abs(wkChange)}% ${wkChange >= 0 ? "more" : "less"} than the week before`, hi: `पिछले हफ़्ते से ${nd(String(Math.abs(wkChange)))}% ${wkChange >= 0 ? "ज़्यादा" : "कम"}`, bn: `আগের সপ্তাহের চেয়ে ${nd(String(Math.abs(wkChange)))}% ${wkChange >= 0 ? "বেশি" : "কম"}` })}</p>}</div>
      </div>

      <section className="card grid grid-cols-[minmax(0,1fr)] gap-2 p-4" aria-label="money today">
        <h2 className="text-xl font-semibold">{t({ en: "Money today, by how it came", hi: "आज के पैसे, किस तरह आए", bn: "আজকের টাকা, কীভাবে এলো" })}</h2>
        <div className="grid grid-cols-3 gap-2">
          {[{ I: Banknote, l: t({ en: "Cash", hi: "नकद", bn: "নগদ" }), v: pm.flow.cash.netPaise }, { I: Smartphone, l: "UPI", v: pm.flow.upi.netPaise }, { I: BookOpen, l: t({ en: "Udhaar on bills", hi: "बिल पर उधार", bn: "বিলে বাকি" }), v: pm.udhaarGivenPaise }].map(({ I, l, v }) => (
            <div key={l} className="min-w-0 rounded-2xl border border-line bg-white p-3 max-[389px]:p-2"><p className="flex items-center gap-1 text-sm font-bold text-ink-3"><I size={16} />{l}</p><p className="num mt-1 text-xl font-bold max-[389px]:text-base">{money(v)}</p></div>))}
        </div>
        {pm.flow.total.refundedPaise > 0 && <p className="text-sm font-semibold text-ink-2">{t({ en: `Already taken out: ${money(pm.flow.cash.refundedPaise)} given back in cash, ${money(pm.flow.upi.refundedPaise)} by UPI.`, hi: `पहले ही घटाया: ${money(pm.flow.cash.refundedPaise)} नकद लौटाए, ${money(pm.flow.upi.refundedPaise)} UPI से।`, bn: `আগেই বাদ: ${money(pm.flow.cash.refundedPaise)} নগদ ফেরত, ${money(pm.flow.upi.refundedPaise)} UPI-তে।` })}</p>}
        {pm.unlabelledPaidPaise + pm.unlabelledRepaidPaise > 0 && <p className="text-sm text-ink-3">{t({ en: `${money(pm.unlabelledPaidPaise + pm.unlabelledRepaidPaise)} was written before cash or UPI was asked, so it is not in either box.`, hi: `${money(pm.unlabelledPaidPaise + pm.unlabelledRepaidPaise)} नकद/UPI पूछे जाने से पहले लिखा गया, इसलिए किसी डिब्बे में नहीं।`, bn: `${money(pm.unlabelledPaidPaise + pm.unlabelledRepaidPaise)} নগদ/UPI জিজ্ঞেস করার আগে লেখা, তাই কোনো ঘরে নেই।` })}</p>}
        {pm.flow.upi.receivedPaise > 0 && <p className="text-sm text-ink-3">{t({ en: "UPI is as told by the person at the counter; the bank has not confirmed it.", hi: "UPI काउंटर पर बताए अनुसार है; बैंक ने पुष्टि नहीं की।", bn: "UPI কাউন্টারে বলা অনুযায়ী; ব্যাংক নিশ্চিত করেনি।" })}</p>}
      </section>

      {role === "owner" && <Link href="/owner" className="card flex min-h-[72px] items-center gap-3 p-4"><IndianRupee size={26} className="shrink-0 text-gold-deep" /><span className="min-w-0 flex-1"><b className="block text-lg">{t({ en: "Profit and UPI check", hi: "मुनाफ़ा और UPI जाँच", bn: "লাভ ও UPI দেখা" })}</b><span className="text-sm text-ink-3">{t({ en: "Only you can see this", hi: "सिर्फ़ आप देख सकते हैं", bn: "শুধু আপনি দেখতে পান" })}</span></span><ChevronRight size={22} className="shrink-0" /></Link>}

      <SalesChart />

      {!i.enough && <p className="rounded-2xl bg-gold-2/25 p-4 text-lg font-semibold">{t({ en: "Guesses about the future need a few days of sales. Keep entering sales; this page gets smarter after about 3 days and 5 bills.", hi: "आगे का अंदाज़ा लगाने के लिए कुछ दिन की बिक्री चाहिए। बिक्री लिखते रहो; करीब 3 दिन और 5 बिल के बाद यह पन्ना काम का अंदाज़ा देगा।", bn: "ভবিষ্যতের আন্দাজের জন্য কয়েক দিনের বিক্রি লাগে। বিক্রি লিখতে থাকো; প্রায় ৩ দিন আর ৫টি বিলের পর এখানে আন্দাজ পাবে।" })}</p>}

      <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4"><H icon={Flame}>{t({ en: "Selling well (30 days)", hi: "ख़ूब बिक रहा है (30 दिन)", bn: "ভালো বিক্রি হচ্ছে (৩০ দিন)" })}</H>
        {i.top.length === 0 ? <p className="text-ink-3">{t({ en: "No sales yet.", hi: "अभी कोई बिक्री नहीं।", bn: "এখনো বিক্রি নেই।" })}</p> : i.top.map((x, n) => (
          <div key={x.productId}><div className="flex items-baseline justify-between gap-2"><span className="truncate text-lg font-bold">{nd(String(n + 1))}. {name(x.productId)}</span><span className="num shrink-0 font-bold">{money(x.paise)}</span></div>
            <div className="mt-1 h-3 rounded-full bg-ivory-2"><div className="h-3 rounded-full bg-verdigris" style={{ width: `${Math.max(4, Math.round((x.paise * 100) / maxTop))}%` }} /></div>
            <p className="text-sm text-ink-3">{qty(x.qtyBase, book.products.get(x.productId))}</p></div>))}
      </section>

      <section className="card grid grid-cols-[minmax(0,1fr)] gap-2 p-4"><H icon={PackageMinus}>{t({ en: "May run out soon", hi: "जल्दी ख़त्म हो सकता है", bn: "শিগগির শেষ হতে পারে" })}</H>
        {i.runout.length === 0 ? <p className="text-ink-3">{i.enough ? t({ en: "Nothing is about to run out at the current pace.", hi: "अभी की चाल से कुछ भी जल्दी ख़त्म नहीं होगा।", bn: "এখনকার গতিতে কিছুই শিগগির শেষ হবে না।" }) : t({ en: "Needs a few days of sales first.", hi: "पहले कुछ दिन की बिक्री चाहिए।", bn: "আগে কয়েক দিনের বিক্রি লাগবে।" })}</p> : i.runout.map((x) => (
          <Link key={x.productId} href="/stock" className="flex min-h-14 items-center gap-3 rounded-2xl border-2 border-terracotta/30 bg-terracotta/5 px-4 py-2"><div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name(x.productId)}</p><p className="text-sm text-ink-2">{t({ en: `${qty(x.stockBase, book.products.get(x.productId))} left · about ${x.daysLeft} days`, hi: `${qty(x.stockBase, book.products.get(x.productId))} बचा · करीब ${nd(String(x.daysLeft))} दिन`, bn: `${qty(x.stockBase, book.products.get(x.productId))} আছে · প্রায় ${nd(String(x.daysLeft))} দিন` })}</p></div>
            {x.suggestBase > 0 && <span className="shrink-0 text-right text-sm font-bold text-verdigris">{t({ en: "Order ", hi: "मँगाओ ", bn: "আনো " })}{qty(x.suggestBase, book.products.get(x.productId))}</span>}</Link>))}
      </section>

      <SystemAPanel />
      <OutlookPanel />

      <section className="card grid grid-cols-[minmax(0,1fr)] gap-2 p-4"><H icon={Ban}>{t({ en: `Not selling (${SLOW_DAYS}+ days)`, hi: `नहीं बिक रहा (${nd(String(SLOW_DAYS))}+ दिन)`, bn: `বিক্রি হচ্ছে না (${nd(String(SLOW_DAYS))}+ দিন)` })}</H>
        {i.slow.length === 0 ? <p className="text-ink-3">{i.spanDays >= SLOW_DAYS ? t({ en: "Everything in stock has sold recently.", hi: "गोदाम का हर सामान हाल में बिका है।", bn: "মজুতের সব জিনিস সম্প্রতি বিক্রি হয়েছে।" }) : t({ en: `Shown after ${SLOW_DAYS} days of history.`, hi: `${nd(String(SLOW_DAYS))} दिन का हिसाब होने पर दिखेगा।`, bn: `${nd(String(SLOW_DAYS))} দিনের হিসাব হলে দেখাবে।` })}</p> : i.slow.map((x) => (
          <div key={x.productId} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2"><div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name(x.productId)}</p><p className="text-sm text-ink-3">{t({ en: `last sold: ${ago(x.lastSoldAt)}`, hi: `आख़िरी बिक्री: ${ago(x.lastSoldAt)}`, bn: `শেষ বিক্রি: ${ago(x.lastSoldAt)}` })}</p></div><span className="num shrink-0 font-bold">{qty(x.stockBase, book.products.get(x.productId))}</span></div>))}
      </section>

      <section className="card grid grid-cols-[minmax(0,1fr)] gap-2 p-4"><H icon={HandCoins}>{t({ en: "Who owes you", hi: "किससे पैसे लेने हैं", bn: "কার কাছে পাওনা" })}</H>
        {i.chase.length === 0 ? <p className="text-ink-3">{t({ en: "Nobody owes you.", hi: "किसी का बाकी नहीं।", bn: "কারও বাকি নেই।" })}</p> : i.chase.slice(0, 6).map((c) => (
          <Link key={c.customerId} href="/customers" className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2"><div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{cust(c.customerId)}</p><p className="flex items-center gap-1 text-sm text-ink-3"><CalendarClock size={14} />{t({ en: `last paid: ${ago(c.lastPaidAt)}`, hi: `आख़िरी भुगतान: ${ago(c.lastPaidAt)}`, bn: `শেষ জমা: ${ago(c.lastPaidAt)}` })}</p></div><span className="num shrink-0 text-xl font-bold text-terracotta">{money(c.duePaise)}</span></Link>))}
      </section>

      <p className="text-center text-sm text-ink-3">{t({ en: "These are estimates from your own entries, not promises. Nothing here changes your book.", hi: "ये आपकी अपनी एंट्री से लगाए अंदाज़े हैं, वादे नहीं। इससे आपकी बही नहीं बदलती।", bn: "এগুলো আপনার নিজের এন্ট্রি থেকে আন্দাজ, প্রতিশ্রুতি নয়। এতে আপনার খাতা বদলায় না।" })}</p>
    </div>
  );
}
