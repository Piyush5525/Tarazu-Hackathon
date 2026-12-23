"use client";
// Goods coming back on a bill. The sums come from the same calculation that writes the return, at the bill's own prices.
import { useState } from "react";
import { ArrowRight, Banknote, Minus, PackageCheck, Plus, Smartphone } from "lucide-react";
import { useT } from "@/lib/i18n";
import { uid } from "@/core/ledger/device";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook } from "@/core/ledger/hooks";
import type { Ev } from "@/core/ledger/types";
import { currentPolicy } from "@/core/shop/policy";
import { returnedBefore } from "@/core/shop/returns";
import { problemText, shopCommands, useBatches } from "@/lib/shop";
import { baseOf, batchName, QtyInput } from "./batch";
import { saveMessage } from "./forms";
import { Field, inputCls, ReadBack } from "./primitives";

export default function ReturnFlow({ sale, onDone, onCancel }: { sale: Ev; onDone: (msg: string) => void; onCancel: () => void }) {
  const t = useT(), book = useBook(), bb = useBatches(), { money, qty, lang, nd } = useFmt();
  const [returnId] = useState(uid), [back, setBack] = useState<Record<string, number>>({}), [typed, setTyped] = useState<Record<string, string>>({}), [step, setStep] = useState<"pick" | "check">("pick");
  const [via, setVia] = useState<"cash" | "upi" | null>(null), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  if (!book || sale.data.k !== "SALE") return null;
  const s = sale.data, before = returnedBefore(book, sale.id), name = (id: string) => productName(book.products.get(id), lang), q = (id: string, n: number) => qty(n, book.products.get(id));
  const returns = Object.entries(back).filter(([, n]) => n > 0).map(([productId, qtyBase]) => ({ productId, qtyBase })), over = s.lines.some((l) => (back[l.productId] ?? 0) > l.qtyBase);
  const plan = returns.length && !over ? shopCommands().previewRefund({ returnId, saleEventId: sale.id, returns }) : null;
  const put = (id: string, n: number) => { setBack((b) => ({ ...b, [id]: n })); setErr(null); };

  if (book.reversedBy.has(sale.id) && !busy) return <div className="grid gap-3"><p role="alert" className="rounded-2xl bg-terracotta/10 p-4 text-lg font-semibold text-terracotta">{problemText("sale_already_reversed", t)}</p><button type="button" className="btn btn-ghost btn-xl" onClick={onCancel}>{t({ en: "OK", hi: "ठीक है", bn: "ঠিক আছে" })}</button></div>;
  if (step === "pick" || !plan?.ok) return (
    <div className="grid gap-3">
      <p className="text-lg font-semibold">{t({ en: "What came back?", hi: "क्या वापस आया?", bn: "কী ফেরত এলো?" })}</p>
      {s.lines.map((l) => { const p = book.products.get(l.productId), n = back[l.productId] ?? 0, was = before.get(l.productId) ?? 0; return (
        <div key={l.productId} data-line={l.productId} className={`grid gap-2 rounded-2xl border-2 p-3 ${n ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>
          <div className="flex items-baseline justify-between gap-2"><b className="min-w-0 truncate text-lg">{name(l.productId)}</b><span className="num shrink-0 font-bold">{money(l.linePaise)}</span></div>
          <p className="num text-sm text-ink-3">{was > 0 ? t({ en: `Sold ${q(l.productId, l.qtyBase + was)}, ${q(l.productId, was)} came back earlier, ${q(l.productId, l.qtyBase)} left`, hi: `${q(l.productId, l.qtyBase + was)} बिका, ${q(l.productId, was)} पहले वापस आया, ${q(l.productId, l.qtyBase)} बाकी`, bn: `${q(l.productId, l.qtyBase + was)} বিক্রি, ${q(l.productId, was)} আগে ফেরত, ${q(l.productId, l.qtyBase)} বাকি` }) : t({ en: `${q(l.productId, l.qtyBase)} on this bill`, hi: `इस बिल में ${q(l.productId, l.qtyBase)}`, bn: `এই বিলে ${q(l.productId, l.qtyBase)}` })}</p>
          {!p || p.baseUnit === "pc" ? <div className="flex items-center gap-2">
            <button type="button" className="grid h-12 w-12 place-items-center rounded-full bg-ivory-2 disabled:opacity-35" disabled={n <= 0} aria-label={t({ en: `Fewer ${name(l.productId)}`, hi: `${name(l.productId)} कम`, bn: `${name(l.productId)} কম` })} onClick={() => put(l.productId, n - 1)}><Minus size={20} /></button>
            <b className="num min-w-12 text-center text-2xl">{nd(String(n))}</b>
            <button type="button" className="grid h-12 w-12 place-items-center rounded-full bg-ivory-2 disabled:opacity-35" disabled={n >= l.qtyBase} aria-label={t({ en: `More ${name(l.productId)}`, hi: `${name(l.productId)} ज़्यादा`, bn: `${name(l.productId)} বেশি` })} onClick={() => put(l.productId, n + 1)}><Plus size={20} /></button>
            <button type="button" className="btn btn-ghost ml-auto !min-h-12" onClick={() => put(l.productId, l.qtyBase)}>{t({ en: "All", hi: "पूरा", bn: "সব" })}</button></div>
          : <><QtyInput product={p} value={typed[l.productId] ?? ""} onChange={(v) => { setTyped({ ...typed, [l.productId]: v }); put(l.productId, baseOf(p, v) ?? 0); }} label={t({ en: "How much came back?", hi: "कितना वापस आया?", bn: "কতটা ফেরত এলো?" })} />
            <button type="button" className="btn btn-ghost !min-h-12" onClick={() => { setTyped({ ...typed, [l.productId]: String(l.qtyBase / 1000) }); put(l.productId, l.qtyBase); }}>{t({ en: `All: ${q(l.productId, l.qtyBase)}`, hi: `पूरा: ${q(l.productId, l.qtyBase)}`, bn: `সব: ${q(l.productId, l.qtyBase)}` })}</button></>}
          {n > l.qtyBase && <p role="alert" className="font-semibold text-terracotta">{problemText("return_too_big", t)}</p>}
        </div>); })}
      {plan && !plan.ok && <p role="alert" className="font-semibold text-terracotta">{problemText(plan.problem, t)}</p>}
      <button type="button" className="btn btn-gold btn-xl" disabled={!plan?.ok} onClick={() => setStep("check")}>{t({ en: "Next: check the money", hi: "आगे: पैसे जाँचो", bn: "পরে: টাকা দেখো" })}<ArrowRight size={24} /></button>
    </div>
  );

  const r = plan.rec, cust = s.customerId ? book.customers.get(s.customerId) : undefined, due = s.customerId ? book.due.get(s.customerId) : undefined, dueNow = due?.value ?? 0, dueNext = dueNow + r.dueChangePaise;
  const owes = (n: number) => (n < 0 ? t({ en: `${money(-n)} advance`, hi: `${money(-n)} एडवांस`, bn: `${money(-n)} অগ্রিম` }) : money(n));
  if (plan.blocked) { const pol = currentPolicy(book); return (
    <div className="grid gap-3">
      <div role="alert" className="grid gap-2 rounded-2xl bg-terracotta/10 p-4 text-terracotta"><p className="text-lg font-semibold">{t({ en: `This return gives ${money(r.amountPaise)} back. Only the owner can do this. Please ask the owner.`, hi: `इस वापसी में ${money(r.amountPaise)} लौटाने हैं। यह सिर्फ़ मालिक कर सकता है। मालिक से कहो।`, bn: `এই ফেরতে ${money(r.amountPaise)} দিতে হবে। এটা শুধু মালিক করতে পারেন। মালিককে বলো।` })}</p>
        {pol.enabled && <p className="font-semibold">{t({ en: `The owner lets helpers give back up to ${money(pol.maxPaise)} on one bill.`, hi: `मालिक ने हेल्पर को एक बिल पर ${money(pol.maxPaise)} तक लौटाने दिया है।`, bn: `মালিক সহকারীকে এক বিলে ${money(pol.maxPaise)} পর্যন্ত ফেরত দিতে দিয়েছেন।` })}</p>}
        <p className="text-sm">{t({ en: "Nothing was saved.", hi: "कुछ सेव नहीं हुआ।", bn: "কিছু সেভ হয়নি।" })}</p></div>
      <button type="button" className="btn btn-ghost btn-xl" onClick={() => setStep("pick")}>{t({ en: "Back", hi: "पीछे", bn: "পেছনে" })}</button></div>); }
  const items = plan.restock.map((x) => `${q(x.productId, x.qtyBase)} ${name(x.productId)}`).join(", "), who = cust?.name;
  const say = t({
    en: `${who ?? "The customer"} brings back ${items}. ${r.amountPaise > 0 ? `Give back ${money(r.amountPaise)} ${via === "upi" ? "by UPI" : via === "cash" ? "in cash" : "(choose cash or UPI below)"}. ` : "No money to give back. "}${r.dueChangePaise < 0 ? `Udhaar goes down by ${money(-r.dueChangePaise)}. ` : ""}Is this right?`,
    hi: `${who ?? "ग्राहक"} ${items} वापस दे रहे हैं। ${r.amountPaise > 0 ? `${money(r.amountPaise)} ${via === "upi" ? "UPI से" : via === "cash" ? "नकद" : "(नीचे नकद या UPI चुनो)"} लौटाओ। ` : "पैसे लौटाने नहीं हैं। "}${r.dueChangePaise < 0 ? `उधार ${money(-r.dueChangePaise)} कम होगा। ` : ""}सही है?`,
    bn: `${who ?? "গ্রাহক"} ${items} ফেরত দিচ্ছে। ${r.amountPaise > 0 ? `${money(r.amountPaise)} ${via === "upi" ? "UPI-তে" : via === "cash" ? "নগদ" : "(নিচে নগদ বা UPI বাছো)"} ফেরত দাও। ` : "টাকা ফেরত নেই। "}${r.dueChangePaise < 0 ? `বাকি ${money(-r.dueChangePaise)} কমবে। ` : ""}ঠিক আছে?`,
  });
  const save = async () => {
    if (r.amountPaise > 0 && !via) { setErr(t({ en: "First choose how you give the money back: Cash or UPI.", hi: "पहले चुनो पैसे कैसे लौटाओगे: नकद या UPI।", bn: "আগে বাছো টাকা কীভাবে ফেরত দেবে: নগদ বা UPI।" })); return; }
    setBusy(true); setErr(null);
    try { const x = await shopCommands().refundSale({ returnId, saleEventId: sale.id, returns, refundVia: r.amountPaise > 0 ? via ?? undefined : undefined, note }); if (x.ok) { onDone(t({ en: "Return saved", hi: "वापसी सेव हो गई", bn: "ফেরত সেভ হয়েছে" })); return; } setErr(problemText(x.problem, t)); }
    catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  const Row = ({ l, v, strong }: { l: string; v: string; strong?: boolean }) => <div className={`flex justify-between gap-3 ${strong ? "border-t border-line pt-2 font-bold" : ""}`}><span className="min-w-0">{l}</span><span className="num shrink-0">{v}</span></div>;
  return (
    <ReadBack say={say} busy={busy} error={err} onNo={() => setStep("pick")} onYes={save}>
      {r.amountPaise > 0 && <div className="grid gap-2"><p className="text-sm font-bold text-ink-2">{t({ en: "How are you giving it back?", hi: "पैसे कैसे लौटा रहे हो?", bn: "টাকা কীভাবে ফেরত দিচ্ছ?" })}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" aria-pressed={via === "cash"} onClick={() => { setVia("cash"); setErr(null); }} className={`btn min-h-14 ${via === "cash" ? "btn-yes" : "btn-ghost"}`}><Banknote size={22} />{t({ en: "Cash", hi: "नकद", bn: "নগদ" })}</button>
          <button type="button" aria-pressed={via === "upi"} onClick={() => { setVia("upi"); setErr(null); }} className={`btn min-h-14 ${via === "upi" ? "btn-yes" : "btn-ghost"}`}><Smartphone size={22} />UPI</button></div>
        {via === "upi" && <p className="rounded-xl bg-gold-2/30 p-3 text-sm font-semibold">{t({ en: "Send the money yourself from your UPI app. Tarazu only writes it down; it cannot send money.", hi: "पैसे ख़ुद अपने UPI ऐप से भेजो। तराज़ू सिर्फ़ लिखता है, पैसे नहीं भेज सकता।", bn: "নিজের UPI অ্যাপ থেকে টাকা পাঠাও। তারাজু শুধু লেখে, টাকা পাঠাতে পারে না।" })}</p>}</div>}
      <div className="grid gap-1.5 rounded-2xl border border-line bg-white p-3">
        <Row l={t({ en: "Bill was", hi: "बिल था", bn: "বিল ছিল" })} v={money(r.originalTotalPaise)} />
        <Row l={t({ en: "Goods returned", hi: "वापस आया माल", bn: "ফেরত মাল" })} v={`− ${money(r.originalTotalPaise - r.keptTotalPaise)}`} />
        <Row l={t({ en: "Bill becomes", hi: "बिल होगा", bn: "বিল হবে" })} v={money(r.keptTotalPaise)} strong />
        <Row l={t({ en: "Money to give back", hi: "लौटाने के पैसे", bn: "ফেরতের টাকা" })} v={money(r.amountPaise)} strong />
        {cust && <Row l={t({ en: `${cust.name} owes`, hi: `${cust.name} का बाकी`, bn: `${cust.name}-এর বাকি` })} v={`${owes(dueNow)} → ${owes(dueNext)}`} strong />}
        {due?.disputed && <p className="text-sm font-semibold text-terracotta">{t({ en: "This customer's balance is under review by the owner.", hi: "इस ग्राहक का हिसाब मालिक की जाँच में है।", bn: "এই গ্রাহকের হিসাব মালিক যাচাই করছে।" })}</p>}
      </div>
      <div className="grid gap-1.5 rounded-2xl border border-line bg-white p-3">
        <p className="flex items-center gap-2 font-bold"><PackageCheck size={20} />{t({ en: "Goes back to stock", hi: "माल में वापस जाएगा", bn: "মালে ফেরত যাবে" })}</p>
        {plan.restock.map((x) => { const now = book.stock.get(x.productId)?.value ?? 0; return <div key={x.productId}><Row l={name(x.productId)} v={`${q(x.productId, now)} → ${q(x.productId, now + x.qtyBase)}`} />{x.batches.map((a) => { const b = bb?.batches.get(a.batchId); return b && <p key={a.batchId} className="num text-sm text-ink-3">{q(x.productId, a.qty)}: {batchName(b, t, { lang, nd })}</p>; })}</div>; })}
        <p className="text-sm text-ink-3">{t({ en: "If a pack is damaged, take it out in Stock after this.", hi: "पैकेट ख़राब है तो बाद में “माल” से हटा देना।", bn: "প্যাকেট নষ্ট হলে পরে “মাল” থেকে সরিয়ে দিও।" })}</p>
      </div>
      <Field label={t({ en: "Why? (optional)", hi: "क्यों? (ज़रूरी नहीं)", bn: "কেন? (না দিলেও চলবে)" })}><input className={inputCls} value={note} maxLength={150} onChange={(e) => setNote(e.target.value)} /></Field>
    </ReadBack>
  );
}
