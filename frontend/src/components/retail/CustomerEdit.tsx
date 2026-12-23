"use client";
// Correcting a customer's details. Saves ONE CUSTOMER_EDIT entry with only the fields that changed (shared/core/ledger/customer.ts); it never
// touches money: the balance, the old balance and every past entry stay as they are, under the same customer. The person sees every change
// as "before → after" and says Yes before anything is saved.
import { useEffect, useMemo, useState } from "react";
import { ArrowRight, Check, CloudOff, Pencil, TriangleAlert, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command, useShop } from "@/core/ledger/client";
import { buildCustomerEdit, CUSTOMER_FIELDS, fieldValue, IDENTITY_FIELDS, possibleDuplicates, type FieldProblem } from "@/core/ledger/customer";
import { aliasKey } from "@/core/ledger/project";
import { uid } from "@/core/ledger/device";
import { useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import type { CustomerField } from "@/core/ledger/types";
import { inputCls, ReadBack } from "./primitives";
import { saveMessage } from "./forms";

type T = ReturnType<typeof useT>;
export const fieldLabel = (t: T, f: CustomerField) => ({
  name: t({ en: "Name", hi: "नाम", bn: "নাম" }),
  phone: t({ en: "Mobile number (optional)", hi: "मोबाइल नंबर (ज़रूरी नहीं)", bn: "মোবাইল নম্বর (না দিলেও চলবে)" }),
  altPhone: t({ en: "Other mobile number (optional)", hi: "दूसरा मोबाइल नंबर (ज़रूरी नहीं)", bn: "অন্য মোবাইল নম্বর (না দিলেও চলবে)" }),
  address: t({ en: "Address (optional)", hi: "पता (ज़रूरी नहीं)", bn: "ঠিকানা (না দিলেও চলবে)" }),
  note: t({ en: "Remember him by (optional)", hi: "पहचान (जैसे: मंदिर के पास)", bn: "চেনার উপায় (যেমন: মন্দিরের কাছে)" }),
}[f]);
const shortLabel = (t: T, f: CustomerField) => ({
  name: t({ en: "Name", hi: "नाम", bn: "নাম" }), phone: t({ en: "Mobile", hi: "मोबाइल", bn: "মোবাইল" }), altPhone: t({ en: "Other mobile", hi: "दूसरा मोबाइल", bn: "অন্য মোবাইল" }),
  address: t({ en: "Address", hi: "पता", bn: "ঠিকানা" }), note: t({ en: "Remember him by", hi: "पहचान", bn: "চেনার উপায়" }),
}[f]);
export const problemText = (t: T, p: FieldProblem) => ({
  name_required: t({ en: "Customer name is required.", hi: "ग्राहक का नाम ज़रूरी है।", bn: "গ্রাহকের নাম দরকার।" }),
  no_letters: t({ en: "A name needs letters.", hi: "नाम में अक्षर होने चाहिए।", bn: "নামে অক্ষর থাকতে হবে।" }),
  too_long: t({ en: "This is too long. Please shorten it.", hi: "यह बहुत लंबा है। छोटा करो।", bn: "এটা খুব লম্বা। ছোট করো।" }),
  bad_characters: t({ en: "This has a sign that cannot be saved. Please type it again.", hi: "इसमें ऐसा निशान है जो सेव नहीं हो सकता। फिर से लिखो।", bn: "এতে এমন চিহ্ন আছে যা সেভ হয় না। আবার লেখো।" }),
  bad_phone: t({ en: "Invalid mobile number. Write 10 digits, like 98765 43210.", hi: "मोबाइल नंबर सही नहीं है। 10 अंक लिखो, जैसे 98765 43210।", bn: "মোবাইল নম্বর ঠিক নয়। ১০টি সংখ্যা লেখো, যেমন 98765 43210।" }),
}[p]);
const none = (t: T) => t({ en: "(empty)", hi: "(खाली)", bn: "(ফাঁকা)" });

/** `onDirty` tells the screen around it that closing now would lose typing. */
export function EditCustomerForm({ customerId, onClose, onDirty }: { customerId: string; onClose: () => void; onDirty?: (dirty: boolean) => void }) {
  const t = useT(), book = useBook()!, role = useRole(), denied = useShop((s) => s.denied), sync = useShop((s) => s.sync), { money } = useFmt();
  const c = book.customers.get(customerId);
  const initial = useMemo(() => Object.fromEntries(CUSTOMER_FIELDS.map((f) => [f, (c && fieldValue(c, f)) ?? ""])) as Record<CustomerField, string>, [customerId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [vals, setVals] = useState(initial), [step, setStep] = useState<"edit" | "review" | "saved">("edit"), [tried, setTried] = useState(false);
  const [keepOld, setKeepOld] = useState(false), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [ask, setAsk] = useState(false);
  const opId = useState(uid)[0];
  const dirty = step !== "saved" && CUSTOMER_FIELDS.some((f) => vals[f] !== initial[f]);
  useEffect(() => { onDirty?.(dirty); }, [dirty, onDirty]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  if (!c) return <p className="rounded-2xl bg-terracotta/10 p-3 font-semibold text-terracotta">{t({ en: "This customer is not on this phone.", hi: "यह ग्राहक इस फ़ोन पर नहीं है।", bn: "এই গ্রাহক এই ফোনে নেই।" })}</p>;
  // only what the person touched is checked and written: an old value the rules would no longer accept stays as it was
  const r = buildCustomerEdit(book, { role, denied }, customerId, Object.fromEntries(CUSTOMER_FIELDS.filter((f) => vals[f] !== initial[f]).map((f) => [f, vals[f]])));
  if (!r.ok && r.problem === "permission_denied") return <p role="alert" className="rounded-2xl bg-terracotta/10 p-3 font-semibold text-terracotta">{t({ en: "Permission denied: the owner has switched off customer editing for you.", hi: "अनुमति नहीं: मालिक ने आपके लिए ग्राहक बदलना बंद किया है।", bn: "অনুমতি নেই: মালিক আপনার জন্য গ্রাহক বদলানো বন্ধ রেখেছেন।" })}</p>;
  const problems = !r.ok && r.problem === "invalid" ? r.fields ?? {} : {};
  const set = r.ok ? r.data.set : {};
  const dups = r.ok ? possibleDuplicates(book, customerId, { name: set.name, phone: set.phone, altPhone: set.altPhone }) : { samePhone: [], sameName: [] };
  const due = book.due.get(customerId)?.value ?? 0;
  const oldName = c.name, renamed = r.ok && "name" in set, canKeep = role === "owner" && renamed && !!aliasKey(oldName) && !(c.aliases ?? []).some((a) => aliasKey(a) === aliasKey(oldName));

  const cancel = () => (dirty ? setAsk(true) : onClose());
  if (ask) return (
    <div className="grid gap-3" role="alertdialog" aria-labelledby="discard-q">
      <p id="discard-q" className="text-lg font-semibold">{t({ en: "Unsaved changes. Throw away what you typed?", hi: "बदलाव सेव नहीं हुए। जो लिखा उसे छोड़ दें?", bn: "বদল সেভ হয়নি। যা লিখেছেন তা বাদ দেবেন?" })}</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="btn btn-no btn-xl" onClick={() => { setAsk(false); onDirty?.(false); onClose(); }}><X size={24} />{t({ en: "Throw away", hi: "छोड़ दो", bn: "বাদ দাও" })}</button>
        <button type="button" className="btn btn-yes btn-xl" autoFocus onClick={() => setAsk(false)}><Pencil size={22} />{t({ en: "Keep editing", hi: "बदलते रहो", bn: "বদলাতে থাকো" })}</button>
      </div>
    </div>);

  if (step === "saved") {
    const away = sync.serverReachable === false || !sync.online;
    return (
      <div className="grid gap-3">
        <p role="status" className="flex items-center gap-2 rounded-2xl bg-verdigris/10 p-3 text-lg font-semibold text-verdigris"><Check size={24} />{t({ en: "Customer updated successfully.", hi: "ग्राहक की जानकारी बदल गई।", bn: "গ্রাহকের তথ্য বদলানো হয়েছে।" })}</p>
        {away && <p className="flex items-center gap-2 rounded-2xl bg-gold-2/30 p-3 font-semibold"><CloudOff size={22} className="shrink-0" />{t({ en: "Saved offline, on this phone. It goes to the shop computer when it can be reached.", hi: "ऑफ़लाइन, इसी फ़ोन पर सेव हुआ। दुकान का कंप्यूटर मिलते ही भेजा जाएगा।", bn: "অফলাইনে, এই ফোনে সেভ হয়েছে। দোকানের কম্পিউটার পেলেই পাঠানো হবে।" })}</p>}
        <button type="button" className="btn btn-gold btn-xl" autoFocus onClick={onClose}>{t({ en: "Done", hi: "हो गया", bn: "হয়ে গেছে" })}</button>
      </div>);
  }

  if (step === "review" && r.ok) {
    const parts = r.changed.map((f) => `${shortLabel(t, f)}: ${r.data.was[f] || none(t)} → ${r.data.set[f] || none(t)}`).join(". ");
    const say = t({ en: `Change ${oldName}'s details. ${parts}. The balance stays ${money(due)}; no money changes.`, hi: `${oldName} की जानकारी बदलनी है। ${parts}। बाकी ${money(due)} ही रहेगा; पैसा नहीं बदलेगा।`, bn: `${oldName}-এর তথ্য বদলানো হবে। ${parts}। বাকি ${money(due)}-ই থাকবে; টাকা বদলাবে না।` });
    const save = async () => {
      if (busy) return;
      setBusy(true); setErr(null);
      try {
        await command(r.data, { opId, reason: "customer details corrected" });
        if (keepOld && canKeep) await command({ k: "CUSTOMER_ALIAS", customerId, alias: oldName.trim().slice(0, 40), op: "add" }, { opId: opId + "-als" });
        onDirty?.(false); setStep("saved");
      } catch (e) { setErr(t({ en: "Unable to save changes.", hi: "बदलाव सेव नहीं हो पाए।", bn: "বদল সেভ করা গেল না।" }) + " " + saveMessage(e, t)); }
      setBusy(false);
    };
    return (
      <ReadBack say={say} busy={busy} error={err} onNo={() => setStep("edit")} onYes={save} yesLabel={{ en: "Yes, confirm changes", hi: "हाँ, बदलाव पक्का करो", bn: "হ্যাঁ, বদল নিশ্চিত করো" }}>
        <ul className="grid gap-2" aria-label={t({ en: "Changes", hi: "बदलाव", bn: "বদল" })}>
          {r.changed.map((f) => (
            <li key={f} className={`rounded-2xl border bg-white p-3 ${IDENTITY_FIELDS.includes(f) ? "border-gold/70" : "border-line"}`}>
              <p className="text-sm font-bold text-ink-3">{shortLabel(t, f)}</p>
              <p className="flex flex-wrap items-center gap-2 break-words text-lg [overflow-wrap:anywhere]"><span className="text-ink-3 line-through">{r.data.was[f] || none(t)}</span><ArrowRight size={18} className="shrink-0" aria-label={t({ en: "becomes", hi: "बनेगा", bn: "হবে" })} /><b>{r.data.set[f] || none(t)}</b></p>
            </li>))}
        </ul>
        <p className="rounded-2xl bg-ivory-2 p-3 font-semibold">{t({ en: `Balance stays ${money(due)}. Old bills and payments stay with this customer.`, hi: `बाकी ${money(due)} ही रहेगा। पुराने बिल और पेमेंट इसी ग्राहक के रहेंगे।`, bn: `বাকি ${money(due)}-ই থাকবে। পুরনো বিল আর পেমেন্ট এই গ্রাহকেরই থাকবে।` })}</p>
        {(dups.samePhone.length > 0 || dups.sameName.length > 0) && (
          <div role="alert" className="grid gap-1 rounded-2xl border-2 border-terracotta/40 bg-terracotta/10 p-3">
            <p className="flex items-center gap-2 font-bold text-terracotta"><TriangleAlert size={20} className="shrink-0" />{t({ en: "Possible duplicate customer", hi: "शायद यह ग्राहक पहले से है", bn: "সম্ভবত একই গ্রাহক আগে থেকে আছে" })}</p>
            {dups.samePhone.map((d) => <p key={"p" + d.customerId} className="[overflow-wrap:anywhere]">{t({ en: `${d.name} has the same mobile number.`, hi: `${d.name} का मोबाइल नंबर भी यही है।`, bn: `${d.name}-এরও একই মোবাইল নম্বর।` })}</p>)}
            {dups.sameName.map((d) => <p key={"n" + d.customerId} className="[overflow-wrap:anywhere]">{t({ en: `Another customer is called ${d.name}.`, hi: `एक और ग्राहक का नाम ${d.name} है।`, bn: `আরেক গ্রাহকের নাম ${d.name}।` })}</p>)}
            <p className="text-sm">{t({ en: "Both stay separate customers. Nothing is joined and no balance moves.", hi: "दोनों अलग ग्राहक रहेंगे। कुछ जोड़ा नहीं जाएगा, बाकी नहीं हिलेगा।", bn: "দুজন আলাদা গ্রাহকই থাকবে। কিছু জোড়া হবে না, বাকি সরবে না।" })}</p>
          </div>)}
        {canKeep && (
          <button type="button" role="switch" aria-checked={keepOld} onClick={() => setKeepOld(!keepOld)} className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left font-bold ${keepOld ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>
            <span className="flex-1 [overflow-wrap:anywhere]">{t({ en: `Tara should still understand the old name "${oldName}"`, hi: `तारा पुराना नाम "${oldName}" भी समझे`, bn: `তারা পুরনো নাম "${oldName}"-ও বুঝুক` })}
              <span className="block text-sm font-normal text-ink-3">{keepOld ? t({ en: "On: the old name is kept as another name", hi: "चालू: पुराना नाम दूसरे नाम की तरह रहेगा", bn: "চালু: পুরনো নাম আরেকটি নাম হিসেবে থাকবে" }) : t({ en: "Off: only the new name", hi: "बंद: सिर्फ़ नया नाम", bn: "বন্ধ: শুধু নতুন নাম" })}</span></span>
            {keepOld && <Check size={22} className="shrink-0 text-verdigris" />}
          </button>)}
      </ReadBack>);
  }

  const err1 = (f: CustomerField) => (tried || vals[f] !== initial[f]) && problems[f] ? problemText(t, problems[f]!) : null;
  return (
    <form className="grid gap-3" noValidate onSubmit={(e) => { e.preventDefault(); setTried(true); if (r.ok) setStep("review"); }}>
      {c.disputedFields?.length ? <a href="/review" className="rounded-2xl bg-terracotta/10 p-3 font-semibold text-terracotta">{t({ en: "Synchronization conflict: two phones wrote different details. The owner will choose in Review.", hi: "सिंक में टकराव: दो फ़ोन ने अलग जानकारी लिखी। मालिक जाँच में चुनेगा।", bn: "সিঙ্কে গরমিল: দুই ফোন আলাদা তথ্য লিখেছে। মালিক যাচাইয়ে বেছে নেবেন।" })}</a> : null}
      {CUSTOMER_FIELDS.map((f) => { const e = err1(f), id = `cust-${f}`; return (
        <div key={f} className="grid gap-1.5">
          <label htmlFor={id} className="text-sm font-bold text-ink-2">{fieldLabel(t, f)}</label>
          <input id={id} className={`${inputCls} ${e ? "!border-terracotta" : ""}`} value={vals[f]} onChange={(ev) => setVals({ ...vals, [f]: ev.target.value })} aria-invalid={!!e} aria-describedby={e ? id + "-err" : undefined}
            inputMode={f === "phone" || f === "altPhone" ? "tel" : "text"} autoComplete="off" enterKeyHint="next" maxLength={f === "phone" || f === "altPhone" ? 24 : 200} autoFocus={f === "name"} />
          {e && <p id={id + "-err"} className="font-semibold text-terracotta">{e}</p>}
        </div>); })}
      <p className="text-sm text-ink-3">{t({ en: "Only details change. The balance and old entries are never changed here.", hi: "सिर्फ़ जानकारी बदलती है। बाकी और पुरानी एंट्री यहाँ कभी नहीं बदलतीं।", bn: "শুধু তথ্য বদলায়। বাকি আর পুরনো এন্ট্রি এখানে কখনো বদলায় না।" })}</p>
      <div className="grid grid-cols-2 gap-3">
        <button type="button" className="btn btn-ghost btn-xl" onClick={cancel}><X size={24} />{t({ en: "Cancel", hi: "रद्द", bn: "বাতিল" })}</button>
        <button type="submit" data-save-edit className="btn btn-yes btn-xl" disabled={!r.ok}><Check size={24} />{t({ en: "Save changes", hi: "बदलाव सेव करो", bn: "বদল সেভ করো" })}</button>
      </div>
      {!r.ok && r.problem === "nothing_changed" && <p className="text-sm text-ink-3">{t({ en: "Nothing has changed yet.", hi: "अभी कुछ नहीं बदला।", bn: "এখনও কিছু বদলায়নি।" })}</p>}
    </form>
  );
}
