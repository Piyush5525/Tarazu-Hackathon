"use client";
// Batches and dates: what has passed, what is close, what has no date, what two phones disagree about, and what is running low.
import { useCallback, useEffect, useMemo, useState } from "react";
import { CalendarX2, ChevronRight, CircleCheck, Layers, Plus } from "lucide-react";
import { useT, type LT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { uid } from "@/core/ledger/device";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import type { BatchView } from "@/core/shop/batches";
import { PageHero } from "@/components/motion";
import { BatchDetail, batchName, BatchState } from "@/components/retail/batch";
import { ReadBack, SearchBox, Sheet } from "@/components/retail/primitives";
import { saveMessage } from "@/components/retail/forms";
import { useTxn } from "@/components/retail/Txn";
import { Speak } from "@/components/ui";
import { freshness, problemText, shopCommands, shopDay, useBatches } from "@/lib/shop";

type Tab = "expired" | "soon" | "nodate" | "all" | "disputed" | "low";
const TABS: { id: Tab; l: LT; none: LT }[] = [
  { id: "expired", l: { en: "Date passed", hi: "तारीख़ निकली", bn: "তারিখ পেরিয়েছে" }, none: { en: "Nothing in stock is past its date.", hi: "माल में किसी की तारीख़ नहीं निकली।", bn: "মালে কিছুর তারিখ পেরোয়নি।" } },
  { id: "soon", l: { en: "Next 30 days", hi: "अगले 30 दिन", bn: "আগামী ৩০ দিন" }, none: { en: "No written date falls in the next 30 days.", hi: "लिखी कोई तारीख़ अगले 30 दिन में नहीं है।", bn: "লেখা কোনো তারিখ আগামী ৩০ দিনে নেই।" } },
  { id: "nodate", l: { en: "No date", hi: "तारीख़ नहीं", bn: "তারিখ নেই" }, none: { en: "Every item with stock has its date written.", hi: "माल वाले हर सामान की तारीख़ लिखी है।", bn: "মালে থাকা সবকিছুর তারিখ লেখা আছে।" } },
  { id: "all", l: { en: "All batches", hi: "सब बैच", bn: "সব ব্যাচ" }, none: { en: "No batches yet. Write the batch and date when stock comes in.", hi: "अभी कोई बैच नहीं। माल आने पर बैच और तारीख़ लिखो।", bn: "এখনো ব্যাচ নেই। মাল এলে ব্যাচ ও তারিখ লেখো।" } },
  { id: "disputed", l: { en: "To settle", hi: "तय करना है", bn: "ঠিক করতে হবে" }, none: { en: "Nothing to settle. All phones agree.", hi: "तय करने को कुछ नहीं। सब फ़ोन एक जैसे हैं।", bn: "ঠিক করার কিছু নেই। সব ফোন একমত।" } },
  { id: "low", l: { en: "Running low", hi: "कम बचा", bn: "কম আছে" }, none: { en: "Nothing is running low.", hi: "कुछ भी कम नहीं है।", bn: "কিছু কম নেই।" } },
];

export default function Batches() {
  const t = useT(), book = useBook(), bb = useBatches(), role = useRole(), f = useFmt(), { qty, nd, lang } = f, open = useTxn((s) => s.open), flash = useTxn((s) => s.flash);
  const [tab, setTab] = useState<Tab | null>(null), [q, setQ] = useState(""), [sel, setSel] = useState<string | null>(null), [lots, setLots] = useState(false), [settle, setSettle] = useState<string | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [opId] = useState(uid);
  useEffect(() => { const w = new URLSearchParams(location.search).get("show"); if (TABS.some((x) => x.id === w)) setTab(w as Tab); }, []);
  const close = useCallback(() => setSel(null), []), closeLots = useCallback(() => setLots(false), []), closeSettle = useCallback(() => setSettle(null), []);
  const sets = useMemo(() => {
    if (!book || !bb) return null;
    const today = shopDay(), have = [...bb.batches.values()].filter((b) => book.products.has(b.productId)), left = have.filter((b) => b.qtyRemainingRaw > 0), of = (b: BatchView) => freshness(b, today), key = (b: BatchView) => of(b).date?.latest ?? "9999";
    const sort = (l: BatchView[]) => l.sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : a.productId < b.productId ? -1 : 1)), open = bb.conflicts.filter((c) => c.open && c.kind !== "barcode_identity");
    const bad = new Set(open.filter((c) => c.entity.startsWith("batch:")).map((c) => c.entity.split(":")[1]));
    return { expired: sort(left.filter((b) => of(b).state === "expired")), soon: sort(left.filter((b) => of(b).state === "soon")), nodate: left.filter((b) => of(b).state === "nodate"), all: sort(have.filter((b) => !b.unbatched)),
      disputed: have.filter((b) => bad.has(b.batchId) || of(b).state === "disputed"), exceed: open.filter((c) => c.kind === "batch_exceeds_stock"),
      low: [...book.products.values()].filter((p) => (book.stock.get(p.productId)?.value ?? 0) <= p.lowStockBase) };
  }, [book, bb]);
  if (!book || !bb || !sets) return null;
  const count: Record<Tab, number> = { expired: sets.expired.length, soon: sets.soon.length, nodate: sets.nodate.length, all: sets.all.length, disputed: sets.disputed.length + sets.exceed.length, low: sets.low.length };
  const cur: Tab = tab ?? (["expired", "disputed", "soon", "nodate"] as const).find((k) => count[k] > 0) ?? "all", T = TABS.find((x) => x.id === cur)!;
  const s = q.trim().toLowerCase(), hit = (id: string, lot?: string) => { const p = book.products.get(id); return !s || (!!p && [p.name, p.nameHi ?? "", lot ?? "", ...p.aliases].some((x) => x.toLowerCase().includes(s))); };
  const rows = cur === "low" ? [] : sets[cur].filter((b) => hit(b.productId, b.lot)), lows = cur === "low" ? sets.low.filter((p) => hit(p.productId)) : [], exceed = cur === "disputed" ? sets.exceed : [];
  const loose = sets.nodate.filter((b) => b.unbatched && !(bb.byProduct.get(b.productId) ?? []).some((x) => !x.unbatched) && !book.stock.get(b.productId)?.disputed).length;
  const act = async (go: () => Promise<{ ok: true } | { ok: false; problem: Parameters<typeof problemText>[0] }>, msg: string) => { setBusy(true); setErr(null); try { const r = await go(); if (r.ok) { setLots(false); setSettle(null); flash(msg); } else setErr(problemText(r.problem, t)); } catch (e) { setErr(saveMessage(e, t)); } setBusy(false); };
  const picked = sel ? bb.batches.get(sel) : undefined, exc = settle ? sets.exceed.find((c) => c.id === settle) : undefined;
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-3">
      <PageHero kind="paper" title={t({ en: "Batches and dates", hi: "बैच और तारीख़", bn: "ব্যাচ ও তারিখ" })} sub={t({ en: "From the dates written on your packs", hi: "आपके पैकेट पर लिखी तारीख़ों से", bn: "তোমার প্যাকেটে লেখা তারিখ থেকে" })}
        right={<Speak text={t({ en: `${count.expired} batches are past their date. ${count.soon} have a date in the next 30 days. ${count.nodate} have no date. ${count.disputed} need the owner to decide.`, hi: `${nd(String(count.expired))} बैच की तारीख़ निकल गई है। ${nd(String(count.soon))} की तारीख़ अगले 30 दिन में है। ${nd(String(count.nodate))} की तारीख़ नहीं लिखी। ${nd(String(count.disputed))} पर मालिक का फ़ैसला चाहिए।`, bn: `${nd(String(count.expired))}টি ব্যাচের তারিখ পেরিয়েছে। ${nd(String(count.soon))}টির তারিখ আগামী ৩০ দিনে। ${nd(String(count.nodate))}টির তারিখ নেই।` })} />} />
      <div className="grid grid-cols-3 gap-2" role="tablist">{TABS.map((x) => <button key={x.id} type="button" role="tab" aria-selected={cur === x.id} onClick={() => setTab(x.id)} className={`grid min-h-[72px] content-center rounded-2xl border-2 px-2 py-1 text-center leading-tight ${cur === x.id ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>
        <span className={`num text-2xl font-bold ${count[x.id] > 0 && (x.id === "expired" || x.id === "disputed") ? "text-terracotta" : ""}`}>{nd(String(count[x.id]))}</span><span className="text-sm font-bold">{t(x.l)}</span></button>)}</div>
      <SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search item or batch number", hi: "सामान या बैच नंबर खोजो", bn: "জিনিস বা ব্যাচ নম্বর খোঁজো" })} />
      {cur === "nodate" && role === "owner" && loose > 0 && <div className="card grid gap-2 p-4"><p className="font-semibold">{t({ en: `${loose} items have stock from before batches were written. Make one batch for each, then write its date from the pack.`, hi: `${nd(String(loose))} सामान का माल बैच लिखने से पहले का है। हर एक का एक बैच बनाओ, फिर पैकेट से तारीख़ लिखो।`, bn: `${nd(String(loose))}টি জিনিসের মাল ব্যাচ লেখার আগের। প্রতিটির একটা ব্যাচ বানাও, তারপর প্যাকেট থেকে তারিখ লেখো।` })}</p>
        <button type="button" className="btn btn-gold" onClick={() => { setErr(null); setLots(true); }}><Layers size={20} />{t({ en: "Make these batches", hi: "ये बैच बनाओ", bn: "এই ব্যাচ বানাও" })}</button></div>}
      {rows.length + lows.length + exceed.length === 0 && <div className="card flex items-center gap-3 p-5"><CircleCheck size={32} className="shrink-0 text-verdigris" /><p className="text-lg font-semibold">{s ? t({ en: "Nothing here with this name.", hi: "इस नाम का यहाँ कुछ नहीं।", bn: "এই নামে এখানে কিছু নেই।" }) : t(T.none)}</p></div>}
      {exceed.map((c) => { const pid = c.entity.slice("product-batches:".length), p = book.products.get(pid); if (!p) return null; const sum = (bb.byProduct.get(pid) ?? []).reduce((a, b) => a + Math.max(0, b.qtyRemainingRaw), 0); return (
        <div key={c.id} className="card grid gap-2 border-terracotta/40 p-4"><p className="text-lg font-bold">{productName(p, lang)}</p>
          <p>{t({ en: `The batches add up to ${qty(sum, p)}, but the stock figure is ${qty(book.stock.get(pid)?.value ?? 0, p)}. Nothing was changed. Count each batch to correct it.`, hi: `बैच का जोड़ ${qty(sum, p)} है, पर माल ${qty(book.stock.get(pid)?.value ?? 0, p)} है। कुछ बदला नहीं गया। हर बैच गिनकर सुधारो।`, bn: `ব্যাচের যোগ ${qty(sum, p)}, কিন্তু মাল ${qty(book.stock.get(pid)?.value ?? 0, p)}। কিছু বদলানো হয়নি। প্রতিটি ব্যাচ গুনে ঠিক করো।` })}</p>
          {(bb.byProduct.get(pid) ?? []).filter((b) => !b.unbatched && b.qtyRemainingRaw !== 0).map((b) => <button key={b.batchId} type="button" onClick={() => setSel(b.batchId)} className="flex min-h-12 items-center gap-2 rounded-xl border border-line bg-white px-3 py-2 text-left"><span className="min-w-0 flex-1">{batchName(b, t, f)}</span><b className="num">{qty(b.qtyRemainingRaw, p)}</b><ChevronRight size={18} /></button>)}
          {role === "owner" ? <button type="button" className="btn btn-ghost" onClick={() => { setErr(null); setSettle(c.id); }}>{t({ en: "I have seen it, keep as it is", hi: "देख लिया, जैसा है वैसा रखो", bn: "দেখেছি, এভাবেই থাক" })}</button> : <p className="text-sm font-semibold">{t({ en: "Only the owner can decide this.", hi: "इस पर सिर्फ़ मालिक फ़ैसला करेगा।", bn: "এটা শুধু মালিক ঠিক করবেন।" })}</p>}
        </div>); })}
      {rows.slice(0, 200).map((b) => { const p = book.products.get(b.productId)!; return (
        <button key={b.batchId} type="button" onClick={() => setSel(b.batchId)} disabled={b.unbatched} className="card flex min-h-[72px] items-center gap-3 p-3 text-left disabled:opacity-100" data-batch={b.batchId}>
          <span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{productName(p, lang)}</span><span className="block text-sm text-ink-3">{batchName(b, t, f)}</span></span>
          <span className="shrink-0 text-right"><span className="num block text-xl font-bold">{qty(b.qtyRemainingRaw, p)}</span><span className="text-sm"><BatchState b={b} /></span></span>
        </button>); })}
      {lows.map((p) => <div key={p.productId} className="card flex min-h-[72px] items-center gap-3 p-3"><span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{productName(p, lang)}</span><span className="num block text-sm text-terracotta">{t({ en: `${qty(book.stock.get(p.productId)?.value ?? 0, p)} left, your mark is ${qty(p.lowStockBase, p)}`, hi: `${qty(book.stock.get(p.productId)?.value ?? 0, p)} बचा, आपकी सीमा ${qty(p.lowStockBase, p)}`, bn: `${qty(book.stock.get(p.productId)?.value ?? 0, p)} আছে, তোমার সীমা ${qty(p.lowStockBase, p)}` })}</span></span>
        <button type="button" className="btn btn-ink shrink-0" onClick={() => open("stockin", { productId: p.productId })}><Plus size={20} />{t({ en: "Stock in", hi: "माल आया", bn: "মাল এলো" })}</button></div>)}
      {cur === "expired" && rows.length > 0 && <p className="flex items-start gap-2 px-1 text-sm text-ink-3"><CalendarX2 size={18} className="mt-0.5 shrink-0" />{t({ en: "Tarazu does not let these be sold. Open a batch to take it out of stock.", hi: "तराज़ू इन्हें बिकने नहीं देता। माल से हटाने के लिए बैच खोलो।", bn: "তারাজু এগুলো বিক্রি করতে দেয় না। মাল থেকে সরাতে ব্যাচ খোলো।" })}</p>}
      <Sheet open={!!picked} onClose={close} title={picked ? productName(book.products.get(picked.productId), lang) : ""} wide>{picked && <BatchDetail key={picked.batchId} batchId={picked.batchId} />}</Sheet>
      <Sheet open={lots} onClose={closeLots} title={t({ en: "Make batches", hi: "बैच बनाओ", bn: "ব্যাচ বানাও" })}><ReadBack busy={busy} error={err} onNo={closeLots} say={t({ en: `Make one batch each for ${loose} items, with the stock they have now and no date. No stock figure changes. Is this right?`, hi: `${nd(String(loose))} सामान का एक-एक बैच बनाना है, अभी के माल के साथ, बिना तारीख़। माल की गिनती नहीं बदलेगी। सही है?`, bn: `${nd(String(loose))}টি জিনিসের একটা করে ব্যাচ, এখনকার মাল নিয়ে, তারিখ ছাড়া। মালের সংখ্যা বদলাবে না। ঠিক আছে?` })} onYes={() => act(() => shopCommands().applyOpeningLots(), t({ en: "Batches made", hi: "बैच बन गए", bn: "ব্যাচ তৈরি" }))} /></Sheet>
      <Sheet open={!!exc} onClose={closeSettle} title={t({ en: "Keep as it is", hi: "जैसा है वैसा रखो", bn: "এভাবেই থাক" })}>{exc && <ReadBack busy={busy} error={err} onNo={closeSettle} say={t({ en: "You have seen that the batches and the stock figure differ, and keep both as they are. Is this right?", hi: "आपने देखा कि बैच और माल का आँकड़ा अलग है, और दोनों वैसे ही रख रहे हैं। सही है?", bn: "আপনি দেখেছেন ব্যাচ আর মালের সংখ্যা আলাদা, দুটোই যেমন আছে রাখছেন। ঠিক আছে?" })}
        onYes={() => act(async () => { await command({ k: "RESOLUTION", entity: exc.entity, decision: "ack", resolves: exc.memberIds.slice(0, 40) }, { opId }); return { ok: true }; }, t({ en: "Saved", hi: "सेव हो गया", bn: "সেভ হয়েছে" }))} />}</Sheet>
    </div>
  );
}
