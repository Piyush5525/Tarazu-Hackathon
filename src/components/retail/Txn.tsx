"use client";
import { ArrowRight, Plus, Trash2, UserPlus, PackagePlus } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { buildMoney, buildSale, buildStockIn, dueAfter, priceLines, type LineIn } from "@/core/ledger/commands";
import { uid } from "@/core/ledger/device";
import { productName, unitWord, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { parseRupees, toBase } from "@/core/ledger/money";
import type { Projection } from "@/core/ledger/project";
import type { ProductData } from "@/core/ledger/types";
import { Keypad, ReadBack, SearchBox, Sheet } from "./primitives";
import { NewCustomerForm, ProductForm, saveMessage } from "./forms";

export type TxnKind = "sale" | "stockin" | "credit" | "payment";
export type Draft = { customerId?: string; lines?: LineIn[]; paid?: "full" | "none" | number; amountPaise?: number; productId?: string; qtyBase?: number; confirm?: boolean; note?: string };
export const useTxn = create<{ cur: { kind: TxnKind; draft: Draft; key: number } | null; open: (kind: TxnKind, draft?: Draft) => void; close: () => void; ok: string | null; flash: (m: string) => void }>((set) => ({
  cur: null, ok: null,
  open: (kind, draft = {}) => set({ cur: { kind, draft, key: Date.now() } }),
  close: () => set({ cur: null }),
  flash: (m) => { set({ ok: m }); setTimeout(() => set({ ok: null }), 3500); },
}));

const rank = (book: Projection, ids: string[], pick: (e: Projection["events"][number]) => string | undefined) => {
  const n = new Map<string, number>();
  for (const e of book.events) { const k = pick(e); if (k) n.set(k, (n.get(k) ?? 0) + 1); }
  return ids.sort((a, b) => (n.get(b) ?? 0) - (n.get(a) ?? 0));
};

function CustomerPicker({ book, value, onPick, optional }: { book: Projection; value?: string; onPick: (id: string | undefined) => void; optional?: boolean }) {
  const t = useT(), { money } = useFmt();
  const [q, setQ] = useState(""), [adding, setAdding] = useState(false);
  const list = useMemo(() => {
    const ids = rank(book, [...book.customers.keys()], (e) => (e.data.k === "SALE" || e.data.k === "PAYMENT" || e.data.k === "CREDIT_GIVEN") ? (e.data as { customerId?: string }).customerId : undefined);
    const s = q.trim().toLowerCase();
    return ids.map((id) => ({ id, c: book.customers.get(id)! })).filter(({ c }) => !s || c.name.toLowerCase().includes(s) || (c.phone ?? "").includes(s) || (c.note ?? "").toLowerCase().includes(s)).slice(0, 30);
  }, [book, q]);
  const dupNames = useMemo(() => { const n = new Map<string, number>(); for (const c of book.customers.values()) n.set(c.name.toLowerCase(), (n.get(c.name.toLowerCase()) ?? 0) + 1); return n; }, [book]);
  if (adding) return <NewCustomerForm initialName={q} onDone={(id) => { setAdding(false); onPick(id); }} />;
  return (
    <div className="grid gap-2">
      <SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search name or phone", hi: "नाम या फ़ोन खोजो", bn: "নাম বা ফোন খোঁজো" })} />
      <div className="grid max-h-[40dvh] gap-2 overflow-y-auto">
        {optional && <button type="button" onClick={() => onPick(undefined)} className={`min-h-14 rounded-2xl border-2 px-4 text-left font-bold ${!value ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{t({ en: "No name (cash customer)", hi: "बिना नाम (नकद ग्राहक)", bn: "নামহীন (নগদ গ্রাহক)" })}</button>}
        {list.map(({ id, c }) => {
          const due = book.due.get(id)?.value ?? 0, dup = (dupNames.get(c.name.toLowerCase()) ?? 0) > 1;
          return (
            <button key={id} type="button" onClick={() => onPick(id)} className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left ${value === id ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>
              <span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{c.name}</span>
                {(dup || c.phone || c.note) && <span className="block truncate text-sm text-ink-3">{[c.phone, c.note].filter(Boolean).join(" · ") || (dup ? t({ en: "same name as another customer", hi: "दूसरे ग्राहक से नाम एक है", bn: "আরেকজনের একই নাম" }) : "")}</span>}</span>
              <span className={`num shrink-0 text-base font-bold ${due > 0 ? "text-bahi" : due < 0 ? "text-verdigris" : "text-ink-3"}`}>{due > 0 ? t({ en: "owes ", hi: "बाकी ", bn: "বাকি " }) + money(due) : due < 0 ? t({ en: "advance ", hi: "एडवांस ", bn: "অগ্রিম " }) + money(-due) : "—"}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setAdding(true)} className="flex min-h-14 items-center gap-2 rounded-2xl border-2 border-dashed border-gold px-4 font-bold text-gold-deep"><UserPlus size={22} />{t({ en: "New customer", hi: "नया ग्राहक", bn: "নতুন গ্রাহক" })}{q && ` “${q}”`}</button>
      </div>
    </div>
  );
}

function ProductPicker({ book, onPick }: { book: Projection; onPick: (id: string) => void }) {
  const t = useT(), { qty, lang } = useFmt();
  const [q, setQ] = useState(""), [adding, setAdding] = useState(false);
  const list = useMemo(() => {
    const ids = rank(book, [...book.products.keys()], (e) => e.data.k === "SALE" ? undefined : undefined);
    const sold = new Map<string, number>();
    for (const e of book.events) if (e.data.k === "SALE") for (const l of e.data.lines) sold.set(l.productId, (sold.get(l.productId) ?? 0) + 1);
    ids.sort((a, b) => (sold.get(b) ?? 0) - (sold.get(a) ?? 0));
    const s = q.trim().toLowerCase();
    return ids.map((id) => ({ id, p: book.products.get(id)! })).filter(({ p }) => !s || [p.name, p.nameHi ?? "", p.sku ?? "", ...p.aliases].some((x) => x.toLowerCase().includes(s))).slice(0, 40);
  }, [book, q]);
  if (adding) return <ProductForm onDone={(id) => { setAdding(false); onPick(id); }} />;
  return (
    <div className="grid gap-2">
      <SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search item", hi: "सामान खोजो", bn: "জিনিস খোঁজো" })} />
      <div className="grid max-h-[46dvh] grid-cols-2 gap-2 overflow-y-auto">
        {list.map(({ id, p }) => {
          const left = book.stock.get(id)?.value ?? 0;
          return (
            <button key={id} type="button" onClick={() => onPick(id)} className="min-h-16 rounded-2xl border-2 border-line bg-white p-3 text-left active:bg-gold-2/30">
              <span className="block truncate text-lg font-bold">{productName(p, lang)}</span>
              <span className={`num text-sm ${left <= p.lowStockBase ? "font-bold text-terracotta" : "text-ink-3"}`}>{qty(left, p)} {t({ en: "left", hi: "बचा", bn: "আছে" })}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setAdding(true)} className="flex min-h-16 items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gold p-3 font-bold text-gold-deep"><PackagePlus size={22} />{t({ en: "New item", hi: "नया सामान", bn: "নতুন জিনিস" })}</button>
      </div>
    </div>
  );
}

/** Quantity entry for one product: whole numbers for packets, kg/g or L/ml with a decimal for loose goods. */
function QtyEntry({ product, onDone, initial }: { product: ProductData; onDone: (qtyBase: number) => void; initial?: number }) {
  const t = useT(), { lang, nd } = useFmt();
  const loose = product.baseUnit !== "pc";
  const [txt, setTxt] = useState(initial ? (loose ? String(initial / 1000) : String(initial)) : ""), [small, setSmall] = useState(false);
  const unit = product.baseUnit === "g" ? (small ? "g" : "kg") : product.baseUnit === "ml" ? (small ? "ml" : "l") : "pc";
  const base = txt ? toBase(product.baseUnit, txt, unit) : null;
  const quick = loose ? ["0.25", "0.5", "1", "2"] : ["1", "2", "5", "10"];
  return (
    <div className="grid gap-3">
      <div className="flex items-center gap-3 rounded-2xl border border-line bg-white p-3">
        <span className="num min-w-0 flex-1 truncate text-4xl font-bold">{txt ? nd(txt) : <span className="text-ink-3/50">0</span>}</span>
        <span className="text-xl font-bold text-ink-2">{unitWord(loose ? (product.baseUnit === "g" ? (small ? "g" : "kg") : small ? "ml" : "L") : product.unitLabel, lang)}</span>
      </div>
      {loose && <div className="flex gap-2">{[false, true].map((s) => <button key={String(s)} type="button" onClick={() => { setSmall(s); setTxt(""); }} aria-pressed={small === s} className={`min-h-12 flex-1 rounded-full border-2 font-bold ${small === s ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{unitWord(product.baseUnit === "g" ? (s ? "g" : "kg") : s ? "ml" : "L", lang)}</button>)}</div>}
      {!small && <div className="flex gap-2">{quick.map((q) => <button key={q} type="button" onClick={() => setTxt(q)} className="min-h-12 flex-1 rounded-full border border-line bg-ivory-2 font-bold">{nd(q)}</button>)}</div>}
      <Keypad value={txt} onChange={setTxt} decimal={loose && !small} big={loose} />
      <button type="button" className="btn btn-gold btn-xl" disabled={!base} onClick={() => base && onDone(base)}>{t({ en: "Add", hi: "जोड़ो", bn: "যোগ করো" })}<ArrowRight size={24} /></button>
    </div>
  );
}

function Amount({ label, value, onChange, quick, max }: { label: string; value: string; onChange: (v: string) => void; quick?: { label: string; value: string }[]; max?: number }) {
  const { nd, money } = useFmt();
  const p = value ? parseRupees(value) : null;
  return (
    <div className="grid gap-2">
      <p className="text-sm font-bold text-ink-2">{label}</p>
      <div className="rounded-2xl border border-line bg-white p-3"><span className="num text-4xl font-bold">₹{value ? nd(value) : <span className="text-ink-3/50">0</span>}</span>{max !== undefined && p !== null && p > max && <span className="ml-2 text-sm font-semibold text-terracotta">&gt; {money(max)}</span>}</div>
      {quick && quick.length > 0 && <div className="flex flex-wrap gap-2">{quick.map((q) => <button key={q.label} type="button" onClick={() => onChange(q.value)} className="min-h-12 rounded-full border border-line bg-ivory-2 px-4 font-bold">{q.label}</button>)}</div>}
      <Keypad value={value} onChange={onChange} decimal />
    </div>
  );
}

export function TxnHost() {
  const { cur, close, flash } = useTxn();
  const t = useT();
  const title = !cur ? "" : { sale: t({ en: "Sale", hi: "बेचा", bn: "বিক্রি" }), stockin: t({ en: "Stock in", hi: "माल आया", bn: "মাল এলো" }), credit: t({ en: "Give credit", hi: "उधार दिया", bn: "বাকি দিলাম" }), payment: t({ en: "Payment received", hi: "पैसे मिले", bn: "টাকা পেলাম" }) }[cur.kind];
  return (
    <>
      <Sheet open={!!cur} onClose={close} title={title} wide={cur?.kind === "sale"}>
        {cur && <Flow key={cur.key} kind={cur.kind} draft={cur.draft} done={(m) => { close(); flash(m); }} />}
      </Sheet>
      <ToastOk />
    </>
  );
}
function ToastOk() { const ok = useTxn((s) => s.ok); return ok ? <div role="status" className="fixed inset-x-3 bottom-24 z-[90] mx-auto max-w-md rounded-2xl bg-verdigris px-4 py-3 text-center text-lg font-bold text-white shadow-2xl">{ok}</div> : null; }

function Flow({ kind, draft, done }: { kind: TxnKind; draft: Draft; done: (msg: string) => void }) {
  const book = useBook(), t = useT(), role = useRole(), { money, qty, lang } = useFmt();
  const opId = useRef(uid()).current;
  const [customerId, setCustomerId] = useState(draft.customerId);
  const [lines, setLines] = useState<LineIn[]>(draft.lines ?? []);
  const [paid, setPaid] = useState<"full" | "none" | number | undefined>(draft.paid);
  const [productId, setProductId] = useState(draft.productId), [qtyBase, setQtyBase] = useState(draft.qtyBase);
  const [amount, setAmount] = useState(draft.amountPaise ? String(draft.amountPaise / 100).replace(/\.0+$/, "") : "");
  const [cost, setCost] = useState("");
  const [step, setStep] = useState<"a" | "b" | "c">(draft.confirm ? "c" : "a");
  const [picking, setPicking] = useState<"product" | "qty" | "customer" | "partial" | null>(null);
  const [qProd, setQProd] = useState<string | undefined>();
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  if (!book) return null;
  const cust = customerId ? book.customers.get(customerId) : undefined;
  const dueNow = customerId ? book.due.get(customerId)?.value ?? 0 : 0;
  const disputed = !!(customerId && book.due.get(customerId)?.disputed);

  const save = async (data: Parameters<typeof command>[0], msg: string) => {
    setBusy(true); setErr(null);
    try { await command(data, { opId }); done(msg); } catch (e) { setErr(saveMessage(e, t)); setBusy(false); }
  };
  const saved = t({ en: "Saved on this phone", hi: "फ़ोन में सेव हो गया", bn: "ফোনে সেভ হয়েছে" });
  const name = (id: string) => productName(book.products.get(id), lang);
  const qtyOf = (id: string, q: number) => qty(q, book.products.get(id));

  // ---------- SALE ----------
  if (kind === "sale") {
    const priced = priceLines(book, lines);
    const total = typeof priced === "string" ? 0 : priced.totalPaise;
    const paidP = paid === "full" ? total : paid === "none" ? 0 : paid ?? null;
    const built = paidP !== null && lines.length ? buildSale(book, { customerId, lines, paid: paidP }) : null;
    if (picking === "product") return <ProductPicker book={book} onPick={(id) => { setQProd(id); setPicking("qty"); }} />;
    if (picking === "qty" && qProd) return <QtyEntry product={book.products.get(qProd)!} onDone={(q) => { setLines((l) => [...l, { productId: qProd, qtyBase: q }]); setPicking(null); setQProd(undefined); }} />;
    if (picking === "customer") return <CustomerPicker book={book} value={customerId} optional onPick={(id) => { setCustomerId(id); setPicking(null); }} />;
    if (picking === "partial") return <div className="grid gap-3"><Amount label={t({ en: "How much did he pay now?", hi: "अभी कितना दिया?", bn: "এখন কত দিল?" })} value={typeof paid === "number" ? String(paid / 100) : ""} onChange={(v) => { const p = v ? parseRupees(v) : 0; setPaid(p ?? 0); }} max={total} />
      <button className="btn btn-gold btn-xl" onClick={() => setPicking(null)}>{t({ en: "OK", hi: "ठीक है", bn: "ঠিক আছে" })}</button></div>;

    if (step === "a") return (
      <div className="grid gap-3">
        {lines.length === 0 && <p className="rounded-2xl bg-ivory-2 p-4 text-lg">{t({ en: "Tap “Add item” to start the bill.", hi: "बिल शुरू करने के लिए “सामान जोड़ो” दबाओ।", bn: "বিল শুরু করতে “জিনিস যোগ করো” চাপো।" })}</p>}
        {typeof priced !== "string" && priced.lines.map((l, i) => {
          const p = book.products.get(l.productId)!;
          const left = book.stock.get(l.productId)?.value ?? 0;
          return (
            <div key={i} className="flex items-center gap-2 rounded-2xl border border-line bg-white p-3">
              <div className="min-w-0 flex-1"><p className="truncate text-lg font-bold">{name(l.productId)}</p>
                <p className="num text-sm text-ink-3">{qtyOf(l.productId, l.qtyBase)} · {money(l.linePaise)}</p>
                {l.qtyBase > left && <p className="text-sm font-semibold text-terracotta">{t({ en: `Only ${qty(left, p)} in stock. You can still sell; it will be flagged for the owner.`, hi: `सिर्फ़ ${qty(left, p)} बचा है। बेच सकते हो, मालिक को दिखेगा।`, bn: `মাত্র ${qty(left, p)} আছে। বিক্রি করা যাবে, মালিক দেখবে।` })}</p>}</div>
              <button type="button" aria-label="remove" onClick={() => setLines(lines.filter((x) => x.productId !== l.productId))} className="grid h-12 w-12 place-items-center rounded-full bg-terracotta/10 text-terracotta"><Trash2 size={22} /></button>
            </div>
          );
        })}
        <button type="button" onClick={() => setPicking("product")} className="btn btn-ghost min-h-16"><Plus size={24} />{t({ en: "Add item", hi: "सामान जोड़ो", bn: "জিনিস যোগ করো" })}</button>
        <div className="flex items-baseline justify-between rounded-2xl bg-ink p-4 text-ivory"><span className="font-bold">{t({ en: "Total", hi: "कुल", bn: "মোট" })}</span><span className="num text-3xl font-bold">{money(total)}</span></div>
        <button className="btn btn-gold btn-xl" disabled={!lines.length} onClick={() => setStep("b")}>{t({ en: "Next: payment", hi: "आगे: पैसे", bn: "পরে: টাকা" })}<ArrowRight size={24} /></button>
      </div>
    );
    if (step === "b") {
      const needsCust = paidP !== null && paidP < total && !customerId;
      return (
        <div className="grid gap-3">
          <button type="button" onClick={() => setPicking("customer")} className="flex min-h-16 items-center gap-3 rounded-2xl border-2 border-line bg-white px-4 text-left">
            <UserPlus size={24} className="text-ink-3" /><span className="flex-1"><span className="block text-sm font-bold text-ink-3">{t({ en: "Customer", hi: "ग्राहक", bn: "গ্রাহক" })}</span><span className="text-lg font-bold">{cust?.name ?? t({ en: "No name (cash)", hi: "बिना नाम (नकद)", bn: "নামহীন (নগদ)" })}</span></span>
          </button>
          <p className="text-sm font-bold text-ink-2">{t({ en: "How did he pay?", hi: "पैसे कैसे दिए?", bn: "টাকা কীভাবে দিল?" })} · {money(total)}</p>
          <button type="button" onClick={() => setPaid("full")} aria-pressed={paid === "full"} className={`btn btn-xl ${paid === "full" ? "btn-yes" : "btn-ghost"}`}>{t({ en: "All paid now", hi: "पूरे पैसे मिल गए", bn: "পুরো টাকা পেয়েছি" })}</button>
          <button type="button" onClick={() => { setPaid("none"); }} aria-pressed={paid === "none"} className={`btn btn-xl ${paid === "none" ? "btn-gold" : "btn-ghost"}`}>{t({ en: "All on udhaar", hi: "पूरा उधार", bn: "পুরোটা বাকি" })}</button>
          <button type="button" onClick={() => { if (typeof paid !== "number") setPaid(0); setPicking("partial"); }} aria-pressed={typeof paid === "number"} className={`btn btn-xl ${typeof paid === "number" ? "btn-gold" : "btn-ghost"}`}>{typeof paid === "number" ? t({ en: `Part paid: ${money(paid)}`, hi: `कुछ दिए: ${money(paid)}`, bn: `কিছু দিল: ${money(paid)}` }) : t({ en: "Part paid, rest udhaar", hi: "कुछ दिए, बाकी उधार", bn: "কিছু দিল, বাকি বাকি" })}</button>
          {needsCust && <p role="alert" className="rounded-xl bg-terracotta/10 p-3 font-semibold text-terracotta">{t({ en: "Udhaar needs a customer name. Tap Customer above.", hi: "उधार के लिए ग्राहक का नाम चाहिए। ऊपर ग्राहक दबाओ।", bn: "বাকির জন্য গ্রাহকের নাম লাগবে। ওপরে গ্রাহক চাপো।" })}</p>}
          <button className="btn btn-gold btn-xl" disabled={paidP === null || needsCust || typeof built === "string"} onClick={() => setStep("c")}>{t({ en: "Next: check", hi: "आगे: जाँचो", bn: "পরে: দেখো" })}<ArrowRight size={24} /></button>
          <button className="btn btn-ghost" onClick={() => setStep("a")}>{t({ en: "Back", hi: "पीछे", bn: "পেছনে" })}</button>
        </div>
      );
    }
    // confirm
    if (!built || typeof built === "string") return <div className="grid gap-3"><p className="font-semibold text-terracotta">{t({ en: "Something is missing in this bill.", hi: "इस बिल में कुछ कम है।", bn: "এই বিলে কিছু বাকি আছে।" })}</p><button className="btn btn-ghost" onClick={() => setStep("a")}>{t({ en: "Back", hi: "पीछे", bn: "পেছনে" })}</button></div>;
    const d = built.data, ch = dueAfter(book, customerId, built.creditPaise);
    const items = d.lines.map((l) => `${qtyOf(l.productId, l.qtyBase)} ${name(l.productId)}`).join(", ");
    const say = t({
      en: `Sell ${items}${cust ? ` to ${cust.name}` : ""}. Total ${money(d.totalPaise)}. ${built.creditPaise === 0 ? "Paid in full." : `${money(d.paidPaise)} paid, ${money(built.creditPaise)} on udhaar.`} Is this right?`,
      hi: `${cust ? cust.name + " को " : ""}${items} बेचना है। कुल ${money(d.totalPaise)}। ${built.creditPaise === 0 ? "पूरे पैसे मिले।" : `${money(d.paidPaise)} मिले, ${money(built.creditPaise)} उधार।`} सही है?`,
      bn: `${cust ? cust.name + "-কে " : ""}${items} বিক্রি। মোট ${money(d.totalPaise)}। ${built.creditPaise === 0 ? "পুরো টাকা পেয়েছি।" : `${money(d.paidPaise)} পেয়েছি, ${money(built.creditPaise)} বাকি।`} ঠিক আছে?`,
    });
    return (
      <ReadBack say={say} busy={busy} error={err} onNo={() => setStep("b")} onYes={() => save(d, saved)}>
        <div className="grid gap-1 rounded-2xl border border-line bg-white p-3 text-base">
          {d.lines.map((l) => <div key={l.productId} className="flex justify-between gap-2"><span>{name(l.productId)} × {qtyOf(l.productId, l.qtyBase)}</span><span className="num">{money(l.linePaise)}</span></div>)}
          {ch && built.creditPaise > 0 && <div className="mt-1 flex justify-between border-t border-line pt-2 font-bold"><span>{cust?.name} {t({ en: "owes", hi: "का बाकी", bn: "-এর বাকি" })}</span><span className="num">{money(ch.before)} → {money(ch.after)}</span></div>}
          {disputed && <p className="mt-1 text-sm font-semibold text-terracotta">{t({ en: "This customer's balance is under review by the owner.", hi: "इस ग्राहक का हिसाब मालिक की जाँच में है।", bn: "এই গ্রাহকের হিসাব মালিক যাচাই করছে।" })}</p>}
        </div>
      </ReadBack>
    );
  }

  // ---------- STOCK IN ----------
  if (kind === "stockin") {
    const p = productId ? book.products.get(productId) : undefined;
    if (!p) return <ProductPicker book={book} onPick={(id) => setProductId(id)} />;
    if (!qtyBase) return <QtyEntry product={p} onDone={setQtyBase} />;
    if (step === "a" && role === "owner") return (
      <div className="grid gap-3"><Amount label={t({ en: "What did you pay for all of it? ₹ (only you see this; skip if unsure)", hi: "सबका कुल कितना दिया? ₹ (सिर्फ़ आप देखेंगे; पता न हो तो छोड़ दो)", bn: "সব মিলিয়ে কত দিলে? ₹ (শুধু আপনি দেখবেন)" })} value={cost} onChange={setCost} />
        <button className="btn btn-gold btn-xl" onClick={() => setStep("c")}>{cost ? t({ en: "Next", hi: "आगे", bn: "পরে" }) : t({ en: "Skip", hi: "छोड़ो", bn: "বাদ দাও" })}<ArrowRight size={24} /></button></div>
    );
    const costP = cost ? parseRupees(cost) ?? undefined : undefined;
    const data = buildStockIn(book, p.productId, qtyBase, costP);
    const before = book.stock.get(p.productId)?.value ?? 0;
    const say = t({ en: `${qty(qtyBase, p)} of ${name(p.productId)} arrived. Stock goes from ${qty(before, p)} to ${qty(before + qtyBase, p)}. Is this right?`, hi: `${name(p.productId)} ${qty(qtyBase, p)} आया। माल ${qty(before, p)} से ${qty(before + qtyBase, p)} हो जाएगा। सही है?`, bn: `${name(p.productId)} ${qty(qtyBase, p)} এসেছে। মাল ${qty(before, p)} থেকে ${qty(before + qtyBase, p)} হবে। ঠিক আছে?` });
    return <ReadBack say={say} busy={busy} error={err} onNo={() => { setQtyBase(undefined); setStep("a"); }} onYes={() => typeof data !== "string" && save(data, saved)} />;
  }

  // ---------- CREDIT / PAYMENT ----------
  const isPay = kind === "payment";
  if (!customerId) return <CustomerPicker book={book} onPick={setCustomerId} />;
  const amt = amount ? parseRupees(amount) : null;
  const ready = step === "c" && amt && amt > 0;
  if (!ready) {
    return (
      <div className="grid gap-3">
        <button type="button" onClick={() => setCustomerId(undefined)} className="flex min-h-14 items-center justify-between rounded-2xl border-2 border-line bg-white px-4 text-left"><span className="text-lg font-bold">{cust?.name}</span>
          <span className={`num font-bold ${dueNow > 0 ? "text-bahi" : "text-ink-3"}`}>{dueNow > 0 ? t({ en: "owes ", hi: "बाकी ", bn: "বাকি " }) + money(dueNow) : dueNow < 0 ? t({ en: "advance ", hi: "एडवांस ", bn: "অগ্রিম " }) + money(-dueNow) : t({ en: "nothing due", hi: "कुछ बाकी नहीं", bn: "বাকি নেই" })}</span></button>
        <Amount label={isPay ? t({ en: "How much did he give?", hi: "कितने पैसे मिले?", bn: "কত টাকা পেলে?" }) : t({ en: "How much udhaar?", hi: "कितना उधार?", bn: "কত বাকি?" })} value={amount} onChange={setAmount}
          quick={isPay && dueNow > 0 ? [{ label: t({ en: `All: ${money(dueNow)}`, hi: `पूरा: ${money(dueNow)}`, bn: `পুরো: ${money(dueNow)}` }), value: String(dueNow / 100) }] : undefined} />
        <button className="btn btn-gold btn-xl" disabled={!amt || amt <= 0} onClick={() => setStep("c")}>{t({ en: "Next: check", hi: "आगे: जाँचो", bn: "পরে: দেখো" })}<ArrowRight size={24} /></button>
      </div>
    );
  }
  const data = buildMoney(book, isPay ? "PAYMENT" : "CREDIT_GIVEN", customerId, amt!, draft.note);
  const after = dueNow + (isPay ? -amt! : amt!);
  const say = isPay
    ? t({ en: `${cust!.name} paid ${money(amt!)}. The balance goes from ${money(dueNow)} to ${after < 0 ? money(-after) + " advance" : money(after)}. Is this right?`, hi: `${cust!.name} से ${money(amt!)} मिले। बाकी ${money(dueNow)} से ${after < 0 ? money(-after) + " एडवांस" : money(after)} हो जाएगा। सही है?`, bn: `${cust!.name} ${money(amt!)} দিল। বাকি ${money(dueNow)} থেকে ${after < 0 ? money(-after) + " অগ্রিম" : money(after)} হবে। ঠিক আছে?` })
    : t({ en: `Give ${cust!.name} ${money(amt!)} on udhaar. The balance goes from ${money(dueNow)} to ${money(after)}. Is this right?`, hi: `${cust!.name} को ${money(amt!)} उधार देना है। बाकी ${money(dueNow)} से ${money(after)} हो जाएगा। सही है?`, bn: `${cust!.name}-কে ${money(amt!)} ধার। বাকি ${money(dueNow)} থেকে ${money(after)} হবে। ঠিক আছে?` });
  return (
    <ReadBack say={say} busy={busy} error={err} onNo={() => setStep("a")} onYes={() => typeof data !== "string" && save(data, saved)}>
      {isPay && after < 0 && <p className="rounded-xl bg-gold-2/30 p-3 font-semibold">{t({ en: "This is more than the balance. The extra is kept as advance.", hi: "यह बाकी से ज़्यादा है। ज़्यादा रकम एडवांस में रहेगी।", bn: "এটা বাকির চেয়ে বেশি। বাড়তি টাকা অগ্রিম থাকবে।" })}</p>}
      {disputed && <p className="rounded-xl bg-terracotta/10 p-3 text-sm font-semibold text-terracotta">{t({ en: "This customer's balance is under review by the owner.", hi: "इस ग्राहक का हिसाब मालिक की जाँच में है।", bn: "এই গ্রাহকের হিসাব মালিক যাচাই করছে।" })}</p>}
    </ReadBack>
  );
}
