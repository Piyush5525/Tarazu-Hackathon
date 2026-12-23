"use client";
import Link from "next/link";
import { useCallback, useMemo, useState } from "react";
import { Banknote, BookUser, FileSpreadsheet, Pencil, Plus, TriangleAlert, UserPen, UserPlus, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command, useShop } from "@/core/ledger/client";
import { phoneKey } from "@/core/ledger/customer";
import { describe } from "@/core/ledger/describe";
import { uid } from "@/core/ledger/device";
import { useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { parseRupees } from "@/core/ledger/money";
import { useStore } from "@/lib/store";
import { Keypad, ReadBack, SearchBox, Sheet } from "@/components/retail/primitives";
import { NewCustomerForm, saveMessage } from "@/components/retail/forms";
import { useTxn } from "@/components/retail/Txn";
import { EditCustomerForm } from "@/components/retail/CustomerEdit";
import { Speak } from "@/components/ui";
import { PageHero, Reveal, StageChip } from "@/components/motion";

export default function Customers() {
  const t = useT(), book = useBook(), role = useRole(), { money } = useFmt();
  const [q, setQ] = useState(""), [owing, setOwing] = useState(false), [add, setAdd] = useState(false), [sel, setSel] = useState<string | null>(null);
  // an open edit with typing in it: closing the sheet asks first
  const [dirty, setDirty] = useState(false), [askClose, setAskClose] = useState(false);
  const closeSel = () => { if (dirty) setAskClose(true); else setSel(null); };
  const rows = useMemo(() => {
    if (!book) return [];
    const s = q.trim().toLowerCase(), digits = phoneKey(q);
    const hit = (c: (typeof book.customers extends Map<string, infer V> ? V : never)) => !s || [c.name, c.note, c.address, ...(c.aliases ?? [])].some((x) => (x ?? "").toLowerCase().includes(s))
      || (digits.length >= 3 && [c.phone, c.altPhone].some((p) => phoneKey(p).includes(digits)));
    return [...book.customers.values()].map((c) => ({ c, st: book.due.get(c.customerId) })).filter(({ c, st }) => hit(c) && (!owing || (st?.value ?? 0) > 0))
      .sort((a, b) => (b.st?.value ?? 0) - (a.st?.value ?? 0));
  }, [book, q, owing]);
  if (!book) return null;
  const sum = [...book.due.values()].reduce((a, s) => a + Math.max(s.value, 0), 0), adv = [...book.due.values()].reduce((a, s) => a + Math.max(-s.value, 0), 0);
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-3">
      <PageHero kind="book" title={t({ en: "Udhaar", hi: "उधार", bn: "বাকি" })} sub={t({ en: "Who owes you, and who has paid", hi: "किस पर कितना उधार, किसने चुकाया", bn: "কার কাছে কত পাওনা, কে মিটিয়েছে" })} />
      <div className="grid grid-cols-2 gap-3">
        <div className="card p-3"><p className="text-sm font-bold text-ink-3">{t({ en: "Customers owe you", hi: "ग्राहकों से लेना है", bn: "গ্রাহকের কাছে পাবেন" })}</p><p className="num text-3xl font-bold text-bahi">{money(sum)}</p></div>
        <div className="card p-3"><p className="text-sm font-bold text-ink-3">{t({ en: "Advance (you owe)", hi: "एडवांस (आपको देना है)", bn: "অগ্রিম (আপনি দেবেন)" })}</p><p className="num text-3xl font-bold text-verdigris">{money(adv)}</p></div>
      </div>
      <div className="flex gap-2"><div className="min-w-0 flex-1"><SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search name or phone", hi: "नाम या फ़ोन खोजो", bn: "নাম বা ফোন খোঁজো" })} /></div>
        <button className="btn btn-gold" onClick={() => setAdd(true)}><UserPlus size={22} />{t({ en: "New", hi: "नया", bn: "নতুন" })}</button></div>
      {role === "owner" && <Link href="/import" className="btn btn-ghost"><FileSpreadsheet size={22} />{t({ en: "Bring in Excel / CSV", hi: "Excel / CSV से लाओ", bn: "Excel / CSV থেকে আনো" })}</Link>}
      <button onClick={() => setOwing(!owing)} aria-pressed={owing} className={`min-h-12 rounded-full border-2 px-4 font-bold ${owing ? "border-bahi bg-bahi/10 text-bahi" : "border-line bg-white"}`}>{t({ en: "Only those who owe", hi: "सिर्फ़ जिनका बाकी है", bn: "শুধু যাদের বাকি আছে" })}</button>
      {rows.length === 0 && <p className="rounded-2xl bg-ivory-2 p-4 text-lg">{t({ en: "No customers here yet.", hi: "यहाँ अभी कोई ग्राहक नहीं।", bn: "এখানে এখনো গ্রাহক নেই।" })}</p>}
      {rows.map(({ c, st }) => { const v = st?.value ?? 0; return (
        <button key={c.customerId} onClick={() => setSel(c.customerId)} className="card flex min-h-[72px] items-center gap-3 p-3 text-left">
          <span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{c.name}</span><span className="block truncate text-sm text-ink-3">{[c.phone, c.note].filter(Boolean).join(" · ")}</span></span>
          <span className="text-right"><span className={`num block text-2xl font-bold ${v > 0 ? "text-bahi" : v < 0 ? "text-verdigris" : "text-ink-3"}`}>{money(Math.abs(v))}</span>
            <span className="text-xs font-bold text-ink-3">{v > 0 ? t({ en: "owes you", hi: "देना है", bn: "দেবে" }) : v < 0 ? t({ en: "advance: you owe them", hi: "एडवांस: आपको देना", bn: "অগ্রিম: আপনি দেবেন" }) : ""}</span>
            {st?.disputed && <span className="chip chip-warn"><TriangleAlert size={14} />{t({ en: "disputed", hi: "विवाद", bn: "বিবাদ" })}</span>}</span>
        </button>); })}
      <Sheet open={add} onClose={() => setAdd(false)} title={t({ en: "New customer", hi: "नया ग्राहक", bn: "নতুন গ্রাহক" })}><NewCustomerForm onDone={() => setAdd(false)} /></Sheet>
      <Sheet open={!!sel} onClose={closeSel} title={sel ? book.customers.get(sel)?.name ?? "" : ""} wide>
        {askClose && <div role="alertdialog" aria-labelledby="close-q" className="mb-3 grid gap-3 rounded-2xl border-2 border-terracotta/40 bg-terracotta/10 p-3">
          <p id="close-q" className="text-lg font-semibold">{t({ en: "Unsaved changes. Throw away what you typed?", hi: "बदलाव सेव नहीं हुए। जो लिखा उसे छोड़ दें?", bn: "বদল সেভ হয়নি। যা লিখেছেন তা বাদ দেবেন?" })}</p>
          <div className="grid grid-cols-2 gap-3"><button type="button" className="btn btn-no" onClick={() => { setAskClose(false); setDirty(false); setSel(null); }}><X size={22} />{t({ en: "Throw away", hi: "छोड़ दो", bn: "বাদ দাও" })}</button>
            <button type="button" className="btn btn-yes" autoFocus onClick={() => setAskClose(false)}><Pencil size={20} />{t({ en: "Keep editing", hi: "बदलते रहो", bn: "বদলাতে থাকো" })}</button></div></div>}
        {sel && <Statement key={sel} id={sel} onDirty={setDirty} />}</Sheet>
    </div>
  );
}

function Statement({ id, onDirty }: { id: string; onDirty: (d: boolean) => void }) {
  const t = useT(), book = useBook()!, role = useRole(), denied = useShop((s) => s.denied), { money, nd } = useFmt(), lang = useStore((s) => s.lang), open = useTxn((s) => s.open);
  const c = book.customers.get(id)!, st = book.due.get(id), v = st?.value ?? 0;
  const [edit, setEdit] = useState(false);
  const stopEdit = useCallback(() => { setEdit(false); onDirty(false); }, [onDirty]);
  const mayEdit = role === "owner" || !(denied.includes("edit_customer") || denied.includes("view_customers"));
  const [fix, setFix] = useState(false), [txt, setTxt] = useState(""), [step, setStep] = useState(0), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const opId = useState(uid)[0];
  const target = txt ? parseRupees(txt) : null;
  const evs = book.events.filter((e) => { const d = e.data; return ("customerId" in d && d.customerId === id); }).reverse();
  const say = target === null ? "" : t({ en: `Set ${c.name}'s balance to ${money(target)}. It is ${money(v)} now. This will be recorded as a correction with your name.`, hi: `${c.name} का बाकी ${money(target)} करना है। अभी ${money(v)} है। यह आपके नाम से सुधार के तौर पर लिखा जाएगा।`, bn: `${c.name}-এর বাকি ${money(target)} করা হবে। এখন ${money(v)}। আপনার নামে সংশোধন হিসেবে লেখা হবে।` });
  const statementText = v > 0 ? t({ en: `${c.name} owes you ${money(v)}.`, hi: `${c.name} को आपको ${money(v)} देने हैं।`, bn: `${c.name} আপনাকে ${money(v)} দেবে।` }) : v < 0 ? t({ en: `You owe ${c.name} ${money(-v)} (advance).`, hi: `आपको ${c.name} को ${money(-v)} देने हैं (एडवांस)।`, bn: `আপনি ${c.name}-কে ${money(-v)} দেবেন (অগ্রিম)।` }) : t({ en: `${c.name} owes nothing.`, hi: `${c.name} का कुछ बाकी नहीं।`, bn: `${c.name}-এর কিছু বাকি নেই।` });
  if (edit) return <EditCustomerForm customerId={id} onClose={stopEdit} onDirty={onDirty} />;
  if (fix) {
    if (step === 0) return <div className="grid gap-3"><p className="text-lg font-semibold">{t({ en: "What should the balance be? ₹", hi: "बाकी कितना होना चाहिए? ₹", bn: "বাকি কত হওয়া উচিত? ₹" })}</p><div className="num rounded-2xl border border-line bg-white p-3 text-4xl font-bold">₹{txt ? nd(txt) : "0"}</div><Keypad value={txt} onChange={setTxt} decimal />
      <button className="btn btn-gold btn-xl" disabled={target === null} onClick={() => setStep(1)}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button><button className="btn btn-ghost" onClick={() => setFix(false)}>{t({ en: "Cancel", hi: "रद्द", bn: "বাতিল" })}</button></div>;
    return <ReadBack say={say} busy={busy} error={err} onNo={() => setStep(0)} onYes={async () => { setBusy(true); try { await command({ k: "BALANCE_SET", customerId: id, duePaise: target! }, { opId, reason: "balance correction" }); setFix(false); setStep(0); setBusy(false); } catch (e) { setErr(saveMessage(e, t)); setBusy(false); } }} />;
  }
  return (
    <div className="grid gap-3">
      <div className="rounded-2xl bg-ink p-4 text-ivory"><p className="num text-4xl font-bold">{money(Math.abs(v))}</p><p className="text-lg">{statementText}</p>
        {[c.phone, c.altPhone, c.address, c.note].filter(Boolean).map((x, i) => <p key={i} className="text-sm opacity-70 [overflow-wrap:anywhere]">{x}</p>)}</div>
      <Speak text={statementText} />
      {c.disputedFields?.length ? <a href="/review" className="rounded-2xl bg-terracotta/10 p-3 font-bold text-terracotta">{t({ en: "Synchronization conflict: two phones wrote different details for this customer. The owner chooses in Review.", hi: "सिंक में टकराव: दो फ़ोन ने इस ग्राहक की अलग जानकारी लिखी। मालिक जाँच में चुनेगा।", bn: "সিঙ্কে গরমিল: দুই ফোন এই গ্রাহকের আলাদা তথ্য লিখেছে। মালিক যাচাইয়ে বেছে নেবেন।" })}</a> : null}
      {mayEdit ? <button data-edit-customer className="btn btn-ghost" onClick={() => setEdit(true)}><UserPen size={22} />{t({ en: "Edit customer", hi: "ग्राहक की जानकारी बदलो", bn: "গ্রাহকের তথ্য বদলাও" })}</button>
        : <p className="rounded-2xl bg-ivory-2 p-3 font-semibold">{t({ en: "Permission denied: the owner has switched off customer editing for you.", hi: "अनुमति नहीं: मालिक ने आपके लिए ग्राहक बदलना बंद किया है।", bn: "অনুমতি নেই: মালিক আপনার জন্য গ্রাহক বদলানো বন্ধ রেখেছেন।" })}</p>}
      {st?.disputed && <a href="/review" className="rounded-2xl bg-terracotta/10 p-3 font-bold text-terracotta">{t({ en: "This balance is disputed. The figure shown is the last one everyone agrees on.", hi: "इस बाकी पर विवाद है। दिखाया आँकड़ा वो है जिस पर सब सहमत हैं।", bn: "এই বাকি নিয়ে বিবাদ আছে। দেখানো সংখ্যাটি সবার মানা শেষ সংখ্যা।" })}</a>}
      <div className="grid grid-cols-2 gap-2">
        <button className="btn btn-yes" onClick={() => open("payment", { customerId: id })}><Banknote size={22} />{t({ en: "Payment received", hi: "पैसे मिले", bn: "টাকা পেলাম" })}</button>
        <button className="btn btn-gold" onClick={() => open("credit", { customerId: id })}><BookUser size={22} />{t({ en: "Gave credit", hi: "उधार दिया", bn: "বাকি দিলাম" })}</button>
        <button className="btn btn-ink" onClick={() => open("sale", { customerId: id })}><Plus size={22} />{t({ en: "Sale on udhaar", hi: "उधार बिक्री", bn: "বাকিতে বিক্রি" })}</button>
        <button className="btn btn-ghost" onClick={() => setFix(true)}><Pencil size={20} />{t({ en: "Correct balance", hi: "बाकी सुधारो", bn: "বাকি সংশোধন" })}</button>
      </div>
      <h3 className="text-lg font-semibold">{t({ en: "Statement", hi: "हिसाब", bn: "হিসাব" })}</h3>
      {evs.map((e) => { const ef = book.effects.get(e.id)?.find((x) => x.entity === `due:${id}`); const d = describe(e, book, lang, nd); return (
        <div key={e.id} className={`rounded-xl border border-line bg-white p-2 text-sm ${book.reversedBy.has(e.id) ? "opacity-50 line-through" : ""}`}><p className="font-semibold">{d.title}</p>{e.data.k === "CUSTOMER_EDIT" && role === "owner" && d.detail && <p className="[overflow-wrap:anywhere]">{d.detail}</p>}
          <p className="text-ink-3">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}{ef && !book.reversedBy.has(e.id) ? ` · ${money(ef.before)} → ${money(ef.after)}` : ""}</p></div>); })}
    </div>
  );
}
