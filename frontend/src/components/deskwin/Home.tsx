"use client";
// First screen on a computer. Every figure is counted from the shop's own entries.
import Link from "next/link";
import { Instrument_Serif } from "next/font/google";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowRight, Banknote, Boxes, ChevronRight, ClipboardCheck, Crown, ShoppingBag, Users } from "lucide-react";
import WhatChanged from "@/components/retail/WhatChanged";
import { useTxn } from "@/components/retail/Txn";
import { useT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { useShop } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import { insights } from "@/core/ledger/insights";
import { moneyMoves } from "@/core/shop/payments";
import { ACTIONS } from "./Desk";

const serif = Instrument_Serif({ subsets: ["latin"], weight: "400", variable: "--dw-serif", display: "swap" });
type Day = { at: number; paise: number; cash: number; bills: number; got: number };
const mid = (n: number, back = 0) => { const d = new Date(n); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - back); return d.getTime(); };

/** Big figure: serif digits with a smaller rupee sign. */
function Fig({ v }: { v: string }) { const m = /^(-?)₹(.*)$/.exec(v); return <span className="dw-fig">{m ? <>{m[1]}<small>₹</small>{m[2]}</> : v}</span>; }

/** A smooth line through the points that never dips below the lowest neighbour. */
const curve = (p: [number, number][]) => p.map(([x, y], i) => { if (!i) return `M${x} ${y}`; const [a, b] = p[i - 1], h = (x - a) / 2; return `C${a + h} ${b} ${x - h} ${y} ${x} ${y}`; }).join("");
const roundUp = (n: number, whole: boolean) => { if (n <= 0) return whole ? 4 : 100_00; const p = 10 ** Math.floor(Math.log10(n)), x = [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((v) => v >= n) ?? 10 * p; return whole ? Math.max(4, Math.ceil(x / 4) * 4) : x; };

function Chart({ days, bills }: { days: Day[]; bills: boolean }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(0), [at, setAt] = useState<number | null>(null), t = useT(), { money, nd, lang } = useFmt(), loc = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN";
  useLayoutEffect(() => { const e = box.current; if (!e) return; const f = () => setW(e.clientWidth); f(); const o = new ResizeObserver(f); o.observe(e); return () => o.disconnect(); }, []);
  const H = 236, L = 52, R = 10, T = 14, B = 30, val = (d: Day) => (bills ? d.bills : d.paise), top = roundUp(Math.max(0, ...days.map(val)), bills);
  const pt = days.map((d, i): [number, number] => [L + (i * (w - L - R)) / Math.max(1, days.length - 1), T + (1 - val(d) / top) * (H - T - B)]), line = curve(pt), i = at ?? days.length - 1, on = days[i];
  const short = (v: number) => { if (bills) return nd(String(v)); const r = v / 100; return "₹" + nd(r >= 100000 ? `${+(r / 100000).toFixed(1)}L` : r >= 1000 ? `${+(r / 1000).toFixed(1)}k` : String(Math.round(r))); };
  const date = (n: number, o: Intl.DateTimeFormatOptions) => nd(new Date(n).toLocaleDateString(loc, { ...o, numberingSystem: "latn" })), every = Math.ceil(days.length / 8);
  const said = `${i === days.length - 1 ? t({ en: "Today", hi: "आज", bn: "আজ" }) : date(on.at, { weekday: "short", day: "numeric", month: "short" })}: ${bills ? t({ en: `${on.bills} ${on.bills === 1 ? "sale" : "sales"}`, hi: `${nd(String(on.bills))} बिक्री`, bn: `${nd(String(on.bills))}টি বিক্রি` }) : money(on.paise)}`;
  const near = (x: number) => { const r = box.current!.getBoundingClientRect(); setAt(Math.max(0, Math.min(days.length - 1, Math.round(((x - r.left - L) / Math.max(1, w - L - R)) * (days.length - 1))))); };
  return (
    <div ref={box} className="dw-chart" style={{ height: H }} tabIndex={0} role="slider" aria-label={t({ en: "Sales by day", hi: "दिन के हिसाब से बिक्री", bn: "দিন অনুযায়ী বিক্রি" })} aria-valuemin={0} aria-valuemax={days.length - 1} aria-valuenow={i} aria-valuetext={said}
      onPointerMove={(e) => near(e.clientX)} onPointerDown={(e) => near(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={(e) => { const n = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: days.length - 1 }[e.key]; if (n !== undefined) { e.preventDefault(); setAt(Math.max(0, Math.min(days.length - 1, n))); } }}>
      {w > 0 && <svg width={w} height={H} aria-hidden="true">
        <defs><linearGradient id="dw-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffc83d" stopOpacity="0.5" /><stop offset="0.55" stopColor="#2f9c80" stopOpacity="0.22" /><stop offset="1" stopColor="#2f9c80" stopOpacity="0" /></linearGradient><linearGradient id="dw-line" x1="0" x2="1"><stop offset="0" stopColor="#5fd6ae" /><stop offset="1" stopColor="#ffd35a" /></linearGradient></defs>
        {[0, 0.25, 0.5, 0.75, 1].map((f) => { const y = T + (1 - f) * (H - T - B); return <g key={f}><line x1={L} x2={w - R} y1={y} y2={y} /><text x={L - 10} y={y + 4} textAnchor="end">{short(top * f)}</text></g>; })}
        <path d={`${line}L${pt[pt.length - 1][0]} ${H - B}L${pt[0][0]} ${H - B}Z`} fill="url(#dw-fill)" /><path d={line} fill="none" stroke="url(#dw-line)" strokeWidth="2.6" strokeLinecap="round" />
        {days.map((d, n) => (days.length - 1 - n) % every === 0 && <text key={d.at} x={pt[n][0]} y={H - 8} textAnchor={n === days.length - 1 ? "end" : n === 0 ? "start" : "middle"}>{days.length <= 7 ? date(d.at, { weekday: "short" }) : date(d.at, { day: "numeric", month: "short" })}</text>)}
        <line className="dw-cross" x1={pt[i][0]} x2={pt[i][0]} y1={pt[i][1]} y2={H - B} /><circle cx={pt[i][0]} cy={pt[i][1]} r="11" fill="#ffc83d" opacity="0.22" /><circle cx={pt[i][0]} cy={pt[i][1]} r="5.5" fill="#ffd35a" />
      </svg>}
      {at !== null && w > 0 && <p style={{ left: Math.max(70, Math.min(w - 70, pt[i][0])), top: Math.max(0, pt[i][1] - 50) }}>{said}</p>}
    </div>
  );
}

function Gauge({ share }: { share: number }) {
  const [v, setV] = useState(0), { nd } = useFmt(); useEffect(() => { const id = requestAnimationFrame(() => setV(share)); return () => cancelAnimationFrame(id); }, [share]);
  const LEN = Math.PI * 92;
  return (
    <div className="dw-gauge" role="img" aria-label={`${Math.round(share * 100)}%`}><svg viewBox="0 0 280 158">
      <defs><linearGradient id="dw-arc" x1="0" x2="1"><stop offset="0" stopColor="#1f8068" /><stop offset="0.6" stopColor="#5fd6ae" /><stop offset="1" stopColor="#ffd35a" /></linearGradient></defs>
      {Array.from({ length: 13 }, (_, i) => { const a = Math.PI * (1 - i / 12), c = Math.cos(a), s = Math.sin(a), on = i / 12 <= v + 0.001; return <line key={i} x1={140 + c * 110} x2={140 + c * 124} y1={140 - s * 110} y2={140 - s * 124} stroke={on ? "#ffd35a" : "rgb(255 255 255 / 0.2)"} strokeWidth="2.2" strokeLinecap="round" />; })}
      <path d="M48 140A92 92 0 0 1 232 140" className="dw-track" /><path d="M48 140A92 92 0 0 1 232 140" className="dw-arc" style={{ strokeDasharray: LEN, strokeDashoffset: LEN * (1 - v), opacity: v ? 1 : 0 }} />
      <g className="dw-needle" style={{ transform: `rotate(${v * 180}deg)` }}><path d="M140 137.5 66 140l74 2.5z" /></g><circle cx="140" cy="140" r="7.5" fill="#fff" />
    </svg><strong className="dw-fig">{nd(String(Math.round(share * 100)))}%</strong></div>
  );
}

function Spark({ v }: { v: number[] }) { const m = Math.max(1, ...v), p = v.map((n, i): [number, number] => [4 + (i * 252) / Math.max(1, v.length - 1), 32 - (Math.max(0, n) / m) * 26]), l = curve(p); return <svg className="dw-spark" viewBox="0 0 260 36" preserveAspectRatio="none" aria-hidden="true"><path d={`${l}L256 36L4 36Z`} fill="url(#dw-fill)" /><path d={l} fill="none" stroke="#ffd35a" strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>; }
/** A bar split into parts. The parts are also named in the line under it. */
function Split({ parts }: { parts: [number, string][] }) { const all = parts.reduce((a, [n]) => a + n, 0); return <span className="dw-split" aria-hidden="true">{all > 0 && parts.map(([n, c], i) => n > 0 && <i key={i} style={{ flexGrow: n, background: c }} />)}</span>; }

function Stat({ href, icon: I, name, value, children, note }: { href: string; icon: typeof Boxes; name: string; value: ReactNode; children?: ReactNode; note: string }) {
  return <Link href={href} className="dw-card dw-tilt dw-stat"><span className="dw-stat-name"><i><I size={17} strokeWidth={1.9} /></i>{name}</span>{value}{children ?? <span className="dw-split" aria-hidden="true" />}<small>{note}</small></Link>;
}

export default function DeskHome() {
  const t = useT(), book = useBook(), lang = useStore((s) => s.lang), name = useShop((s) => s.creds?.memberName ?? ""), { money, nd, qty } = useFmt(), open = useTxn((s) => s.open), [span, setSpan] = useState(7), [bills, setBills] = useState(false);
  const [now, setNow] = useState(() => Date.now()); useEffect(() => { const id = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(id); }, []);
  const day0 = mid(now);
  const d = useMemo(() => {
    if (!book) return null;
    const days: Day[] = Array.from({ length: 60 }, (_, i) => ({ at: mid(day0, 59 - i), paise: 0, cash: 0, bills: 0, got: 0 })), by = new Map(days.map((x) => [x.at, x])), m0 = new Date(day0); m0.setDate(1);
    const month = { paise: 0, cash: 0, bills: 0 };
    for (const e of book.events) {
      if (book.status.get(e.id) !== "applied" || (e.data.k !== "SALE" && e.data.k !== "PAYMENT")) continue;
      const s = by.get(mid(e.at));
      if (e.data.k === "PAYMENT") { continue; }
      if (s) { s.paise += e.data.totalPaise; s.cash += e.data.paidPaise; s.bills++; }
      if (e.at >= m0.getTime()) { month.paise += e.data.totalPaise; month.cash += e.data.paidPaise; month.bills++; }
    }
    for (const m of moneyMoves(book)) if (!m.notReceived) { const s = by.get(mid(m.at)); if (s) s.got += m.paise; } // money that came in, less what was given back that day
    const owe = [...book.due].filter(([id, s]) => s.value > 0 && book.customers.has(id)).map(([id, s]) => ({ id, name: book.customers.get(id)!.name, paise: s.value })).sort((a, b) => b.paise - a.paise);
    const goods = [...book.products.values()].map((p) => ({ p, left: book.stock.get(p.productId)?.value ?? p.openingBase ?? 0 }));
    return { days, month, owe, goods, i: insights(book, Date.now()) };
  }, [book, day0]);
  if (!book || !d) return null;
  const sum = (x: Day[], k: "paise" | "bills" | "cash") => x.reduce((a, y) => a + y[k], 0), seen = d.days.slice(-span), before = d.days.slice(-span * 2, -span), k = bills ? "bills" : "paise", total = sum(seen, k), prev = sum(before, k), pct = prev > 0 ? Math.round(((total - prev) / prev) * 100) : null;
  const today = d.days[59], yday = d.days[58], h = new Date(now).getHours(), hi = h < 12 ? t({ en: "Good morning", hi: "सुप्रभात", bn: "সুপ্রভাত" }) : h < 17 ? t({ en: "Good afternoon", hi: "नमस्ते", bn: "শুভ অপরাহ্ন" }) : t({ en: "Good evening", hi: "शुभ संध्या", bn: "শুভ সন্ধ্যা" });
  const owed = d.owe.reduce((a, o) => a + o.paise, 0), out = d.goods.filter((g) => g.left <= 0), low = d.goods.filter((g) => g.left > 0 && g.left <= g.p.lowStockBase), wait = book.conflicts.filter((c) => c.open), n = (x: number) => nd(String(x));
  const best = d.i.top.slice(0, 3).filter((x) => book.products.has(x.productId)), rows = [...book.events].reverse().filter((e) => ["SALE", "PAYMENT", "CREDIT_GIVEN", "STOCK_IN", "STOCK_COUNT", "STOCK_ADJUST"].includes(e.data.k)).slice(0, 6);
  const when = (at: number) => nd(new Date(at).toLocaleString("en-IN", at >= day0 ? { hour: "numeric", minute: "2-digit" } : { day: "numeric", month: "numeric", hour: "numeric", minute: "2-digit" }));
  const Seg = ({ on, set, label }: { on: boolean; set: () => void; label: string }) => <button type="button" aria-pressed={on} onClick={set}>{label}</button>;
  const more = (href: string, label: string) => <Link href={href} className="dw-more" aria-label={label} title={label}><ArrowRight size={18} /></Link>;
  return (
    <div className={`dw-home ${serif.variable}`}>
      <header className="dw-hello"><div><p>{nd(new Date(now).toLocaleDateString(lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN", { weekday: "long", day: "numeric", month: "long", numberingSystem: "latn" }))}</p><h1>{hi}, {name.split(" ")[0]}</h1>
        <span>{today.bills ? t({ en: `${today.bills} ${today.bills === 1 ? "sale" : "sales"} today, ${money(today.cash)} paid.`, hi: `आज ${n(today.bills)} बिक्री, ${money(today.cash)} मिले।`, bn: `আজ ${n(today.bills)}টি বিক্রি, ${money(today.cash)} পাওয়া।` }) : t({ en: "No sales yet today.", hi: "आज अभी कोई बिक्री नहीं।", bn: "আজ এখনো বিক্রি নেই।" })}</span></div>
        <div className="dw-acts">{ACTIONS.map((a, i) => <button key={a.kind} type="button" data-tara={a.kind} onClick={() => open(a.kind)} className={`btn ${i ? "btn-ghost" : "btn-gold"}`}><a.icon size={20} strokeWidth={1.9} />{t(a.label)}</button>)}</div></header>
      <WhatChanged />
      <div className="dw-row dw-two">
        <section className="dw-card" aria-label={t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" })}>
          <div className="dw-head"><div><h2>{span === 7 ? t({ en: "Sold in the last 7 days", hi: "पिछले 7 दिन की बिक्री", bn: "শেষ ৭ দিনের বিক্রি" }) : t({ en: "Sold in the last 30 days", hi: "पिछले 30 दिन की बिक्री", bn: "শেষ ৩০ দিনের বিক্রি" })}</h2><Fig v={bills ? n(total) : money(total)} />
            <p>{pct === null ? t({ en: "Nothing to compare with yet", hi: "तुलना के लिए अभी कुछ नहीं", bn: "তুলনার জন্য এখনো কিছু নেই" }) : <b data-down={pct < 0 || undefined}>{pct >= 0 ? t({ en: `${pct}% more than the ${span} days before`, hi: `पहले के ${n(span)} दिन से ${n(pct)}% ज़्यादा`, bn: `আগের ${n(span)} দিনের চেয়ে ${n(pct)}% বেশি` }) : t({ en: `${-pct}% less than the ${span} days before`, hi: `पहले के ${n(span)} दिन से ${n(-pct)}% कम`, bn: `আগের ${n(span)} দিনের চেয়ে ${n(-pct)}% কম` })}</b>}</p></div>
            <div className="dw-segs"><div className="dw-seg" role="group"><Seg on={!bills} set={() => setBills(false)} label={t({ en: "Money", hi: "पैसे", bn: "টাকা" })} /><Seg on={bills} set={() => setBills(true)} label={t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" })} /></div><div className="dw-seg" role="group"><Seg on={span === 7} set={() => setSpan(7)} label={t({ en: "7 days", hi: "7 दिन", bn: "৭ দিন" })} /><Seg on={span === 30} set={() => setSpan(30)} label={t({ en: "30 days", hi: "30 दिन", bn: "৩০ দিন" })} /></div></div></div>
          <Chart days={seen} bills={bills} />
        </section>
        <section className="dw-card dw-month"><h2>{t({ en: "Paid on the spot this month", hi: "इस महीने तुरंत मिला", bn: "এ মাসে হাতে হাতে পাওয়া" })}</h2><p>{d.month.paise ? t({ en: `Out of ${money(d.month.paise)} sold`, hi: `${money(d.month.paise)} की बिक्री में से`, bn: `${money(d.month.paise)} বিক্রির মধ্যে` }) : t({ en: "No sales this month yet", hi: "इस महीने अभी बिक्री नहीं", bn: "এ মাসে এখনো বিক্রি নেই" })}</p>
          <Gauge share={d.month.paise ? d.month.cash / d.month.paise : 0} />
          <dl data-long={money(d.month.paise).length > 6 || undefined}><div><dd>{money(d.month.cash)}</dd><dt>{t({ en: "Cash and UPI", hi: "नकद और UPI", bn: "নগদ ও UPI" })}</dt></div><div><dd>{money(d.month.paise - d.month.cash)}</dd><dt>{t({ en: "On udhaar", hi: "उधार पर", bn: "বাকিতে" })}</dt></div><div><dd>{n(d.month.bills)}</dd><dt>{t({ en: "Sales", hi: "बिक्री", bn: "বিক্রি" })}</dt></div></dl></section>
      </div>
      <div className="dw-row dw-three">
        <Stat href="/insights" icon={ShoppingBag} name={t({ en: "Sold today", hi: "आज की बिक्री", bn: "আজকের বিক্রি" })} value={<Fig v={money(today.paise)} />} note={t({ en: `${money(yday.paise)} yesterday`, hi: `कल ${money(yday.paise)}`, bn: `গতকাল ${money(yday.paise)}` })}><Spark v={d.days.slice(-14).map((x) => x.paise)} /></Stat>
        <Stat href="/customers" icon={Users} name={t({ en: "Customers owe you", hi: "ग्राहकों से लेना है", bn: "গ্রাহকের কাছে পাওনা" })} value={<Fig v={money(owed)} />} note={d.owe[0] ? t({ en: `${d.owe.length} ${d.owe.length === 1 ? "person" : "people"}, ${d.owe[0].name} owes the most`, hi: `${n(d.owe.length)} लोग, सबसे ज़्यादा ${d.owe[0].name}`, bn: `${n(d.owe.length)} জন, সবচেয়ে বেশি ${d.owe[0].name}` }) : t({ en: "Nobody owes you", hi: "किसी पर बाकी नहीं", bn: "কারও বাকি নেই" })}><Split parts={d.owe.slice(0, 5).map((o, i) => [o.paise, ["#ffc83d", "#e2a11d", "#5fd6ae", "#2f9c80", "#86a89b"][i]])} /></Stat>
        <Stat href="/stock" icon={Boxes} name={t({ en: "Items in the shop", hi: "दुकान में सामान", bn: "দোকানে জিনিস" })} value={<Fig v={n(d.goods.length)} />} note={t({ en: `${low.length} running low, ${out.length} finished`, hi: `${n(low.length)} कम, ${n(out.length)} ख़त्म`, bn: `${n(low.length)}টি কম, ${n(out.length)}টি শেষ` })}><Split parts={[[d.goods.length - low.length - out.length, "#2f9c80"], [low.length, "#ffc83d"], [out.length, "#ff8f78"]]} /></Stat>
        <Stat href="/history" icon={Banknote} name={t({ en: "Money received today", hi: "आज मिले पैसे", bn: "আজ পাওয়া টাকা" })} value={<Fig v={money(today.got)} />} note={t({ en: "Paid sales and udhaar paid back", hi: "मिली बिक्री और लौटा उधार", bn: "পাওয়া বিক্রি ও ফেরত বাকি" })}><Spark v={d.days.slice(-14).map((x) => x.got)} /></Stat>
        <Stat href="/insights" icon={Crown} name={t({ en: "Best seller", hi: "सबसे ज़्यादा बिका", bn: "সবচেয়ে বেশি বিক্রি" })} value={<span className="dw-fig dw-word">{best[0] ? productName(book.products.get(best[0].productId), lang) : "–"}</span>} note={best[0] ? t({ en: `${qty(best[0].qtyBase, book.products.get(best[0].productId))} in 30 days`, hi: `30 दिन में ${qty(best[0].qtyBase, book.products.get(best[0].productId))}`, bn: `৩০ দিনে ${qty(best[0].qtyBase, book.products.get(best[0].productId))}` }) : t({ en: "Shows after your first sales", hi: "पहली बिक्री के बाद दिखेगा", bn: "প্রথম বিক্রির পর দেখাবে" })}><Split parts={best.map((b, i) => [b.paise, ["#ffc83d", "#5fd6ae", "#2f9c80"][i]])} /></Stat>
        <Stat href="/review" icon={ClipboardCheck} name={t({ en: "Waiting for a decision", hi: "फ़ैसला बाकी", bn: "সিদ্ধান্ত বাকি" })} value={<Fig v={n(wait.length)} />} note={wait.length ? t({ en: "Open to choose the right one", hi: "सही वाला चुनने के लिए खोलो", bn: "ঠিকটা বাছতে খোলো" }) : t({ en: "Both phones agree", hi: "सब फ़ोन एक जैसे हैं", bn: "সব ফোন একমত" })}><Split parts={[[wait.length || 1, wait.length ? "#ffc83d" : "#2f9c80"]]} /></Stat>
      </div>
      {book.products.size === 0 && <Link href="/stock" className="dw-card dw-tilt dw-start"><Boxes size={26} strokeWidth={1.8} /><span>{t({ en: "Start by adding your items in Stock, then sell.", hi: "पहले “माल” में अपना सामान जोड़ो, फिर बेचो।", bn: "আগে “মাল”-এ জিনিস যোগ করো, তারপর বিক্রি করো।" })}</span><ArrowRight size={20} /></Link>}
      <div className="dw-row dw-two">
        <section className="dw-card"><div className="dw-head"><h2>{t({ en: "Latest entries", hi: "ताज़ा एंट्री", bn: "সাম্প্রতিক এন্ট্রি" })}</h2>{more("/history", t({ en: "All entries", hi: "सब एंट्री", bn: "সব এন্ট্রি" }))}</div>
          {rows.length === 0 && <p className="dw-none">{t({ en: "Your entries will show here.", hi: "आपकी एंट्री यहाँ दिखेंगी।", bn: "তোমার এন্ট্রি এখানে দেখাবে।" })}</p>}
          <ul className="dw-list">{rows.map((e) => { const s = describe(e, book, lang, nd), x = e.data, p = x.k === "SALE" ? x.totalPaise : x.k === "PAYMENT" || x.k === "CREDIT_GIVEN" ? x.amountPaise : null, A = ACTIONS.find((a) => a.kind === ({ SALE: "sale", PAYMENT: "payment", CREDIT_GIVEN: "credit" } as Record<string, string>)[x.k])?.icon ?? Boxes; return <li key={e.id} className={book.reversedBy.has(e.id) ? "line-through opacity-50" : ""}><i><A size={18} strokeWidth={1.9} /></i><span><strong>{s.title}</strong><small>{[when(e.at), s.detail].filter(Boolean).join(", ")}</small></span>{p !== null && <b className="num">{money(p)}</b>}</li>; })}</ul></section>
        <section className="dw-card"><div className="dw-head"><h2>{t({ en: "Who owes the most", hi: "सबसे ज़्यादा बाकी किस पर", bn: "কার বাকি সবচেয়ে বেশি" })}</h2>{more("/customers", t({ en: "Everyone's udhaar", hi: "सबका उधार", bn: "সবার বাকি" }))}</div>
          {d.owe.length === 0 && <p className="dw-none">{t({ en: "Nobody owes you anything.", hi: "किसी पर कुछ बाकी नहीं।", bn: "কারও কিছু বাকি নেই।" })}</p>}
          <ul className="dw-list">{d.owe.slice(0, 5).map((o) => <li key={o.id}><i className="dw-face">{o.name.charAt(0)}</i><span><strong>{o.name}</strong><em className="dw-bar"><u style={{ width: `${Math.max(4, (o.paise / d.owe[0].paise) * 100)}%` }} /></em></span><b className="num">{money(o.paise)}</b><button type="button" className="dw-mini" onClick={() => open("payment", { customerId: o.id })}>{t({ en: "Got paid", hi: "पैसे मिले", bn: "টাকা পেলাম" })}</button></li>)}</ul></section>
      </div>
      <div className="dw-row dw-half">
        <section className="dw-card"><div className="dw-head"><div><h2>{t({ en: "Best sellers", hi: "सबसे ज़्यादा बिकने वाला", bn: "সেরা বিক্রি" })}</h2><p>{t({ en: "Last 30 days, by money", hi: "पिछले 30 दिन, पैसे से", bn: "শেষ ৩০ দিন, টাকায়" })}</p></div>{more("/insights", t({ en: "Full report", hi: "पूरी रिपोर्ट", bn: "পুরো রিপোর্ট" }))}</div>
          {best.length === 0 ? <p className="dw-none">{t({ en: "Shows after your first sales.", hi: "पहली बिक्री के बाद दिखेगा।", bn: "প্রথম বিক্রির পর দেখাবে।" })}</p> : <ol className="dw-podium">{[1, 0, 2].filter((r) => best[r]).map((r) => <li key={r} data-r={r + 1}><strong>{productName(book.products.get(best[r].productId), lang)}</strong><Fig v={money(best[r].paise)} /><i>{n(r + 1)}</i></li>)}</ol>}</section>
        <section className="dw-card"><div className="dw-head"><h2>{t({ en: "Order soon", hi: "जल्दी मँगाओ", bn: "তাড়াতাড়ি আনো" })}</h2>{more("/stock", t({ en: "All stock", hi: "सारा माल", bn: "সব মাল" }))}</div>
          {low.length + out.length === 0 && <p className="dw-none">{t({ en: "Nothing is running low.", hi: "कुछ भी कम नहीं है।", bn: "কিছুই কমেনি।" })}</p>}
          <ul className="dw-list">{[...out, ...low].slice(0, 4).map(({ p, left }) => <li key={p.productId}><i><Boxes size={18} strokeWidth={1.9} /></i><span><strong>{productName(p, lang)}</strong><small>{left <= 0 ? t({ en: "Finished", hi: "ख़त्म", bn: "শেষ" }) : t({ en: `${qty(left, p)} left`, hi: `${qty(left, p)} बचा`, bn: `${qty(left, p)} আছে` })}</small></span><button type="button" className="dw-mini" onClick={() => open("stockin", { productId: p.productId })}>{t({ en: "Stock in", hi: "माल आया", bn: "মাল এলো" })}</button><ChevronRight size={16} className="hidden" /></li>)}</ul></section>
      </div>
    </div>
  );
}
