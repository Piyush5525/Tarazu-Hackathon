"use client";
// Barcode screen: each scan adds the item to a list, then the usual sale or stock steps save it. A new barcode is linked to its item once.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, Check, ChevronRight, CircleAlert, Minus, Package, PackagePlus, Plus, Unlink } from "lucide-react";
import { create } from "zustand";
import { ReadBack, SearchBox, Sheet } from "@/components/retail/primitives";
import { Speak } from "@/components/ui";
import { ProductForm, saveMessage } from "@/components/retail/forms";
import { useTxn } from "@/components/retail/Txn";
import { useT } from "@/lib/i18n";
import { command, getCore, useShop } from "@/core/ledger/client";
import { findByBarcode } from "@/core/ledger/barcode";
import type { PublicProduct } from "@/core/shop/catalogue";
import { alreadyHere, draftFromList } from "@/core/shop/catalogue-draft";
import { readTyped, type ScanRead } from "@/core/shop/scan-read";
import { namesAgree } from "@/core/shop/name-check";
import { BatchForm, batchInput, batchWords, draftFromScan, type BatchDraft } from "@/components/retail/batch";
import { problemText, shopCommands, useBatches } from "@/lib/shop";
import { uid } from "@/core/ledger/device";
import { productName, unitWord, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import { lineTotal } from "@/core/ledger/money";
import type { ProductData } from "@/core/ledger/types";
import Camera from "@/components/tarazu/Camera";
import { beep } from "@/components/tarazu/reader";

type Mode = "sale" | "stockin";
/** code = the barcode this line was last scanned with */
type Line = { productId: string; qtyBase: number; code?: string };
/** The list stays while you look at another screen. Saving or removing the items empties it. */
const useCart = create<{ mode: Mode; lines: Line[]; sent: boolean }>(() => ({ mode: "sale", lines: [], sent: false }));
/** With no internet a change of screen can reload the page, so the unfinished list is also kept in this tab. */
const KEEP = "tarazu-scan-list";
let loaded = false;
const load = () => {
  if (loaded) return; loaded = true;
  try {
    const x = JSON.parse(sessionStorage.getItem(KEEP) ?? "null") as { mode?: unknown; lines?: unknown } | null;
    if (x && Array.isArray(x.lines)) useCart.setState({ mode: x.mode === "stockin" ? "stockin" : "sale", lines: (x.lines as Line[]).filter((l) => l && typeof l.productId === "string" && Number.isInteger(l.qtyBase) && l.qtyBase > 0) });
  } catch { /* storage blocked */ }
  useCart.subscribe((c) => { try { sessionStorage.setItem(KEEP, JSON.stringify({ mode: c.mode, lines: c.lines })); } catch { /* storage blocked */ } });
};

const one = (p: ProductData) => (p.baseUnit === "pc" ? 1 : p.rateBase), step = (p: ProductData) => (p.baseUnit === "pc" ? 1 : 100);
/** Links whose item name differs from the public list, and the person said the link is right. Asked once on a phone. */
const RIGHT = "tarazu-barcode-right", rightOnes = (): string[] => { try { const x = JSON.parse(localStorage.getItem(RIGHT) ?? "[]"); return Array.isArray(x) ? x : []; } catch { return []; } };
const sayRight = (k: string) => { try { localStorage.setItem(RIGHT, JSON.stringify([...new Set([...rightOnes(), k])].slice(-500))); } catch { /* storage blocked: it asks again */ } };
const lookUp = (code: string) => import("@/lib/catalogue").then((m) => m.publicMatch(code)).catch(() => null);

const UNSURE = { en: "The last digit does not fit this number. Look at the packet and check it again.", hi: "इस नंबर का आख़िरी अंक मेल नहीं खाता। पैकेट देखकर फिर जाँचो।", bn: "এই নম্বরের শেষ সংখ্যাটা মিলছে না। প্যাকেট দেখে আবার যাচাই করো।" };
/** Brand first, unless the name already says it. */
const suggestedName = (p: PublicProduct) => draftFromList(p).name;

export default function Scan() {
  const t = useT(), book = useBook(), router = useRouter(), { qty, nd, money, lang } = useFmt();
  const phase = useShop((s) => s.phase), { mode, lines, sent } = useCart(), open = useTxn((s) => s.open), cur = useTxn((s) => s.cur), ok = useTxn((s) => s.ok), flash = useTxn((s) => s.flash);
  const [hit, setHit] = useState<string | null>(null), [fresh, setFresh] = useState<ScanRead | null>(null); // fresh = a barcode no item has yet
  const [hand, setHand] = useState(false), [making, setMaking] = useState(false), [q, setQ] = useState(""), [check, setCheck] = useState(false);
  const [doubt, setDoubt] = useState<ScanRead | null>(null), [sure, setSure] = useState<string | null>(null), [about, setAbout] = useState<Line | null>(null); // doubt = compare the number first; sure = the item chosen for a new barcode
  const [odd, setOdd] = useState<{ code: string; productId: string; p: PublicProduct } | null>(null), info = useRef<Record<string, ScanRead>>({});
  const [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), opId = useRef(uid()), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => { if (phase === "unpaired") router.replace("/"); }, [phase, router]);
  const bb = useBatches(), [batches, setBatches] = useState<Record<string, BatchDraft>>({}), [writing, setWriting] = useState<string | null>(null);
  useEffect(() => {
    load(); const want = new URLSearchParams(location.search).get("for"); // opened from a Sale or Stock-in sheet
    if (want === "sale" || want === "stockin") useCart.setState({ mode: want });
    return () => clearTimeout(timer.current);
  }, []);
  // the sale opened from here was saved: start a new list. Closed without saving: keep it.
  useEffect(() => { if (!sent || cur) return; useCart.setState(ok ? { lines: [], sent: false } : { sent: false }); }, [sent, cur, ok]);

  const setLines = (f: (l: Line[]) => Line[]) => useCart.setState((s) => ({ lines: f(s.lines) }));
  const add = useCallback((p: ProductData, by: number, code?: string) => setLines((l) => {
    const had = l.find((x) => x.productId === p.productId);
    return [{ productId: p.productId, qtyBase: (had?.qtyBase ?? 0) + by, code: code ?? had?.code }, ...l.filter((x) => x.productId !== p.productId)];
  }), []);
  const change = (id: string, by: number) => setLines((l) => l.map((x) => (x.productId === id ? { ...x, qtyBase: x.qtyBase + by } : x)).filter((x) => x.qtyBase > 0));
  const got = useCallback((p: ProductData, read?: ScanRead) => {
    add(p, one(p), read?.code); beep(); setErr(null); setHit(read ? `${productName(p, lang)} (${read.code})` : productName(p, lang));
    if (read && (read.lot || read.expiry || read.bestBefore)) info.current[p.productId] = read;
    clearTimeout(timer.current); timer.current = setTimeout(() => setHit(null), read ? 2200 : 1300);
  }, [add, lang]);
  const onCode = useCallback((read: ScanRead, compared = false) => {
    if (!book) return;
    if (read.doubtful && !compared) { beep(false); setHit(null); setDoubt(read); return; } // half of a longer barcode can look like this
    const id = findByBarcode(book, read.code), p = id ? book.products.get(id) : undefined;
    if (!p) { beep(false); setQ(""); setHit(null); setErr(null); setFresh(read); return; }
    got(p, read);
    // an old wrong link would repeat itself silently on every scan, so a name that does not fit is asked about once
    if (!read.restricted && !rightOnes().includes(`${read.code}:${p.productId}`)) void lookUp(read.code).then((x) => { if (x && namesAgree(p, x) === "no") setOdd({ code: read.code, productId: p.productId, p: x }); });
  }, [book, got]);
  // kept stable: a sheet takes the cursor back whenever its close action changes
  // an unknown code: look it up in the public product list on this phone (a suggestion only; the person decides)
  const [pub, setPub] = useState<{ code: string; p: PublicProduct | null } | null>(null);
  useEffect(() => { if (!fresh) return; let live = true; setPub(null); void lookUp(fresh.code).then((p) => { if (live) setPub({ code: fresh.code, p }); }); return () => { live = false; }; }, [fresh]);
  const dated = (r: { productId: string; p: ProductData }) => r.p.expiryTracked || (bb?.byProduct.get(r.productId) ?? []).some((b) => !b.unbatched);
  const closeHand = useCallback(() => { setHand(false); setQ(""); }, []), closeMaking = useCallback(() => setMaking(false), []), closeCheck = useCallback(() => setCheck(false), []);
  const closeDoubt = useCallback(() => setDoubt(null), []), closeSure = useCallback(() => setSure(null), []), closeAbout = useCallback(() => { setAbout(null); setErr(null); }, []), closeOdd = useCallback(() => { setOdd(null); setErr(null); }, []);
  const items = useMemo(() => {
    if (!book) return [];
    const n = new Map<string, number>(), linked = new Set([...book.barcodes.values()]), s = q.trim().toLowerCase();
    for (const e of book.events) if (e.data.k === "SALE") for (const l of e.data.lines) n.set(l.productId, (n.get(l.productId) ?? 0) + 1);
    return [...book.products.values()].filter((p) => !s || [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases].some((x) => x.toLowerCase().includes(s)))
      .sort((a, b) => (fresh ? Number(linked.has(a.productId)) - Number(linked.has(b.productId)) : 0) || (n.get(b.productId) ?? 0) - (n.get(a.productId) ?? 0) || a.name.localeCompare(b.name)).slice(0, 60);
  }, [book, q, fresh]);
  if (!book) return null;

  const link = async (id: string, p?: ProductData) => {
    if (!fresh || busy) return;
    setBusy(true); setErr(null);
    try { await command({ k: "BARCODE_SET", productId: id, code: fresh.code }); const x = p ?? book.products.get(id); if (pub?.p) sayRight(`${fresh.code}:${id}`); setSure(null); setFresh(null); setQ(""); if (x) got(x, fresh); }
    catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  /** The barcode opens the wrong item: take the code off it, take back the last scan, and ask which item it is. */
  const wrong = async (code: string, productId: string) => {
    if (busy) return; setBusy(true); setErr(null);
    try {
      await command({ k: "BARCODE_SET", productId, code, off: true }); const p = book.products.get(productId);
      if (p) setLines((l) => l.map((x) => (x.productId === productId ? { ...x, qtyBase: x.qtyBase - one(p), code: undefined } : x)).filter((x) => x.qtyBase > 0));
      delete info.current[productId]; setAbout(null); setOdd(null); setHit(null); setQ(""); setFresh(readTyped(code) ?? { code, restricted: true, checked: false });
    } catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  const rows = lines.filter((l) => book.products.has(l.productId)).map((l) => ({ ...l, p: book.products.get(l.productId)! }));
  const total = rows.reduce((a, r) => a + lineTotal(r.qtyBase, r.p.ratePaise, r.p.rateBase), 0), count = rows.length, sale = mode === "sale";
  const next = () => {
    useTxn.setState({ ok: null });
    if (!sale && rows.length === 1) { open("stockin", { productId: rows[0].productId, qtyBase: rows[0].qtyBase, batch: draftFromScan(info.current[rows[0].productId]) }); useCart.setState({ sent: true }); return; } // one item: the usual sheet, with its cost and batch
    if (!sale) { setErr(null); setBatches({}); setWriting(null); setCheck(true); return; } open("sale", { lines: rows.map((r) => ({ productId: r.productId, qtyBase: r.qtyBase })) }); useCart.setState({ sent: true });
  };
  const list = rows.map((r) => `${qty(r.qtyBase, r.p)} ${productName(r.p, lang)}`).join(", ");
  const saveStock = async () => {
    setBusy(true); setErr(null);
    try {
      // one receipt per item, each with its batch in the same entry; the same ids on a retry, so nothing is added twice
      for (const [i, r] of rows.entries()) { const x = await shopCommands().receive({ draftId: `${opId.current}-${i}`, productId: r.productId, qtyBase: r.qtyBase, batch: batchInput(batches[r.productId] ?? { mode: "none" }) }); if (!x.ok) { setErr(problemText(x.problem, t)); setBusy(false); return; } }
      opId.current = uid(); info.current = {}; useCart.setState({ lines: [] }); setCheck(false); flash(t({ en: "Stock added", hi: "माल जुड़ गया", bn: "মাল যোগ হয়েছে" }));
    } catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  const typed = readTyped(q), typedId = typed ? findByBarcode(book, typed.code) : undefined, unsure = !!typed && !typed.checked && !typedId;
  const chosen = sure ? book.products.get(sure) : undefined, listed = fresh && pub?.code === fresh.code ? pub.p : null, clash = !!chosen && !!listed && namesAgree(chosen, listed) === "no";
  const useTyped = () => { if (!typed) return; closeHand(); onCode(typed); };
  const Pic = () => <span className="tz-pic" aria-hidden="true"><Package size={24} strokeWidth={1.7} /></span>;
  const pick = (go: (p: ProductData) => void) => <div className="tz-choose">{items.map((p) => <button key={p.productId} type="button" disabled={busy} onClick={() => go(p)}><Pic /><span>{productName(p, lang)}</span></button>)}</div>;

  return (
    <div className="tz-scan">
      <Camera onCode={onCode} paused={!!fresh || hand || making || check || !!doubt || !!about || !!odd || !!cur} look={fresh ? "new" : hit ? "hit" : ""}
        note={fresh ? t({ en: "Not in your stock yet", hi: "यह अभी आपके माल में नहीं है", bn: "এটা এখনো তোমার মালে নেই" }) : hit ? t({ en: `${hit} added`, hi: `${hit} जुड़ गया`, bn: `${hit} যোগ হয়েছে` }) : t({ en: "Hold the barcode inside the frame", hi: "बारकोड को फ्रेम के अंदर रखो", bn: "বারকোড ফ্রেমের ভেতরে ধরো" })}>
        <div className="tz-modes" role="group" aria-label={t({ en: "What are you scanning for?", hi: "किसलिए स्कैन कर रहे हो?", bn: "কীসের জন্য স্ক্যান করছ?" })}>
          {([["sale", { en: "Sale", hi: "बेचा", bn: "বিক্রি" }], ["stockin", { en: "Stock in", hi: "माल आया", bn: "মাল এলো" }]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => useCart.setState({ mode: k })}>{t(l)}</button>)}
        </div>
      </Camera>

      <section className="tz-basket" aria-label={t({ en: "Scanned items", hi: "स्कैन किया सामान", bn: "স্ক্যান করা জিনিস" })}>
        {fresh ? (
          <div className="tz-list">
            <h2>{t({ en: "New barcode. Which item is it?", hi: "नया बारकोड। यह कौन सा सामान है?", bn: "নতুন বারকোড। এটা কোন জিনিস?" })}</h2>
            <p className="tz-soft">{t({ en: "Choose once. Tarazu will know it next time.", hi: "एक बार चुनो। अगली बार Tarazu पहचान लेगा।", bn: "একবার বেছে নাও। পরের বার Tarazu চিনে নেবে।" })} <span className="num">{fresh.code}</span></p>
            <SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search item", hi: "सामान खोजो", bn: "জিনিস খোঁজো" })} />
            {err && <p role="alert" className="mt-2 font-semibold text-terracotta">{err}</p>}
            {listed && <div className="my-2 rounded-2xl border-2 border-gold/60 bg-gold-2/15 p-3">
              <p className="text-sm font-bold text-ink-3">{t({ en: "The public product list says this may be:", hi: "सार्वजनिक सामान सूची के अनुसार यह हो सकता है:", bn: "পাবলিক জিনিসের তালিকা বলছে এটা হতে পারে:" })}</p>
              <p className="text-lg font-bold">{listed.name}{listed.brand ? ` · ${listed.brand}` : ""}{listed.packAmountHint && listed.packUnitHint ? ` · ${listed.packAmountHint} ${listed.packUnitHint}` : ""}</p>
              <p className="text-sm text-ink-3">{t({ en: "Check the packet. You set the price; nothing is saved until you press Save.", hi: "पैकेट देख लो। भाव आप लिखोगे; सेव दबाने तक कुछ सेव नहीं होगा।", bn: "প্যাকেট দেখে নাও। দাম তুমি লিখবে; সেভ চাপার আগে কিছু সেভ হবে না।" })}</p>
              {alreadyHere(listed, book.products.values()).map((x) => <button key={x.productId} type="button" className="btn btn-yes mt-2 w-full" onClick={() => { setErr(null); setSure(x.productId); }}><Check size={22} />{t({ en: `It is my ${productName(x, lang)}`, hi: `यह मेरा ${productName(x, lang)} है`, bn: `এটা আমার ${productName(x, lang)}` })}</button>)}
              <button type="button" className={`btn mt-2 w-full ${alreadyHere(listed, book.products.values(), 1).length ? "btn-ghost" : "btn-yes"}`} onClick={() => setMaking(true)}><PackagePlus size={22} />{t({ en: "Yes, make it a new item", hi: "हाँ, नया सामान बनाओ", bn: "হ্যাঁ, নতুন জিনিস বানাও" })}</button>
              <p className="mt-1 text-xs text-ink-3">Open Food Facts · ODbL</p></div>}
            <button type="button" className="btn btn-gold my-2 w-full" onClick={() => setMaking(true)}><PackagePlus size={22} />{t({ en: "It is a new item", hi: "यह नया सामान है", bn: "এটা নতুন জিনিস" })}</button>
            {pick((p) => { setErr(null); setSure(p.productId); })}
            <button type="button" className="tz-skip" onClick={() => { setFresh(null); setQ(""); }}>{t({ en: "Skip this one", hi: "इसे छोड़ो", bn: "এটা বাদ দাও" })}</button>
          </div>
        ) : <>
          <div className="tz-basket-top"><h2>{count === 0 ? t({ en: "Ready to scan", hi: "स्कैन के लिए तैयार", bn: "স্ক্যানের জন্য তৈরি" }) : t({ en: `${count} ${count === 1 ? "item" : "items"}`, hi: `${nd(String(count))} सामान`, bn: `${nd(String(count))}টি জিনিস` })}</h2>
            <button type="button" className="tz-hand" onClick={() => { setQ(""); setHand(true); }}><Plus size={18} strokeWidth={2.4} />{t({ en: "No barcode", hi: "बारकोड नहीं", bn: "বারকোড নেই" })}</button></div>
          <div className="tz-list">
            {rows.map((r) => { const name = productName(r.p, lang), now = book.stock.get(r.productId)?.value ?? 0, u = unitWord(r.p.baseUnit === "pc" ? r.p.unitLabel : r.p.baseUnit === "g" ? "kg" : "L", lang); return (
              <div key={r.productId} className="tz-line"><Pic />
                <span className="min-w-0 flex-1 leading-tight"><strong className="block truncate">{name}</strong><span className="tz-soft num">{sale ? `${money(r.p.ratePaise)} / ${u}, ${money(lineTotal(r.qtyBase, r.p.ratePaise, r.p.rateBase))}` : t({ en: `${qty(now, r.p)} now, ${qty(now + r.qtyBase, r.p)} after`, hi: `अभी ${qty(now, r.p)}, बाद में ${qty(now + r.qtyBase, r.p)}`, bn: `এখন ${qty(now, r.p)}, পরে ${qty(now + r.qtyBase, r.p)}` })}</span>
                  {r.code && <button type="button" className="num flex min-h-12 items-center gap-1 text-left text-sm font-bold text-ink-3 underline" onClick={() => { setErr(null); setAbout(r); }}><CircleAlert size={16} className="shrink-0" />{t({ en: "Wrong item?", hi: "ग़लत सामान?", bn: "ভুল জিনিস?" })}</button>}</span>
                <span className="tz-count" data-loose={r.p.baseUnit !== "pc" || undefined}><button type="button" aria-label={t({ en: `Fewer ${name}`, hi: `${name} कम करो`, bn: `${name} কমাও` })} onClick={() => change(r.productId, -step(r.p))}><Minus size={20} strokeWidth={2.4} /></button>
                  <strong className="num">{r.p.baseUnit === "pc" ? nd(String(r.qtyBase)) : qty(r.qtyBase, r.p)}</strong>
                  <button type="button" aria-label={t({ en: `More ${name}`, hi: `${name} बढ़ाओ`, bn: `${name} বাড়াও` })} onClick={() => change(r.productId, step(r.p))}><Plus size={20} strokeWidth={2.4} /></button></span>
              </div>); })}
            {count === 0 && <p className="tz-soft">{t({ en: "Point the camera at a barcode. Each scan adds the item here. Scan it again for one more.", hi: "कैमरा बारकोड पर रखो। हर स्कैन से सामान यहाँ जुड़ेगा। एक और के लिए फिर स्कैन करो।", bn: "ক্যামেরা বারকোডে ধরো। প্রতি স্ক্যানে জিনিস এখানে যোগ হবে। আরও একটার জন্য আবার স্ক্যান করো।" })}</p>}
          </div>
          <div className="tz-next"><button type="button" disabled={count === 0} onClick={next}><span>{t({ en: "Next", hi: "आगे", bn: "এগোও" })}</span>{count > 0 && sale && <span className="num">{money(total)}</span>}</button></div>
        </>}
      </section>

      <Sheet open={hand} onClose={closeHand} title={t({ en: "Add without scanning", hi: "बिना स्कैन जोड़ो", bn: "স্ক্যান ছাড়া যোগ করো" })}>
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (typed) useTyped(); else if (q.trim() && items.length === 1) { got(items[0]); closeHand(); } }}>
          <SearchBox value={q} onChange={setQ} placeholder={t({ en: "Item name or barcode number", hi: "सामान का नाम या बारकोड नंबर", bn: "জিনিসের নাম বা বারকোড নম্বর" })} />
          {unsure && <div role="alert" className="grid gap-2 rounded-2xl bg-terracotta/10 p-3"><p className="text-lg font-semibold text-terracotta">{t(UNSURE)}</p><Speak text={t(UNSURE)} /></div>}
          {typed && <button type="submit" className={unsure ? "btn btn-ghost" : "btn btn-yes"}>{typedId ? t({ en: `Add ${productName(book.products.get(typedId), lang)}`, hi: `${productName(book.products.get(typedId), lang)} जोड़ो`, bn: `${productName(book.products.get(typedId), lang)} যোগ করো` }) : unsure ? t({ en: "It is right, use it", hi: "नंबर सही है, लगाओ", bn: "নম্বর ঠিক আছে, ব্যবহার করো" }) : t({ en: "Use this barcode number", hi: "यह बारकोड नंबर इस्तेमाल करो", bn: "এই বারকোড নম্বর ব্যবহার করো" })}</button>}
          {!typed && pick((p) => { got(p); closeHand(); })}
          {!typed && items.length === 0 && <p className="text-lg">{t({ en: "No item with this name.", hi: "इस नाम का सामान नहीं है।", bn: "এই নামে জিনিস নেই।" })}</p>}
          <button type="submit" hidden />
        </form>
      </Sheet>
      <Sheet open={!!doubt} onClose={closeDoubt} title={t({ en: "Check the number", hi: "नंबर मिलाओ", bn: "নম্বর মেলাও" })}>
        {doubt && <ReadBack say={t({ en: `Is ${[...doubt.code].join(" ")} the whole number under the lines? If part of the barcode was outside the frame, say no.`, hi: `क्या लाइनों के नीचे पूरा नंबर ${[...doubt.code].join(" ")} है? अगर बारकोड का हिस्सा फ्रेम से बाहर था, तो नहीं दबाओ।`, bn: `দাগের নিচে পুরো নম্বর কি ${[...doubt.code].join(" ")}? বারকোডের কিছুটা ফ্রেমের বাইরে থাকলে না চাপো।` })}
          yesLabel={{ en: "Yes, same number", hi: "हाँ, यही नंबर", bn: "হ্যাঁ, এই নম্বর" }} onNo={closeDoubt} onYes={() => { const d = doubt; setDoubt(null); onCode(d, true); }} />}
      </Sheet>
      <Sheet open={!!chosen && !!fresh && !making} onClose={closeSure} title={t({ en: "Is this the right item?", hi: "यही सामान है?", bn: "এটাই কি সেই জিনিস?" })}>
        {chosen && fresh && <ReadBack busy={busy} error={err} onNo={closeSure} onYes={() => void link(chosen.productId)}
          say={clash && listed ? t({ en: `Careful. The public list says this barcode is ${suggestedName(listed)}, not ${productName(chosen, lang)}. Every scan will open ${productName(chosen, lang)}. Is the packet really ${productName(chosen, lang)}?`, hi: `ध्यान दो। सूची में यह बारकोड ${suggestedName(listed)} का है, ${productName(chosen, lang)} का नहीं। हर स्कैन पर ${productName(chosen, lang)} खुलेगा। क्या पैकेट सच में ${productName(chosen, lang)} है?`, bn: `সাবধান। তালিকায় এই বারকোড ${suggestedName(listed)}-এর, ${productName(chosen, lang)}-এর নয়। প্রতি স্ক্যানে ${productName(chosen, lang)} খুলবে। প্যাকেট কি সত্যিই ${productName(chosen, lang)}?` })
            : t({ en: `This barcode will always open ${productName(chosen, lang)}. Is the packet ${productName(chosen, lang)}?`, hi: `यह बारकोड हमेशा ${productName(chosen, lang)} खोलेगा। क्या पैकेट ${productName(chosen, lang)} है?`, bn: `এই বারকোড সবসময় ${productName(chosen, lang)} খুলবে। প্যাকেট কি ${productName(chosen, lang)}?` })}>
          <p className="num text-center text-lg font-bold tracking-wider">{fresh.code}</p></ReadBack>}
      </Sheet>
      <Sheet open={!!about} onClose={closeAbout} title={t({ en: "Wrong item?", hi: "ग़लत सामान?", bn: "ভুল জিনিস?" })}>
        {about?.code && <div className="grid gap-3"><p className="text-xl font-semibold leading-snug">{t({ en: `Barcode ${about.code} opens ${productName(book.products.get(about.productId), lang)}. If the packet is something else, take the barcode off and choose the right item.`, hi: `बारकोड ${about.code} से ${productName(book.products.get(about.productId), lang)} खुलता है। पैकेट कुछ और है तो बारकोड हटाओ और सही सामान चुनो।`, bn: `বারকোড ${about.code} দিলে ${productName(book.products.get(about.productId), lang)} খোলে। প্যাকেট অন্য কিছু হলে বারকোড সরাও, ঠিক জিনিস বাছো।` })}</p>
          <Speak text={t({ en: `This barcode opens ${productName(book.products.get(about.productId), lang)}. If the packet is something else, take the barcode off and choose the right item.`, hi: `इस बारकोड से ${productName(book.products.get(about.productId), lang)} खुलता है। पैकेट कुछ और है तो बारकोड हटाओ और सही सामान चुनो।`, bn: `এই বারকোড দিলে ${productName(book.products.get(about.productId), lang)} খোলে। প্যাকেট অন্য কিছু হলে বারকোড সরাও, ঠিক জিনিস বাছো।` })} />
          {err && <p role="alert" className="rounded-xl bg-terracotta/10 p-3 font-semibold text-terracotta">{err}</p>}
          <button type="button" className="btn btn-no btn-xl" disabled={busy} onClick={() => void wrong(about.code!, about.productId)}><Unlink size={24} />{t({ en: "It is something else", hi: "यह कुछ और है", bn: "এটা অন্য কিছু" })}</button>
          <button type="button" className="btn btn-yes btn-xl" disabled={busy} onClick={closeAbout}><Check size={24} />{t({ en: "The item is right", hi: "सामान सही है", bn: "জিনিস ঠিক আছে" })}</button></div>}
      </Sheet>
      <Sheet open={!!odd && !fresh && !doubt && !hand} onClose={closeOdd} title={t({ en: "Is this the right item?", hi: "यही सामान है?", bn: "এটাই কি সেই জিনিস?" })}>
        {odd && <ReadBack busy={busy} error={err} onNo={() => void wrong(odd.code, odd.productId)} onYes={() => { sayRight(`${odd.code}:${odd.productId}`); closeOdd(); }} yesLabel={{ en: "Yes, it is right", hi: "हाँ, सही है", bn: "হ্যাঁ, ঠিক আছে" }}
          say={t({ en: `Your shop opens ${productName(book.products.get(odd.productId), lang)} for this barcode, but the public list says ${suggestedName(odd.p)}. Look at the packet. Is it ${productName(book.products.get(odd.productId), lang)}?`, hi: `आपकी दुकान में इस बारकोड से ${productName(book.products.get(odd.productId), lang)} खुलता है, पर सूची में यह ${suggestedName(odd.p)} है। पैकेट देखो। क्या यह ${productName(book.products.get(odd.productId), lang)} है?`, bn: `তোমার দোকানে এই বারকোডে ${productName(book.products.get(odd.productId), lang)} খোলে, কিন্তু তালিকায় এটা ${suggestedName(odd.p)}। প্যাকেট দেখো। এটা কি ${productName(book.products.get(odd.productId), lang)}?` })}><p className="num text-center text-lg font-bold tracking-wider">{odd.code}</p></ReadBack>}
      </Sheet>
      <Sheet open={making} onClose={closeMaking} title={t({ en: "New item", hi: "नया सामान", bn: "নতুন জিনিস" })}>
        {making && <ProductForm listed={listed ? draftFromList(listed) : undefined} onDone={(id) => { setMaking(false); void link(id, getCore()?.book.products.get(id)); }} />}
      </Sheet>
      <Sheet open={check} onClose={closeCheck} title={t({ en: "Stock in", hi: "माल आया", bn: "মাল এলো" })}>
        {(() => {
          const ask = rows.find((r) => r.productId === writing) ?? rows.find((r) => (dated(r) || !!draftFromScan(info.current[r.productId])) && !batches[r.productId]); // items with dates are asked one by one
          if (ask) return <div className="grid gap-3"><p className="text-lg font-bold">{qty(ask.qtyBase, ask.p)} {productName(ask.p, lang)}</p><BatchForm key={ask.productId} product={ask.p} value={batches[ask.productId] ?? draftFromScan(info.current[ask.productId])} onDone={(b) => { setBatches((s) => ({ ...s, [ask.productId]: b })); setWriting(null); }} onSkip={() => { setBatches((s) => ({ ...s, [ask.productId]: { mode: "none" } })); setWriting(null); }} /></div>;
          return <ReadBack say={t({ en: `Add to stock: ${list}. Is this right?`, hi: `माल में जोड़ना है: ${list}। सही है?`, bn: `মালে যোগ হবে: ${list}। ঠিক আছে?` })} onYes={saveStock} onNo={() => setCheck(false)} busy={busy} error={err}>
            {rows.map((r) => <button key={r.productId} type="button" disabled={busy} onClick={() => setWriting(r.productId)} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2 text-left"><CalendarDays size={20} className="shrink-0 text-gold-deep" /><span className="min-w-0 flex-1"><b className="block truncate">{productName(r.p, lang)}</b><span className="block text-sm text-ink-3">{batchWords(batches[r.productId] ?? { mode: "none" }, bb?.batches, t, { lang, nd })}</span></span><ChevronRight size={20} className="shrink-0" /></button>)}
          </ReadBack>;
        })()}
      </Sheet>
    </div>
  );
}
