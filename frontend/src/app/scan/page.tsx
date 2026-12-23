"use client";
// Barcode screen: each scan adds the item to a list, then the usual sale or stock steps save it. A new barcode is linked to its item once.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { CalendarDays, ChevronRight, Minus, Package, PackagePlus, Plus } from "lucide-react";
import { create } from "zustand";
import { ReadBack, SearchBox, Sheet } from "@/components/retail/primitives";
import { ProductForm, saveMessage } from "@/components/retail/forms";
import { useTxn } from "@/components/retail/Txn";
import { useT } from "@/lib/i18n";
import { command, getCore, useShop } from "@/core/ledger/client";
import { cleanBarcode, findByBarcode } from "@/core/ledger/barcode";
import type { PublicProduct } from "@/core/shop/catalogue";
import { BatchForm, batchInput, batchWords, type BatchDraft } from "@/components/retail/batch";
import { problemText, shopCommands, useBatches } from "@/lib/shop";
import { uid } from "@/core/ledger/device";
import { productName, unitWord, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import { lineTotal } from "@/core/ledger/money";
import type { ProductData } from "@/core/ledger/types";
import Camera from "@/components/tarazu/Camera";
import { beep } from "@/components/tarazu/reader";

type Mode = "sale" | "stockin";
type Line = { productId: string; qtyBase: number };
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
const digitsOnly = (s: string) => /^\d{8,14}$/.test(s.replace(/\s+/g, ""));

export default function Scan() {
  const t = useT(), book = useBook(), router = useRouter(), { qty, nd, money, lang } = useFmt();
  const phase = useShop((s) => s.phase), { mode, lines, sent } = useCart(), open = useTxn((s) => s.open), cur = useTxn((s) => s.cur), ok = useTxn((s) => s.ok), flash = useTxn((s) => s.flash);
  const [hit, setHit] = useState<string | null>(null), [fresh, setFresh] = useState<string | null>(null); // fresh = a barcode no item has yet
  const [hand, setHand] = useState(false), [making, setMaking] = useState(false), [q, setQ] = useState(""), [check, setCheck] = useState(false);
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
  const add = useCallback((p: ProductData, by: number) => setLines((l) => {
    const had = l.find((x) => x.productId === p.productId)?.qtyBase ?? 0;
    return [{ productId: p.productId, qtyBase: had + by }, ...l.filter((x) => x.productId !== p.productId)];
  }), []);
  const change = (id: string, by: number) => setLines((l) => l.map((x) => (x.productId === id ? { ...x, qtyBase: x.qtyBase + by } : x)).filter((x) => x.qtyBase > 0));
  const got = useCallback((p: ProductData) => {
    add(p, one(p)); beep(); setErr(null); setHit(productName(p, lang));
    clearTimeout(timer.current); timer.current = setTimeout(() => setHit(null), 1300);
  }, [add, lang]);
  const onCode = useCallback((code: string) => {
    if (!book) return;
    const id = findByBarcode(book, code);
    if (id) got(book.products.get(id)!); else { beep(false); setQ(""); setHit(null); setErr(null); setFresh(code); }
  }, [book, got]);
  // kept stable: a sheet takes the cursor back whenever its close action changes
  // an unknown code: look it up in the public product list on this phone (a suggestion only; the person decides)
  const [pub, setPub] = useState<{ code: string; p: PublicProduct | null } | null>(null);
  useEffect(() => { if (!fresh) return; let live = true; setPub(null); import("@/lib/catalogue").then((m) => m.publicMatch(fresh)).then((p) => { if (live) setPub({ code: fresh, p }); }).catch(() => live && setPub({ code: fresh, p: null })); return () => { live = false; }; }, [fresh]);
  const dated = (r: { productId: string; p: ProductData }) => r.p.expiryTracked || (bb?.byProduct.get(r.productId) ?? []).some((b) => !b.unbatched);
  const closeHand = useCallback(() => { setHand(false); setQ(""); }, []), closeMaking = useCallback(() => setMaking(false), []), closeCheck = useCallback(() => setCheck(false), []);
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
    try { await command({ k: "BARCODE_SET", productId: id, code: fresh }); const x = p ?? book.products.get(id); setFresh(null); setQ(""); if (x) got(x); }
    catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  const rows = lines.filter((l) => book.products.has(l.productId)).map((l) => ({ ...l, p: book.products.get(l.productId)! }));
  const total = rows.reduce((a, r) => a + lineTotal(r.qtyBase, r.p.ratePaise, r.p.rateBase), 0), count = rows.length, sale = mode === "sale";
  const next = () => {
    useTxn.setState({ ok: null });
    if (!sale && rows.length === 1) { open("stockin", { productId: rows[0].productId, qtyBase: rows[0].qtyBase }); useCart.setState({ sent: true }); return; } // one item: the usual sheet, with its cost and batch
    if (!sale) { setErr(null); setBatches({}); setWriting(null); setCheck(true); return; } open("sale", { lines: rows.map((r) => ({ productId: r.productId, qtyBase: r.qtyBase })) }); useCart.setState({ sent: true });
  };
  const list = rows.map((r) => `${qty(r.qtyBase, r.p)} ${productName(r.p, lang)}`).join(", ");
  const saveStock = async () => {
    setBusy(true); setErr(null);
    try {
      // one receipt per item, each with its batch in the same entry; the same ids on a retry, so nothing is added twice
      for (const [i, r] of rows.entries()) { const x = await shopCommands().receive({ draftId: `${opId.current}-${i}`, productId: r.productId, qtyBase: r.qtyBase, batch: batchInput(batches[r.productId] ?? { mode: "none" }) }); if (!x.ok) { setErr(problemText(x.problem, t)); setBusy(false); return; } }
      opId.current = uid(); useCart.setState({ lines: [] }); setCheck(false); flash(t({ en: "Stock added", hi: "माल जुड़ गया", bn: "মাল যোগ হয়েছে" }));
    } catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  const typed = digitsOnly(q) ? cleanBarcode(q) : null, typedId = typed ? findByBarcode(book, typed) : undefined;
  const useTyped = () => { if (!typed) return; closeHand(); onCode(typed); };
  const Pic = () => <span className="tz-pic" aria-hidden="true"><Package size={24} strokeWidth={1.7} /></span>;
  const pick = (go: (p: ProductData) => void) => <div className="tz-choose">{items.map((p) => <button key={p.productId} type="button" disabled={busy} onClick={() => go(p)}><Pic /><span>{productName(p, lang)}</span></button>)}</div>;

  return (
    <div className="tz-scan">
      <Camera onCode={onCode} paused={!!fresh || hand || making || check || !!cur} look={fresh ? "new" : hit ? "hit" : ""}
        note={fresh ? t({ en: "Not in your stock yet", hi: "यह अभी आपके माल में नहीं है", bn: "এটা এখনো তোমার মালে নেই" }) : hit ? t({ en: `${hit} added`, hi: `${hit} जुड़ गया`, bn: `${hit} যোগ হয়েছে` }) : t({ en: "Hold the barcode inside the frame", hi: "बारकोड को फ्रेम के अंदर रखो", bn: "বারকোড ফ্রেমের ভেতরে ধরো" })}>
        <div className="tz-modes" role="group" aria-label={t({ en: "What are you scanning for?", hi: "किसलिए स्कैन कर रहे हो?", bn: "কীসের জন্য স্ক্যান করছ?" })}>
          {([["sale", { en: "Sale", hi: "बेचा", bn: "বিক্রি" }], ["stockin", { en: "Stock in", hi: "माल आया", bn: "মাল এলো" }]] as const).map(([k, l]) => <button key={k} type="button" aria-pressed={mode === k} onClick={() => useCart.setState({ mode: k })}>{t(l)}</button>)}
        </div>
      </Camera>

      <section className="tz-basket" aria-label={t({ en: "Scanned items", hi: "स्कैन किया सामान", bn: "স্ক্যান করা জিনিস" })}>
        {fresh ? (
          <div className="tz-list">
            <h2>{t({ en: "New barcode. Which item is it?", hi: "नया बारकोड। यह कौन सा सामान है?", bn: "নতুন বারকোড। এটা কোন জিনিস?" })}</h2>
            <p className="tz-soft">{t({ en: "Choose once. Tarazu will know it next time.", hi: "एक बार चुनो। अगली बार Tarazu पहचान लेगा।", bn: "একবার বেছে নাও। পরের বার Tarazu চিনে নেবে।" })} <span className="num">{fresh}</span></p>
            <SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search item", hi: "सामान खोजो", bn: "জিনিস খোঁজো" })} />
            {err && <p role="alert" className="mt-2 font-semibold text-terracotta">{err}</p>}
            {pub?.code === fresh && pub.p && <div className="my-2 rounded-2xl border-2 border-gold/60 bg-gold-2/15 p-3">
              <p className="text-sm font-bold text-ink-3">{t({ en: "The public product list says this may be:", hi: "सार्वजनिक सामान सूची के अनुसार यह हो सकता है:", bn: "পাবলিক জিনিসের তালিকা বলছে এটা হতে পারে:" })}</p>
              <p className="text-lg font-bold">{pub.p.name}{pub.p.brand ? ` · ${pub.p.brand}` : ""}</p>
              <p className="text-sm text-ink-3">{t({ en: "Check the packet. You set the price; nothing is saved until you press Save.", hi: "पैकेट देख लो। भाव आप लिखोगे; सेव दबाने तक कुछ सेव नहीं होगा।", bn: "প্যাকেট দেখে নাও। দাম তুমি লিখবে; সেভ চাপার আগে কিছু সেভ হবে না।" })}</p>
              <button type="button" className="btn btn-yes mt-2 w-full" onClick={() => setMaking(true)}><PackagePlus size={22} />{t({ en: "Yes, make it a new item", hi: "हाँ, नया सामान बनाओ", bn: "হ্যাঁ, নতুন জিনিস বানাও" })}</button>
              <p className="mt-1 text-xs text-ink-3">Open Food Facts · ODbL</p></div>}
            <button type="button" className="btn btn-gold my-2 w-full" onClick={() => setMaking(true)}><PackagePlus size={22} />{t({ en: "It is a new item", hi: "यह नया सामान है", bn: "এটা নতুন জিনিস" })}</button>
            {pick((p) => void link(p.productId))}
            <button type="button" className="tz-skip" onClick={() => { setFresh(null); setQ(""); }}>{t({ en: "Skip this one", hi: "इसे छोड़ो", bn: "এটা বাদ দাও" })}</button>
          </div>
        ) : <>
          <div className="tz-basket-top"><h2>{count === 0 ? t({ en: "Ready to scan", hi: "स्कैन के लिए तैयार", bn: "স্ক্যানের জন্য তৈরি" }) : t({ en: `${count} ${count === 1 ? "item" : "items"}`, hi: `${nd(String(count))} सामान`, bn: `${nd(String(count))}টি জিনিস` })}</h2>
            <button type="button" className="tz-hand" onClick={() => { setQ(""); setHand(true); }}><Plus size={18} strokeWidth={2.4} />{t({ en: "No barcode", hi: "बारकोड नहीं", bn: "বারকোড নেই" })}</button></div>
          <div className="tz-list">
            {rows.map((r) => { const name = productName(r.p, lang), now = book.stock.get(r.productId)?.value ?? 0, u = unitWord(r.p.baseUnit === "pc" ? r.p.unitLabel : r.p.baseUnit === "g" ? "kg" : "L", lang); return (
              <div key={r.productId} className="tz-line"><Pic />
                <span className="min-w-0 flex-1 leading-tight"><strong className="block truncate">{name}</strong><span className="tz-soft num">{sale ? `${money(r.p.ratePaise)} / ${u}, ${money(lineTotal(r.qtyBase, r.p.ratePaise, r.p.rateBase))}` : t({ en: `${qty(now, r.p)} now, ${qty(now + r.qtyBase, r.p)} after`, hi: `अभी ${qty(now, r.p)}, बाद में ${qty(now + r.qtyBase, r.p)}`, bn: `এখন ${qty(now, r.p)}, পরে ${qty(now + r.qtyBase, r.p)}` })}</span></span>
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
        <form className="grid gap-3" onSubmit={(e) => { e.preventDefault(); if (typed) useTyped(); else if (q.trim() && items[0]) { got(items[0]); closeHand(); } }}>
          <SearchBox value={q} onChange={setQ} placeholder={t({ en: "Item name or barcode number", hi: "सामान का नाम या बारकोड नंबर", bn: "জিনিসের নাম বা বারকোড নম্বর" })} />
          {typed && <button type="submit" className="btn btn-yes">{typedId ? t({ en: `Add ${productName(book.products.get(typedId), lang)}`, hi: `${productName(book.products.get(typedId), lang)} जोड़ो`, bn: `${productName(book.products.get(typedId), lang)} যোগ করো` }) : t({ en: "Use this barcode number", hi: "यह बारकोड नंबर इस्तेमाल करो", bn: "এই বারকোড নম্বর ব্যবহার করো" })}</button>}
          {!typed && pick((p) => { got(p); closeHand(); })}
          {!typed && items.length === 0 && <p className="text-lg">{t({ en: "No item with this name.", hi: "इस नाम का सामान नहीं है।", bn: "এই নামে জিনিস নেই।" })}</p>}
          <button type="submit" hidden />
        </form>
      </Sheet>
      <Sheet open={making} onClose={closeMaking} title={t({ en: "New item", hi: "नया सामान", bn: "নতুন জিনিস" })}>
        {making && <ProductForm initialName={pub?.code === fresh && pub.p ? [pub.p.brand, pub.p.name].filter(Boolean).join(" ").slice(0, 80) : undefined} onDone={(id) => { setMaking(false); void link(id, getCore()?.book.products.get(id)); }} />}
      </Sheet>
      <Sheet open={check} onClose={closeCheck} title={t({ en: "Stock in", hi: "माल आया", bn: "মাল এলো" })}>
        {(() => {
          const ask = rows.find((r) => r.productId === writing) ?? rows.find((r) => dated(r) && !batches[r.productId]); // items with dates are asked one by one
          if (ask) return <div className="grid gap-3"><p className="text-lg font-bold">{qty(ask.qtyBase, ask.p)} {productName(ask.p, lang)}</p><BatchForm key={ask.productId} product={ask.p} value={batches[ask.productId]} onDone={(b) => { setBatches((s) => ({ ...s, [ask.productId]: b })); setWriting(null); }} onSkip={() => { setBatches((s) => ({ ...s, [ask.productId]: { mode: "none" } })); setWriting(null); }} /></div>;
          return <ReadBack say={t({ en: `Add to stock: ${list}. Is this right?`, hi: `माल में जोड़ना है: ${list}। सही है?`, bn: `মালে যোগ হবে: ${list}। ঠিক আছে?` })} onYes={saveStock} onNo={() => setCheck(false)} busy={busy} error={err}>
            {rows.map((r) => <button key={r.productId} type="button" disabled={busy} onClick={() => setWriting(r.productId)} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-4 py-2 text-left"><CalendarDays size={20} className="shrink-0 text-gold-deep" /><span className="min-w-0 flex-1"><b className="block truncate">{productName(r.p, lang)}</b><span className="block text-sm text-ink-3">{batchWords(batches[r.productId] ?? { mode: "none" }, bb?.batches, t, { lang, nd })}</span></span><ChevronRight size={20} className="shrink-0" /></button>)}
          </ReadBack>;
        })()}
      </Sheet>
    </div>
  );
}
