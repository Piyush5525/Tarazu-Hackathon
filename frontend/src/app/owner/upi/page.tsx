"use client";
// UPI payments against the owner's own bank or UPI app. A person looks and says; nothing here talks to a bank.
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { Check, CircleCheck, ShoppingBag, Undo2, X } from "lucide-react";
import { useT, type LT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { uid } from "@/core/ledger/device";
import { describe } from "@/core/ledger/describe";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import type { Ev } from "@/core/ledger/types";
import { upiReconciliation, type UpiItem } from "@/core/shop/payments";
import { earlierReturns, keptBill } from "@/core/shop/returns";
import { PageHero } from "@/components/motion";
import { Field, inputCls, ReadBack, Sheet } from "@/components/retail/primitives";
import { saveMessage } from "@/components/retail/forms";
import { useTxn } from "@/components/retail/Txn";
import { Speak } from "@/components/ui";
import { problemText, shopCommands } from "@/lib/shop";

type Tab = UpiItem["status"] | "undone";
const TABS: { id: Tab; l: LT; none: LT }[] = [
  { id: "unreconciled", l: { en: "Not checked", hi: "जाँचना बाकी", bn: "দেখা বাকি" }, none: { en: "Every UPI payment has been checked.", hi: "हर UPI पेमेंट जाँच लिया गया।", bn: "সব UPI পেমেন্ট দেখা হয়েছে।" } },
  { id: "matched", l: { en: "Found in bank", hi: "बैंक में मिला", bn: "ব্যাংকে পাওয়া গেছে" }, none: { en: "None marked as found yet.", hi: "अभी किसी को मिला नहीं लिखा।", bn: "এখনো কিছু পাওয়া গেছে লেখা হয়নি।" } },
  { id: "failed", l: { en: "Not received", hi: "नहीं मिला", bn: "পাইনি" }, none: { en: "None marked as not received.", hi: "किसी को “नहीं मिला” नहीं लिखा।", bn: "কিছু “পাইনি” লেখা হয়নি।" } },
  { id: "conflicting", l: { en: "Two answers", hi: "दो जवाब", bn: "দুই উত্তর" }, none: { en: "No payment has two different answers.", hi: "किसी पेमेंट के दो अलग जवाब नहीं।", bn: "কোনো পেমেন্টের দুই উত্তর নেই।" } },
  { id: "undone", l: { en: "Cancelled", hi: "रद्द किया", bn: "বাতিল" }, none: { en: "No UPI entry was cancelled.", hi: "कोई UPI एंट्री रद्द नहीं हुई।", bn: "কোনো UPI এন্ট্রি বাতিল হয়নি।" } },
];
const SOURCE: Record<string, LT> = {
  shopkeeper_attested: { en: "the person at the counter said it came", hi: "काउंटर वाले ने कहा कि आ गया", bn: "কাউন্টারে বলা হয়েছে এসেছে" },
  customer_screen_seen: { en: "seen on the customer's phone", hi: "ग्राहक के फ़ोन पर देखा", bn: "গ্রাহকের ফোনে দেখা" },
  app_notification_seen: { en: "seen in the shop's UPI app", hi: "दुकान के UPI ऐप में देखा", bn: "দোকানের UPI অ্যাপে দেখা" },
  bank_statement: { en: "seen in the bank statement", hi: "बैंक स्टेटमेंट में देखा", bn: "ব্যাংক স্টেটমেন্টে দেখা" },
};

export default function UpiCheck() {
  const t = useT(), book = useBook(), role = useRole(), { money, nd, lang } = useFmt();
  const [tab, setTab] = useState<Tab>("unreconciled"), [sel, setSel] = useState<string | null>(null);
  const close = useCallback(() => setSel(null), []);
  const items = useMemo(() => {
    if (!book || role !== "owner") return [];
    const live: { eventId: string; tab: Tab; paise: number; at: number }[] = upiReconciliation(book).map((x) => ({ eventId: x.eventId, tab: x.status, paise: x.amountPaise, at: x.at }));
    // cancelled ones stay visible: the owner can see what became of a payment that never came
    for (const e of book.events) if ((e.data.k === "SALE" || e.data.k === "PAYMENT") && e.data.pay?.method === "upi" && book.reversedBy.has(e.id) && !keptBill(book, e.id)) live.push({ eventId: e.id, tab: "undone", paise: e.data.k === "SALE" ? e.data.paidPaise : e.data.amountPaise, at: e.at });
    return live.sort((a, b) => b.at - a.at);
  }, [book, role]);
  if (!book) return null;
  if (role !== "owner") return <p className="mx-auto max-w-xl rounded-2xl bg-ivory-2 p-4 text-lg font-semibold">{t({ en: "Only the owner can check UPI payments.", hi: "UPI पेमेंट सिर्फ़ मालिक जाँच सकता है।", bn: "UPI পেমেন্ট শুধু মালিক দেখতে পারেন।" })}</p>;
  const sum = (k: Tab) => items.filter((x) => x.tab === k).reduce((a, x) => a + x.paise, 0), n = (k: Tab) => items.filter((x) => x.tab === k).length, rows = items.filter((x) => x.tab === tab), T = TABS.find((x) => x.id === tab)!, ev = sel ? book.byId.get(sel) : undefined;
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-3">
      <PageHero kind="phones" title={t({ en: "Check UPI payments", hi: "UPI पेमेंट जाँचो", bn: "UPI পেমেন্ট দেখো" })} sub={t({ en: "Compare with your own bank or UPI app", hi: "अपने बैंक या UPI ऐप से मिलाओ", bn: "নিজের ব্যাংক বা UPI অ্যাপের সাথে মেলাও" })}
        right={<Speak text={t({ en: `${n("unreconciled")} UPI payments are not checked yet, ${money(sum("unreconciled"))} in all. Open your bank or UPI app, look for each one, and say if it is there. Tarazu does not check with the bank.`, hi: `${nd(String(n("unreconciled")))} UPI पेमेंट जाँचना बाकी है, कुल ${money(sum("unreconciled"))}। अपना बैंक या UPI ऐप खोलो, हर एक ढूँढो, और बताओ मिला या नहीं। तराज़ू बैंक से जाँच नहीं करता।`, bn: `${nd(String(n("unreconciled")))}টি UPI পেমেন্ট দেখা বাকি, মোট ${money(sum("unreconciled"))}। নিজের ব্যাংক বা UPI অ্যাপ খুলে মেলাও। তারাজু ব্যাংকের সাথে যাচাই করে না।` })} />} />
      <p className="rounded-2xl bg-gold-2/25 p-3 font-semibold">{t({ en: "Tarazu does not check with the bank. It writes down what you see in your own app.", hi: "तराज़ू बैंक से जाँच नहीं करता। आप अपने ऐप में जो देखते हो, वही लिखता है।", bn: "তারাজু ব্যাংকের সাথে যাচাই করে না। তুমি নিজের অ্যাপে যা দেখো তা-ই লেখে।" })}</p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5" role="tablist">{TABS.map((x) => <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)} className={`grid min-h-[72px] content-center rounded-2xl border-2 px-2 py-1 text-center leading-tight ${tab === x.id ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}><span className="num text-xl font-bold">{money(sum(x.id))}</span><span className="text-sm font-bold">{t(x.l)} ({nd(String(n(x.id)))})</span></button>)}</div>
      {rows.length === 0 && <div className="card flex items-center gap-3 p-5"><CircleCheck size={32} className="shrink-0 text-verdigris" /><p className="text-lg font-semibold">{items.length === 0 ? t({ en: "No UPI payments yet. They show here when a sale or repayment is taken by UPI.", hi: "अभी कोई UPI पेमेंट नहीं। UPI से बिक्री या उधार वापसी होने पर यहाँ दिखेगा।", bn: "এখনো UPI পেমেন্ট নেই। UPI-তে বিক্রি বা বাকি শোধ হলে এখানে দেখাবে।" }) : t(T.none)}</p></div>}
      {rows.slice(0, 200).map((x) => { const e = book.byId.get(x.eventId)!, c = "customerId" in e.data && e.data.customerId ? book.customers.get(e.data.customerId)?.name : undefined; return (
        <button key={x.eventId} type="button" onClick={() => setSel(x.eventId)} className="card flex min-h-[72px] items-center gap-3 p-3 text-left" data-upi={x.eventId}>
          <span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{c ?? t({ en: "No name", hi: "बिना नाम", bn: "নামহীন" })}</span><span className="block text-sm text-ink-3">{e.data.k === "SALE" ? t({ en: "Sale", hi: "बिक्री", bn: "বিক্রি" }) : t({ en: "Udhaar paid back", hi: "उधार वापस", bn: "বাকি শোধ" })}, {nd(new Date(x.at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }))}</span></span>
          <span className="shrink-0 text-right"><span className="num block text-xl font-bold">{money(x.paise)}</span><Status tab={x.tab} /></span>
        </button>); })}
      <Sheet open={!!ev} onClose={close} title={t({ en: "UPI payment", hi: "UPI पेमेंट", bn: "UPI পেমেন্ট" })} wide>{ev && <One key={ev.id} ev={ev} tab={items.find((x) => x.eventId === ev.id)?.tab ?? "unreconciled"} onClose={close} />}</Sheet>
      <span className="hidden">{lang}</span>
    </div>
  );
}
function Status({ tab }: { tab: Tab }) {
  const t = useT();
  return <span className={`text-sm font-bold ${tab === "matched" ? "text-verdigris" : tab === "unreconciled" ? "text-gold-deep" : tab === "undone" ? "text-ink-3" : "text-terracotta"}`}>{t(TABS.find((x) => x.id === tab)!.l)}</span>;
}

function One({ ev, tab, onClose }: { ev: Ev; tab: Tab; onClose: () => void }) {
  const t = useT(), book = useBook()!, { money, qty, nd, lang } = useFmt(), open = useTxn((s) => s.open);
  const [step, setStep] = useState<"view" | "matched" | "failed" | "cancel">("view"), [ref, setRef] = useState(""), [note, setNote] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [again, setAgain] = useState(false), [cancelId] = useState(uid);
  const d = ev.data; if (d.k !== "SALE" && d.k !== "PAYMENT") return null;
  const paise = d.k === "SALE" ? d.paidPaise : d.amountPaise, cust = d.customerId ? book.customers.get(d.customerId)?.name : undefined, chain = d.k === "SALE" ? earlierReturns(book, ev.id) : [];
  const ids = new Set([ev.id, ...chain.map((c) => c.bill.id)]), checks = book.events.filter((e) => e.data.k === "PAY_RECONCILE" && ids.has(e.data.targetId)).reverse(), undone = book.reversedBy.has(ev.id), cancel = undone ? book.byId.get(book.reversedBy.get(ev.id)!) : undefined;
  // the same goods written again for the same customer after the cancel: do not offer to write them a second time
  const goods = (e: Ev) => (e.data.k === "SALE" ? e.data.lines.map((l) => `${l.productId}:${l.qtyBase}`).sort().join() : ""), rewritten = undone && d.k === "SALE" ? book.events.find((e) => e.data.k === "SALE" && !book.reversedBy.has(e.id) && e.data.customerId === d.customerId && e.at >= (cancel?.at ?? ev.at) && goods(e) === goods(ev)) : undefined;
  const when = (at: number) => nd(new Date(at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })), first = chain[0]?.bill.data;
  const go = (s: typeof step) => { setErr(null); setNote(""); setRef(""); setStep(s); };
  const wrap = async (f: () => Promise<{ ok: true } | { ok: false; problem: Parameters<typeof problemText>[0] }>) => { setBusy(true); setErr(null); try { const r = await f(); if (r.ok) { setAgain(false); go("view"); } else setErr(problemText(r.problem, t)); } catch (e) { setErr(saveMessage(e, t)); } setBusy(false); };

  if (step === "matched" || step === "failed") {
    const say = step === "matched" ? t({ en: `You saw ${money(paise)}${cust ? ` from ${cust}` : ""} in your own bank or UPI app. Write it as found?`, hi: `आपने अपने बैंक या UPI ऐप में ${cust ? `${cust} के ` : ""}${money(paise)} देखे। “मिला” लिखें?`, bn: `আপনি নিজের ব্যাংক বা UPI অ্যাপে ${cust ? `${cust}-এর ` : ""}${money(paise)} দেখেছেন। “পেয়েছি” লিখব?` })
      : t({ en: `${money(paise)}${cust ? ` from ${cust}` : ""} is not in your bank or UPI app. Write it as not received? The bill does not change until you cancel it.`, hi: `${cust ? `${cust} के ` : ""}${money(paise)} आपके बैंक या UPI ऐप में नहीं हैं। “नहीं मिला” लिखें? रद्द करने तक बिल नहीं बदलेगा।`, bn: `${cust ? `${cust}-এর ` : ""}${money(paise)} আপনার ব্যাংক বা UPI অ্যাপে নেই। “পাইনি” লিখব? বাতিল না করা পর্যন্ত বিল বদলাবে না।` });
    // the id depends on the payment and the answer, so the same answer can never be written twice from this phone
    return <ReadBack say={say} busy={busy} error={err} onNo={() => go("view")} onYes={() => wrap(() => shopCommands().reconcilePayment({ opId: `${step === "matched" ? "m" : "f"}_${ev.id}`.slice(0, 48), targetId: ev.id, status: step, ref: ref.trim() || undefined, note: note.trim() || undefined }))}>
      {again && <p className="rounded-xl bg-terracotta/10 p-3 font-semibold text-terracotta">{t({ en: "You gave the other answer before. Both answers will stay in history.", hi: "पहले आपने दूसरा जवाब दिया था। दोनों जवाब हिसाब में रहेंगे।", bn: "আগে আপনি অন্য উত্তর দিয়েছিলেন। দুটোই হিসাবে থাকবে।" })}</p>}
      {step === "matched" && <Field label={t({ en: "UPI reference number (optional)", hi: "UPI रेफ़रेंस नंबर (ज़रूरी नहीं)", bn: "UPI রেফারেন্স নম্বর (না দিলেও চলবে)" })}><input className={inputCls} value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} autoComplete="off" /></Field>}
      <Field label={t({ en: "Note (optional)", hi: "नोट (ज़रूरी नहीं)", bn: "নোট (না দিলেও চলবে)" })}><input className={inputCls} value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} /></Field></ReadBack>;
  }
  if (step === "cancel") return <ReadBack busy={busy} error={err} onNo={() => go("view")} onYes={() => wrap(async () => { await command({ k: "REVERSAL", targetId: ev.id }, { opId: cancelId, reason: ["UPI not received", note.trim()].filter(Boolean).join("; ") }); return { ok: true }; })}
    say={d.k === "PAYMENT" ? t({ en: `Cancel this payment. ${cust} will owe ${money(paise)} more again. The entry stays in history. Is this right?`, hi: `यह पेमेंट रद्द करना है। ${cust} का बाकी फिर ${money(paise)} बढ़ जाएगा। एंट्री हिसाब में रहेगी। सही है?`, bn: `এই পেমেন্ট বাতিল। ${cust}-এর বাকি আবার ${money(paise)} বাড়বে। এন্ট্রি হিসাবে থাকবে। ঠিক আছে?` })
      : t({ en: `Cancel this whole bill of ${money(d.totalPaise)}. Its goods go back into the stock figure${d.customerId && d.totalPaise > d.paidPaise ? " and its udhaar is removed" : ""}. If the customer kept the goods, write the bill again as udhaar after this. Is this right?`, hi: `${money(d.totalPaise)} का पूरा बिल रद्द करना है। सामान माल की गिनती में वापस जाएगा। ग्राहक ने सामान रखा है तो इसके बाद बिल उधार में फिर लिखो। सही है?`, bn: `${money(d.totalPaise)}-এর পুরো বিল বাতিল। জিনিস মালের হিসাবে ফেরত যাবে। গ্রাহক জিনিস রাখলে এরপর বিলটা বাকিতে আবার লেখো। ঠিক আছে?` })}>
    <Field label={t({ en: "Note (optional)", hi: "नोट (ज़रूरी नहीं)", bn: "নোট (না দিলেও চলবে)" })}><input className={inputCls} value={note} maxLength={120} onChange={(e) => setNote(e.target.value)} /></Field></ReadBack>;
  const Row = ({ l, v }: { l: string; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-1.5"><dt className="shrink-0 text-ink-3">{l}</dt><dd className="min-w-0 break-words text-right font-bold">{v}</dd></div>;
  return (
    <div className="grid gap-3">
      <div className="flex items-end justify-between gap-2 rounded-2xl bg-ink p-4 text-ivory [&_span]:!text-ivory"><span className="num text-4xl font-bold">{money(paise)}</span><Status tab={tab} /></div>
      <dl className="card divide-y divide-[#102c23]/10 px-4 py-1">
        <Row l={t({ en: "Customer", hi: "ग्राहक", bn: "গ্রাহক" })} v={cust ?? t({ en: "No name", hi: "बिना नाम", bn: "নামহীন" })} />
        <Row l={t({ en: "Date and time", hi: "तारीख़ और समय", bn: "তারিখ ও সময়" })} v={when(ev.at)} />
        <Row l={t({ en: "Written by", hi: "किसने लिखा", bn: "কে লিখেছে" })} v={`${ev.actorName} · ${ev.deviceName}`} />
        <Row l={t({ en: "How it was known", hi: "कैसे पता चला", bn: "কীভাবে জানা গেল" })} v={d.pay?.source && SOURCE[d.pay.source] ? t(SOURCE[d.pay.source]) : "—"} />
        <Row l={t({ en: "Reference", hi: "रेफ़रेंस", bn: "রেফারেন্স" })} v={checks.map((c) => (c.data.k === "PAY_RECONCILE" ? c.data.ref : undefined)).find(Boolean) ?? d.pay?.ref ?? t({ en: "not written", hi: "नहीं लिखा", bn: "লেখা নেই" })} />
        {d.k === "SALE" ? <Row l={t({ en: "For this bill", hi: "इस बिल के लिए", bn: "এই বিলের জন্য" })} v={<>{d.lines.map((l) => `${qty(l.qtyBase, book.products.get(l.productId))} ${productName(book.products.get(l.productId), lang)}`).join(", ")}<span className="block text-sm font-normal text-ink-3">{t({ en: `Bill ${money(d.totalPaise)}`, hi: `बिल ${money(d.totalPaise)}`, bn: `বিল ${money(d.totalPaise)}` })}</span></>} /> : <Row l={t({ en: "For", hi: "किसलिए", bn: "কীসের জন্য" })} v={t({ en: "Udhaar paid back", hi: "उधार वापस", bn: "বাকি শোধ" })} />}
      </dl>
      {first?.k === "SALE" && <p className="rounded-xl bg-gold-2/30 p-3 text-sm font-semibold">{t({ en: `Some goods came back later. Your bank will show the first amount: ${money(first.paidPaise)}.`, hi: `बाद में कुछ सामान वापस आया। बैंक में पहली रकम दिखेगी: ${money(first.paidPaise)}।`, bn: `পরে কিছু জিনিস ফেরত এসেছে। ব্যাংকে প্রথম টাকা দেখাবে: ${money(first.paidPaise)}।` })}</p>}
      {(tab === "unreconciled" || again) && !undone && <div className="grid gap-2"><p className="text-lg font-semibold">{t({ en: "Look in your own bank or UPI app. Is it there?", hi: "अपने बैंक या UPI ऐप में देखो। वहाँ है?", bn: "নিজের ব্যাংক বা UPI অ্যাপে দেখো। আছে?" })}</p>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn btn-no btn-xl" disabled={tab === "failed"} onClick={() => go("failed")}><X size={24} />{t({ en: "Not there", hi: "नहीं है", bn: "নেই" })}</button>
          <button type="button" className="btn btn-yes btn-xl" disabled={tab === "matched"} onClick={() => go("matched")}><Check size={24} />{t({ en: "Yes, I see it", hi: "हाँ, दिखा", bn: "হ্যাঁ, দেখেছি" })}</button></div></div>}
      {(tab === "matched" || tab === "failed") && !again && <button type="button" className="btn btn-ghost" onClick={() => setAgain(true)}>{t({ en: "I answered this wrongly", hi: "मैंने ग़लत जवाब दिया था", bn: "ভুল উত্তর দিয়েছিলাম" })}</button>}
      {(tab === "failed" || tab === "conflicting") && !undone && <div className="grid gap-2 rounded-2xl border-2 border-terracotta/40 bg-terracotta/5 p-3"><p className="font-semibold">{tab === "failed" ? t({ en: "This money has not come, but the bill still counts it as paid.", hi: "ये पैसे नहीं आए, पर बिल में अभी भी मिले हुए गिने हैं।", bn: "এই টাকা আসেনি, কিন্তু বিলে এখনো পাওয়া ধরা আছে।" }) : t({ en: "There are two different answers. Look once more, and cancel only if the money is really not there.", hi: "दो अलग जवाब हैं। एक बार फिर देखो, और पैसे सच में नहीं हैं तभी रद्द करो।", bn: "দুটো আলাদা উত্তর আছে। আবার দেখো, টাকা সত্যিই না থাকলে তবেই বাতিল করো।" })}</p>
        <button type="button" className="btn btn-no" onClick={() => go("cancel")}><Undo2 size={20} />{d.k === "SALE" ? t({ en: "Cancel this bill", hi: "यह बिल रद्द करो", bn: "এই বিল বাতিল" }) : t({ en: "Cancel this payment", hi: "यह पेमेंट रद्द करो", bn: "এই পেমেন্ট বাতিল" })}</button></div>}
      {undone && <div className="grid gap-2 rounded-2xl border border-line bg-white p-3"><p className="font-semibold">{t({ en: `Cancelled on ${when(cancel?.at ?? ev.at)} by ${cancel?.actorName ?? "?"}. It is not counted anywhere.`, hi: `${cancel?.actorName ?? "?"} ने ${when(cancel?.at ?? ev.at)} को रद्द किया। यह कहीं नहीं गिना जाता।`, bn: `${cancel?.actorName ?? "?"} ${when(cancel?.at ?? ev.at)} বাতিল করেছে। এটা কোথাও গোনা হয় না।` })}</p>
        {rewritten && <p className="font-semibold text-verdigris">{t({ en: `The bill was written again on ${when(rewritten.at)}.`, hi: `बिल ${when(rewritten.at)} को फिर लिखा गया।`, bn: `বিলটা ${when(rewritten.at)} আবার লেখা হয়েছে।` })}</p>}
        {d.k === "SALE" && !rewritten && !(cancel?.data.k === "REVERSAL" && cancel.data.refund) && <button type="button" className="btn btn-gold" onClick={() => { onClose(); open("sale", { customerId: d.customerId, lines: d.lines.map((l) => ({ productId: l.productId, qtyBase: l.qtyBase })), paid: "none" }); }}><ShoppingBag size={20} />{t({ en: "He kept the goods: write it as udhaar", hi: "सामान रख लिया: उधार में लिखो", bn: "জিনিস রেখেছে: বাকিতে লেখো" })}</button>}</div>}
      <h3 className="text-lg font-semibold">{t({ en: "Earlier checks", hi: "पहले की जाँच", bn: "আগের দেখা" })}</h3>
      {checks.length === 0 ? <p className="text-ink-3">{t({ en: "Nobody has checked this yet.", hi: "अभी किसी ने नहीं जाँचा।", bn: "এখনো কেউ দেখেনি।" })}</p> : checks.map((c) => <div key={c.id} className="rounded-xl border border-line bg-white p-2 text-sm"><p className="font-semibold">{describe(c, book, lang, nd).title}</p><p className="text-ink-3">{when(c.at)}{c.data.k === "PAY_RECONCILE" ? [c.data.ref, c.data.note].filter(Boolean).map((x) => ` · ${x}`).join("") : ""}</p></div>)}
      <Link href="/history?show=bills" className="btn btn-ghost">{t({ en: "Open History", hi: "हिसाब खोलो", bn: "হিসাব খোলো" })}</Link>
    </div>
  );
}
