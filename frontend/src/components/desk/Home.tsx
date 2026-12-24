"use client";
// First screen on a computer. Every figure is counted from the shop's own entries.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Instrument_Serif } from "next/font/google";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ArrowDownRight, ArrowRight, ArrowUpRight, Banknote, Boxes, CalendarDays, FileSpreadsheet, History, IndianRupee, ScanBarcode, Users, type LucideIcon } from "lucide-react";
import WhatChanged from "@/components/retail/WhatChanged";
import { useTxn } from "@/components/retail/Txn";
import { useT, type LT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { useShop } from "@/core/ledger/client";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import { insights } from "@/core/ledger/insights";
import { moneyMoves } from "@/core/shop/payments";
import { ACTIONS } from "./Desk";
import Roll from "./Roll";

const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", style: "italic", variable: "--dk-serif", display: "swap" });
type Day = { at: number; paise: number; cash: number; bills: number; got: number; owe: number };
const mid = (n: number, back = 0) => { const d = new Date(n); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };
const at = (o: Record<string, string | number>) => o as CSSProperties;
const RING = ["#0f4f40", "#2f9c80", "#f0b32c", "#8fcdb8", "#c9d3c4"];

/** A smooth line that never dips below its lowest neighbour. */
const curve = (p: [number, number][]) => p.map(([x, y], i) => { if (!i) return `M${x} ${y}`; const [a, b] = p[i - 1], h = (x - a) / 2; return `C${a + h} ${b} ${x - h} ${y} ${x} ${y}`; }).join("");
function Spark({ v }: { v: number[] }) {
  const lo = Math.min(...v), hi = Math.max(...v, lo + 1), p = v.map((n, i): [number, number] => [3 + (i * 88) / Math.max(1, v.length - 1), 33 - ((n - lo) / (hi - lo)) * 26]), l = curve(p), [x, y] = p[p.length - 1];
  return <svg className="dk-spark" viewBox="0 0 98 38" width="88" height="34" aria-hidden="true"><path d={`${l}L${x} 38L3 38Z`} className="dk-under" /><path d={l} pathLength={1} className="dk-line" /><circle cx={x} cy={y} r="3.6" /></svg>;
}

const roundUp = (n: number) => { if (n <= 0) return 100_00; const p = 10 ** Math.floor(Math.log10(n)); return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((v) => v >= n) ?? 10 * p; };
/** Bars: cash is the solid part, udhaar the striped part on top. */
function Bars({ days }: { days: Day[] }) {
  const box = useRef<HTMLDivElement>(null), [sel, setSel] = useState<number | null>(null), t = useT(), { money, nd, lang } = useFmt(), loc = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN";
  const top = roundUp(Math.max(0, ...days.map((d) => d.paise))), last = days.length - 1, i = sel ?? last, on = days[i], every = Math.ceil(days.length / 8);
  const short = (v: number) => { const r = v / 100; return "₹" + nd(r >= 100000 ? `${+(r / 100000).toFixed(1)}L` : r >= 1000 ? `${+(r / 1000).toFixed(1)}k` : String(Math.round(r))); };
  const date = (n: number, o: Intl.DateTimeFormatOptions) => nd(new Date(n).toLocaleDateString(loc, { ...o, numberingSystem: "latn" }));
  const name = i === last ? t({ en: "Today", hi: "आज", bn: "আজ" }) : date(on.at, { weekday: "short", day: "numeric", month: "short" }), cash = t({ en: "Paid", hi: "मिले", bn: "পাওয়া" }), owe = t({ en: "Udhaar", hi: "उधार", bn: "বাকি" }), bills = t({ en: `${on.bills} ${on.bills === 1 ? "sale" : "sales"}`, hi: `${nd(String(on.bills))} बिक्री`, bn: `${nd(String(on.bills))}টি বিক্রি` });
  const near = (x: number) => { const r = box.current!.getBoundingClientRect(); setSel(Math.max(0, Math.min(last, Math.floor(((x - r.left) / r.width) * days.length)))); };
  return (
    <div className="dk-chart" tabIndex={0} role="slider" aria-label={t({ en: "Sales by day", hi: "दिन के हिसाब से बिक्री", bn: "দিন অনুযায়ী বিক্রি" })} aria-valuemin={0} aria-valuemax={last} aria-valuenow={i} aria-valuetext={`${name}: ${money(on.paise)}, ${bills}, ${cash} ${money(on.cash)}, ${owe} ${money(on.paise - on.cash)}`}
      onBlur={() => setSel(null)} onKeyDown={(e) => { const n = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: last }[e.key]; if (n !== undefined) { e.preventDefault(); setSel(Math.max(0, Math.min(last, n))); } }}>
      {[1, 0.75, 0.5, 0.25, 0].map((f) => <span key={f} className="dk-guide" style={{ bottom: `calc(26px + (100% - 40px) * ${f})` }}>{short(top * f)}</span>)}
      <div ref={box} className="dk-bars" data-many={days.length > 7 || undefined} onPointerMove={(e) => near(e.clientX)} onPointerDown={(e) => near(e.clientX)} onPointerLeave={() => setSel(null)}>
        {days.map((d, n) => <div key={d.at} data-on={n === i || undefined} style={at({ "--k": n / days.length })}>
          <b>{d.paise > d.cash && <i className="dk-owe" style={{ height: `${((d.paise - d.cash) / top) * 100}%` }} />}{d.cash > 0 && <i className="dk-cash" style={{ height: `${(d.cash / top) * 100}%` }} />}{d.paise === 0 && <i className="dk-nil" />}</b>
          <small>{(last - n) % every === 0 ? (days.length <= 7 ? date(d.at, { weekday: "short" }) : date(d.at, { day: "numeric", month: "short" })) : ""}</small></div>)}
        {sel !== null && <p style={{ left: `clamp(84px, ${((i + 0.5) / days.length) * 100}%, 100% - 84px)`, bottom: `calc(34px + (100% - 40px) * ${on.paise / top})` }}><strong>{money(on.paise)}</strong><span>{name}, {bills}</span><span>{cash} {money(on.cash)}</span><span>{owe} {money(on.paise - on.cash)}</span></p>}
      </div>
    </div>
  );
}

function Stat({ href, icon: I, name, value, note, side, pic, main }: { href: string; icon: LucideIcon; name: string; value: string; note: string; side?: ReactNode; pic?: ReactNode; main?: boolean }) {
  return <Link href={href} className="dk-card dk-tilt dk-stat" data-main={main || undefined}><span className="dk-stat-top"><i className="dk-dot"><I size={18} strokeWidth={2.1} /></i>{side}</span><Roll v={value} className="dk-num" /><strong>{name}</strong><span className="dk-stat-end"><small>{note}</small>{pic}</span></Link>;
}

export default function DeskHome() {
  const t = useT(), book = useBook(), router = useRouter(), lang = useStore((s) => s.lang), name = useShop((s) => s.creds?.memberName ?? ""), { money, nd, qty } = useFmt(), open = useTxn((s) => s.open), [span, setSpan] = useState(7), [pick, setPick] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now()); useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  const day0 = mid(now), loc = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN";
  const d = useMemo(() => {
    if (!book) return null;
    const days: Day[] = Array.from({ length: 60 }, (_, i) => ({ at: mid(day0, 59 - i), paise: 0, cash: 0, bills: 0, got: 0, owe: 0 })), by = new Map(days.map((x) => [x.at, x])), m0 = new Date(day0); m0.setDate(1);
    const month = { paise: 0, cash: 0 };
    for (const e of book.events) {
      if (book.status.get(e.id) !== "applied") continue;
      const s = by.get(mid(e.at)), x = e.data;
      if (x.k === "PAYMENT") { if (s) s.owe -= x.amountPaise; }
      else if (x.k === "CREDIT_GIVEN") { if (s) s.owe += x.amountPaise; }
      else if (x.k === "SALE") {
        if (s) { s.paise += x.totalPaise; s.cash += x.paidPaise; s.owe += x.totalPaise - x.paidPaise; s.bills++; }
        if (e.at >= m0.getTime()) { month.paise += x.totalPaise; month.cash += x.paidPaise; }
      }
    }
    for (const m of moneyMoves(book)) if (!m.notReceived) { const s = by.get(mid(m.at)); if (s) s.got += m.paise; } // money that came in, less what was given back that day
    const owe = [...book.due].filter(([id, s]) => s.value > 0 && book.customers.has(id)).map(([id, s]) => ({ id, name: book.customers.get(id)!.name, paise: s.value })).sort((a, b) => b.paise - a.paise);
    const goods = [...book.products.values()].map((p) => ({ p, left: book.stock.get(p.productId)?.value ?? p.openingBase ?? 0 }));
    return { days, month, owe, goods, i: insights(book, Date.now()) };
  }, [book, day0]);
  if (!book || !d) return null;
  const sum = (x: Day[], k: "paise" | "bills" | "cash") => x.reduce((a, y) => a + y[k], 0), n = (x: number) => nd(String(x)), seen = d.days.slice(-span), week = d.days.slice(-7), sold = sum(week, "paise"), prev = sum(d.days.slice(-14, -7), "paise"), bills = sum(week, "bills");
  const change = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null), pct = change(sold, prev), today = d.days[59], yday = d.days[58], h = new Date(now).getHours();
  const hi = h < 12 ? t({ en: "Good morning", hi: "सुप्रभात", bn: "সুপ্রভাত" }) : h < 17 ? t({ en: "Good afternoon", hi: "नमस्ते", bn: "শুভ অপরাহ্ন" }) : t({ en: "Good evening", hi: "शुभ संध्या", bn: "শুভ সন্ধ্যা" });
  const owed = d.owe.reduce((a, o) => a + o.paise, 0), out = d.goods.filter((g) => g.left <= 0), low = d.goods.filter((g) => g.left > 0 && g.left <= g.p.lowStockBase), order = [...out, ...low], wait = book.conflicts.filter((c) => c.open).length;
  let run = owed; const owedDays = d.days.slice(-14).reverse().map((x) => { const v = run; run -= x.owe; return Math.max(0, v); }).reverse(), oweWas = owedDays[6], share = d.month.paise ? d.month.cash / d.month.paise : 0;
  const best = d.i.top.filter((x) => book.products.has(x.productId) && x.paise > 0), all30 = sum(d.days.slice(-30), "paise"), four = best.slice(0, 4), rest = Math.max(0, all30 - four.reduce((a, b) => a + b.paise, 0)), parts = [...four.map((b) => ({ id: b.productId, name: productName(book.products.get(b.productId), lang), paise: b.paise })), ...(rest > 0 ? [{ id: "rest", name: t({ en: "Everything else", hi: "बाकी सब", bn: "বাকি সব" }), paise: rest }] : [])], whole = parts.reduce((a, p) => a + p.paise, 0);
  const Trend = ({ v, badUp }: { v: number | null; badUp?: boolean }) => !v ? null : <b className="dk-trend" data-bad={(badUp ? v > 0 : v < 0) || undefined}>{v < 0 ? <ArrowDownRight size={15} strokeWidth={2.4} /> : <ArrowUpRight size={15} strokeWidth={2.4} />}{n(Math.abs(v))}%</b>;
  // one word in the headline is set in slanted serif letters
  const head: LT = !sold ? { en: "Your whole shop in one *book*", hi: "पूरी दुकान एक *बही* में", bn: "পুরো দোকান এক *খাতায়*" } : pct === null ? { en: "A *good* start for your shop", hi: "दुकान की *अच्छी* शुरुआत", bn: "দোকানের *ভালো* শুরু" } : pct >= 10 ? { en: "Your shop is on a *roll* this week", hi: "इस हफ़्ते दुकान *बढ़िया* चली", bn: "এ সপ্তাহে দোকান *দারুণ* চলছে" } : pct > -10 ? { en: "A *steady* week at the shop", hi: "दुकान का हफ़्ता *बराबर* रहा", bn: "দোকানের *একই রকম* সপ্তাহ" } : { en: "A *slower* week than the last", hi: "पिछले हफ़्ते से *धीमा* हफ़्ता", bn: "আগের চেয়ে *ধীর* সপ্তাহ" };
  const words = t(head).split("*"), w7 = t({ en: "in the last 7 days", hi: "पिछले 7 दिन में", bn: "শেষ ৭ দিনে" });
  const line = !sold ? t({ en: "Write your first sale and the figures start here.", hi: "पहली बिक्री लिखो, हिसाब यहीं दिखेगा।", bn: "প্রথম বিক্রি লেখো, হিসাব এখানেই দেখাবে।" }) : pct === null ? t({ en: `${money(sold)} sold ${w7}.`, hi: `${w7} ${money(sold)} की बिक्री।`, bn: `${w7} ${money(sold)} বিক্রি।` })
    : pct >= 0 ? t({ en: `${money(sold)} sold ${w7}, ${pct}% more than the 7 days before.`, hi: `${w7} ${money(sold)} की बिक्री, उससे पहले से ${n(pct)}% ज़्यादा।`, bn: `${w7} ${money(sold)} বিক্রি, তার আগের চেয়ে ${n(pct)}% বেশি।` }) : t({ en: `${money(sold)} sold ${w7}, ${-pct}% less than the 7 days before.`, hi: `${w7} ${money(sold)} की बिक्री, उससे पहले से ${n(-pct)}% कम।`, bn: `${w7} ${money(sold)} বিক্রি, তার আগের চেয়ে ${n(-pct)}% কম।` });
  const todo = [order.length > 0 && t({ en: `${order.length} ${order.length === 1 ? "item" : "items"} to order`, hi: `${n(order.length)} सामान मँगाना है`, bn: `${n(order.length)}টি জিনিস আনতে হবে` }), wait > 0 && t({ en: `${wait} waiting for a decision`, hi: `${n(wait)} पर फ़ैसला बाकी`, bn: `${n(wait)}টিতে সিদ্ধান্ত বাকি` })].filter(Boolean).join(", ");
  // the day card
  const day = pick ?? day0, dd = new Date(day), monday = mid(day0, (new Date(day0).getDay() + 6) % 7), strip = Array.from({ length: 7 }, (_, i) => mid(monday, -i)), KIND: Record<string, string> = { SALE: "sale", PAYMENT: "payment", CREDIT_GIVEN: "credit", STOCK_IN: "stockin" };
  const rows = book.events.filter((e) => KIND[e.data.k] && mid(e.at) === day && !book.reversedBy.has(e.id)).reverse(), busy = new Set(book.events.filter((e) => e.at >= monday && KIND[e.data.k]).map((e) => mid(e.at))), fmt = (x: number, o: Intl.DateTimeFormatOptions) => nd(new Date(x).toLocaleDateString(loc, { ...o, numberingSystem: "latn" }));
  const item = (id: string) => productName(book.products.get(id), lang), who = (id?: string) => book.customers.get(id ?? "")?.name ?? "";
  const short = (x: (typeof book.events)[number]["data"]) => x.k === "SALE" ? `${item(x.lines[0]?.productId ?? "")}${x.lines.length > 1 ? t({ en: ` and ${x.lines.length - 1} more`, hi: ` और ${n(x.lines.length - 1)}`, bn: ` ও আরও ${n(x.lines.length - 1)}` }) : ""}` : x.k === "PAYMENT" ? t({ en: `${who(x.customerId)} paid`, hi: `${who(x.customerId)} ने दिए`, bn: `${who(x.customerId)} দিল` }) : x.k === "CREDIT_GIVEN" ? t({ en: `Udhaar to ${who(x.customerId)}`, hi: `${who(x.customerId)} को उधार`, bn: `${who(x.customerId)}-কে বাকি` }) : x.k === "STOCK_IN" ? t({ en: `${item(x.productId)} came in`, hi: `${item(x.productId)} आया`, bn: `${item(x.productId)} এলো` }) : "";
  const tiles: { key: string; icon: LucideIcon; name: string; note: string; go: () => void; tara?: string }[] = [
    ...ACTIONS.slice(1).map((a) => ({ key: a.kind as string, tara: a.kind as string, icon: a.icon, name: t(a.label), go: () => open(a.kind), note: a.kind === "stockin" ? (order.length ? t({ en: `${order.length} running low or finished`, hi: `${n(order.length)} कम या ख़त्म`, bn: `${n(order.length)}টি কম বা শেষ` }) : t({ en: "Add what arrived", hi: "जो आया वो जोड़ो", bn: "যা এলো যোগ করো" })) : a.kind === "credit" ? t({ en: "Write it in their name", hi: "उनके नाम पर लिखो", bn: "তার নামে লেখো" }) : owed ? t({ en: `${money(owed)} to collect`, hi: `${money(owed)} लेना है`, bn: `${money(owed)} পাওনা` }) : t({ en: "Nobody owes you", hi: "किसी पर बाकी नहीं", bn: "কারও বাকি নেই" }) })),
    { key: "scan", icon: ScanBarcode, name: t({ en: "Scan a barcode", hi: "बारकोड स्कैन करो", bn: "বারকোড স্ক্যান করো" }), note: t({ en: "Sell with the camera", hi: "कैमरे से बेचो", bn: "ক্যামেরায় বেচো" }), go: () => router.push("/scan") },
    { key: "stock", icon: Boxes, name: t({ en: "Open the stock", hi: "माल खोलो", bn: "মাল খোলো" }), note: t({ en: `${d.goods.length} items in the shop`, hi: `दुकान में ${n(d.goods.length)} सामान`, bn: `দোকানে ${n(d.goods.length)}টি জিনিস` }), go: () => router.push("/stock") },
    { key: "import", icon: FileSpreadsheet, name: t({ en: "Bring in Excel / CSV", hi: "Excel / CSV से लाओ", bn: "Excel / CSV থেকে আনো" }), note: t({ en: "Use your old list", hi: "पुरानी सूची लाओ", bn: "পুরোনো তালিকা আনো" }), go: () => router.push("/import") },
  ];
  const more = (href: string, label: string) => <Link href={href} className="dk-dot dk-go" aria-label={label} title={label}><ArrowUpRight size={18} strokeWidth={2.1} /></Link>;
  const sale = ACTIONS[0]; let turn = -90;
  return (
    <div className={`dk-home ${serif.variable}`}>
      <header className="dk-hello"><div><h1 aria-label={`${hi}, ${name.split(" ")[0]}`}>{`${hi}, ${name.split(" ")[0]}`.split(" ").map((w, i) => <span key={i} aria-hidden="true" style={at({ "--k": i })}>{w} </span>)}</h1>
        <p>{fmt(now, { weekday: "long", day: "numeric", month: "long" })}{todo && <>. <Link href={order.length ? "/stock" : "/review"}>{todo}</Link></>}</p></div>
        <div className="dk-acts"><Link href="/history" className="btn btn-ghost"><History size={18} strokeWidth={2.1} />{t({ en: "All entries", hi: "सब एंट्री", bn: "সব এন্ট্রি" })}</Link><button type="button" data-tara={sale.kind} onClick={() => open(sale.kind)} className="btn btn-gold"><sale.icon size={19} strokeWidth={2.1} />{t(sale.label)}</button></div></header>
      <WhatChanged />
      <div className="dk-row dk-two">
        <section className="dk-card dk-tilt dk-hero" aria-label={t({ en: "This week", hi: "यह हफ़्ता", bn: "এই সপ্তাহ" })}>
          <div><h2>{words[0]}<em data-plain={lang !== "en" || undefined}>{words[1]}</em>{words[2]}</h2><p>{line}</p>
            <dl><div><dd><Roll v={n(bills)} /></dd><dt>{t({ en: "sales this week", hi: "हफ़्ते की बिक्री", bn: "সপ্তাহের বিক্রি" })}</dt></div><div><dd><Roll v={money(bills ? Math.round(sold / bills / 100) * 100 : 0)} /></dd><dt>{t({ en: "average sale", hi: "औसत बिक्री", bn: "গড় বিক্রি" })}</dt></div><div><dd><Roll v={n(today.bills)} /></dd><dt>{t({ en: "sales today", hi: "आज की बिक्री", bn: "আজকের বিক্রি" })}</dt></div></dl>
            <div className="dk-hero-acts"><Link href="/insights" className="dk-pill">{t({ en: "See the report", hi: "रिपोर्ट देखो", bn: "রিপোর্ট দেখো" })}<ArrowUpRight size={18} strokeWidth={2.2} /></Link><button type="button" className="dk-pill" data-line onClick={() => open("payment")}><Banknote size={18} strokeWidth={2} />{t({ en: "Payment received", hi: "पैसे मिले", bn: "টাকা পেলাম" })}</button></div></div>
          <div className="dk-ring" role="img" aria-label={t({ en: `${Math.round(share * 100)}% of this month's sales were paid on the spot`, hi: `इस महीने ${n(Math.round(share * 100))}% बिक्री के पैसे तुरंत मिले`, bn: `এ মাসে ${n(Math.round(share * 100))}% বিক্রি নগদে` })}>
            <svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="84" />{share > 0 && <circle cx="100" cy="100" r="84" pathLength={100} className="dk-arc" style={at({ "--v": share * 100 })} />}</svg>
            {d.owe.length > 0 && <div className="dk-orbit" aria-hidden="true">{d.owe.slice(0, 6).map((o, i, a) => <button key={o.id} type="button" tabIndex={-1} title={t({ en: `${o.name} owes ${money(o.paise)}`, hi: `${o.name} पर ${money(o.paise)} बाकी`, bn: `${o.name}-এর ${money(o.paise)} বাকি` })} style={at({ "--a": `${(360 / a.length) * i}deg` })} onClick={() => open("payment", { customerId: o.id })}><span>{o.name.charAt(0)}</span></button>)}</div>}
            <p><Roll v={`${n(Math.round(share * 100))}%`} /><small>{t({ en: "paid on the spot this month", hi: "इस महीने तुरंत मिला", bn: "এ মাসে হাতে হাতে" })}</small></p></div>
        </section>
        <section className="dk-card dk-day" aria-label={t({ en: "Entries by day", hi: "दिन की एंट्री", bn: "দিনের এন্ট্রি" })}>
          <div className="dk-date"><Roll v={nd(String(dd.getDate()).padStart(2, "0"))} /><span><strong>{fmt(day, { weekday: "long" })}</strong><small>{fmt(day, { month: "long", year: "numeric" })}</small></span><Link href="/history" className="dk-dot dk-go" aria-label={t({ en: "All entries", hi: "सब एंट्री", bn: "সব এন্ট্রি" })}><CalendarDays size={18} strokeWidth={2.1} /></Link></div>
          <div className="dk-strip" role="group" style={at({ "--at": strip.indexOf(day) })}><i aria-hidden="true" />{strip.map((x) => <button key={x} type="button" aria-pressed={x === day} aria-label={fmt(x, { weekday: "long", day: "numeric", month: "long" })} disabled={x > day0} data-dot={busy.has(x) || undefined} onClick={() => setPick(x === day0 ? null : x)}><small>{fmt(x, { weekday: "narrow" })}</small>{n(new Date(x).getDate())}</button>)}</div>
          {rows.length === 0 && <p className="dk-none">{t({ en: "Nothing was written on this day.", hi: "इस दिन कुछ नहीं लिखा गया।", bn: "এই দিনে কিছু লেখা হয়নি।" })}</p>}
          <ul key={day}>{rows.slice(0, 3).map((e) => { const x = e.data, p = x.k === "SALE" ? x.totalPaise : x.k === "PAYMENT" || x.k === "CREDIT_GIVEN" ? x.amountPaise : null; return <li key={e.id} data-k={KIND[x.k]}><time>{nd(new Date(e.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }))}</time><u /><span>{short(x)}</span>{p !== null && <b>{money(p)}</b>}</li>; })}</ul>
          {rows.length > 3 && <Link href="/history" className="dk-rest">{t({ en: `${rows.length - 3} more`, hi: `${n(rows.length - 3)} और`, bn: `আরও ${n(rows.length - 3)}টি` })}<ArrowRight size={15} strokeWidth={2.3} /></Link>}
        </section>
      </div>
      <div className="dk-row dk-four">
        <Stat href="/customers" icon={Users} name={t({ en: "Customers owe you", hi: "ग्राहकों से लेना है", bn: "গ্রাহকের কাছে পাওনা" })} value={money(owed)} note={t({ en: `${money(oweWas)} a week ago`, hi: `हफ़्ते पहले ${money(oweWas)}`, bn: `এক সপ্তাহ আগে ${money(oweWas)}` })} side={<Trend v={change(owed, oweWas)} badUp />} pic={<Spark v={owedDays} />} />
        <Stat href="/stock" icon={Boxes} name={t({ en: "Items in the shop", hi: "दुकान में सामान", bn: "দোকানে জিনিস" })} value={n(d.goods.length)} note={t({ en: `${low.length} running low, ${out.length} finished`, hi: `${n(low.length)} कम, ${n(out.length)} ख़त्म`, bn: `${n(low.length)}টি কম, ${n(out.length)}টি শেষ` })} />
        <Stat main href="/insights" icon={IndianRupee} name={t({ en: "Sold in 7 days", hi: "7 दिन की बिक्री", bn: "৭ দিনের বিক্রি" })} value={money(sold)} note={t({ en: `${money(prev)} the 7 days before`, hi: `उससे पहले ${money(prev)}`, bn: `তার আগে ${money(prev)}` })} side={<Trend v={pct} />} pic={<Spark v={week.map((x) => x.paise)} />} />
        <Stat href="/history" icon={Banknote} name={t({ en: "Received today", hi: "आज मिले पैसे", bn: "আজ পাওয়া টাকা" })} value={money(today.got)} note={t({ en: `${money(yday.got)} yesterday`, hi: `कल ${money(yday.got)}`, bn: `গতকাল ${money(yday.got)}` })} side={<Trend v={change(today.got, yday.got)} />} pic={<Spark v={d.days.slice(-14).map((x) => x.got)} />} />
      </div>
      {book.products.size === 0 && <Link href="/stock" className="dk-card dk-tilt dk-start"><Boxes size={26} strokeWidth={1.8} /><span>{t({ en: "Start by adding your items in Stock, then sell.", hi: "पहले “माल” में अपना सामान जोड़ो, फिर बेचो।", bn: "আগে “মাল”-এ জিনিস যোগ করো, তারপর বিক্রি করো।" })}</span><ArrowRight size={20} /></Link>}
      <div className="dk-row dk-tiles">{tiles.map((x) => <button key={x.key} type="button" data-tara={x.tara} className="dk-card dk-tilt dk-tile" onClick={x.go}><i className="dk-dot"><x.icon size={18} strokeWidth={2.1} /></i><span><strong>{x.name}</strong><small>{x.note}</small></span></button>)}</div>
      <div className="dk-row dk-two dk-low">
        <section className="dk-card"><div className="dk-head"><div><h2>{t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" })}</h2><p>{span === 7 ? t({ en: `${money(sum(seen, "paise"))} in the last 7 days`, hi: `पिछले 7 दिन में ${money(sum(seen, "paise"))}`, bn: `শেষ ৭ দিনে ${money(sum(seen, "paise"))}` }) : t({ en: `${money(sum(seen, "paise"))} in the last 30 days`, hi: `पिछले 30 दिन में ${money(sum(seen, "paise"))}`, bn: `শেষ ৩০ দিনে ${money(sum(seen, "paise"))}` })}</p></div>
          <div className="dk-side-acts"><span className="dk-key"><i className="dk-cash" />{t({ en: "Paid", hi: "मिले", bn: "পাওয়া" })}</span><span className="dk-key"><i className="dk-owe" />{t({ en: "Udhaar", hi: "उधार", bn: "বাকি" })}</span>
            <div className="dk-seg" role="group" style={at({ "--at": span === 7 ? 0 : 1 })}><i aria-hidden="true" />{[7, 30].map((s) => <button key={s} type="button" aria-pressed={span === s} onClick={() => setSpan(s)}>{s === 7 ? t({ en: "7 days", hi: "7 दिन", bn: "৭ দিন" }) : t({ en: "30 days", hi: "30 दिन", bn: "৩০ দিন" })}</button>)}</div></div></div>
          <Bars key={span} days={seen} /></section>
        <section className="dk-card dk-best"><div className="dk-head"><div><h2>{t({ en: "What sold most", hi: "सबसे ज़्यादा क्या बिका", bn: "কী বেশি বিক্রি হলো" })}</h2><p>{t({ en: "Last 30 days, by money", hi: "पिछले 30 दिन, पैसे से", bn: "শেষ ৩০ দিন, টাকায়" })}</p></div>{more("/insights", t({ en: "Full report", hi: "पूरी रिपोर्ट", bn: "পুরো রিপোর্ট" }))}</div>
          {!whole ? <p className="dk-none">{t({ en: "Shows after your first sales.", hi: "पहली बिक्री के बाद दिखेगा।", bn: "প্রথম বিক্রির পর দেখাবে।" })}</p> : <div><div className="dk-donut"><svg viewBox="0 0 160 160" aria-hidden="true">{parts.map((p, i) => { const v = (p.paise / whole) * 100, r = turn; turn += v * 3.6; return <circle key={p.id} cx="80" cy="80" r="62" pathLength={100} stroke={RING[p.id === "rest" ? 4 : i]} strokeDasharray={`${Math.max(0.6, v - (parts.length > 1 ? 1.6 : 0))} 100`} transform={`rotate(${r} 80 80)`} />; })}</svg><p><strong>{money(whole)}</strong><small>{t({ en: "sold", hi: "बिक्री", bn: "বিক্রি" })}</small></p></div>
            <ul>{parts.map((p, i) => <li key={p.id}><i style={{ background: RING[p.id === "rest" ? 4 : i] }} /><span>{p.name}</span><b>{money(p.paise)}</b></li>)}</ul></div>}</section>
      </div>
      <div className="dk-row dk-half">
        <section className="dk-card"><div className="dk-head"><div><h2>{t({ en: "Who owes the most", hi: "सबसे ज़्यादा बाकी किस पर", bn: "কার বাকি সবচেয়ে বেশি" })}</h2><p>{d.owe.length ? t({ en: `${money(owed)} from ${d.owe.length} ${d.owe.length === 1 ? "person" : "people"}`, hi: `${n(d.owe.length)} लोगों से ${money(owed)}`, bn: `${n(d.owe.length)} জনের কাছে ${money(owed)}` }) : t({ en: "Nobody owes you anything", hi: "किसी पर कुछ बाकी नहीं", bn: "কারও কিছু বাকি নেই" })}</p></div>{more("/customers", t({ en: "Everyone's udhaar", hi: "सबका उधार", bn: "সবার বাকি" }))}</div>
          <ul className="dk-list">{d.owe.slice(0, 5).map((o) => <li key={o.id}><i>{o.name.charAt(0)}</i><span><strong>{o.name}</strong><em className="dk-bar"><u style={{ width: `${Math.max(4, (o.paise / d.owe[0].paise) * 100)}%` }} /></em></span><b>{money(o.paise)}</b><button type="button" className="dk-mini" onClick={() => open("payment", { customerId: o.id })}>{t({ en: "Got paid", hi: "पैसे मिले", bn: "টাকা পেলাম" })}</button></li>)}</ul></section>
        <section className="dk-card"><div className="dk-head"><div><h2>{t({ en: "Order soon", hi: "जल्दी मँगाओ", bn: "তাড়াতাড়ি আনো" })}</h2><p>{order.length ? t({ en: "Finished first, then running low", hi: "पहले ख़त्म, फिर कम", bn: "আগে শেষ, তারপর কম" }) : t({ en: "Nothing is running low", hi: "कुछ भी कम नहीं है", bn: "কিছুই কমেনি" })}</p></div>{more("/stock", t({ en: "All stock", hi: "सारा माल", bn: "সব মাল" }))}</div>
          <ul className="dk-list">{order.slice(0, 5).map(({ p, left }) => <li key={p.productId}><i><Boxes size={18} strokeWidth={2} /></i><span><strong>{productName(p, lang)}</strong><small data-out={left <= 0 || undefined}>{left <= 0 ? t({ en: "Finished", hi: "ख़त्म", bn: "শেষ" }) : t({ en: `${qty(left, p)} left`, hi: `${qty(left, p)} बचा`, bn: `${qty(left, p)} আছে` })}</small></span><button type="button" className="dk-mini" onClick={() => open("stockin", { productId: p.productId })}>{t({ en: "Stock in", hi: "माल आया", bn: "মাল এলো" })}</button></li>)}</ul></section>
      </div>
    </div>
  );
}
