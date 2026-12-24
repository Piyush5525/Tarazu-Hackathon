"use client";
// Windows computers (and every other computer that is not a Mac): night sky, a glass side menu whose chosen page flows into a light strip, and a top bar with search.
// Shown by Shell.tsx on wide windows only. Phones and tablets keep their own layout.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as PE } from "react";
import { createPortal } from "react-dom";
import { Banknote, Bell, BookUser, ChevronLeft, ChevronRight, CloudCheck, CloudOff, Ellipsis, Package, PackagePlus, Search, ShoppingBag, TriangleAlert, UserRound, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { useSyncWord } from "@/components/sync-words";
import { useTxn, type TxnKind } from "@/components/retail/Txn";
import { LANGS, useT, type LT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { syncSoon, useShop } from "@/core/ledger/client";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import Logo from "@/components/tarazu/Logo";
import { useDepth } from "./depth";
import "./desk.css";

export type DeskItem = { href: string; icon: LucideIcon; label: LT };
type Act = { kind: TxnKind; icon: LucideIcon; label: LT };
export const ACTIONS: Act[] = [
  { kind: "sale", icon: ShoppingBag, label: { en: "Sale", hi: "बेचा", bn: "বিক্রি" } },
  { kind: "stockin", icon: PackagePlus, label: { en: "Stock in", hi: "माल आया", bn: "মাল এলো" } },
  { kind: "credit", icon: BookUser, label: { en: "Gave credit", hi: "उधार दिया", bn: "বাকি দিলাম" } },
  { kind: "payment", icon: Banknote, label: { en: "Payment received", hi: "पैसे मिले", bn: "টাকা পেলাম" } },
];
const SIDE = "tarazu-side";

function Sky() { return <div className="dw-sky" aria-hidden="true"><i className="dw-far"><b /></i><i className="dw-near"><b /></i><span /></div>; }

function Side({ items, path, open, folded, fold }: { items: DeskItem[]; path: string; open: number; folded: boolean; fold: () => void }) {
  const t = useT(), { lang, setLang, autoRead, setAutoRead } = useStore(), begin = useTxn((s) => s.open);
  const creds = useShop((s) => s.creds), sync = useShop((s) => s.sync);
  const nav = useRef<HTMLElement>(null), blob = useRef<HTMLSpanElement>(null), [menu, setMenu] = useState(false), here = items.find((n) => path.startsWith(n.href));
  // the light tab slides to the page you open
  useLayoutEffect(() => {
    const put = () => { const a = nav.current?.querySelector<HTMLElement>("[aria-current]"), b = blob.current; if (!b) return; b.style.opacity = a ? "1" : "0"; if (a) { b.style.transform = `translateY(${a.offsetTop}px)`; b.style.height = `${a.offsetHeight}px`; } };
    put(); const o = new ResizeObserver(put); if (nav.current) o.observe(nav.current); return () => o.disconnect();
  }, [path, folded, items.length, lang]);
  useEffect(() => { if (!menu) return; const k = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest(".dw-me")) setMenu(false); }; document.addEventListener("keydown", k); document.addEventListener("pointerdown", k); return () => { document.removeEventListener("keydown", k); document.removeEventListener("pointerdown", k); }; }, [menu]);
  // folded: buttons near the pointer grow
  const swell = (e: PE) => { if (!folded || matchMedia("(prefers-reduced-motion: reduce)").matches) return; nav.current?.querySelectorAll<HTMLElement>(".dw-item").forEach((a) => { const r = a.getBoundingClientRect(), d = (e.clientY - (r.top + r.bottom) / 2) / 62; a.style.scale = (1 + 0.28 * Math.exp(-d * d)).toFixed(3); }); };
  const calm = () => nav.current?.querySelectorAll<HTMLElement>(".dw-item").forEach((a) => { a.style.scale = ""; });
  const word = useSyncWord(), bad = sync.state === "revoked" || sync.rejected > 0 || word?.kind === "look", wait = sync.pending > 0 || sync.serverReachable === false || (!!word && word.kind !== "ok");
  const time = sync.lastOkAt ? new Date(sync.lastOkAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "";
  const state = word ? word.text : sync.state === "revoked" ? t({ en: "This phone was removed", hi: "यह फ़ोन हटा दिया गया", bn: "এই ফোন সরানো হয়েছে" }) : sync.rejected > 0 ? t({ en: `${sync.rejected} entries need a look`, hi: `${sync.rejected} एंट्री देखनी हैं`, bn: `${sync.rejected}টি এন্ট্রি দেখুন` })
    : sync.pending > 0 ? t({ en: `${sync.pending} waiting to send`, hi: `${sync.pending} भेजना बाकी`, bn: `${sync.pending} পাঠানো বাকি` }) : sync.serverReachable === false ? t({ en: "Saved here, shop not reachable", hi: "यहाँ सेव है, दुकान नहीं मिली", bn: "এখানে সেভ, দোকান পাওয়া যায়নি" }) : t({ en: "All saved", hi: "सब सेव है", bn: "সব সেভ" });
  const name = creds?.memberName ?? "", first = name.trim().charAt(0).toUpperCase() || "T";
  return (
    <aside className="dw-side" data-folded={folded || undefined}>
      <div className="dw-glass">
        <div className="dw-brand">
          <Link href="/counter" aria-label="Tarazu"><Logo size={46} /></Link>
          {!folded && <span><strong>{creds?.shopName ?? "Tarazu"}</strong><small>{t({ en: "Shop book", hi: "दुकान की बही", bn: "দোকানের খাতা" })}</small></span>}
          <button type="button" onClick={fold} className="dw-fold" aria-expanded={!folded} title="Ctrl B" aria-label={folded ? t({ en: "Open the menu", hi: "मेनू खोलो", bn: "মেনু খোলো" }) : t({ en: "Fold the menu", hi: "मेनू समेटो", bn: "মেনু গুটাও" })}>{folded ? <ChevronRight size={17} /> : <ChevronLeft size={17} />}</button>
        </div>
        <nav ref={nav} className="dw-nav" aria-label="Main" onPointerMove={swell} onPointerLeave={calm}>
          <span ref={blob} className="dw-blob" aria-hidden="true" />
          {items.map((n) => { const on = path.startsWith(n.href), label = t(n.label); return (
            <Link key={n.href} href={n.href} className="dw-item" aria-current={on ? "page" : undefined} aria-label={folded ? label : undefined}>
              <n.icon size={20} strokeWidth={1.9} /><span className="dw-label">{label}</span>{n.href === "/review" && open > 0 && <em>{open}</em>}
            </Link>); })}
        </nav>
        <Link href="/devices" onClick={() => syncSoon()} className="dw-sync" data-bad={bad || undefined} data-wait={(!bad && wait) || undefined} aria-label={state}>
          <i>{bad ? <TriangleAlert size={17} /> : wait ? <CloudOff size={17} /> : <CloudCheck size={17} />}</i>{!folded && <span aria-live="polite"><strong>{state}</strong>{time && <small>{time}</small>}</span>}
        </Link>
        <div className="dw-me">
          <button type="button" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-label={t({ en: "Language and reading", hi: "भाषा और पढ़ना", bn: "ভাষা ও পড়া" })}><b>{first}</b>{!folded && <><span><strong>{name}</strong><small>{creds?.role === "owner" ? t({ en: "Owner", hi: "मालिक", bn: "মালিক" }) : t({ en: "Helper", hi: "हेल्पर", bn: "সহকারী" })}</small></span><Ellipsis size={18} /></>}</button>
          {menu && <div className="dw-pop">
            <div role="group" aria-label="Language">{LANGS.map((l) => <button key={l.id} type="button" aria-pressed={lang === l.id} onClick={() => setLang(l.id)}>{l.label}</button>)}</div>
            <button type="button" aria-pressed={autoRead} onClick={() => setAutoRead(!autoRead)}>{autoRead ? <Volume2 size={18} /> : <VolumeX size={18} />}{t({ en: "Read every screen to me", hi: "हर पन्ना पढ़कर सुनाओ", bn: "প্রতিটা পাতা পড়ে শোনাও" })}</button>
          </div>}
        </div>
      </div>
      <div className="dw-rail">
        {ACTIONS.map((a, i) => <button key={a.kind} type="button" onClick={() => begin(a.kind)} data-main={i === 0 || undefined} title={t(a.label)} aria-label={t(a.label)}><a.icon size={19} strokeWidth={1.9} /></button>)}
        <span aria-hidden="true">{here ? t(here.label) : ""}</span>
      </div>
    </aside>
  );
}

type Hit = { key: string; icon: LucideIcon; name: string; note: string; go: () => void };
/** Ctrl K: find a page, an action, an item or a customer. */
function Finder({ items, close }: { items: DeskItem[]; close: () => void }) {
  const t = useT(), book = useBook(), router = useRouter(), begin = useTxn((s) => s.open), { money, qty, lang } = useFmt(), [q, setQ] = useState(""), [at, setAt] = useState(0), box = useRef<HTMLInputElement>(null), list = useRef<HTMLDivElement>(null);
  useEffect(() => { const was = document.activeElement as HTMLElement | null; box.current?.focus(); return () => was?.focus?.(); }, []);
  const hits = useMemo<Hit[]>(() => {
    const s = q.trim().toLowerCase(), ok = (...x: (string | undefined)[]) => !s || x.some((v) => v?.toLowerCase().includes(s));
    const out: Hit[] = [
      ...ACTIONS.filter((a) => ok(t(a.label), a.label.en)).map((a) => ({ key: a.kind, icon: a.icon, name: t(a.label), note: t({ en: "Write an entry", hi: "एंट्री लिखो", bn: "এন্ট্রি লেখো" }), go: () => begin(a.kind) })),
      ...items.filter((n) => ok(t(n.label), n.label.en)).map((n) => ({ key: n.href, icon: n.icon, name: t(n.label), note: t({ en: "Open the page", hi: "पन्ना खोलो", bn: "পাতা খোলো" }), go: () => router.push(n.href) })),
    ];
    if (s && book) {
      const people = [...book.customers.values()].filter((c) => ok(c.name, c.phone, c.note)).slice(0, 6).map((c) => { const due = book.due.get(c.customerId)?.value ?? 0; return { key: c.customerId, icon: UserRound, name: c.name, note: due > 0 ? t({ en: `owes ${money(due)}, take a payment`, hi: `${money(due)} बाकी, पैसे लो`, bn: `${money(due)} বাকি, টাকা নাও` }) : t({ en: "Take a payment", hi: "पैसे लो", bn: "টাকা নাও" }), go: () => begin("payment", { customerId: c.customerId }) }; });
      const goods = [...book.products.values()].filter((p) => ok(p.name, p.nameHi, p.sku, ...p.aliases)).slice(0, 6).map((p) => ({ key: p.productId, icon: Package, name: productName(p, lang), note: t({ en: `${qty(book.stock.get(p.productId)?.value ?? 0, p)} left, sell it`, hi: `${qty(book.stock.get(p.productId)?.value ?? 0, p)} बचा, बेचो`, bn: `${qty(book.stock.get(p.productId)?.value ?? 0, p)} আছে, বেচো` }), go: () => begin("sale", { lines: [{ productId: p.productId, qtyBase: p.baseUnit === "pc" ? 1 : p.rateBase }] }) }));
      return [...people, ...goods, ...out];
    }
    return out;
  }, [q, book, items, t, begin, router, money, qty, lang]);
  const i = Math.min(at, hits.length - 1), run = (h?: Hit) => { if (!h) return; close(); h.go(); };
  useEffect(() => { list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" }); }, [i]);
  return createPortal(
    <div className="dw-find" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label={t({ en: "Search", hi: "खोजो", bn: "খোঁজো" })}>
        <label><Search size={20} /><input ref={box} value={q} autoComplete="off" spellCheck={false} role="combobox" aria-expanded="true" aria-controls="dw-hits" aria-activedescendant={hits[i] ? `dw-h${i}` : undefined} placeholder={t({ en: "Search customers, items and pages", hi: "ग्राहक, सामान और पन्ने खोजो", bn: "গ্রাহক, জিনিস ও পাতা খোঁজো" })} onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } else if (e.key === "Tab") e.preventDefault(); else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length)); } else if (e.key === "Enter") { e.preventDefault(); run(hits[i]); } }} /></label>
        <div ref={list} id="dw-hits" role="listbox">{hits.map((h, n) => <button key={h.key} id={`dw-h${n}`} type="button" role="option" tabIndex={-1} aria-selected={n === i} onPointerMove={() => setAt(n)} onClick={() => run(h)}><h.icon size={19} strokeWidth={1.9} /><strong>{h.name}</strong><small>{h.note}</small></button>)}
          {!hits.length && <p>{t({ en: "Nothing with this name.", hi: "इस नाम का कुछ नहीं मिला।", bn: "এই নামে কিছু নেই।" })}</p>}</div>
      </div>
    </div>, document.body);
}

function Top({ here, open, find }: { here: string; open: number; find: () => void }) {
  const t = useT(), { lang } = useStore(), { nd } = useFmt(), shop = useShop((s) => s.creds?.shopName), [now, setNow] = useState<Date | null>(null);
  useEffect(() => { const f = () => setNow(new Date()); f(); const id = setInterval(f, 15_000); return () => clearInterval(id); }, []);
  const loc = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN";
  return (
    <div className="dw-top">
      <p><span>{shop ?? "Tarazu"}</span><ChevronRight size={14} /><strong>{here}</strong></p>
      <button type="button" className="dw-search" onClick={find}><Search size={18} /><span>{t({ en: "Search customers, items and pages", hi: "ग्राहक, सामान और पन्ने खोजो", bn: "গ্রাহক, জিনিস ও পাতা খোঁজো" })}</span><kbd>Ctrl K</kbd></button>
      {now && <time dateTime={now.toISOString()}>{nd(now.toLocaleDateString(loc, { weekday: "long", day: "numeric", month: "long", numberingSystem: "latn" }))} <strong>{nd(now.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }))}</strong></time>}
      <Link href="/review" className="dw-bell" aria-label={open ? t({ en: `${open} need a decision`, hi: `${open} पर फ़ैसला बाकी`, bn: `${open}টিতে সিদ্ধান্ত বাকি` }) : t({ en: "Nothing waiting", hi: "कुछ बाकी नहीं", bn: "কিছু বাকি নেই" })}><Bell size={19} />{open > 0 && <i />}</Link>
    </div>
  );
}

export default function Desk({ items, path, open }: { items: DeskItem[]; path: string; open: number }) {
  const t = useT(), [folded, setFolded] = useState(() => { try { return localStorage.getItem(SIDE) === "folded"; } catch { return false; } }), [finding, setFinding] = useState(false), busy = useTxn((s) => !!s.cur);
  const fold = useCallback(() => setFolded((f) => { try { localStorage.setItem(SIDE, f ? "" : "folded"); } catch { /* storage blocked */ } return !f; }), []);
  useDepth(true);
  useLayoutEffect(() => { document.documentElement.dataset.dw = folded ? "folded" : "open"; }, [folded]);
  useLayoutEffect(() => () => { delete document.documentElement.dataset.dw; }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return; const c = e.key.toLowerCase(); if (c === "k" && !busy) { e.preventDefault(); setFinding((f) => !f); } else if (c === "b") { e.preventDefault(); fold(); } };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [fold, busy]);
  const here = items.find((n) => path.startsWith(n.href));
  return (<>
    <Sky />
    <Side items={items} path={path} open={open} folded={folded} fold={fold} />
    <Top here={here ? t(here.label) : path === "/import" ? t({ en: "Bring in Excel / CSV", hi: "Excel / CSV से लाओ", bn: "Excel / CSV থেকে আনো" }) : ""} open={open} find={() => setFinding(true)} />

    {finding && <Finder items={items} close={() => setFinding(false)} />}
  </>);
}
