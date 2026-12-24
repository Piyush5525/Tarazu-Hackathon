"use client";
import { useState } from "react";
import { CalendarDays, Check, Info, Tag } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command, saveErrorText } from "@/core/ledger/client";
import { uid } from "@/core/ledger/device";
import { parseRupees, toBase, asciiDigits } from "@/core/ledger/money";
import type { ListedDraft } from "@/core/shop/catalogue-draft";
import type { BaseUnit, ProductData } from "@/core/ledger/types";
import { useCustomerRights, useRole } from "@/core/ledger/hooks";
import { Speak } from "@/components/ui";
import { Field, inputCls } from "./primitives";

export const saveMessage = (e: unknown, t: ReturnType<typeof useT>) =>
  saveErrorText(e) === "storage_full"
    ? t({ en: "This phone is almost full. Free some space, then try again. Nothing was lost.", hi: "फ़ोन की जगह लगभग भर गई है। जगह बनाकर फिर कोशिश करो। कुछ खोया नहीं।", bn: "ফোনে জায়গা প্রায় শেষ। জায়গা করে আবার চেষ্টা করো। কিছু হারায়নি।" })
    : saveErrorText(e) === "permission_denied"
    ? t({ en: "Permission denied: the owner has switched this off for you. Nothing was saved.", hi: "अनुमति नहीं: मालिक ने यह आपके लिए बंद किया है। कुछ सेव नहीं हुआ।", bn: "অনুমতি নেই: মালিক এটা আপনার জন্য বন্ধ রেখেছেন। কিছু সেভ হয়নি।" })
    : saveErrorText(e) === "moved"
    ? t({ en: "This shop is on another phone now. Nothing was saved here. Write it on the new phone.", hi: "यह दुकान अब दूसरे फ़ोन पर है। यहाँ कुछ सेव नहीं हुआ। नए फ़ोन पर लिखो।", bn: "এই দোকান এখন অন্য ফোনে। এখানে কিছু সেভ হয়নি। নতুন ফোনে লেখো।" })
    : t({ en: "Could not save. Please try again.", hi: "सेव नहीं हो पाया। फिर कोशिश करो।", bn: "সেভ হয়নি। আবার চেষ্টা করো।" });

/** shown wherever a helper would otherwise add or change a customer, once the owner has switched that off */
export function CustomersOffNote() {
  const t = useT(), say = t({ en: "Permission denied: the owner has switched off adding and changing customers for you. Please ask the owner.", hi: "अनुमति नहीं: मालिक ने आपके लिए ग्राहक जोड़ना और बदलना बंद किया है। मालिक से कहो।", bn: "অনুমতি নেই: মালিক আপনার জন্য গ্রাহক যোগ ও বদল বন্ধ রেখেছেন। মালিককে বলো।" });
  return <div role="note" data-customers-off className="grid gap-2 rounded-2xl bg-ivory-2 p-3 font-semibold"><p>{say}</p><Speak text={say} /></div>;
}

export function NewCustomerForm({ onDone, initialName = "" }: { onDone: (customerId: string) => void; initialName?: string }) {
  const t = useT(), rights = useCustomerRights();
  const [name, setName] = useState(initialName), [phone, setPhone] = useState(""), [note, setNote] = useState(""), [due, setDue] = useState("");
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const opId = useState(uid)[0];
  const save = async () => {
    const dueP = due ? parseRupees(due) : 0;
    if (!name.trim()) return setErr(t({ en: "Please write the name.", hi: "नाम लिखो।", bn: "নাম লেখো।" }));
    if (dueP === null) return setErr(t({ en: "The old balance is not a number.", hi: "पुराना बाकी संख्या नहीं है।", bn: "পুরনো বাকি সংখ্যা নয়।" }));
    setBusy(true);
    try {
      const customerId = uid();
      await command({ k: "CUSTOMER_SAVED", customerId, name: name.trim(), phone: phone.trim() || undefined, note: note.trim() || undefined, isNew: true, openingDuePaise: dueP || undefined }, { opId });
      onDone(customerId);
    } catch (e) { setErr(saveMessage(e, t)); setBusy(false); }
  };
  if (!rights.add) return <CustomersOffNote />; // also when the owner switches it off while this form is open
  return (
    <div className="grid gap-3">
      <Field label={t({ en: "Name", hi: "नाम", bn: "নাম" })}><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
      <Field label={t({ en: "Phone (optional)", hi: "फ़ोन (ज़रूरी नहीं)", bn: "ফোন (না দিলেও চলবে)" })}><input className={inputCls} value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" /></Field>
      <Field label={t({ en: "Remember him by (optional)", hi: "पहचान (जैसे: मंदिर के पास)", bn: "চেনার উপায় (যেমন: মন্দিরের কাছে)" })} hint={t({ en: "Helps when two customers have the same name.", hi: "दो ग्राहकों का नाम एक हो तो काम आता है।", bn: "দুই গ্রাহকের একই নাম হলে কাজে লাগে।" })}><input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <Field label={t({ en: "Old balance owed to you, ₹ (optional)", hi: "पुराना बाकी जो आपको मिलना है, ₹ (ज़रूरी नहीं)", bn: "পুরনো বাকি যা পাওনা, ₹ (না থাকলে ফাঁকা)" })}><input className={inputCls} value={due} onChange={(e) => setDue(asciiDigits(e.target.value))} inputMode="decimal" /></Field>
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
      <button className="btn btn-yes btn-xl" onClick={save} disabled={busy}><Check size={26} />{t({ en: "Save customer", hi: "ग्राहक सेव करो", bn: "গ্রাহক সেভ করো" })}</button>
    </div>
  );
}

const KINDS: { id: BaseUnit; en: string; hi: string; bn: string; per: { en: string; hi: string; bn: string } }[] = [
  { id: "pc", en: "Packet / piece", hi: "पैकेट / पीस", bn: "প্যাকেট / পিস", per: { en: "per packet", hi: "प्रति पैकेट", bn: "প্রতি প্যাকেট" } },
  { id: "g", en: "By weight (kg)", hi: "तौल (किलो)", bn: "ওজন (কেজি)", per: { en: "per kg", hi: "प्रति किलो", bn: "প্রতি কেজি" } },
  { id: "ml", en: "Liquid (litre)", hi: "तरल (लीटर)", bn: "তরল (লিটার)", per: { en: "per litre", hi: "प्रति लीटर", bn: "প্রতি লিটার" } },
];

const listNote = (d: ListedDraft, t: ReturnType<typeof useT>) => t({ en: "Name filled in from the public list. It is not checked: match it with the packet.", hi: "नाम सार्वजनिक सूची से भरा है। यह जाँचा हुआ नहीं है: पैकेट से मिलाओ।", bn: "নাম পাবলিক তালিকা থেকে নেওয়া। যাচাই করা নয়: প্যাকেটের সঙ্গে মেলাও।" })
  + (d.missing.includes("pack") ? t({ en: " Add the pack size.", hi: " पैकेट का वज़न या साइज़ भी लिखो।", bn: " প্যাকেটের মাপও লেখো।" }) : "") + t({ en: " Read the price from the packet yourself.", hi: " दाम पैकेट से ख़ुद देखकर लिखो।", bn: " দাম প্যাকেট দেখে নিজে লেখো।" });

export function ProductForm({ existing, onDone, initialName, listed }: { existing?: ProductData; /** what the public list says about the scanned packet: shown as suggestions */ listed?: ListedDraft; onDone: (productId: string) => void; /** a suggestion the person can change (e.g. from the public product list) */ initialName?: string }) {
  const t = useT(), role = useRole();
  const [name, setName] = useState(existing?.name ?? listed?.name ?? initialName ?? ""), [nameHi, setNameHi] = useState(existing?.nameHi ?? "");
  const [aliases, setAliases] = useState((existing?.aliases ?? []).join(", "));
  const [kind, setKind] = useState<BaseUnit>(existing?.baseUnit ?? "pc");
  const [label, setLabel] = useState(existing?.unitLabel ?? "packet");
  const [rate, setRate] = useState(existing ? String(existing.ratePaise / 100) : "");
  const [low, setLow] = useState(existing ? String(existing.baseUnit === "pc" ? existing.lowStockBase : existing.lowStockBase / 1000) : "");
  const [open, setOpen] = useState(""), [cost, setCost] = useState(existing?.costPaise !== undefined ? String(existing.costPaise / 100) : "");
  const [dated, setDated] = useState(!!existing?.expiryTracked), [group, setGroup] = useState(existing?.category);
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const opId = useState(uid)[0];
  const k = KINDS.find((x) => x.id === kind)!;
  const save = async () => {
    const ratePaise = parseRupees(rate), costPaise = cost ? parseRupees(cost) : undefined;
    const per = kind === "pc" ? "pc" : kind === "g" ? "kg" : "l";
    const lowBase = low ? toBase(kind, low, per) : 0, openBase = open ? toBase(kind, open, per) : 0;
    if (!name.trim()) return setErr(t({ en: "Please write the item name.", hi: "सामान का नाम लिखो।", bn: "জিনিসের নাম লেখো।" }));
    if (ratePaise === null || ratePaise <= 0) return setErr(t({ en: "Please write the selling price.", hi: "बेचने का भाव लिखो।", bn: "বিক্রির দাম লেখো।" }));
    if (lowBase === null || openBase === null || costPaise === null) return setErr(t({ en: "A number looks wrong.", hi: "कोई संख्या ग़लत लग रही है।", bn: "কোনো সংখ্যা ভুল মনে হচ্ছে।" }));
    setBusy(true);
    try {
      const productId = existing?.productId ?? uid();
      const data: ProductData = {
        // what this form does not show stays as it was
        sku: existing?.sku, categoryId: existing?.categoryId, variantOf: existing?.variantOf, variantLabel: existing?.variantLabel,
        category: group, shelfLifeDays: existing?.shelfLifeDays, expiryTracked: dated || (existing?.expiryTracked !== undefined ? false : undefined),
        productId, name: name.trim(), nameHi: nameHi.trim() || undefined, aliases: [...new Set(aliases.split(",").map((a) => a.trim()).filter(Boolean))],
        baseUnit: kind, unitLabel: kind === "pc" ? label.trim() || "packet" : kind, ratePaise, rateBase: kind === "pc" ? 1 : 1000, lowStockBase: lowBase,
        costPaise: role === "owner" ? costPaise ?? undefined : undefined, ...(existing ? {} : { isNew: true, openingBase: openBase || undefined }),
      };
      await command({ k: "PRODUCT_SAVED", ...data }, { opId, reason: existing ? "edited item" : undefined });
      onDone(productId);
    } catch (e) { setErr(saveMessage(e, t)); setBusy(false); }
  };
  return (
    <div className="grid gap-3">
      {listed && <div className="flex items-start gap-3 rounded-2xl border-2 border-gold/60 bg-gold-2/15 p-3"><Info size={22} className="mt-0.5 shrink-0" /><p className="flex-1 text-sm font-semibold">{listNote(listed, t)}</p><Speak text={listNote(listed, t)} /></div>}
      <Field label={t({ en: "Item name", hi: "सामान का नाम", bn: "জিনিসের নাম" })}><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} autoFocus placeholder="Maggi 70g" /></Field>
      <Field label={t({ en: "Name in Hindi (optional)", hi: "हिंदी नाम (ज़रूरी नहीं)", bn: "হিন্দি নাম (না দিলেও চলবে)" })}><input className={inputCls} value={nameHi} onChange={(e) => setNameHi(e.target.value)} placeholder="मैगी" /></Field>
      <Field label={t({ en: "Other names people say, separated by commas", hi: "लोग और किस नाम से बोलते हैं (कॉमा से अलग)", bn: "লোকে আর কী নামে বলে (কমা দিয়ে)" })}><input className={inputCls} value={aliases} onChange={(e) => setAliases(e.target.value)} placeholder="maggi, noodles, मैगी" /></Field>
      {!existing && (
        <div className="grid grid-cols-3 gap-2" role="radiogroup">
          {KINDS.map((x) => (
            <button key={x.id} type="button" role="radio" aria-checked={kind === x.id} onClick={() => setKind(x.id)} className={`min-h-14 rounded-2xl border-2 px-2 text-sm font-bold ${kind === x.id ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{t(x)}</button>
          ))}
        </div>
      )}
      {kind === "pc" && <Field label={t({ en: "Sold as", hi: "किस रूप में बिकता है", bn: "কীভাবে বিক্রি হয়" })}>
        <div className="flex flex-wrap gap-2">{["packet", "piece", "bottle", "box", "pouch"].map((u) => <button key={u} type="button" onClick={() => setLabel(u)} className={`min-h-12 rounded-full border-2 px-4 font-bold ${label === u ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{u}</button>)}</div></Field>}
      <Field label={`${t({ en: "Selling price ₹", hi: "बेचने का भाव ₹", bn: "বিক্রির দাম ₹" })} ${t(k.per)}`}><input className={inputCls} value={rate} onChange={(e) => setRate(asciiDigits(e.target.value))} inputMode="decimal" /></Field>
      {role === "owner" && <Field label={`${t({ en: "Your buying cost ₹ (only you can see)", hi: "ख़रीद भाव ₹ (सिर्फ़ आप देख सकते हैं)", bn: "কেনা দাম ₹ (শুধু আপনি দেখবেন)" })} ${t(k.per)}`}><input className={inputCls} value={cost} onChange={(e) => setCost(asciiDigits(e.target.value))} inputMode="decimal" /></Field>}
      <Field label={t({ en: `Warn me when stock is at or below (${kind === "pc" ? label : kind === "g" ? "kg" : "litre"})`, hi: `इतना या कम बचे तो बताओ (${kind === "pc" ? label : kind === "g" ? "किलो" : "लीटर"})`, bn: `এর কম থাকলে জানাও` })}><input className={inputCls} value={low} onChange={(e) => setLow(asciiDigits(e.target.value))} inputMode="decimal" /></Field>
      {!existing && <Field label={t({ en: "How many do you have now? (opening stock)", hi: "अभी कितना है? (शुरुआती माल)", bn: "এখন কতটা আছে? (শুরুর মাল)" })}><input className={inputCls} value={open} onChange={(e) => setOpen(asciiDigits(e.target.value))} inputMode="decimal" /></Field>}
      {listed?.categoryHint && <button type="button" role="switch" aria-checked={group === listed.categoryHint} onClick={() => setGroup(group === listed.categoryHint ? existing?.category : listed.categoryHint)} className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left font-bold ${group === listed.categoryHint ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}><Tag size={22} className="shrink-0" /><span className="flex-1">{t({ en: `Kind of goods: ${listed.categoryHint}. Tap if this is right.`, hi: `सामान का प्रकार: ${listed.categoryHint}। सही हो तो दबाओ।`, bn: `জিনিসের ধরন: ${listed.categoryHint}। ঠিক হলে চাপো।` })}</span>{group === listed.categoryHint && <Check size={22} />}</button>}
      <button type="button" role="switch" aria-checked={dated} onClick={() => setDated(!dated)} className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left font-bold ${dated ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}><CalendarDays size={22} className="shrink-0" /><span className="flex-1">{t({ en: "Packs have an expiry date", hi: "पैकेट पर ख़राब होने की तारीख़ है", bn: "প্যাকেটে মেয়াদের তারিখ আছে" })}<span className="block text-sm font-normal text-ink-3">{dated ? t({ en: "Tarazu asks for the date each time stock comes", hi: "हर बार माल आने पर तारीख़ पूछी जाएगी", bn: "প্রতিবার মাল এলে তারিখ জিজ্ঞেস করবে" }) : t({ en: "Off: the date is not asked", hi: "बंद: तारीख़ नहीं पूछी जाएगी", bn: "বন্ধ: তারিখ জিজ্ঞেস করবে না" })}</span></span>{dated && <Check size={22} className="shrink-0 text-verdigris" />}</button>
      {existing && <p className="text-sm text-ink-3">{t({ en: "Changing the price never changes old sales. They keep the price they were sold at.", hi: "भाव बदलने से पुरानी बिक्री नहीं बदलती। वो उसी भाव पर रहती है जिस पर बिकी थी।", bn: "দাম বদলালে পুরনো বিক্রি বদলায় না।" })}</p>}
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
      <button className="btn btn-yes btn-xl" onClick={save} disabled={busy}><Check size={26} />{t({ en: "Save item", hi: "सामान सेव करो", bn: "জিনিস সেভ করো" })}</button>
    </div>
  );
}
