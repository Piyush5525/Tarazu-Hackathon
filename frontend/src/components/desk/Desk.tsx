"use client";
// Mac computers: frosted glass over a picture of a shop, a grouped menu that folds into a slim dock, and one big glass page.
// Shown by Shell.tsx on wide windows only. Phones and tablets keep their own layout.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Banknote, BookUser, ChevronLeft, CircleCheck, CloudOff, Ellipsis, Package, PackagePlus, Search, ShoppingBag, TriangleAlert, UserRound, Volume2, VolumeX, type LucideIcon } from "lucide-react";
import { useSyncWord } from "@/components/sync-words";
import { useTxn, type TxnKind } from "@/components/retail/Txn";
import { LANGS, useT, type LT } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { syncSoon, useShop } from "@/core/ledger/client";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import Logo from "@/components/tarazu/Logo";
import { useDepth } from "./depth";
import { MENU } from "./icons";
import "./desk.css";

export type DeskItem = { href: string; icon: LucideIcon; label: LT };
type Act = { kind: TxnKind; icon: LucideIcon; label: LT };
export const ACTIONS: Act[] = [
  { kind: "sale", icon: ShoppingBag, label: { en: "Sale", hi: "बेचा", bn: "বিক্রি" } },
  { kind: "stockin", icon: PackagePlus, label: { en: "Stock in", hi: "माल आया", bn: "মাল এলো" } },
  { kind: "credit", icon: BookUser, label: { en: "Gave credit", hi: "उधार दिया", bn: "বাকি দিলাম" } },
  { kind: "payment", icon: Banknote, label: { en: "Payment received", hi: "पैसे मिले", bn: "টাকা পেলাম" } },
];
const SIDE = "tarazu-side", SEEN = "tarazu-in";
const GROUPS: { name: LT; has: string[] }[] = [
  { name: { en: "Shop", hi: "दुकान", bn: "দোকান" }, has: ["/counter", "/stock", "/scan"] },
  { name: { en: "Money", hi: "पैसे", bn: "টাকা" }, has: ["/customers", "/insights", "/owner"] },
  { name: { en: "Records", hi: "हिसाब", bn: "হিসাব" }, has: ["/history", "/review", "/devices"] },
];
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Search button whose hint types itself. */
function Ask({ find, folded }: { find: () => void; folded: boolean }) {
  const t = useT(), lang = useStore((s) => s.lang), out = useRef<HTMLSpanElement>(null), label = t({ en: "Search customers, items and pages", hi: "ग्राहक, सामान और पन्ने खोजो", bn: "গ্রাহক, জিনিস ও পাতা খোঁজো" });
  useEffect(() => {
    const el = out.current, say = [{ en: "Find a customer…", hi: "ग्राहक खोजो…", bn: "গ্রাহক খোঁজো…" }, { en: "Sell an item…", hi: "सामान बेचो…", bn: "জিনিস বেচো…" }, { en: "Open a page…", hi: "पन्ना खोलो…", bn: "পাতা খোলো…" }].map((x) => [...new Intl.Segmenter(lang).segment(t(x))].map((g) => g.segment));
    if (!el || folded) return; el.textContent = say[0].join(""); if (calm()) return;
    let w = 0, n = say[0].length, back = true, id = 0;
    const step = () => { let wait = back ? 34 : 78; if (document.hidden) wait = 1500; else if (back) { n--; if (n <= 0) { back = false; w = (w + 1) % say.length; wait = 260; } } else { n++; if (n >= say[w].length) { back = true; wait = 3200; } } el.textContent = say[w].slice(0, n).join(""); id = window.setTimeout(step, wait); };
    id = window.setTimeout(step, 3600); return () => clearTimeout(id);
  }, [lang, t, folded]);
  return <button type="button" className="dk-ask" onClick={find} aria-label={label} title={folded ? `${label} (⌘ K)` : undefined}><i aria-hidden="true"><Search size={16} strokeWidth={2.6} /></i>{!folded && <><span ref={out} aria-hidden="true" /><kbd aria-hidden="true">⌘ K</kbd></>}</button>;
}

function Side({ items, path, open, folded, fold, find }: { items: DeskItem[]; path: string; open: number; folded: boolean; fold: () => void; find: () => void }) {
  const t = useT(), { lang, setLang, autoRead, setAutoRead } = useStore(), creds = useShop((s) => s.creds), sync = useShop((s) => s.sync);
  const nav = useRef<HTMLElement>(null), blob = useRef<HTMLSpanElement>(null), [menu, setMenu] = useState(false);
  // the white pill slides to the page you open
  useLayoutEffect(() => {
    const put = () => { const a = nav.current?.querySelector<HTMLElement>("[aria-current]"), b = blob.current; if (!b) return; b.style.opacity = a ? "1" : "0"; if (a) { b.style.transform = `translateY(${a.offsetTop}px)`; b.style.height = `${a.offsetHeight}px`; } };
    put(); const o = new ResizeObserver(put); if (nav.current) o.observe(nav.current); return () => o.disconnect();
  }, [path, folded, items.length, lang]);
  useEffect(() => { if (!menu) return; const k = (e: Event) => { if (e instanceof KeyboardEvent ? e.key === "Escape" : !(e.target as Element).closest(".dk-me")) setMenu(false); }; document.addEventListener("keydown", k); document.addEventListener("pointerdown", k); return () => { document.removeEventListener("keydown", k); document.removeEventListener("pointerdown", k); }; }, [menu]);
  // folded: buttons near the pointer grow, like a dock
  const swell = (y: number) => { if (!folded || calm()) return; nav.current?.querySelectorAll<HTMLElement>(".dk-item").forEach((a) => { const r = a.getBoundingClientRect(), d = (y - (r.top + r.bottom) / 2) / 56; a.style.scale = (1 + 0.24 * Math.exp(-d * d)).toFixed(3); }); };
  const flat = () => nav.current?.querySelectorAll<HTMLElement>(".dk-item").forEach((a) => { a.style.scale = ""; });
  useEffect(flat, [folded]);
  const word = useSyncWord(), bad = sync.state === "revoked" || sync.rejected > 0 || word?.kind === "look", wait = sync.pending > 0 || sync.serverReachable === false || (!!word && word.kind !== "ok");
  const time = sync.lastOkAt ? new Date(sync.lastOkAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "";
  const state = word ? word.text : sync.state === "revoked" ? t({ en: "This phone was removed", hi: "यह फ़ोन हटा दिया गया", bn: "এই ফোন সরানো হয়েছে" }) : sync.rejected > 0 ? t({ en: `${sync.rejected} entries need a look`, hi: `${sync.rejected} एंट्री देखनी हैं`, bn: `${sync.rejected}টি এন্ট্রি দেখুন` })
    : sync.pending > 0 ? t({ en: `${sync.pending} waiting to send`, hi: `${sync.pending} भेजना बाकी`, bn: `${sync.pending} পাঠানো বাকি` }) : sync.serverReachable === false ? t({ en: "Saved here, shop not reachable", hi: "यहाँ सेव है, दुकान नहीं मिली", bn: "এখানে সেভ, দোকান পাওয়া যায়নি" }) : t({ en: "All saved", hi: "सब सेव है", bn: "সব সেভ" });
  const name = creds?.memberName ?? "", first = name.trim().charAt(0).toUpperCase() || "T";
  const known = new Set(GROUPS.flatMap((g) => g.has)), groups = GROUPS.map((g, i) => ({ name: t(g.name), list: items.filter((n) => g.has.includes(n.href) || (i === 2 && !known.has(n.href))) })).filter((g) => g.list.length);
  return (
    <aside className="dk-side" data-folded={folded || undefined}>
      <button type="button" onClick={fold} className="dk-fold" aria-expanded={!folded} title="⌘ B" aria-label={folded ? t({ en: "Open the menu", hi: "मेनू खोलो", bn: "মেনু খোলো" }) : t({ en: "Fold the menu", hi: "मेनू समेटो", bn: "মেনু গুটাও" })}><ChevronLeft size={17} strokeWidth={2.4} /></button>
      <div className="dk-brand">
        <Link href="/counter" aria-label="Tarazu"><Logo size={42} /></Link>
        {!folded && <span><strong>{creds?.shopName ?? "Tarazu"}</strong><small>{t({ en: "Shop book", hi: "दुकान की बही", bn: "দোকানের খাতা" })}</small></span>}
      </div>
      <Ask find={find} folded={folded} />
      <nav ref={nav} className="dk-nav" aria-label="Main" onPointerMove={(e) => swell(e.clientY)} onPointerLeave={flat}>
        <span ref={blob} className="dk-blob" aria-hidden="true" />
        {groups.map((g) => <div key={g.name} role="group" aria-label={g.name}>
          <p aria-hidden="true">{g.name}</p>
          {g.list.map((n) => { const on = path.startsWith(n.href), label = t(n.label), S = MENU[n.href]; return (
            <Link key={n.href} href={n.href} className="dk-item" aria-current={on ? "page" : undefined} aria-label={folded ? label : undefined}>
              {S ? <S /> : <n.icon size={20} />}<span className="dk-label">{label}</span>{n.href === "/review" && open > 0 && <em>{open}</em>}
            </Link>); })}
        </div>)}
      </nav>
      <div className="dk-foot">
        <Link href="/devices" onClick={() => syncSoon()} className="dk-sync" data-bad={bad || undefined} data-wait={(!bad && wait) || undefined} aria-label={state} title={folded ? state : undefined}>
          <i>{bad ? <TriangleAlert size={19} /> : wait ? <CloudOff size={19} /> : <CircleCheck size={20} />}</i>{!folded && <span aria-live="polite"><strong>{state}</strong>{time && <small>{time}</small>}</span>}
        </Link>
        <div className="dk-me">
          <button type="button" onClick={() => setMenu((m) => !m)} aria-expanded={menu} aria-label={t({ en: "Language and reading", hi: "भाषा और पढ़ना", bn: "ভাষা ও পড়া" })}><b data-off={wait || bad || undefined}>{first}</b>{!folded && <><span><strong>{name}</strong><small>{creds?.role === "owner" ? t({ en: "Owner", hi: "मालिक", bn: "মালিক" }) : t({ en: "Helper", hi: "हेल्पर", bn: "সহকারী" })}</small></span><Ellipsis size={18} /></>}</button>
          {menu && <div className="dk-pop">
            <div role="group" aria-label="Language">{LANGS.map((l) => <button key={l.id} type="button" aria-pressed={lang === l.id} onClick={() => setLang(l.id)}>{l.label}</button>)}</div>
            <button type="button" aria-pressed={autoRead} onClick={() => setAutoRead(!autoRead)}>{autoRead ? <Volume2 size={18} /> : <VolumeX size={18} />}{t({ en: "Read every screen to me", hi: "हर पन्ना पढ़कर सुनाओ", bn: "প্রতিটা পাতা পড়ে শোনাও" })}</button>
          </div>}
        </div>
      </div>
    </aside>
  );
}

type Hit = { key: string; icon: LucideIcon; name: string; note: string; go: () => void };
/** ⌘ K: find a page, an action, an item or a customer. */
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
    <div className="dk-find" onPointerDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div role="dialog" aria-modal="true" aria-label={t({ en: "Search", hi: "खोजो", bn: "খোঁজো" })}>
        <label><Search size={20} /><input ref={box} value={q} autoComplete="off" spellCheck={false} role="combobox" aria-expanded="true" aria-controls="dk-hits" aria-activedescendant={hits[i] ? `dk-h${i}` : undefined} placeholder={t({ en: "Search customers, items and pages", hi: "ग्राहक, सामान और पन्ने खोजो", bn: "গ্রাহক, জিনিস ও পাতা খোঁজো" })} onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => { if (e.key === "Escape") { e.stopPropagation(); close(); } else if (e.key === "Tab") e.preventDefault(); else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setAt((i + (e.key === "ArrowDown" ? 1 : hits.length - 1)) % Math.max(1, hits.length)); } else if (e.key === "Enter") { e.preventDefault(); run(hits[i]); } }} /></label>
        <div ref={list} id="dk-hits" role="listbox">{hits.map((h, n) => <button key={h.key} id={`dk-h${n}`} type="button" role="option" tabIndex={-1} aria-selected={n === i} onPointerMove={() => setAt(n)} onClick={() => run(h)}><h.icon size={19} strokeWidth={1.9} /><strong>{h.name}</strong><small>{h.note}</small></button>)}
          {!hits.length && <p>{t({ en: "Nothing with this name.", hi: "इस नाम का कुछ नहीं मिला।", bn: "এই নামে কিছু নেই।" })}</p>}</div>
      </div>
    </div>, document.body);
}

/** Logo and name on a dark screen, once each time the app is opened. It never blocks a click. */
function Intro({ done }: { done: () => void }) {
  useEffect(() => { const id = setTimeout(done, 2300), k = () => done(); window.addEventListener("keydown", k); window.addEventListener("pointerdown", k); return () => { clearTimeout(id); window.removeEventListener("keydown", k); window.removeEventListener("pointerdown", k); }; }, [done]);
  return <div className="dk-intro" aria-hidden="true"><Logo size={92} /><p>{[..."TARAZU"].map((c, i) => <span key={i} style={{ animationDelay: `${0.25 + i * 0.07}s` }}>{c}</span>)}</p><u /></div>;
}

export default function Desk({ items, path, open }: { items: DeskItem[]; path: string; open: number }) {
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem(SIDE) === "folded"; } catch { return false; } }), [finding, setFinding] = useState(false), busy = useTxn((s) => !!s.cur);
  const [intro, setIntro] = useState(() => { try { if (calm() || sessionStorage.getItem(SEEN)) return false; sessionStorage.setItem(SEEN, "1"); return true; } catch { return false; } });
  const fold = useCallback(() => setFolded((f) => { try { localStorage.setItem(SIDE, f ? "" : "folded"); } catch { /* storage blocked */ } return !f; }), []), done = useCallback(() => setIntro(false), []);
  useDepth(true);
  useLayoutEffect(() => { document.documentElement.dataset.desk = folded ? "folded" : "open"; }, [folded]);
  useLayoutEffect(() => { document.documentElement.toggleAttribute("data-dk-intro", intro); }, [intro]);
  useLayoutEffect(() => () => { delete document.documentElement.dataset.desk; document.documentElement.removeAttribute("data-dk-intro"); }, []);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return; const c = e.key.toLowerCase(); if (c === "k" && !busy) { e.preventDefault(); setFinding((f) => !f); } else if (c === "b") { e.preventDefault(); fold(); } };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [fold, busy]);
  return (<>
    <div className="dk-room" aria-hidden="true"><i /></div>
    <div className="dk-pane" aria-hidden="true" />
    <Side items={items} path={path} open={open} folded={folded} fold={fold} find={() => setFinding(true)} />
    {finding && <Finder items={items} close={() => setFinding(false)} />}
    {intro && createPortal(<Intro done={done} />, document.body)}
  </>);
}
