"use client";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { create } from "zustand";
import { useT } from "@/lib/i18n";
import { useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import { insights } from "@/core/ledger/insights";

export type Tone = "counter" | "stock" | "udhaar" | "report";
/** The short text the top bar shows once the big number has scrolled away. */
export const useMini = create<{ mini: string }>(() => ({ mini: "" }));

/** A computer-sized window: side menu and a wide page. */
export function useWide(from = 1024) {
  const [wide, setWide] = useState(false);
  useEffect(() => { const q = matchMedia(`(min-width: ${from}px)`), f = () => setWide(q.matches); f(); q.addEventListener("change", f); return () => q.removeEventListener("change", f); }, [from]);
  return wide;
}
export type Fact = { label: string; value: string };

const clamp = (n: number) => Math.max(0, Math.min(1, n));

/** Coloured band at the top of a main screen. The picture stays pinned while the page slides over it, and turns as you scroll. */
export function Band({ tone, title, big, sub, mini, facts }: { tone: Tone; title: ReactNode; big: string; sub: ReactNode; mini: string; facts?: Fact[] }) {
  const wide = useWide(760); // tablets and computers have room for three more figures
  const obj = useRef<HTMLDivElement>(null), words = useRef<HTMLDivElement>(null), extra = useRef<HTMLDListElement>(null);
  useEffect(() => { useMini.setState({ mini }); return () => useMini.setState({ mini: "" }); }, [mini]);
  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let raf = 0, last = -1;
    const paint = () => {
      raf = 0;
      const o = obj.current, w = words.current; if (!o || !w) return;
      const y = Math.max(0, window.scrollY), calm = still.matches, t = clamp(y / 130), k = calm ? 23 : Math.round(t * 23), pinned = window.innerWidth < 1024;
      if (k !== last) { last = k; o.style.backgroundPosition = `${-(k % 6) * 250}px ${-Math.floor(k / 6) * 250}px`; }
      if (y > 420 && o.style.opacity === "0") return;
      o.style.transform = calm || !pinned ? "" : `scale(${Math.min(1, (256 - Math.min(y, 200)) / 250)})`;
      o.style.opacity = pinned ? String(1 - clamp((y - 135) / 45)) : "1";
      // the label, number and line below draw together beside the picture, and leave only when the page reaches them
      const go = calm || !pinned ? 0 : t, [label, big, line] = Array.from(w.children) as HTMLElement[], px = parseFloat(getComputedStyle(big).fontSize) || 46, fit = Math.min(1, 31 / px);
      const put = (e: HTMLElement, to: number, size: number) => { e.style.transform = go ? `translateY(${(to - e.offsetTop) * go}px) scale(${1 - (1 - size) * go})` : ""; };
      put(label, -4, 0.86); put(big, 14, fit); put(line, 51, 0.88);
      if (extra.current) extra.current.style.opacity = pinned ? String(1 - clamp((y - 20) / 60)) : "1";
      w.style.opacity = pinned ? String(1 - clamp((y - 135) / 45)) : "1";
      const swap = pinned ? clamp((y - 140) / 50) : 0, shop = document.querySelector<HTMLElement>("[data-tz-shop]"), m = document.querySelector<HTMLElement>("[data-tz-mini]");
      if (shop && m) { shop.style.opacity = String(clamp(1 - swap * 2)); m.style.opacity = String(clamp(swap * 2 - 1)); }
    };
    const ask = () => { if (!raf) raf = requestAnimationFrame(paint); };
    paint();
    window.addEventListener("scroll", ask, { passive: true }); window.addEventListener("resize", ask);
    return () => {
      cancelAnimationFrame(raf); window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask);
      const shop = document.querySelector<HTMLElement>("[data-tz-shop]"), m = document.querySelector<HTMLElement>("[data-tz-mini]");
      if (shop) shop.style.opacity = ""; if (m) m.style.opacity = "0";
    };
  }, []);
  return (
    <div className="tz-band" data-tone={tone}>
      <div className="tz-pin">
        <div ref={obj} className="tz-obj" data-tone={tone} aria-hidden="true" />
        <div ref={words} className="tz-words"><h1>{title}</h1><div className="tz-big" data-long={big.length > 12 ? 2 : big.length > 8 ? 1 : 0}>{big}</div><div className="tz-sub">{sub}</div></div>
        {wide && facts && facts.length > 0 && <dl ref={extra} className="tz-facts">{facts.map((f) => <div key={f.label}><dt>{f.label}</dt><dd>{f.value}</dd></div>)}</dl>}
      </div>
    </div>
  );
}

/** Band for Stock, Udhaar and Report: the big number comes straight from the shop's own book. */
export function BookBand({ kind, title }: { kind: "boxes" | "book" | "bars"; title: ReactNode }) {
  const t = useT(), book = useBook(), { money, nd, lang } = useFmt();
  const sums = useMemo(() => {
    if (!book) return null;
    const items = [...book.products.values()];
    const left = (p: (typeof items)[number]) => book.stock.get(p.productId)?.value ?? p.openingBase ?? 0, dues = [...book.due].filter(([, s]) => s.value > 0).sort((a, b) => b[1].value - a[1].value), r = insights(book, Date.now()), best = [...r.daily].sort((a, b) => b.paise - a.paise)[0];
    return {
      out: items.filter((p) => left(p) <= 0).length, owing: dues.length, most: dues[0] ? { name: book.customers.get(dues[0][0])?.name ?? "?", paise: dues[0][1].value } : null,
      advance: [...book.due.values()].reduce((a, s) => a + Math.max(-s.value, 0), 0), today: r.today.paise, bills: r.week.bills, best,
      items: items.length,
      low: items.filter((p) => (book.stock.get(p.productId)?.value ?? p.openingBase ?? 0) <= p.lowStockBase).length,
      owed: [...book.due.values()].reduce((a, s) => a + Math.max(s.value, 0), 0),
      week: r.week.paise,
    };
  }, [book]);
  if (!sums) return null;
  if (kind === "boxes") {
    const n = nd(String(sums.items)), l = nd(String(sums.low));
    const facts = [{ label: t({ en: "Enough left", hi: "काफ़ी बचा है", bn: "যথেষ্ট আছে" }), value: nd(String(sums.items - sums.low)) }, { label: t({ en: "Running low", hi: "कम बचा है", bn: "কমে আসছে" }), value: nd(String(sums.low)) }, { label: t({ en: "Already finished", hi: "ख़त्म हो चुका", bn: "শেষ হয়ে গেছে" }), value: nd(String(sums.out)) }];
    return <Band tone="stock" facts={facts} title={title} big={n} mini={t({ en: `${n} items`, hi: `${n} सामान`, bn: `${n}টি জিনিস` })}
      sub={sums.low ? t({ en: `items, ${l} running low`, hi: `सामान, ${l} कम बचे हैं`, bn: `জিনিস, ${l}টি কম আছে` }) : t({ en: "items in the shop", hi: "सामान दुकान में", bn: "জিনিস দোকানে" })} />;
  }
  if (kind === "book") return <Band tone="udhaar" facts={[{ label: t({ en: "People who owe", hi: "कितने लोगों पर बाकी", bn: "কতজনের বাকি" }), value: nd(String(sums.owing)) }, ...(sums.most ? [{ label: t({ en: `Most: ${sums.most.name}`, hi: `सबसे ज़्यादा: ${sums.most.name}`, bn: `সবচেয়ে বেশি: ${sums.most.name}` }), value: money(sums.most.paise) }] : []), { label: t({ en: "Advance with you", hi: "आपके पास एडवांस", bn: "আপনার কাছে অগ্রিম" }), value: money(sums.advance) }]} title={title} big={money(sums.owed)} mini={t({ en: `${money(sums.owed)} to collect`, hi: `${money(sums.owed)} लेना है`, bn: `${money(sums.owed)} পাওনা` })} sub={t({ en: "customers owe you", hi: "ग्राहकों से लेना है", bn: "গ্রাহকের কাছে পাবেন" })} />;
  return <Band tone="report" facts={[{ label: t({ en: "Today", hi: "आज", bn: "আজ" }), value: money(sums.today) }, ...(sums.best.paise > 0 ? [{ label: t({ en: "Best day", hi: "सबसे अच्छा दिन", bn: "সেরা দিন" }) + ` (${new Date(sums.best.dayStart).toLocaleDateString(lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN", { weekday: "short" })})`, value: money(sums.best.paise) }] : []), { label: t({ en: "Sales in 7 days", hi: "7 दिन में बिक्री", bn: "৭ দিনে বিক্রি" }), value: nd(String(sums.bills)) }]} title={title} big={money(sums.week)} mini={t({ en: `${money(sums.week)} in 7 days`, hi: `7 दिन में ${money(sums.week)}`, bn: `৭ দিনে ${money(sums.week)}` })} sub={t({ en: "sold in the last 7 days", hi: "पिछले 7 दिन की बिक्री", bn: "গত ৭ দিনের বিক্রি" })} />;
}
