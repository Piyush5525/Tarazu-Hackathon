"use client";
// System A on the Report page: what to order (A1 forecast + A2 plan) and what is close to its date (A3), computed in a Web Worker
// from this phone's book. Read-only estimates; every data-quality warning is shown. "Not ready" is never shown as "nothing to do".
import Link from "next/link";
import { useEffect, useState } from "react";
import { CalendarX2, LoaderCircle, ShoppingBasket, TriangleAlert } from "lucide-react";
import { useT } from "@/lib/i18n";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { useShop } from "@/core/ledger/client";
import type { SystemAInsights } from "@/lib/system-a";

type State = { s: "loading" } | { s: "ready"; r: SystemAInsights } | { s: "unavailable" };

export default function SystemAPanel() {
  const t = useT(), book = useBook(), role = useRole(), rev = useShop((s) => s.rev), { money, qty, nd, lang } = useFmt();
  const [st, setSt] = useState<State>({ s: "loading" });
  useEffect(() => {
    let live = true;
    const go = setTimeout(() => { import("@/lib/system-a").then((m) => m.systemAInsights(role)).then((r) => live && setSt({ s: "ready", r })).catch(() => live && setSt({ s: "unavailable" })); }, 250);
    return () => { live = false; clearTimeout(go); };
  }, [rev, role]);
  if (!book) return null;
  const H = ({ icon: I, children }: { icon: typeof ShoppingBasket; children: React.ReactNode }) => <h2 className="flex items-center gap-2 text-xl font-semibold"><I size={22} className="text-gold-deep" />{children}</h2>;
  const name = (id: string, fb: string) => { const p = book.products.get(id); return p ? productName(p, lang) : fb; };
  const QW: Record<string, { en: string; hi: string; bn: string }> = {
    INSUFFICIENT_HISTORY: { en: "few days of sales, rough guess", hi: "कम दिन की बिक्री, मोटा अंदाज़ा", bn: "কম দিনের বিক্রি, মোটামুটি আন্দাজ" },
    NO_BATCH_DATA: { en: "no batch dates written", hi: "बैच की तारीख़ नहीं लिखी", bn: "ব্যাচের তারিখ লেখা নেই" },
    STOCK_DISPUTED: { en: "stock under review", hi: "माल जाँच में", bn: "মাল যাচাইয়ে" },
    NO_FORECAST_CATEGORY: { en: "no category set", hi: "श्रेणी नहीं चुनी", bn: "শ্রেণি বাছা হয়নি" },
    LEAD_TIME_ASSUMED: { en: "delivery time assumed", hi: "माल आने का समय अंदाज़े से", bn: "মাল আসার সময় আন্দাজে" },
    COST_UNKNOWN: { en: "buying cost not written", hi: "ख़रीद भाव नहीं लिखा", bn: "কেনা দাম লেখা নেই" },
    BATCH_CONFLICT: { en: "batch entries disagree", hi: "बैच एंट्री में फ़र्क", bn: "ব্যাচ এন্ট্রিতে অমিল" },
    DATE_UNVERIFIED: { en: "date not checked", hi: "तारीख़ जाँची नहीं", bn: "তারিখ যাচাই হয়নি" },
    BATCHES_EXCEED_STOCK: { en: "batches add up to more than stock", hi: "बैच माल से ज़्यादा", bn: "ব্যাচ মালের চেয়ে বেশি" },
  };
  const qw = (codes: string[]) => codes.map((c) => t(QW[c] ?? { en: "check the entries", hi: "एंट्री जाँचो", bn: "এন্ট্রি দেখো" })).filter((v, i, a) => a.indexOf(v) === i).join(" · ");

  // a batch with no date at all, for an item whose expiry the shop does not track, is not "close to its date"
  const expiry = st.s === "ready" ? st.r.expiry.filter((x) => x.daysLeft !== null || book.products.get(x.productId)?.expiryTracked) : [];
  // no forecast yet is not the same as "nothing to order"
  const young = st.s === "ready" && st.r.reorder.length === 0 && st.r.quality.length > 0 && st.r.quality.every((q) => q.observedDays < 3);
  return (
    <>
      <section className="card grid grid-cols-[minmax(0,1fr)] gap-2 p-4" aria-busy={st.s === "loading"}><H icon={ShoppingBasket}>{t({ en: "What to order (estimate)", hi: "क्या मँगाना है (अंदाज़ा)", bn: "কী আনতে হবে (আন্দাজ)" })}</H>
        {st.s === "loading" ? <p className="flex items-center gap-2 text-ink-3"><LoaderCircle size={18} className="animate-spin" />{t({ en: "Working it out on this phone…", hi: "फ़ोन पर हिसाब लग रहा है…", bn: "ফোনে হিসাব হচ্ছে…" })}</p>
          : st.s === "unavailable" ? <p className="flex items-center gap-2 font-semibold text-terracotta"><TriangleAlert size={18} />{t({ en: "Suggestions are not available on this phone right now. Your book is fine.", hi: "सुझाव अभी इस फ़ोन पर नहीं मिल रहे। आपकी बही ठीक है।", bn: "পরামর্শ এখন এই ফোনে পাওয়া যাচ্ছে না। আপনার খাতা ঠিক আছে।" })}</p>
          : young ? <p className="text-ink-3">{t({ en: "Needs a few days of sales before it can suggest what to order.", hi: "क्या मँगाना है, यह बताने के लिए पहले कुछ दिन की बिक्री चाहिए।", bn: "কী আনতে হবে বলার আগে কয়েক দিনের বিক্রি লাগবে।" })}</p>
          : st.r.reorder.length === 0 ? <p className="text-ink-3">{t({ en: "Nothing needs ordering right now, going by past sales.", hi: "पिछली बिक्री के हिसाब से अभी कुछ मँगाने की ज़रूरत नहीं।", bn: "আগের বিক্রি অনুযায়ী এখন কিছু আনার দরকার নেই।" })}</p>
          : st.r.reorder.slice(0, 8).map((r) => { const p = book.products.get(r.productId); return (
            <div key={r.productId} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2">
              <div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name(r.productId, r.name)}</p>
                <p className="text-sm text-ink-3">{r.daysOfStockRemaining === null ? t({ en: `${qty(r.currentStock, p)} left`, hi: `${qty(r.currentStock, p)} बचा`, bn: `${qty(r.currentStock, p)} আছে` }) : t({ en: `${qty(r.currentStock, p)} left · about ${r.daysOfStockRemaining} days`, hi: `${qty(r.currentStock, p)} बचा · करीब ${nd(String(r.daysOfStockRemaining))} दिन`, bn: `${qty(r.currentStock, p)} আছে · প্রায় ${nd(String(r.daysOfStockRemaining))} দিন` })}</p>
                {r.dataQuality.length > 0 && <p className="text-sm text-terracotta">{qw(r.dataQuality)}</p>}</div>
              <span className="shrink-0 text-right text-sm font-bold text-verdigris">{t({ en: "Order ", hi: "मँगाओ ", bn: "আনো " })}{qty(r.recommendedQty, p)}
                {role === "owner" && r.estimatedCostPaise !== null && <span className="block font-normal text-ink-3">{t({ en: "about ", hi: "करीब ", bn: "প্রায় " })}{money(r.estimatedCostPaise)}</span>}</span>
            </div>); })}
      </section>

      <section className="card grid grid-cols-[minmax(0,1fr)] gap-2 p-4"><H icon={CalendarX2}>{t({ en: "Close to its date", hi: "तारीख़ के पास", bn: "তারিখের কাছে" })}</H>
        {st.s === "loading" ? <p className="flex items-center gap-2 text-ink-3"><LoaderCircle size={18} className="animate-spin" />{t({ en: "Checking batches…", hi: "बैच देख रहे हैं…", bn: "ব্যাচ দেখা হচ্ছে…" })}</p>
          : st.s === "unavailable" ? <p className="text-ink-3">{t({ en: "Not available right now.", hi: "अभी उपलब्ध नहीं।", bn: "এখন পাওয়া যাচ্ছে না।" })}</p>
          : expiry.length === 0 ? <p className="text-ink-3">{t({ en: "No batch is close to its date, from the dates that were written down.", hi: "लिखी गई तारीख़ों के हिसाब से कोई बैच अपनी तारीख़ के पास नहीं है।", bn: "লেখা তারিখ অনুযায়ী কোনো ব্যাচ তারিখের কাছে নেই।" })}</p>
          : expiry.slice(0, 8).map((x) => { const p = book.products.get(x.productId); return (
            <Link key={x.batchId} href="/stock/batches" className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 ${x.daysLeft !== null && x.daysLeft < 0 ? "border-terracotta/40 bg-terracotta/5" : "border-line bg-white"}`}>
              <div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name(x.productId, x.name)}</p>
                <p className="text-sm text-ink-3">{qty(x.qty, p)}{x.exactDate || x.daysLeft === null ? "" : t({ en: " · date is a guess from shelf life", hi: " · तारीख़ अंदाज़े से", bn: " · তারিখ আন্দাজে" })}{x.needsReview ? t({ en: " · check the pack", hi: " · पैकेट देखो", bn: " · প্যাকেট দেখো" }) : ""}</p></div>
              <span className="shrink-0 text-sm font-bold text-terracotta">{x.daysLeft === null ? t({ en: "date not known", hi: "तारीख़ पता नहीं", bn: "তারিখ জানা নেই" }) : x.daysLeft < 0 ? t({ en: "date passed", hi: "तारीख़ निकल गई", bn: "তারিখ পেরিয়েছে" }) : t({ en: `${x.daysLeft} days left`, hi: `${nd(String(x.daysLeft))} दिन बचे`, bn: `${nd(String(x.daysLeft))} দিন বাকি` })}</span>
            </Link>); })}
      </section>
    </>
  );
}
