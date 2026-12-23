"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";

type Day = { at: number; key: string; paise: number; bills: number };
const midnight = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d; };
const keyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
const BAR = 150; // tallest bar, px
/** A round number just above the tallest bar, so the guide lines read easily. */
const roundUp = (n: number) => { if (n <= 0) return 100_00; const p = 10 ** Math.floor(Math.log10(n)); return [1, 1.5, 2, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((x) => x >= n) ?? 10 * p; };

/** Day-by-day sales. Swipe or use the arrows to go back; the calendar jumps to any day. Every figure comes from the shop's own entries. */
export default function SalesChart() {
  const t = useT(), book = useBook(), { money, nd, lang } = useFmt(), loc = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN";
  const strip = useRef<HTMLDivElement>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const days = useMemo<Day[]>(() => {
    if (!book) return [];
    const sum = new Map<string, { paise: number; bills: number }>(); let first = Date.now();
    for (const e of book.events) if (e.data.k === "SALE" && book.status.get(e.id) === "applied") {
      const k = keyOf(new Date(e.at)), s = sum.get(k) ?? { paise: 0, bills: 0 };
      s.paise += e.data.totalPaise; s.bills++; sum.set(k, s); first = Math.min(first, e.at);
    }
    const today = midnight(Date.now()), d = midnight(Math.max(first, today.getTime() - 730 * 86_400_000)), week = midnight(Date.now()); week.setDate(week.getDate() - 6);
    if (d > week) d.setTime(week.getTime());
    const out: Day[] = [];
    for (; d <= today; d.setDate(d.getDate() + 1)) { const k = keyOf(d); out.push({ at: d.getTime(), key: k, ...(sum.get(k) ?? { paise: 0, bills: 0 }) }); }
    return out;
  }, [book]);
  const lastI = days.length - 1;
  const [from, setFrom] = useState(Math.max(0, lastI - 6)), [pick, setPick] = useState(lastI), [cal, setCal] = useState(false), [month, setMonth] = useState(() => { const d = midnight(Date.now()); d.setDate(1); return d.getTime(); });
  const start = Math.min(from, Math.max(0, lastI - 6)), sel = days[Math.min(pick, lastI)];
  const step = () => (strip.current ? strip.current.clientWidth / 7 : 44);
  const slide = (i: number, smooth = true) => strip.current?.scrollTo({ left: Math.max(0, Math.min(lastI - 6, i)) * step(), behavior: smooth && !matchMedia("(prefers-reduced-motion: reduce)").matches ? "smooth" : "auto" });
  useEffect(() => { if (lastI >= 0) { setPick(lastI); setFrom(Math.max(0, lastI - 6)); slide(lastI, false); } }, [lastI]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!sel) return null;
  // the scale fits the seven days you are looking at, and settles once the sliding stops
  const onScroll = () => { clearTimeout(timer.current); timer.current = setTimeout(() => { const s = strip.current; if (s) setFrom(Math.round(s.scrollLeft / step())); }, 90); };
  const top = roundUp(Math.max(...days.slice(start, start + 7).map((d) => d.paise)));
  const date = (at: number, o: Intl.DateTimeFormatOptions) => nd(new Date(at).toLocaleDateString(loc, { ...o, numberingSystem: "latn" }));
  const short = (p: number) => { const r = Math.round(p / 100); return nd(r >= 100000 ? `${+(r / 100000).toFixed(1)}L` : r >= 10000 ? `${+(r / 1000).toFixed(1)}k` : r.toLocaleString("en-IN")); };
  const end = Math.min(lastI, start + 6), at = Math.min(pick, lastI), inView = at >= start && at <= end, seen = days.slice(start, end + 1);
  const span = `${date(days[start].at, { day: "numeric", month: "short" })} – ${date(days[end].at, { day: "numeric", month: "short" })}`;
  // a chosen day that has slid out of sight gives way to the total for the days on screen
  const shown = inView ? { label: at === lastI ? t({ en: "Today", hi: "आज", bn: "আজ" }) : date(sel.at, { weekday: "short", day: "numeric", month: "long" }), bills: sel.bills, paise: sel.paise } : { label: t({ en: "These 7 days", hi: "ये 7 दिन", bn: "এই ৭ দিন" }), bills: seen.reduce((a, d) => a + d.bills, 0), paise: seen.reduce((a, d) => a + d.paise, 0) };
  const m0 = new Date(month), blanks = (m0.getDay() + 6) % 7, count = new Date(m0.getFullYear(), m0.getMonth() + 1, 0).getDate(), index = new Map(days.map((d, i) => [d.key, i]));
  const turn = (n: number) => { const d = new Date(month); d.setMonth(d.getMonth() + n); setMonth(d.getTime()); };
  const jump = (i: number) => { setPick(i); setCal(false); slide(i - 3); };
  const sameMonth = (a: number) => { const d = new Date(a); return d.getFullYear() === m0.getFullYear() && d.getMonth() === m0.getMonth(); };
  const round = "glass grid h-11 w-11 shrink-0 place-items-center !rounded-full disabled:opacity-35";
  return (
    <section className="card tz-chart" aria-label={t({ en: "Sales by day", hi: "दिन के हिसाब से बिक्री", bn: "দিন অনুযায়ী বিক্রি" })}>
      <div className="flex items-center gap-2">
        <div className="mr-auto min-w-0"><h2 className="text-[17px] leading-tight">{span}</h2></div>
        <button type="button" className={round} disabled={start <= 0} onClick={() => slide(start - 7)} aria-label={t({ en: "Earlier days", hi: "पहले के दिन", bn: "আগের দিন" })}><ChevronLeft size={22} /></button>
        <button type="button" className={round} disabled={start >= lastI - 6} onClick={() => slide(start + 7)} aria-label={t({ en: "Later days", hi: "बाद के दिन", bn: "পরের দিন" })}><ChevronRight size={22} /></button>
        <button type="button" className={`${round} ${cal ? "tz-cal-on" : ""}`} aria-expanded={cal} onClick={() => { const d = new Date(sel.at); d.setDate(1); setMonth(d.getTime()); setCal(!cal); }} aria-label={t({ en: "Choose a day", hi: "दिन चुनो", bn: "দিন বাছো" })}><CalendarDays size={21} /></button>
      </div>
      {cal && (
        <div className="tz-cal">
          <div className="flex items-center"><button type="button" className="grid h-11 w-11 place-items-center rounded-full disabled:opacity-30" disabled={month <= days[0].at} onClick={() => turn(-1)} aria-label={t({ en: "Earlier month", hi: "पिछला महीना", bn: "আগের মাস" })}><ChevronLeft size={20} /></button>
            <strong className="flex-1 text-center">{date(month, { month: "long", year: "numeric" })}</strong>
            <button type="button" className="grid h-11 w-11 place-items-center rounded-full disabled:opacity-30" disabled={sameMonth(days[lastI].at)} onClick={() => turn(1)} aria-label={t({ en: "Later month", hi: "अगला महीना", bn: "পরের মাস" })}><ChevronRight size={20} /></button></div>
          <div className="grid grid-cols-7 text-center">
            {Array.from({ length: 7 }, (_, i) => <span key={i} className="pb-1 text-xs text-ink-3">{new Date(2024, 0, 1 + i).toLocaleDateString(loc, { weekday: "narrow" })}</span>)}
            {Array.from({ length: blanks }, (_, i) => <span key={`b${i}`} />)}
            {Array.from({ length: count }, (_, n) => { const d = new Date(m0.getFullYear(), m0.getMonth(), n + 1), i = index.get(keyOf(d)); return (
              <button key={n} type="button" disabled={i === undefined} onClick={() => i !== undefined && jump(i)} className="tz-date" data-on={i === Math.min(pick, lastI) || undefined} data-sold={(i !== undefined && days[i].paise > 0) || undefined} aria-label={date(d.getTime(), { day: "numeric", month: "long" })}>{nd(String(n + 1))}</button>); })}
          </div>
        </div>
      )}
      <div className="tz-plot">
        {[1, 0.5].map((f) => <div key={f} className="tz-guide" style={{ bottom: 46 + BAR * f }}><span>₹{short(top * f)}</span></div>)}
        <div ref={strip} onScroll={onScroll} className="tz-strip scroll-x" tabIndex={0} role="group" aria-label={t({ en: "Days, swipe for earlier ones", hi: "दिन, पहले के लिए सरकाओ", bn: "দিন, আগেরটার জন্য সরাও" })}>
          {days.map((d, i) => (
            <button key={d.key} type="button" onClick={() => setPick(i)} aria-pressed={i === Math.min(pick, lastI)} className="tz-day" aria-label={`${date(d.at, { day: "numeric", month: "long" })}: ${money(d.paise)}`}>
              <span className="tz-val" style={{ transform: `translateY(${-Math.min(1, d.paise / top) * BAR}px)` }}>{d.paise > 0 ? short(d.paise) : ""}</span>
              <span className="tz-well"><span className="tz-bar3d" data-today={i === lastI || undefined} data-none={d.paise === 0 || undefined} style={{ transform: `translateY(${(1 - Math.min(1, d.paise / top)) * BAR}px)` }} /></span>
              <span className="tz-name">{i === lastI ? t({ en: "Today", hi: "आज", bn: "আজ" }) : date(d.at, { weekday: "short" })}<small>{date(d.at, { day: "numeric" })}</small></span>
            </button>
          ))}
        </div>
      </div>
      <div className="tz-read" aria-live="polite"><span>{shown.label}<small>{t({ en: `${shown.bills} ${shown.bills === 1 ? "sale" : "sales"}`, hi: `${nd(String(shown.bills))} बिक्री`, bn: `${nd(String(shown.bills))}টি বিক্রি` })}</small></span><strong className="num">{money(shown.paise)}</strong></div>
    </section>
  );
}
