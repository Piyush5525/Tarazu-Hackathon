"use client";
// Expected demand for 7 / 15 / 30 days, overstock and selling pace, computed by System A in its worker from this phone's book.
// Every number here is either counted ("sold") or an estimate ("may sell"), and the words say which.
import { useEffect, useState } from "react";
import { Boxes, Gauge, LoaderCircle, TrendingUp } from "lucide-react";
import { useT, type LT } from "@/lib/i18n";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { useShop } from "@/core/ledger/client";
import type { SystemAOutlook } from "@/lib/system-a";

type Row = SystemAOutlook["rows"][number];
const PACE: { id: string; l: LT; tone: string }[] = [
  { id: "F", l: { en: "Selling fast", hi: "तेज़ बिक रहा है", bn: "দ্রুত বিক্রি হচ্ছে" }, tone: "text-verdigris" },
  { id: "S", l: { en: "Selling slowly", hi: "धीरे बिक रहा है", bn: "ধীরে বিক্রি হচ্ছে" }, tone: "text-gold-deep" },
  { id: "N", l: { en: "Not selling", hi: "नहीं बिक रहा", bn: "বিক্রি হচ্ছে না" }, tone: "text-terracotta" },
];
export default function Outlook() {
  const t = useT(), book = useBook(), role = useRole(), rev = useShop((s) => s.rev), { qty, nd, lang } = useFmt();
  const [rows, setRows] = useState<Row[] | "loading" | "off">("loading"), [d, setD] = useState<7 | 15 | 30>(7), [more, setMore] = useState(false);
  useEffect(() => {
    let live = true;
    const go = setTimeout(() => { import("@/lib/system-a").then((m) => m.systemAOutlook(role)).then((r) => live && setRows(r.rows)).catch(() => live && setRows("off")); }, 500);
    return () => { live = false; clearTimeout(go); };
  }, [rev, role]);
  if (!book) return null;
  const H = ({ icon: I, children }: { icon: typeof Boxes; children: React.ReactNode }) => <h2 className="flex items-center gap-2 text-xl font-semibold"><I size={22} className="shrink-0 text-gold-deep" />{children}</h2>;
  const name = (r: Row) => productName(book.products.get(r.productId) ?? { name: r.name }, lang), q = (r: Row, n: number) => qty(n, book.products.get(r.productId));
  const wait = rows === "loading" ? <p className="flex items-center gap-2 text-ink-3"><LoaderCircle size={18} className="animate-spin" />{t({ en: "Working it out on this phone…", hi: "फ़ोन पर हिसाब लग रहा है…", bn: "ফোনে হিসাব হচ্ছে…" })}</p>
    : rows === "off" ? <p className="text-ink-3">{t({ en: "Estimates are not available on this phone right now. Your book is fine.", hi: "अंदाज़े अभी इस फ़ोन पर नहीं मिल रहे। आपकी बही ठीक है।", bn: "আন্দাজ এখন এই ফোনে পাওয়া যাচ্ছে না। আপনার খাতা ঠিক আছে।" })}</p> : null;
  const all = Array.isArray(rows) ? rows : [], known = all.filter((r) => r.demand), of = (r: Row) => (d === 7 ? r.demand!.d7 : d === 15 ? r.demand!.d15 : r.demand!.d30), coming = known.filter((r) => of(r) > 0).sort((a, b) => of(b) - of(a)), list = more ? coming.slice(0, 60) : coming.slice(0, 6);
  const extra = all.filter((r) => r.stockStatus === "overstock" && r.excessQty > 0).slice(0, 8), paced = all.filter((r) => r.pace === "F" || r.pace === "S" || r.pace === "N");
  return <>
    <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4" aria-label="expected sales" aria-busy={rows === "loading"}><H icon={TrendingUp}>{t({ en: "What may sell (estimate)", hi: "क्या बिक सकता है (अंदाज़ा)", bn: "কী বিক্রি হতে পারে (আন্দাজ)" })}</H>
      <div className="grid grid-cols-3 gap-2" role="radiogroup">{([7, 15, 30] as const).map((n) => <button key={n} type="button" role="radio" aria-checked={d === n} onClick={() => setD(n)} className={`min-h-12 rounded-2xl border-2 px-2 font-bold ${d === n ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{t({ en: `${n} days`, hi: `${nd(String(n))} दिन`, bn: `${nd(String(n))} দিন` })}</button>)}</div>
      {wait ?? (coming.length === 0 ? <p className="text-ink-3">{known.length === 0 ? t({ en: "Needs at least 3 days of sales of an item before it can say anything. Keep writing your sales.", hi: "किसी सामान की कम से कम 3 दिन की बिक्री चाहिए। बिक्री लिखते रहो।", bn: "কোনো জিনিসের অন্তত ৩ দিনের বিক্রি লাগবে। বিক্রি লিখতে থাকো।" }) : t({ en: "No sales expected in these days, going by the past.", hi: "पिछले हिसाब से इन दिनों बिक्री की उम्मीद नहीं।", bn: "আগের হিসাবে এই দিনে বিক্রির আশা নেই।" })}</p> : <>
        {list.map((r) => { const need = of(r), out = r.stock < need; return <div key={r.productId} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2"><div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name(r)}</p><p className={`text-sm ${out ? "font-semibold text-terracotta" : "text-ink-3"}`}>{out ? t({ en: `${q(r, r.stock)} in stock, may not be enough`, hi: `माल में ${q(r, r.stock)}, शायद कम पड़े`, bn: `মালে ${q(r, r.stock)}, কম পড়তে পারে` }) : t({ en: `${q(r, r.stock)} in stock`, hi: `माल में ${q(r, r.stock)}`, bn: `মালে ${q(r, r.stock)}` })}</p></div>
          <span className="shrink-0 text-right"><b className="num block text-lg">≈ {q(r, need)}</b>{r.lowConfidence && <span className="text-sm text-ink-3">{t({ en: "rough guess", hi: "मोटा अंदाज़ा", bn: "মোটামুটি" })}</span>}</span></div>; })}
        {coming.length > 6 && <button type="button" className="btn btn-ghost" onClick={() => setMore(!more)}>{more ? t({ en: "Show fewer", hi: "कम दिखाओ", bn: "কম দেখাও" }) : t({ en: `Show all ${coming.length}`, hi: `सब ${nd(String(coming.length))} दिखाओ`, bn: `সব ${nd(String(coming.length))}টি দেখাও` })}</button>}
        <p className="text-sm text-ink-3">{t({ en: "A guess from past sales, not a promise.", hi: "पिछली बिक्री से अंदाज़ा, वादा नहीं।", bn: "আগের বিক্রি থেকে আন্দাজ, প্রতিশ্রুতি নয়।" })}</p></>)}
    </section>
    {extra.length > 0 && <section className="card grid grid-cols-[minmax(0,1fr)] gap-2 p-4" aria-label="overstock"><H icon={Boxes}>{t({ en: "More than you need (estimate)", hi: "ज़रूरत से ज़्यादा माल (अंदाज़ा)", bn: "দরকারের চেয়ে বেশি মাল (আন্দাজ)" })}</H>
      {extra.map((r) => <div key={r.productId} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2"><div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name(r)}</p><p className="text-sm text-ink-3">{t({ en: `${q(r, r.stock)} in stock${r.daysLeft !== null ? `, about ${Math.round(r.daysLeft)} days of sales` : ""}`, hi: `माल में ${q(r, r.stock)}${r.daysLeft !== null ? `, करीब ${nd(String(Math.round(r.daysLeft)))} दिन की बिक्री` : ""}`, bn: `মালে ${q(r, r.stock)}${r.daysLeft !== null ? `, প্রায় ${nd(String(Math.round(r.daysLeft)))} দিনের বিক্রি` : ""}` })}</p></div><b className="num shrink-0 text-right text-gold-deep">{t({ en: `${q(r, r.excessQty)} extra`, hi: `${q(r, r.excessQty)} ज़्यादा`, bn: `${q(r, r.excessQty)} বেশি` })}</b></div>)}</section>}
    {paced.length > 0 && <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4" aria-label="selling pace"><H icon={Gauge}>{t({ en: "How fast items sell", hi: "सामान कितनी तेज़ी से बिकता है", bn: "জিনিস কত দ্রুত বিক্রি হয়" })}</H>
      {PACE.map((p) => { const l = paced.filter((r) => r.pace === p.id).sort((a, b) => b.sold30 - a.sold30); return l.length > 0 && <div key={p.id} className="grid gap-1"><p className={`font-bold ${p.tone}`}>{t(p.l)} ({nd(String(l.length))})</p>{l.slice(0, 5).map((r) => <p key={r.productId} className="flex justify-between gap-3"><span className="min-w-0 truncate">{name(r)}</span><span className="num shrink-0 text-ink-3">{t({ en: `${q(r, r.sold30)} in 30 days`, hi: `30 दिन में ${q(r, r.sold30)}`, bn: `৩০ দিনে ${q(r, r.sold30)}` })}{r.growthBps !== null && Math.abs(r.growthBps) >= 1000 ? <b className={r.growthBps > 0 ? "text-verdigris" : "text-terracotta"}> {r.growthBps > 0 ? "+" : "−"}{nd(String(Math.round(Math.abs(r.growthBps) / 100)))}%</b> : null}</span></p>)}</div>; })}
      <p className="text-sm text-ink-3">{t({ en: "Counted from your sales. The % compares with the 30 days before.", hi: "आपकी बिक्री से गिना गया। % पिछले 30 दिन से तुलना है।", bn: "তোমার বিক্রি থেকে গোনা। % আগের ৩০ দিনের সাথে তুলনা।" })}</p></section>}
  </>;
}
