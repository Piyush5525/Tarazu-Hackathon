"use client";
import { useMemo, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ClipboardList, FileSpreadsheet, Pencil, Plus, TriangleAlert } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { productName, unitWord, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { toBase } from "@/core/ledger/money";
import { uid } from "@/core/ledger/device";
import { Field, inputCls, Keypad, ReadBack, SearchBox, Sheet } from "@/components/retail/primitives";
import { ProductForm, saveMessage } from "@/components/retail/forms";
import { useTxn } from "@/components/retail/Txn";
import { useStore } from "@/lib/store";
import { PageHero, Reveal, StageChip } from "@/components/motion";
import ItemBarcodes from "@/components/tarazu/ItemBarcodes";

export default function Stock() {
  const t = useT(), book = useBook(), role = useRole(), { qty, money, lang, nd } = useFmt();
  const [q, setQ] = useState(""), [form, setForm] = useState<"new" | string | null>(null), [sel, setSel] = useState<string | null>(null);
  const items = useMemo(() => {
    if (!book) return [];
    const s = q.trim().toLowerCase();
    return [...book.products.values()].filter((p) => !s || [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases].some((x) => x.toLowerCase().includes(s))).sort((a, b) => a.name.localeCompare(b.name));
  }, [book, q]);
  if (!book) return null;
  const p = sel ? book.products.get(sel) : undefined;
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-3">
      <PageHero kind="boxes" title={t({ en: "Stock", hi: "माल", bn: "মাল" })} sub={t({ en: "What is left in the shop", hi: "दुकान में कितना बचा है", bn: "দোকানে কতটা বাকি" })} />
      <div className="flex gap-2"><div className="min-w-0 flex-1"><SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search item", hi: "सामान खोजो", bn: "জিনিস খোঁজো" })} /></div>
        <button className="btn btn-gold shrink-0" onClick={() => setForm("new")}><Plus size={22} />{t({ en: "Item", hi: "सामान", bn: "জিনিস" })}</button></div>
      {role === "owner" && <Link href="/import" className="btn btn-ghost"><FileSpreadsheet size={22} />{t({ en: "Bring in Excel / CSV", hi: "Excel / CSV से लाओ", bn: "Excel / CSV থেকে আনো" })}</Link>}
      {items.length === 0 && <p className="rounded-2xl bg-ivory-2 p-4 text-lg">{t({ en: "No items yet. Tap “Item” to add your first one.", hi: "अभी कोई सामान नहीं। पहला सामान जोड़ने के लिए “सामान” दबाओ।", bn: "এখনো জিনিস নেই। প্রথম জিনিস যোগ করতে “জিনিস” চাপো।" })}</p>}
      {items.map((it) => {
        const s = book.stock.get(it.productId), v = s?.value ?? it.openingBase ?? 0, low = v <= it.lowStockBase;
        return (
          <button key={it.productId} onClick={() => setSel(it.productId)} className="card flex min-h-[72px] items-center gap-3 p-3 text-left">
            <span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{productName(it, lang)}</span>
              <span className="text-sm text-ink-3">{money(it.ratePaise)} / {unitWord(it.baseUnit === "pc" ? it.unitLabel : it.baseUnit === "g" ? "kg" : "L", lang)}</span></span>
            <span className="shrink-0 text-right"><span className={`num block text-xl font-bold sm:text-2xl ${v < 0 ? "text-terracotta" : ""}`}>{qty(v, it)}</span>
              {s?.disputed ? <span className="chip chip-warn"><TriangleAlert size={14} />{t({ en: "disputed", hi: "विवाद", bn: "বিবাদ" })}</span> : v < 0 ? <span className="chip chip-warn"><AlertTriangle size={14} />{t({ en: "oversold", hi: "ज़्यादा बिका", bn: "বেশি বিক্রি" })}</span> : low ? <span className="chip chip-warn"><AlertTriangle size={14} />{t({ en: "low", hi: "कम", bn: "কম" })}</span> : null}</span>
          </button>
        );
      })}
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
  const opId = useState(uid)[0];
  const cf = book.conflicts.filter((c) => c.entity === `stock:${id}`);
  const base = txt ? toBase(p.baseUnit, txt, p.baseUnit === "g" ? "kg" : p.baseUnit === "ml" ? "l" : "pc") : null;
  const now = s?.value ?? 0;
  const run = async (data: Parameters<typeof command>[0], reason?: string) => { setBusy(true); try { await command(data, { opId, reason }); setMode("view"); setTxt(""); setStep(0); setBusy(false); } catch (e) { setErr(saveMessage(e, t)); setBusy(false); } };
  const hist = book.events.filter((e) => { const d = e.data; return (d.k === "SALE" && d.lines.some((l) => l.productId === id)) || ("productId" in d && d.productId === id); }).reverse().slice(0, 25);
  if (mode !== "view") {
    const isCount = mode === "count";
    if (step === 0) return (
      <div className="grid gap-3"><p className="text-lg font-semibold">{isCount ? t({ en: "Count the shelf. How many are there now?", hi: "गिनकर बताओ: अभी कितना है?", bn: "গুনে বলো: এখন কতটা আছে?" }) : t({ en: "How many?", hi: "कितना?", bn: "কতটা?" })} ({p.baseUnit === "g" ? "kg" : p.baseUnit === "ml" ? "L" : p.unitLabel})</p>
        {!isCount && <div className="grid grid-cols-2 gap-2">{(["damaged", "return"] as const).map((w) => <button key={w} onClick={() => { setWhy(w); setSign(w === "return" ? 1 : -1); }} aria-pressed={why === w} className={`min-h-14 rounded-2xl border-2 font-bold ${why === w ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{w === "damaged" ? t({ en: "Damaged / lost", hi: "ख़राब / खोया", bn: "নষ্ট / হারানো" }) : t({ en: "Customer returned", hi: "ग्राहक ने लौटाया", bn: "গ্রাহক ফেরত দিল" })}</button>)}</div>}
        <div className="num rounded-2xl border border-line bg-white p-3 text-4xl font-bold">{txt ? nd(txt) : "0"}</div>
        <Keypad value={txt} onChange={setTxt} decimal={p.baseUnit !== "pc"} big />
        <button className="btn btn-gold btn-xl" disabled={base === null || (!isCount && !base)} onClick={() => setStep(1)}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button>
        <button className="btn btn-ghost" onClick={() => { setMode("view"); setTxt(""); }}>{t({ en: "Cancel", hi: "रद्द", bn: "বাতিল" })}</button></div>
    );
    const say = isCount
      ? t({ en: `You counted ${qty(base!, p)} of ${productName(p, lang)}. The book says ${qty(now, p)}. Save your count?`, hi: `आपने ${productName(p, lang)} ${qty(base!, p)} गिना। खाते में ${qty(now, p)} है। गिनती सेव करें?`, bn: `আপনি ${productName(p, lang)} ${qty(base!, p)} গুনেছেন। খাতায় ${qty(now, p)}। সেভ করবেন?` })
      : t({ en: `${why === "damaged" ? "Remove" : "Add back"} ${qty(base!, p)} of ${productName(p, lang)}. Stock becomes ${qty(now + sign * base!, p)}. Right?`, hi: `${productName(p, lang)} ${qty(base!, p)} ${why === "damaged" ? "घटाना" : "वापस जोड़ना"} है। माल ${qty(now + sign * base!, p)} होगा। सही है?`, bn: `${productName(p, lang)} ${qty(base!, p)} ${why === "damaged" ? "কমানো" : "ফেরত যোগ"}। মাল ${qty(now + sign * base!, p)} হবে। ঠিক?` });
    return <ReadBack say={say} busy={busy} error={err} onNo={() => setStep(0)} onYes={() => run(isCount ? { k: "STOCK_COUNT", productId: id, countedBase: base! } : { k: "STOCK_ADJUST", productId: id, deltaBase: sign * base!, why }, note || undefined)}>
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
      <ItemBarcodes id={id} />
      <h3 className="text-lg font-semibold">{t({ en: "History of this item", hi: "इस सामान का हिसाब", bn: "এই জিনিসের হিসাব" })}</h3>
      {hist.map((e) => <div key={e.id} className="rounded-xl border border-line bg-white p-2 text-sm"><p className="font-semibold">{describe(e, book, lang, nd).title}</p><p className="text-ink-3">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })} · {e.deviceName}</p></div>)}
      <span className="hidden">{money(0)}</span>
    </div>
  );
}
