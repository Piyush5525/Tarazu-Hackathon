"use client";
import { useState } from "react";
import { CalendarX2, CheckCircle2, ChevronRight, Scale, ShieldAlert } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { uid } from "@/core/ledger/device";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { parseRupees, toBase } from "@/core/ledger/money";
import type { Conflict, FieldConflict, Projection } from "@/core/ledger/project";
import { buildCustomerEdit } from "@/core/ledger/customer";
import { useShop } from "@/core/ledger/client";
import { fieldLabel } from "@/components/retail/CustomerEdit";
import { UserRoundCog } from "lucide-react";
import { Field, inputCls, Keypad, ReadBack, Sheet } from "@/components/retail/primitives";
import { saveMessage } from "@/components/retail/forms";
import { useStore } from "@/lib/store";
import Link from "next/link";
import { PageHero } from "@/components/motion";
import { useBatchConflicts } from "@/lib/shop";

const nameOf = (book: Projection, entity: string, lang: "en" | "hi" | "bn") =>
  entity.startsWith("stock:") ? productName(book.products.get(entity.slice(6)), lang) : entity.startsWith("due:") ? book.customers.get(entity.slice(4))?.name ?? "?" : entity;

export default function Review() {
  const t = useT(), book = useBook(), role = useRole(), lang = useStore((s) => s.lang), [pick, setPick] = useState<Conflict | null>(null), [past, setPast] = useState(false), lots = useBatchConflicts();
  if (!book) return null;
  const open = book.conflicts.filter((c) => c.open), done = book.conflicts.filter((c) => !c.open && (c.proposals.length || c.resolution)), cust = book.customerConflicts;
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-3">
      <PageHero kind="conflict" title={t({ en: "Needs a decision", hi: "फ़ैसला चाहिए", bn: "সিদ্ধান্ত দরকার" })} sub={t({ en: "Both sides are kept until the owner chooses", hi: "मालिक के चुनने तक दोनों रखे हैं", bn: "মালিক বেছে নেওয়া পর্যন্ত দুটোই রাখা আছে" })} />
      {role !== "owner" && <p className="rounded-2xl bg-ivory-2 p-3 font-semibold">{t({ en: "Only the owner can decide these. Nothing is lost: every entry is kept.", hi: "इन पर सिर्फ़ मालिक फ़ैसला करेगा। कुछ खोया नहीं: हर एंट्री रखी है।", bn: "এগুলো শুধু মালিক ঠিক করবে। কিছু হারায়নি।" })}</p>}
      {lots > 0 && <Link href="/stock/batches?show=disputed" className="card flex min-h-[72px] items-center gap-3 p-4"><CalendarX2 size={26} className="shrink-0 text-terracotta" /><b className="flex-1 text-lg">{t({ en: `${lots} batch ${lots === 1 ? "entry does" : "entries do"} not agree`, hi: `${lots} बैच एंट्री में फ़र्क है`, bn: `${lots}টি ব্যাচ এন্ট্রি মেলে না` })}</b><ChevronRight size={22} className="shrink-0" /></Link>}
      {cust.map((c) => <CustomerConflictCard key={c.id} c={c} book={book} owner={role === "owner"} />)}
      {open.length === 0 && lots === 0 && cust.length === 0 && <div className="card flex items-center gap-3 p-5"><CheckCircle2 size={36} className="text-verdigris" /><p className="text-xl font-semibold">{t({ en: "Nothing to review. Both phones agree.", hi: "जाँचने को कुछ नहीं। दोनों फ़ोन एक जैसे हैं।", bn: "যাচাই করার কিছু নেই।" })}</p></div>}
      {open.map((c) => <Card key={c.id} c={c} book={book} owner={role === "owner"} onDecide={() => setPick(c)} />)}
      {done.length > 0 && <button className="btn btn-ghost" onClick={() => setPast(!past)}>{t({ en: `Decided earlier (${done.length})`, hi: `पहले तय हुए (${done.length})`, bn: `আগে ঠিক হয়েছে (${done.length})` })}</button>}
      {past && done.map((c) => <Card key={c.id} c={c} book={book} owner={false} onDecide={() => {}} />)}
      <Sheet open={!!pick} onClose={() => setPick(null)} title={pick ? nameOf(book, pick.entity, lang) : ""} wide>{pick && <Decide c={pick} book={book} done={() => setPick(null)} />}</Sheet>
    </div>
  );
}

function fmtVal(book: Projection, entity: string, v: number, f: ReturnType<typeof useFmt>) {
  return entity.startsWith("stock:") ? f.qty(v, book.products.get(entity.slice(6))) : f.money(v);
}

function Card({ c, book, owner, onDecide }: { c: Conflict; book: Projection; owner: boolean; onDecide: () => void }) {
  const t = useT(), f = useFmt(), lang = useStore((s) => s.lang);
  const v = (n: number) => fmtVal(book, c.entity, n, f), what = nameOf(book, c.entity, lang);
  const kindText = { value: t({ en: "Two different figures", hi: "दो अलग आँकड़े", bn: "দুটো আলাদা সংখ্যা" }), count_vs_movement: t({ en: "A count and a sale/delivery at the same time", hi: "गिनती और बिक्री/माल एक साथ", bn: "গোনা আর বিক্রি একসাথে" }), oversold: t({ en: "More sold than we had / unexpected balance", hi: "जितना था उससे ज़्यादा बिका / अजीब बाकी", bn: "যা ছিল তার চেয়ে বেশি বিক্রি" }), dup_payment: t({ en: "Same payment maybe written twice", hi: "एक ही पेमेंट शायद दो बार लिखा", bn: "একই পেমেন্ট হয়তো দুবার লেখা" }), dup_reversal: t({ en: "The same entry cancelled twice", hi: "एक ही एंट्री दो बार रद्द", bn: "একই এন্ট্রি দুবার বাতিল" }) }[c.kind];
  return (
    <article className={`card p-4 ${c.open ? "border-terracotta/40" : "opacity-80"}`}>
      <div className="flex items-center gap-2">{c.open ? <ShieldAlert className="text-terracotta" size={22} /> : <CheckCircle2 className="text-verdigris" size={22} />}<h2 className="text-xl font-semibold">{what}</h2><span className="chip chip-gold ml-auto">{kindText}</span></div>
      {c.kind !== "dup_reversal" && <p className="mt-2 text-lg">{t({ en: "Last figure everyone agrees on:", hi: "आख़िरी आँकड़ा जिस पर सब सहमत:", bn: "সবার মানা শেষ সংখ্যা:" })} <b className="num">{v(c.baseValue)}</b></p>}
      <div className="mt-2 grid gap-2">
        {c.proposals.map((p) => <div key={p.evId} className="flex items-center justify-between gap-2 rounded-xl border border-line bg-white p-2"><span><b>{p.by}</b> <span className="text-sm text-ink-3">({p.device}) · {p.role === "owner" ? t({ en: "owner", hi: "मालिक", bn: "মালিক" }) : t({ en: "helper", hi: "हेल्पर", bn: "সহকারী" })}</span>{p.reason && <span className="block text-sm italic">“{p.reason}”</span>}</span><span className="num text-xl font-bold">{v(p.value)}</span></div>)}
        {c.movements.map((m) => <div key={m.evId} className="rounded-xl border border-line bg-white p-2 text-sm"><b>{m.by}</b> ({m.device}) · {describe(book.byId.get(m.evId)!, book, lang, f.nd).title}{m.delta !== 0 && <b className="num"> · {c.entity.startsWith("stock") ? v(m.delta) : f.money(m.delta, true)}</b>}</div>)}
      </div>
      {c.staleResolutionIds.length > 0 && <p className="mt-2 rounded-xl bg-gold-2/30 p-2 text-sm font-semibold">{t({ en: "An earlier decision is out of date because a newer entry arrived. Please look again.", hi: "पहले का फ़ैसला पुराना हो गया क्योंकि नई एंट्री आ गई। फिर से देखो।", bn: "আগের সিদ্ধান্ত পুরনো, নতুন এন্ট্রি এসেছে।" })}</p>}
      {c.competingResolutionIds.length > 0 && <p className="mt-2 rounded-xl bg-gold-2/30 p-2 text-sm font-semibold">{t({ en: "Two owners decided differently. Decide once more.", hi: "दो मालिकों ने अलग फ़ैसले किए। एक बार फिर तय करो।", bn: "দুজন মালিক আলাদা সিদ্ধান্ত নিয়েছে।" })}</p>}
      {c.resolution && <p className="mt-2 rounded-xl bg-verdigris/10 p-2 font-semibold text-verdigris">{t({ en: `Decided by ${c.resolution.by}`, hi: `${c.resolution.by} ने तय किया`, bn: `${c.resolution.by} ঠিক করেছে` })}{c.resolution.value !== undefined && `: ${v(c.resolution.value)}`}{c.resolution.reason && ` · “${c.resolution.reason}”`}</p>}
      {c.open && owner && <button className="btn btn-gold btn-xl mt-3 w-full" onClick={onDecide}><Scale size={24} />{t({ en: "Decide", hi: "फ़ैसला करो", bn: "ঠিক করো" })}</button>}
    </article>
  );
}

function Decide({ c, book, done }: { c: Conflict; book: Projection; done: () => void }) {
  const t = useT(), f = useFmt(), lang = useStore((s) => s.lang);
  const [val, setVal] = useState<number | null>(null), [txt, setTxt] = useState(""), [typing, setTyping] = useState(false), [reason, setReason] = useState(""), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [keep, setKeep] = useState<"both" | string | null>(null);
  const opId = useState(uid)[0];
  const isStock = c.entity.startsWith("stock:"), p = isStock ? book.products.get(c.entity.slice(6)) : undefined;
  const v = (n: number) => fmtVal(book, c.entity, n, f), what = nameOf(book, c.entity, lang);
  const moveSum = c.movements.reduce((a, m) => a + m.delta, 0);
  const typed = typing && txt ? (isStock ? toBase(p!.baseUnit, txt, p!.baseUnit === "g" ? "kg" : p!.baseUnit === "ml" ? "l" : "pc") : parseRupees(txt)) : null;
  const finalVal = typing ? typed : val;
  const run = async (data: Parameters<typeof command>[0]) => { setBusy(true); try { await command(data, { opId, reason: reason || undefined }); done(); } catch (e) { setErr(saveMessage(e, t)); setBusy(false); } };

  if (c.kind === "dup_payment") {
    const [a, b] = c.pair!.map((id) => book.byId.get(id)!);
    const choice = keep;
    if (!choice) return (
      <div className="grid gap-3"><p className="text-lg">{t({ en: "Two payments of the same amount were written. Were there really two payments?", hi: "एक ही रकम के दो पेमेंट लिखे गए। क्या सच में दो बार पैसे मिले?", bn: "একই টাকার দুটো পেমেন্ট লেখা। সত্যিই দুবার পেয়েছেন?" })}</p>
        {[a, b].map((e) => <div key={e.id} className="rounded-xl border border-line bg-white p-3">{describe(e, book, lang, f.nd).title}<br /><span className="text-sm text-ink-3">{e.deviceName} · {new Date(e.at).toLocaleTimeString("en-IN")}</span></div>)}
        <button className="btn btn-yes btn-xl" onClick={() => setKeep("both")}>{t({ en: "Yes, two real payments: keep both", hi: "हाँ, दो असली पेमेंट: दोनों रखो", bn: "হ্যাঁ, দুটোই সত্যি: দুটোই রাখো" })}</button>
        {[a, b].map((e) => <button key={e.id} className="btn btn-no" onClick={() => setKeep(e.id)}>{t({ en: `No: cancel the one by ${e.actorName} (${e.deviceName})`, hi: `नहीं: ${e.actorName} (${e.deviceName}) वाला रद्द करो`, bn: `না: ${e.actorName}-এরটা বাতিল` })}</button>)}</div>);
    const say = choice === "both" ? t({ en: "Keep both payments. The customer's balance stays as shown.", hi: "दोनों पेमेंट रखो। ग्राहक का बाकी वैसा ही रहेगा।", bn: "দুটোই রাখো।" }) : t({ en: "Cancel one payment. The balance goes up by that amount.", hi: "एक पेमेंट रद्द करो। बाकी उतना बढ़ जाएगा।", bn: "একটা পেমেন্ট বাতিল।" });
    return <ReadBack say={say} busy={busy} error={err} onNo={() => setKeep(null)} onYes={() => choice === "both" ? run({ k: "RESOLUTION", entity: c.entity, decision: "keep_both", resolves: c.memberIds }) : run({ k: "REVERSAL", targetId: choice })}>
      <Field label={t({ en: "Reason", hi: "वजह", bn: "কারণ" })}><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></Field></ReadBack>;
  }
  if (c.kind === "dup_reversal" || (c.kind === "oversold" && val === null && !typing)) {
    return (
      <div className="grid gap-3"><p className="text-lg">{c.kind === "dup_reversal" ? t({ en: "The same entry was cancelled twice. Only one cancel counts. The second is kept in history.", hi: "एक ही एंट्री दो बार रद्द हुई। सिर्फ़ एक गिनी गई। दूसरी हिसाब में रखी है।", bn: "একই এন্ট্রি দুবার বাতিল। একটাই গোনা হয়েছে।" }) : t({ en: "More was sold than the book says we had. Nothing was removed. You can enter the true count, or accept as it is.", hi: "खाते में जितना था उससे ज़्यादा बिका। कुछ हटाया नहीं गया। सही गिनती डालो, या जैसा है वैसा मानो।", bn: "খাতার চেয়ে বেশি বিক্রি হয়েছে।" })}</p>
        {c.kind === "oversold" && isStock && <button className="btn btn-gold btn-xl" onClick={() => setTyping(true)}>{t({ en: "Enter the true count", hi: "सही गिनती डालो", bn: "সঠিক গোনা দিন" })}</button>}
        <Field label={t({ en: "Reason", hi: "वजह", bn: "কারণ" })}><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {err && <p className="font-semibold text-terracotta">{err}</p>}
        <button className="btn btn-yes btn-xl" disabled={busy} onClick={() => run({ k: "RESOLUTION", entity: c.entity, decision: "ack", resolves: c.memberIds })}>{t({ en: "I have seen it, keep as it is", hi: "देख लिया, जैसा है वैसा रखो", bn: "দেখেছি, এভাবেই থাক" })}</button></div>);
  }
  // value choice
  if (finalVal === null || finalVal === undefined || (typing && !typed && typed !== 0) || step0(typing, val)) {
    return (
      <div className="grid gap-3">
        <p className="text-lg">{t({ en: `Which is right for ${what}?`, hi: `${what} के लिए सही कौन सा है?`, bn: `${what}-এর সঠিক কোনটা?` })}</p>
        {!typing && c.proposals.map((p) => (
          <div key={p.evId} className="grid gap-2 rounded-2xl border border-line bg-white p-3">
            <p><b>{p.by}</b> ({p.device}) {t({ en: "said", hi: "ने कहा", bn: "বলেছে" })}: <b className="num text-xl">{v(p.value)}</b></p>
            {c.kind === "count_vs_movement" && moveSum !== 0 ? <div className="grid grid-cols-2 gap-2">
              <button className="btn btn-ghost !min-h-14 text-sm" onClick={() => setVal(p.value)}>{t({ en: `Count already included the movement → ${v(p.value)}`, hi: `गिनती में वो पहले से शामिल थी → ${v(p.value)}`, bn: `গোনায় ধরা ছিল → ${v(p.value)}` })}</button>
              <button className="btn btn-ghost !min-h-14 text-sm" onClick={() => setVal(p.value + moveSum)}>{t({ en: `Not included → ${v(p.value + moveSum)}`, hi: `शामिल नहीं थी → ${v(p.value + moveSum)}`, bn: `ধরা ছিল না → ${v(p.value + moveSum)}` })}</button></div>
              : <button className="btn btn-yes !min-h-14" onClick={() => setVal(p.value)}>{t({ en: `This is right: ${v(p.value)}`, hi: `यही सही है: ${v(p.value)}`, bn: `এটাই ঠিক: ${v(p.value)}` })}</button>}
          </div>))}
        {!typing && <button className="btn btn-gold" onClick={() => setTyping(true)}>{t({ en: "Neither: I will enter the right figure", hi: "कोई नहीं: मैं सही आँकड़ा डालूँगा", bn: "কোনোটাই নয়: আমি সঠিকটা দেব" })}</button>}
        {typing && <><div className="num rounded-2xl border border-line bg-white p-3 text-4xl font-bold">{txt ? f.nd(txt) : "0"}</div><Keypad value={txt} onChange={setTxt} decimal big={isStock} />
          <button className="btn btn-gold btn-xl" disabled={typed === null} onClick={() => { setVal(typed); setTyping(false); }}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button></>}
      </div>);
  }
  const say = t({ en: `You decide that ${what} is ${v(finalVal)}. Both phones will show this. All other entries stay in history.`, hi: `आप तय कर रहे हैं कि ${what} ${v(finalVal)} है। दोनों फ़ोन यही दिखाएँगे। बाकी सब एंट्री हिसाब में रहेंगी।`, bn: `আপনি ঠিক করছেন ${what} ${v(finalVal)}। দুই ফোনেই এটাই দেখাবে।` });
  return <ReadBack say={say} busy={busy} error={err} onNo={() => { setVal(null); setTyping(false); setTxt(""); }} onYes={() => run({ k: "RESOLUTION", entity: c.entity, decision: "value", value: finalVal, resolves: c.memberIds })}>
    <Field label={t({ en: "Why this figure? (shown to everyone)", hi: "यह आँकड़ा क्यों? (सबको दिखेगा)", bn: "কেন এই সংখ্যা?" })}><input className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></Field></ReadBack>;
}
function step0(typing: boolean, val: number | null) { return !typing && val === null; }

/** two phones wrote different values for one customer detail. Both stay; the owner picks one, which is saved as an owner edit that has seen both. */
function CustomerConflictCard({ c, book, owner }: { c: FieldConflict; book: Projection; owner: boolean }) {
  const t = useT(), denied = useShop((s) => s.denied), [pick, setPick] = useState<string | null | undefined>(undefined), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const opId = useState(uid)[0], name = book.customers.get(c.customerId)?.name ?? "?", label = fieldLabel(t, c.field), none = t({ en: "(empty)", hi: "(खाली)", bn: "(ফাঁকা)" });
  const choose = async (v: string | null) => {
    const r = buildCustomerEdit(book, { role: "owner", denied }, c.customerId, { [c.field]: v ?? "" }, [c.field]);
    if (!r.ok) { setErr(t({ en: "Unable to save changes.", hi: "बदलाव सेव नहीं हो पाए।", bn: "বদল সেভ করা গেল না।" })); return; }
    setBusy(true); try { await command(r.data, { opId, reason: "owner chose between two phones" }); } catch (e) { setErr(saveMessage(e, t)); } setBusy(false);
  };
  if (pick !== undefined) return (
    <article className="card p-4"><ReadBack say={t({ en: `${name}: ${label} will be "${pick || none}". Both phones will show this. The other value stays in history. No money changes.`, hi: `${name}: ${label} "${pick || none}" होगा। दोनों फ़ोन यही दिखाएँगे। दूसरा हिसाब में रहेगा। पैसा नहीं बदलेगा।`, bn: `${name}: ${label} "${pick || none}" হবে। দুই ফোনেই এটাই দেখাবে। অন্যটি ইতিহাসে থাকবে। টাকা বদলাবে না।` })}
      busy={busy} error={err} onNo={() => setPick(undefined)} onYes={() => choose(pick)} /></article>);
  return (
    <article className="card border-terracotta/40 p-4">
      <div className="flex flex-wrap items-center gap-2"><UserRoundCog className="text-terracotta" size={22} /><h2 className="min-w-0 flex-1 text-xl font-semibold [overflow-wrap:anywhere]">{name}</h2><span className="chip chip-gold">{t({ en: "Synchronization conflict", hi: "सिंक में टकराव", bn: "সিঙ্কে গরমিল" })}</span></div>
      <p className="mt-2 text-lg">{t({ en: `Two phones wrote a different ${label.toLowerCase()}.`, hi: `दो फ़ोन ने अलग ${label} लिखा।`, bn: `দুই ফোন আলাদা ${label} লিখেছে।` })}</p>
      <div className="mt-2 grid gap-2">{c.proposals.map((p) => (
        <div key={p.evId} className="grid gap-2 rounded-xl border border-line bg-white p-2">
          <p className="[overflow-wrap:anywhere]"><b>{p.by}</b> <span className="text-sm text-ink-3">({p.device})</span>: <b>{p.value || none}</b></p>
          {owner && <button className="btn btn-yes !min-h-12" onClick={() => setPick(p.value)}>{t({ en: `This is right: ${p.value || none}`, hi: `यही सही है: ${p.value || none}`, bn: `এটাই ঠিক: ${p.value || none}` })}</button>}
        </div>))}</div>
      {!owner && <p className="mt-2 text-sm font-semibold">{t({ en: "Only the owner can choose. Both are kept.", hi: "सिर्फ़ मालिक चुनेगा। दोनों रखे हैं।", bn: "শুধু মালিক বেছে নেবেন। দুটোই রাখা আছে।" })}</p>}
    </article>);
}
