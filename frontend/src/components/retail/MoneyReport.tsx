"use client";
// The owner's profit report for the chosen days, and the owner's rule for helper refunds. Only shown to the owner; the figures come from core/shop/profit.ts.
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { ChevronRight, HandCoins, TriangleAlert } from "lucide-react";
import { useT, type LT } from "@/lib/i18n";
import { uid } from "@/core/ledger/device";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { asciiDigits, parseRupees } from "@/core/ledger/money";
import { currentPolicy } from "@/core/shop/policy";
import { profitReport, type ProductProfit, type ProfitReport } from "@/core/shop/profit";
import { problemText, shopCommands, tzOffsetMin } from "@/lib/shop";
import { saveMessage } from "./forms";
import { Field, inputCls, ReadBack, Sheet } from "./primitives";

const DAY = 86_400_000;
const pct = (bps: number, nd: (s: string) => string) => nd(`${Math.round(bps / 10) / 10}%`);

export default function MoneyReport({ rep }: { rep: ProfitReport }) {
  const t = useT(), book = useBook(), role = useRole(), { money, qty, nd, lang } = useFmt(), [all, setAll] = useState(false), [by, setBy] = useState<"best" | "weak">("best");
  const three = useMemo(() => { // the same three spans whatever dates are chosen above
    if (!book) return null; const m = new Date(); m.setHours(0, 0, 0, 0); const r = (d: number) => profitReport(book, role, m.getTime() - d * DAY, Infinity, tzOffsetMin());
    return [r(0), r(6), r(29)] as const;
  }, [book, role]);
  if (!book || !three || !three[0]) return null;
  const name = (id: string) => productName(book.products.get(id), lang);
  const spans: LT[] = [{ en: "Today", hi: "आज", bn: "আজ" }, { en: "7 days", hi: "7 दिन", bn: "৭ দিন" }, { en: "30 days", hi: "30 दिन", bn: "৩০ দিন" }];
  const known = rep.products.filter((p) => p.profitPaise !== null), list = by === "best" ? known : [...known].reverse(), shown = all ? list : list.slice(0, 5);
  const Row = ({ l, v, tone = "", strong }: { l: React.ReactNode; v: string; tone?: string; strong?: boolean }) => <div className={`flex justify-between gap-3 py-1.5 ${strong ? "font-bold" : ""}`}><span className="min-w-0">{l}</span><span className={`num shrink-0 font-bold ${tone}`}>{v}</span></div>;
  const why: Record<string, LT> = { expired: { en: "Date passed", hi: "तारीख़ निकली", bn: "তারিখ পেরিয়েছে" }, damaged: { en: "Damaged", hi: "ख़राब", bn: "নষ্ট" }, write_off: { en: "Lost", hi: "खोया", bn: "হারানো" } };
  const upiLostSales = rep.revenuePaise - rep.modes.cashPaise - rep.modes.upiPaise - rep.modes.unlabelledPaidPaise - rep.modes.udhaarGivenPaise; // UPI bills the owner did not find in the bank
  const F = rep.money, ways = ([["cash", { en: "Cash", hi: "नकद", bn: "নগদ" }], ["upi", { en: "UPI", hi: "UPI", bn: "UPI" }], ["notWritten", { en: "Cash or UPI not written", hi: "नकद या UPI नहीं लिखा", bn: "নগদ না UPI লেখা নেই" }]] as [("cash" | "upi" | "notWritten"), LT][]).filter(([k]) => k !== "notWritten" || F.notWritten.receivedPaise || F.notWritten.refundedPaise);
  return (
    <>
      <section className="card grid gap-2 p-4" aria-label="three spans"><h2 className="text-xl font-semibold">{t({ en: "Sales and profit", hi: "बिक्री और मुनाफ़ा", bn: "বিক্রি ও লাভ" })}</h2>
        <div className="grid grid-cols-3 gap-2">{three.map((r, i) => r && <div key={i} className="min-w-0 rounded-2xl border border-line bg-white p-3 max-[389px]:p-2"><p className="text-sm font-bold text-ink-3">{t(spans[i])}</p><p className="num mt-1 text-lg font-bold leading-tight max-[389px]:text-sm">{money(r.revenuePaise)}</p><p className={`num text-sm font-bold ${r.grossProfitPaise < 0 ? "text-terracotta" : "text-verdigris"}`}>{r.costedRevenuePaise > 0 ? t({ en: `profit ${money(r.grossProfitPaise)}`, hi: `मुनाफ़ा ${money(r.grossProfitPaise)}`, bn: `লাভ ${money(r.grossProfitPaise)}` }) : t({ en: "profit —", hi: "मुनाफ़ा —", bn: "লাভ —" })}{!r.complete && r.costedRevenuePaise > 0 ? "*" : ""}</p></div>)}</div>
        {three.some((r) => r && !r.complete && r.costedRevenuePaise > 0) && <p className="text-sm text-ink-3">{t({ en: "* Only from items whose buying cost is written.", hi: "* सिर्फ़ उन सामान से जिनका ख़रीद भाव लिखा है।", bn: "* শুধু যেসব জিনিসের কেনা দাম লেখা আছে।" })}</p>}
      </section>

      {rep.bills === 0 ? <p className="card p-4 text-lg">{t({ en: "No sales in the days you chose.", hi: "चुने गए दिनों में कोई बिक्री नहीं।", bn: "বাছা দিনগুলোতে বিক্রি নেই।" })}</p> : <>
        <Trend rep={rep} />
        <section className="card p-4" aria-label="profit working"><h2 className="text-xl font-semibold">{t({ en: "How the profit is worked out", hi: "मुनाफ़ा कैसे निकला", bn: "লাভ কীভাবে হলো" })}</h2>
          <div className="mt-1 divide-y divide-[#102c23]/10">
            <Row l={t({ en: "Sales after returns", hi: "वापसी के बाद बिक्री", bn: "ফেরতের পর বিক্রি" })} v={money(rep.revenuePaise)} />
            {!rep.complete && <Row l={t({ en: "Left out: buying cost not written", hi: "नहीं गिना: ख़रीद भाव नहीं लिखा", bn: "ধরা হয়নি: কেনা দাম নেই" })} v={`− ${money(rep.uncostedRevenuePaise)}`} tone="text-terracotta" />}
            <Row l={t({ en: "Cost of these goods", hi: "इस माल की ख़रीद", bn: "এই মালের কেনা দাম" })} v={`− ${money(rep.costPaise)}`} />
            <Row strong l={t({ en: "Gross profit", hi: "सकल मुनाफ़ा", bn: "মোট লাভ" })} v={rep.costedRevenuePaise > 0 ? money(rep.grossProfitPaise) : "—"} tone={rep.grossProfitPaise < 0 ? "text-terracotta" : "text-verdigris"} />
            {rep.marginBps !== null && <Row l={t({ en: "Profit in every ₹100 sold", hi: "हर ₹100 की बिक्री में मुनाफ़ा", bn: "প্রতি ₹১০০ বিক্রিতে লাভ" })} v={money(rep.marginBps)} />}
          </div>
          {!rep.complete && <div className="mt-2 grid gap-2 rounded-2xl bg-terracotta/10 p-3"><p className="flex items-start gap-2 font-semibold text-terracotta"><TriangleAlert size={20} className="mt-0.5 shrink-0" />{t({ en: `Profit cannot be fully worked out: ${rep.uncostedProducts.length === 1 ? "1 item has" : `${rep.uncostedProducts.length} items have`} no buying cost.`, hi: `मुनाफ़ा पूरा नहीं निकल सकता: ${nd(String(rep.uncostedProducts.length))} सामान का ख़रीद भाव नहीं लिखा।`, bn: `লাভ পুরো বের করা যাচ্ছে না: ${nd(String(rep.uncostedProducts.length))}টি জিনিসের কেনা দাম নেই।` })}</p>
            <p className="text-sm">{rep.uncostedProducts.slice(0, 6).map(name).join(", ")}{rep.uncostedProducts.length > 6 ? " …" : ""}</p><Link href="/stock" className="btn btn-ghost !min-h-12">{t({ en: "Write buying cost in Stock", hi: "“माल” में ख़रीद भाव लिखो", bn: "“মাল”-এ কেনা দাম লেখো" })}</Link></div>}
          <p className="mt-2 text-sm text-ink-3">{t({ en: "Buying cost is the average of what you paid for each item. Rent, wages and electricity are not taken out.", hi: "ख़रीद भाव हर सामान पर आपके दिए पैसों का औसत है। किराया, तनख़्वाह, बिजली नहीं घटाई गई।", bn: "কেনা দাম হলো প্রতি জিনিসে তোমার দেওয়া টাকার গড়। ভাড়া, বেতন, বিদ্যুৎ বাদ দেওয়া হয়নি।" })}</p>
        </section>

        <section className="card grid gap-2 p-4" aria-label="profit by item"><h2 className="text-xl font-semibold">{t({ en: "Profit by item", hi: "सामान के हिसाब से मुनाफ़ा", bn: "জিনিস অনুযায়ী লাভ" })}</h2>
          {known.length === 0 ? <p className="text-ink-3">{t({ en: "Write the buying cost of your items to see this.", hi: "यह देखने के लिए सामान का ख़रीद भाव लिखो।", bn: "এটা দেখতে জিনিসের কেনা দাম লেখো।" })}</p> : <>
            <div className="grid grid-cols-2 gap-2">{(["best", "weak"] as const).map((k) => <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)} className={`min-h-12 rounded-2xl border-2 px-2 font-bold ${by === k ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{k === "best" ? t({ en: "Most profit", hi: "सबसे ज़्यादा", bn: "সবচেয়ে বেশি" }) : t({ en: "Least profit", hi: "सबसे कम", bn: "সবচেয়ে কম" })}</button>)}</div>
            {shown.map((p) => <Item key={p.productId} p={p} name={name(p.productId)} sold={qty(p.qtyBase, book.products.get(p.productId))} />)}
            {list.length > 5 && <button type="button" className="btn btn-ghost" onClick={() => setAll(!all)}>{all ? t({ en: "Show fewer", hi: "कम दिखाओ", bn: "কম দেখাও" }) : t({ en: `Show all ${list.length}`, hi: `सब ${nd(String(list.length))} दिखाओ`, bn: `সব ${nd(String(list.length))}টি দেখাও` })}</button>}</>}
        </section>
      </>}

      <section className="card p-4" aria-label="cash and upi"><h2 className="text-xl font-semibold">{t({ en: "Cash and UPI: came, gave back, left", hi: "नकद और UPI: आया, लौटाया, बचा", bn: "নগদ ও UPI: এলো, ফেরত, থাকল" })}</h2>
        {ways.map(([k, l]) => <div key={k} data-way={k} className="mt-2 divide-y divide-[#102c23]/10 border-t-2 border-line pt-1"><p className="py-1.5 font-bold">{t(l)}</p>
          <Row l={t({ en: "Came from customers", hi: "ग्राहकों से आया", bn: "গ্রাহকের থেকে এলো" })} v={money(F[k].receivedPaise)} />
          {F[k].refundedPaise > 0 && <Row l={t({ en: "Given back for returns", hi: "वापसी पर लौटाया", bn: "ফেরতে দেওয়া" })} v={`− ${money(F[k].refundedPaise)}`} tone="text-terracotta" />}
          <Row strong l={t({ en: "Left", hi: "बचा", bn: "থাকল" })} v={money(F[k].netPaise)} tone={F[k].netPaise < 0 ? "text-terracotta" : "text-verdigris"} /></div>)}
        {F.upiNotReceivedPaise > 0 && <p className="mt-2 text-sm font-semibold text-terracotta">{t({ en: `${money(F.upiNotReceivedPaise)} of UPI is not counted: you did not find it in the bank.`, hi: `UPI के ${money(F.upiNotReceivedPaise)} नहीं गिने: आपको बैंक में नहीं मिले।`, bn: `UPI-র ${money(F.upiNotReceivedPaise)} ধরা হয়নি: ব্যাংকে পাওয়া যায়নি।` })}</p>}
        <p className="mt-2 text-sm text-ink-3">{t({ en: "Money given back counts on the day it was given. What you paid to suppliers or spent is not taken out.", hi: "लौटाया पैसा उसी दिन गिना है जिस दिन दिया। सप्लायर को दिया या ख़र्च किया पैसा नहीं घटाया।", bn: "ফেরত টাকা যেদিন দেওয়া হয়েছে সেদিনই ধরা। সাপ্লায়ারকে দেওয়া বা খরচ বাদ দেওয়া হয়নি।" })}</p>
      </section>

      <section className="card p-4" aria-label="money by mode"><h2 className="text-xl font-semibold">{t({ en: "How the sales were paid", hi: "बिक्री के पैसे कैसे मिले", bn: "বিক্রির টাকা কীভাবে এলো" })}</h2>
        {F.returnedGoodsPaise > 0 && <div className="mt-1 divide-y divide-[#102c23]/10 border-b-2 border-line pb-1">
          <Row l={t({ en: "Sold at first", hi: "पहले बिका", bn: "প্রথমে বিক্রি" })} v={money(F.grossSalesPaise)} /><Row l={t({ en: "Came back from these bills", hi: "इन बिलों से वापस आया", bn: "এই বিলগুলো থেকে ফেরত" })} v={`− ${money(F.returnedGoodsPaise)}`} tone="text-terracotta" /></div>}
        <div className="mt-1 divide-y divide-[#102c23]/10">
          <Row l={t({ en: "Sales paid in cash", hi: "नकद बिक्री", bn: "নগদ বিক্রি" })} v={money(rep.modes.cashPaise)} />
          <Row l={t({ en: "Sales paid by UPI", hi: "UPI बिक्री", bn: "UPI বিক্রি" })} v={money(rep.modes.upiPaise)} />
          {rep.modes.unlabelledPaidPaise > 0 && <Row l={t({ en: "Paid, cash or UPI not written", hi: "मिले, नकद या UPI नहीं लिखा", bn: "পাওয়া, নগদ না UPI লেখা নেই" })} v={money(rep.modes.unlabelledPaidPaise)} />}
          {upiLostSales > 0 && <Row l={t({ en: "UPI not found in the bank", hi: "UPI बैंक में नहीं मिला", bn: "UPI ব্যাংকে পাওয়া যায়নি" })} v={money(upiLostSales)} tone="text-terracotta" />}
          <Row l={t({ en: "Sales on udhaar", hi: "उधार पर बिक्री", bn: "বাকিতে বিক্রি" })} v={money(rep.modes.udhaarGivenPaise)} tone="text-bahi" />
          <Row strong l={t({ en: "All sales after returns", hi: "वापसी के बाद कुल बिक्री", bn: "ফেরতের পর মোট বিক্রি" })} v={money(rep.revenuePaise)} />
        </div>
        <div className="mt-3 divide-y divide-[#102c23]/10 border-t-2 border-line pt-1">
          <Row l={<>{t({ en: "Old udhaar paid back", hi: "पुराना उधार वापस आया", bn: "পুরনো বাকি শোধ" })}<span className="block text-sm text-ink-3">{t({ en: "not a sale, so not in the profit", hi: "यह बिक्री नहीं, इसलिए मुनाफ़े में नहीं", bn: "এটা বিক্রি নয়, তাই লাভে নেই" })}</span></>} v={money(rep.collectedPaise)} />
          <Row l={t({ en: "Customers owe you now", hi: "अभी ग्राहकों से लेना है", bn: "এখন গ্রাহকের কাছে পাওনা" })} v={money(rep.outstandingPaise)} tone="text-bahi" />
        </div>
      </section>

      <section className="card p-4" aria-label="losses and returns"><h2 className="text-xl font-semibold">{t({ en: "Losses and returns", hi: "नुक़सान और वापसी", bn: "ক্ষতি ও ফেরত" })}</h2>
        {rep.losses.every((l) => l.count === 0) && rep.refunds.count === 0 ? <p className="mt-1 text-ink-3">{t({ en: "Nothing was thrown away or returned in these days.", hi: "इन दिनों कुछ फेंका या वापस नहीं आया।", bn: "এই দিনে কিছু ফেলা বা ফেরত হয়নি।" })}</p> : <div className="mt-1 divide-y divide-[#102c23]/10">
          {rep.losses.filter((l) => l.count > 0).map((l) => <Row key={l.why} l={<>{t(why[l.why])}{l.unvalued > 0 && <span className="block text-sm text-ink-3">{t({ en: `${l.unvalued} entries have no buying cost`, hi: `${nd(String(l.unvalued))} एंट्री का ख़रीद भाव नहीं`, bn: `${nd(String(l.unvalued))}টি এন্ট্রির কেনা দাম নেই` })}</span>}</>} v={l.paise > 0 || l.unvalued === 0 ? money(l.paise) : "—"} tone="text-terracotta" />)}
          {rep.lossPaise > 0 && rep.costedRevenuePaise > 0 && <Row strong l={t({ en: "Gross profit after these losses", hi: "इस नुक़सान के बाद मुनाफ़ा", bn: "এই ক্ষতির পর লাভ" })} v={money(rep.grossProfitPaise - rep.lossPaise)} />}
          {rep.refunds.count > 0 && <><Row l={t({ en: `Goods returned (${rep.refunds.count})`, hi: `वापस आया माल (${nd(String(rep.refunds.count))})`, bn: `ফেরত মাল (${nd(String(rep.refunds.count))})` })} v={money(rep.refunds.salesCutPaise)} /><Row l={t({ en: "Money given back", hi: "लौटाए पैसे", bn: "ফেরত দেওয়া টাকা" })} v={money(rep.refunds.moneyBackPaise)} /><Row l={t({ en: "Udhaar reduced", hi: "घटाया उधार", bn: "কমানো বাকি" })} v={money(rep.refunds.udhaarCutPaise)} />
            <p className="pt-2 text-sm text-ink-3">{t({ en: "Returned goods are already taken out of the sales above, on the day they were first sold.", hi: "वापस आया माल ऊपर की बिक्री से पहले ही घटा दिया गया है, उसी दिन से जब वह बिका था।", bn: "ফেরত মাল ওপরের বিক্রি থেকে আগেই বাদ, যেদিন প্রথম বিক্রি হয়েছিল সেদিন থেকে।" })}</p></>}
        </div>}
      </section>
    </>
  );
}

function Item({ p, name, sold }: { p: ProductProfit; name: string; sold: string }) {
  const t = useT(), { money, nd } = useFmt();
  return <div className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2"><div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name}</p><p className="num text-sm text-ink-3">{t({ en: `${sold} sold for ${money(p.revenuePaise)}`, hi: `${sold} बिका, ${money(p.revenuePaise)}`, bn: `${sold} বিক্রি, ${money(p.revenuePaise)}` })}</p></div>
    <span className="shrink-0 text-right"><b className={`num block text-lg ${(p.profitPaise ?? 0) < 0 ? "text-terracotta" : "text-verdigris"}`}>{money(p.profitPaise ?? 0)}</b>{p.marginBps !== null && <span className="num text-sm text-ink-3">{pct(p.marginBps, nd)}</span>}</span></div>;
}

/** Plain bars: the whole bar is the day's sales, the dark part is the profit in it. Long ranges are shown month by month. */
function Trend({ rep }: { rep: ProfitReport }) {
  const t = useT(), { money, nd, lang } = useFmt(), loc = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN", [pick, setPick] = useState<string | null>(null);
  const bars = useMemo(() => {
    const first = rep.days[0], last = rep.days[rep.days.length - 1]; if (!first) return [];
    const start = rep.from > 0 && Number.isFinite(rep.from) ? rep.from : first.at, end = Number.isFinite(rep.to) ? rep.to - DAY : Math.max(last.at, new Date().setHours(0, 0, 0, 0)), months = (end - start) / DAY > 31;
    const m = new Map<string, { key: string; at: number; paise: number; profit: number; label: string }>(), add = (at: number, paise: number, profit: number) => {
      const d = new Date(at), key = months ? `${d.getFullYear()}-${d.getMonth()}` : d.toDateString(), b = m.get(key) ?? { key, at, paise: 0, profit: 0, label: d.toLocaleDateString(loc, months ? { month: "long", year: "numeric" } : { weekday: "short", day: "numeric", month: "short" }) }; b.paise += paise; b.profit += profit; m.set(key, b); };
    for (const d = new Date(start); d.getTime() <= end; d.setDate(d.getDate() + 1)) add(d.getTime(), 0, 0);
    for (const d of rep.days) add(d.at, d.revenuePaise, d.profitPaise);
    return [...m.values()].sort((a, b) => a.at - b.at).slice(-36);
  }, [rep, loc]);
  if (bars.length < 2) return null;
  const top = Math.max(1, ...bars.map((b) => b.paise)), on = bars.find((b) => b.key === pick) ?? bars[bars.length - 1];
  return (
    <section className="card grid gap-3 p-4" aria-label="trend"><div className="flex flex-wrap items-baseline justify-between gap-x-3"><h2 className="text-xl font-semibold">{t({ en: "Day by day", hi: "दिन-ब-दिन", bn: "দিন অনুযায়ী" })}</h2><p className="text-sm text-ink-3" aria-live="polite">{nd(on.label)}: <b className="num text-ink">{money(on.paise)}</b>{rep.costedRevenuePaise > 0 && <>, {t({ en: "profit", hi: "मुनाफ़ा", bn: "লাভ" })} <b className="num text-ink">{money(on.profit)}</b></>}</p></div>
      <div className="flex h-36 items-end gap-[2px]">{bars.map((b) => <button key={b.key} type="button" onClick={() => setPick(b.key)} aria-label={nd(`${b.label}: ${money(b.paise)}`)} aria-pressed={on.key === b.key} data-bar className="flex h-full min-w-0 flex-1 items-end">
        <span className={`relative block w-full overflow-hidden rounded-t-[5px] ${on.key === b.key ? "bg-[#e0a92e]" : "bg-[#f0cf7c]"}`} style={{ height: b.paise ? `${Math.max(3, (b.paise * 100) / top)}%` : "2px" }}>{b.paise > 0 && b.profit > 0 && <span className="absolute inset-x-0 bottom-0 block bg-verdigris" style={{ height: `${Math.min(100, (b.profit * 100) / b.paise)}%` }} />}</span></button>)}</div>
      <div className="flex justify-between text-sm text-ink-3"><span>{nd(bars[0].label)}</span><span>{nd(bars[bars.length - 1].label)}</span></div>
      <p className="flex flex-wrap gap-x-4 text-sm"><span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm bg-[#f0cf7c]" />{t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" })}</span>{rep.costedRevenuePaise > 0 && <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded-sm bg-verdigris" />{t({ en: "Profit in it", hi: "उसमें मुनाफ़ा", bn: "তার মধ্যে লাভ" })}</span>}</p>
    </section>
  );
}

/** The owner's rule for helpers giving money back. Off until the owner turns it on. */
export function HelperRefund() {
  const t = useT(), book = useBook(), { money } = useFmt(), [open, setOpen] = useState(false), [on, setOn] = useState(false), [max, setMax] = useState(""), [ask, setAsk] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [op, setOp] = useState(uid), close = useCallback(() => setOpen(false), []);
  if (!book) return null;
  const pol = currentPolicy(book), paise = max ? parseRupees(max) : null, same = on === pol.enabled && (!on || paise === pol.maxPaise);
  const save = async () => { setBusy(true); setErr(null); try { const r = await shopCommands().setRefundPolicy({ opId: op, enabled: on, maxPaise: on ? paise ?? 0 : undefined }); if (r.ok) { setOpen(false); setOp(uid()); } else setErr(problemText(r.problem, t)); } catch (e) { setErr(saveMessage(e, t)); } setBusy(false); };
  return <>
    <button type="button" className="card flex min-h-[72px] items-center gap-3 p-4 text-left" onClick={() => { setOn(pol.enabled); setMax(pol.enabled ? String(pol.maxPaise / 100) : ""); setAsk(false); setErr(null); setOpen(true); }}><HandCoins size={26} className="shrink-0 text-gold-deep" /><span className="min-w-0 flex-1"><b className="block text-lg">{t({ en: "Can helpers give money back?", hi: "क्या हेल्पर पैसे लौटा सकते हैं?", bn: "সহকারী কি টাকা ফেরত দিতে পারে?" })}</b><span className="text-sm text-ink-3">{pol.enabled ? t({ en: `Yes, up to ${money(pol.maxPaise)} on one bill`, hi: `हाँ, एक बिल पर ${money(pol.maxPaise)} तक`, bn: `হ্যাঁ, এক বিলে ${money(pol.maxPaise)} পর্যন্ত` }) : t({ en: "No, only you can", hi: "नहीं, सिर्फ़ आप", bn: "না, শুধু আপনি" })}</span></span><ChevronRight size={22} className="shrink-0" /></button>
    <Sheet open={open} onClose={close} title={t({ en: "Money back by helpers", hi: "हेल्पर से पैसे वापसी", bn: "সহকারীর টাকা ফেরত" })}>
      {ask ? <ReadBack busy={busy} error={err} onNo={() => setAsk(false)} onYes={save} say={on ? t({ en: `Helpers may give back up to ${money(paise ?? 0)} on one bill, without asking you. Is this right?`, hi: `हेल्पर बिना पूछे एक बिल पर ${money(paise ?? 0)} तक लौटा सकेंगे। सही है?`, bn: `সহকারী না জিজ্ঞেস করে এক বিলে ${money(paise ?? 0)} পর্যন্ত ফেরত দিতে পারবে। ঠিক আছে?` }) : t({ en: "Helpers may not give any money back. Only you can. Is this right?", hi: "हेल्पर पैसे नहीं लौटा सकेंगे। सिर्फ़ आप। सही है?", bn: "সহকারী টাকা ফেরত দিতে পারবে না। শুধু আপনি। ঠিক আছে?" })} />
        : <div className="grid gap-3"><div className="grid grid-cols-2 gap-2" role="radiogroup">{[false, true].map((v) => <button key={String(v)} type="button" role="radio" aria-checked={on === v} onClick={() => setOn(v)} className={`min-h-14 rounded-2xl border-2 px-3 font-bold ${on === v ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{v ? t({ en: "Yes, up to a limit", hi: "हाँ, एक हद तक", bn: "হ্যাঁ, সীমা পর্যন্ত" }) : t({ en: "No, only me", hi: "नहीं, सिर्फ़ मैं", bn: "না, শুধু আমি" })}</button>)}</div>
          {on && <Field label={t({ en: "Most a helper may give back on one bill, ₹", hi: "हेल्पर एक बिल पर ज़्यादा से ज़्यादा कितना लौटा सके, ₹", bn: "এক বিলে সহকারী সর্বোচ্চ কত ফেরত দিতে পারবে, ₹" })}><input className={`${inputCls} num`} value={max} inputMode="decimal" onChange={(e) => setMax(asciiDigits(e.target.value))} /></Field>}
          <button type="button" className="btn btn-gold btn-xl" disabled={same || (on && !paise)} onClick={() => setAsk(true)}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button></div>}
    </Sheet></>;
}
