"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, CalendarDays, ChevronRight, ClipboardList, FileSpreadsheet, Pencil, Plus, TriangleAlert } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { productName, unitWord, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { toBase } from "@/core/ledger/money";
import { uid } from "@/core/ledger/device";
import { findByBarcode } from "@/core/ledger/barcode";
import { Field, inputCls, Keypad, ReadBack, SearchBox, Sheet } from "@/components/retail/primitives";
import { ProductForm, saveMessage } from "@/components/retail/forms";
import { useMore } from "@/components/retail/more";
import { useTxn } from "@/components/retail/Txn";
import { useStore } from "@/lib/store";
import { PageHero } from "@/components/motion";
import { BatchDetail, batchName, BatchState } from "@/components/retail/batch";
import { problemText, shopCommands, freshness, shopDay, useBatches } from "@/lib/shop";
import ItemBarcodes from "@/components/tarazu/ItemBarcodes";

const names = new Intl.Collator(); // the same order as localeCompare, many times faster on a long list
export default function Stock() {
  const t = useT(), book = useBook(), role = useRole(), { qty, money, lang, nd } = useFmt();
  const [q, setQ] = useState(""), [form, setForm] = useState<"new" | string | null>(null), [sel, setSel] = useState<string | null>(null);
  const items = useMemo(() => {
    if (!book) return [];
    const s = q.trim().toLowerCase();
    return [...book.products.values()].filter((p) => !s || [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases].some((x) => x.toLowerCase().includes(s))).sort((a, b) => names.compare(a.name, b.name));
  }, [book, q]);
  const bb = useBatches(), dates = useMemo(() => {
    const today = shopDay(), gone = new Map<string, number>(); let soon = 0, passed = 0;
    for (const b of bb?.batches.values() ?? []) { if (b.qtyRemainingRaw <= 0) continue; const x = freshness(b, today); if (x.state === "soon") soon++; if (x.state === "expired") { passed++; gone.set(b.productId, (gone.get(b.productId) ?? 0) + b.qtyRemainingRaw); } }
    return { soon, passed, gone, open: bb?.conflicts.filter((c) => c.open && c.kind !== "barcode_identity").length ?? 0 };
  }, [bb]);
  const typed = q.replace(/\s/g, ""), byCode = book && /^\d{6,14}$/.test(typed) ? findByBarcode(book, typed) : undefined;
  const { shown, more } = useMore(byCode && !items.some((p) => p.productId === byCode) ? [book!.products.get(byCode)!, ...items] : items, q);
  if (!book) return null;
  const p = sel ? book.products.get(sel) : undefined;
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-3">
      <PageHero kind="boxes" title={t({ en: "Stock", hi: "माल", bn: "মাল" })} sub={t({ en: "What is left in the shop", hi: "दुकान में कितना बचा है", bn: "দোকানে কতটা বাকি" })} />
      <div className="flex gap-2"><div className="min-w-0 flex-1"><SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search item or barcode", hi: "सामान या बारकोड खोजो", bn: "জিনিস বা বারকোড খোঁজো" })} /></div>
        <button className="btn btn-gold shrink-0" onClick={() => setForm("new")}><Plus size={22} />{t({ en: "Item", hi: "सामान", bn: "জিনিস" })}</button></div>
      {role === "owner" && <Link href="/import" className="btn btn-ghost"><FileSpreadsheet size={22} />{t({ en: "Bring in Excel / CSV", hi: "Excel / CSV से लाओ", bn: "Excel / CSV থেকে আনো" })}</Link>}
      <Link href="/stock/batches" className="card flex min-h-[72px] items-center gap-3 p-4"><CalendarDays size={26} className="shrink-0 text-gold-deep" /><span className="min-w-0 flex-1"><b className="block text-lg">{t({ en: "Batches and dates", hi: "बैच और तारीख़", bn: "ব্যাচ ও তারিখ" })}</b>
        <span className={`text-sm ${dates.passed + dates.open > 0 ? "font-bold text-terracotta" : "text-ink-3"}`}>{[dates.passed > 0 ? t({ en: `${dates.passed} past the date`, hi: `${nd(String(dates.passed))} की तारीख़ निकली`, bn: `${nd(String(dates.passed))}টির তারিখ পেরিয়েছে` }) : "", dates.soon > 0 ? t({ en: `${dates.soon} in the next 30 days`, hi: `${nd(String(dates.soon))} अगले 30 दिन में`, bn: `${nd(String(dates.soon))}টি আগামী ৩০ দিনে` }) : "", dates.open > 0 ? t({ en: `${dates.open} to settle`, hi: `${nd(String(dates.open))} तय करने हैं`, bn: `${nd(String(dates.open))}টি ঠিক করতে হবে` }) : ""].filter(Boolean).join(", ") || t({ en: "Nothing close to its date", hi: "किसी की तारीख़ पास नहीं", bn: "কিছুর তারিখ কাছে নেই" })}</span></span><ChevronRight size={22} className="shrink-0" /></Link>
      {shown.length === 0 && <p className="rounded-2xl bg-ivory-2 p-4 text-lg">{t({ en: "No items yet. Tap “Item” to add your first one.", hi: "अभी कोई सामान नहीं। पहला सामान जोड़ने के लिए “सामान” दबाओ।", bn: "এখনো জিনিস নেই। প্রথম জিনিস যোগ করতে “জিনিস” চাপো।" })}</p>}
      {shown.map((it) => {
        const s = book.stock.get(it.productId), v = s?.value ?? it.openingBase ?? 0, low = v <= it.lowStockBase;
        return (
          <button key={it.productId} onClick={() => setSel(it.productId)} className="card flex min-h-[72px] items-center gap-3 p-3 text-left">
            <span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{productName(it, lang)}</span>
              <span className="text-sm text-ink-3">{money(it.ratePaise)} / {unitWord(it.baseUnit === "pc" ? it.unitLabel : it.baseUnit === "g" ? "kg" : "L", lang)}</span></span>
            <span className="shrink-0 text-right"><span className={`num block text-xl font-bold sm:text-2xl ${v < 0 ? "text-terracotta" : ""}`}>{qty(v, it)}</span>
              {s?.disputed ? <span className="chip chip-warn"><TriangleAlert size={14} />{t({ en: "disputed", hi: "विवाद", bn: "বিবাদ" })}</span> : v < 0 ? <span className="chip chip-warn"><AlertTriangle size={14} />{t({ en: "oversold", hi: "ज़्यादा बिका", bn: "বেশি বিক্রি" })}</span> : low ? <span className="chip chip-warn"><AlertTriangle size={14} />{t({ en: "low", hi: "कम", bn: "কম" })}</span> : null}{(dates.gone.get(it.productId) ?? 0) > 0 && <span className="block text-sm font-bold text-terracotta">{t({ en: `${qty(dates.gone.get(it.productId)!, it)} past date`, hi: `${qty(dates.gone.get(it.productId)!, it)} की तारीख़ निकली`, bn: `${qty(dates.gone.get(it.productId)!, it)} তারিখ পেরিয়েছে` })}</span>}</span>
          </button>
        );
      })}
      {more}
      <Sheet open={form !== null} onClose={() => setForm(null)} title={form === "new" ? t({ en: "New item", hi: "नया सामान", bn: "নতুন জিনিস" }) : t({ en: "Edit item", hi: "सामान बदलो", bn: "জিনিস বদলাও" })}>
        {form !== null && <ProductForm existing={form === "new" ? undefined : book.products.get(form)} onDone={() => setForm(null)} />}
      </Sheet>
      <Sheet open={!!p} onClose={() => setSel(null)} title={p ? productName(p, lang) : ""} wide>{p && <Detail id={p.productId} edit={() => { setForm(p.productId); setSel(null); }} />}</Sheet>
      <span className="hidden">{nd("")}{role}</span>
    </div>
  );
}

function Detail({ id, edit }: { id: string; edit: () => void }) {
  const t = useT(), book = useBook()!, { qty, money, nd } = useFmt(), lang = useStore((s) => s.lang), open = useTxn((s) => s.open);
  const p = book.products.get(id)!, s = book.stock.get(id);
  const [mode, setMode] = useState<"view" | "count" | "adjust">("view");
  const [txt, setTxt] = useState(""), [why, setWhy] = useState<"return" | "damaged">("damaged"), [sign, setSign] = useState(1), [step, setStep] = useState(0), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [note, setNote] = useState("");
  const [opId, setOpId] = useState(uid), bb = useBatches(), [inBatch, setInBatch] = useState<string | null>(null), [one, setOne] = useState<string | null>(null);
  const list = (bb?.byProduct.get(id) ?? []), tracked = list.some((b) => !b.unbatched), held = list.filter((b) => !b.unbatched).reduce((a, b) => a + Math.max(0, b.qtyRemainingRaw), 0);
  const cf = book.conflicts.filter((c) => c.entity === `stock:${id}`);
  const base = txt ? toBase(p.baseUnit, txt, p.baseUnit === "g" ? "kg" : p.baseUnit === "ml" ? "l" : "pc") : null;
  const now = s?.value ?? 0;
  const run = async (data: Parameters<typeof command>[0], reason?: string) => { setBusy(true); try { await command(data, { opId, reason }); setOpId(uid()); setMode("view"); setTxt(""); setStep(0); setBusy(false); } catch (e) { setErr(saveMessage(e, t)); setBusy(false); } };
  const hist = book.events.filter((e) => { const d = e.data; return (d.k === "SALE" && d.lines.some((l) => l.productId === id)) || ("productId" in d && d.productId === id); }).reverse().slice(0, 25);
  /** an item with batches: the packs come out of, or go back into, the batch they belong to, so batches and stock never drift apart */
  const viaBatch = async () => { setBusy(true); setErr(null); try { const r = why === "return" ? await shopCommands().returnToStock({ returnId: opId, productId: id, qtyBase: base!, batchId: inBatch! }) : await shopCommands().writeOff({ opId, productId: id, batchId: inBatch!, qtyBase: base!, why: "damaged", reason: note || undefined }); if (r.ok) { setOpId(uid()); setMode("view"); setTxt(""); setStep(0); setInBatch(null); } else setErr(problemText(r.problem, t)); } catch (e) { setErr(saveMessage(e, t)); } setBusy(false); };
  if (one) return <BatchDetail batchId={one} onBack={() => setOne(null)} />;
  if (mode !== "view") {
    const isCount = mode === "count";
    if (step === 0) return (
      <div className="grid gap-3"><p className="text-lg font-semibold">{isCount ? t({ en: "Count the shelf. How many are there now?", hi: "गिनकर बताओ: अभी कितना है?", bn: "গুনে বলো: এখন কতটা আছে?" }) : t({ en: "How many?", hi: "कितना?", bn: "কতটা?" })} ({p.baseUnit === "g" ? "kg" : p.baseUnit === "ml" ? "L" : p.unitLabel})</p>
        {!isCount && <div className="grid grid-cols-2 gap-2">{(["damaged", "return"] as const).map((w) => <button key={w} onClick={() => { setWhy(w); setSign(w === "return" ? 1 : -1); }} aria-pressed={why === w} className={`min-h-14 rounded-2xl border-2 font-bold ${why === w ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{w === "damaged" ? t({ en: "Damaged / lost", hi: "ख़राब / खोया", bn: "নষ্ট / হারানো" }) : t({ en: "Customer returned", hi: "ग्राहक ने लौटाया", bn: "গ্রাহক ফেরত দিল" })}</button>)}</div>}
        {!isCount && tracked && <div className="grid gap-2" role="radiogroup"><p className="text-sm font-bold text-ink-2">{t({ en: "Which batch?", hi: "किस बैच का?", bn: "কোন ব্যাচের?" })}</p>{list.filter((b) => why === "return" ? !b.unbatched : b.qtyRemainingRaw > 0).slice(0, 12).map((b) => <button key={b.batchId} type="button" role="radio" aria-checked={inBatch === b.batchId} onClick={() => setInBatch(b.batchId)} className={`flex min-h-14 items-center gap-2 rounded-2xl border-2 px-3 py-2 text-left ${inBatch === b.batchId ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}><span className="min-w-0 flex-1 font-bold">{batchName(b, t, { lang, nd })}</span><span className="num shrink-0">{qty(b.qtyRemainingRaw, p)}</span></button>)}</div>}
        <div className="num rounded-2xl border border-line bg-white p-3 text-4xl font-bold">{txt ? nd(txt) : "0"}</div>
        {isCount && tracked && base !== null && base < held && <p role="alert" className="rounded-xl bg-terracotta/10 p-3 font-semibold text-terracotta">{t({ en: `The batches of this item add up to ${qty(held, p)}. To write a smaller count, count each batch: go back and open the batch.`, hi: `इस सामान के बैच का जोड़ ${qty(held, p)} है। कम गिनती लिखने के लिए हर बैच गिनो: वापस जाकर बैच खोलो।`, bn: `এই জিনিসের ব্যাচের যোগ ${qty(held, p)}। কম লিখতে প্রতিটি ব্যাচ গোনো: ফিরে গিয়ে ব্যাচ খোলো।` })}</p>}
        {!isCount && why === "damaged" && inBatch && base !== null && base > Math.max(0, list.find((b) => b.batchId === inBatch)?.qtyRemainingRaw ?? 0) && <p role="alert" className="font-semibold text-terracotta">{problemText("batch_not_enough", t)}</p>}
        <Keypad value={txt} onChange={setTxt} decimal={p.baseUnit !== "pc"} big />
        <button className="btn btn-gold btn-xl" disabled={base === null || (!isCount && !base) || (isCount && tracked && base < held) || (!isCount && tracked && (!inBatch || (why === "damaged" && base > Math.max(0, list.find((b) => b.batchId === inBatch)?.qtyRemainingRaw ?? 0))))} onClick={() => setStep(1)}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button>
        <button className="btn btn-ghost" onClick={() => { setMode("view"); setTxt(""); }}>{t({ en: "Cancel", hi: "रद्द", bn: "বাতিল" })}</button></div>
    );
    const say = isCount
      ? t({ en: `You counted ${qty(base!, p)} of ${productName(p, lang)}. The book says ${qty(now, p)}. Save your count?`, hi: `आपने ${productName(p, lang)} ${qty(base!, p)} गिना। खाते में ${qty(now, p)} है। गिनती सेव करें?`, bn: `আপনি ${productName(p, lang)} ${qty(base!, p)} গুনেছেন। খাতায় ${qty(now, p)}। সেভ করবেন?` })
      : t({ en: `${why === "damaged" ? "Remove" : "Add back"} ${qty(base!, p)} of ${productName(p, lang)}. Stock becomes ${qty(now + sign * base!, p)}. Right?`, hi: `${productName(p, lang)} ${qty(base!, p)} ${why === "damaged" ? "घटाना" : "वापस जोड़ना"} है। माल ${qty(now + sign * base!, p)} होगा। सही है?`, bn: `${productName(p, lang)} ${qty(base!, p)} ${why === "damaged" ? "কমানো" : "ফেরত যোগ"}। মাল ${qty(now + sign * base!, p)} হবে। ঠিক?` });
    return <ReadBack say={say} busy={busy} error={err} onNo={() => setStep(0)} onYes={() => !isCount && tracked && inBatch && !list.find((b) => b.batchId === inBatch)?.unbatched ? viaBatch() : run(isCount ? { k: "STOCK_COUNT", productId: id, countedBase: base! } : { k: "STOCK_ADJUST", productId: id, deltaBase: sign * base!, why }, note || undefined)}>
      <Field label={t({ en: "Reason (optional)", hi: "वजह (ज़रूरी नहीं)", bn: "কারণ (না দিলেও চলবে)" })}><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field></ReadBack>;
  }
  return (
    <div className="grid gap-3">
      <div className="flex items-end justify-between rounded-2xl bg-ink p-4 text-ivory"><span className="num text-4xl font-bold">{qty(now, p)}</span>{s?.disputed && <span className="chip chip-warn">{t({ en: "disputed: last sure figure", hi: "विवाद: आख़िरी पक्का आँकड़ा", bn: "বিবাদ: শেষ নিশ্চিত সংখ্যা" })}</span>}</div>
      {cf.some((c) => c.open) && <a href="/review" className="rounded-2xl bg-terracotta/10 p-3 font-bold text-terracotta">{t({ en: "Two different counts are waiting for the owner. Open Review.", hi: "दो अलग गिनतियाँ मालिक के फ़ैसले का इंतज़ार कर रही हैं। जाँच खोलो।", bn: "দুটো আলাদা গোনা মালিকের অপেক্ষায়। যাচাই খোলো।" })}</a>}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn btn-ink" onClick={() => open("stockin", { productId: id })}><Plus size={22} />{t({ en: "Stock in", hi: "माल आया", bn: "মাল এলো" })}</button>
        <button className="btn btn-gold" onClick={() => setMode("count")}><ClipboardList size={22} />{t({ en: "I counted", hi: "मैंने गिना", bn: "আমি গুনেছি" })}</button>
        <button className="btn btn-ghost" onClick={() => setMode("adjust")}>{t({ en: "Damaged / returned", hi: "ख़राब / वापसी", bn: "নষ্ট / ফেরত" })}</button>
        <button className="btn btn-ghost" onClick={edit}><Pencil size={20} />{t({ en: "Edit price / name", hi: "भाव / नाम बदलो", bn: "দাম / নাম বদলাও" })}</button>
      </div>
      {list.length > 0 && tracked && <div className="grid gap-2"><h3 className="text-lg font-semibold">{t({ en: "Batches", hi: "बैच", bn: "ব্যাচ" })}</h3>
        {[...list].filter((b) => b.qtyRemainingRaw !== 0).sort((a, b) => ((freshness(a, shopDay()).date?.latest ?? "9999") < (freshness(b, shopDay()).date?.latest ?? "9999") ? -1 : 1)).map((b) => <button key={b.batchId} type="button" disabled={b.unbatched} onClick={() => setOne(b.batchId)} className="flex min-h-14 items-center gap-3 rounded-2xl border border-line bg-white px-3 py-2 text-left disabled:opacity-100"><span className="min-w-0 flex-1"><b className="block">{batchName(b, t, { lang, nd })}</b><span className="text-sm"><BatchState b={b} /></span></span><b className="num shrink-0">{qty(b.qtyRemainingRaw, p)}</b>{!b.unbatched && <ChevronRight size={18} className="shrink-0" />}</button>)}
        {list.some((b) => !b.unbatched && b.qtyRemainingRaw === 0) && <details className="rounded-2xl border border-line bg-white px-3 py-2"><summary className="flex min-h-12 cursor-pointer items-center font-bold">{t({ en: "Finished batches", hi: "ख़त्म हुए बैच", bn: "শেষ হওয়া ব্যাচ" })}</summary>{list.filter((b) => !b.unbatched && b.qtyRemainingRaw === 0).slice(0, 20).map((b) => <button key={b.batchId} type="button" className="flex min-h-12 w-full items-center justify-between gap-2 text-left" onClick={() => setOne(b.batchId)}><span>{batchName(b, t, { lang, nd })}</span><ChevronRight size={18} /></button>)}</details>}</div>}
      <ItemBarcodes id={id} />
      <h3 className="text-lg font-semibold">{t({ en: "History of this item", hi: "इस सामान का हिसाब", bn: "এই জিনিসের হিসাব" })}</h3>
      {hist.map((e) => <div key={e.id} className="rounded-xl border border-line bg-white p-2 text-sm"><p className="font-semibold">{describe(e, book, lang, nd).title}</p><p className="text-ink-3">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {e.deviceName}</p></div>)}
      <span className="hidden">{money(0)}</span>
    </div>
  );
}
