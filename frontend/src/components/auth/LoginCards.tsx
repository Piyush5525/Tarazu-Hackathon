"use client";
import { Eye, EyeOff, KeyRound, Save, UserPlus } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { addHelper, myAccount, setMyCredentials } from "@/core/ledger/client";

function useLoginErr() {
  const t = useT();
  return (e: unknown) => {
    const c = (e as { code?: string }).code;
    return c === "bad_login" ? t({ en: "Enter a valid email, or a 10-digit mobile number.", hi: "सही ईमेल या 10 अंकों का मोबाइल नंबर डालो।", bn: "সঠিক ইমেল বা ১০ সংখ্যার মোবাইল নম্বর দাও।" })
      : c === "login_taken" ? t({ en: "This email or number is already used by someone in a shop.", hi: "यह ईमेल या नंबर किसी और के नाम पर है।", bn: "এই ইমেল বা নম্বর অন্য কারও নামে আছে।" })
      : c === "weak_password" ? t({ en: "Password needs at least 6 characters.", hi: "पासवर्ड में कम से कम 6 अक्षर चाहिए।", bn: "পাসওয়ার্ডে অন্তত ৬টি অক্ষর লাগবে।" })
      : t({ en: "Needs the shop computer. Try on the shop Wi-Fi.", hi: "दुकान का कंप्यूटर चाहिए। दुकान के वाई-फ़ाई पर कोशिश करो।", bn: "দোকানের কম্পিউটার লাগবে। দোকানের ওয়াই-ফাইয়ে চেষ্টা করো।" });
  };
}

function PwBox({ value, onChange, label, placeholder }: { value: string; onChange: (v: string) => void; label: string; placeholder: string }) {
  const t = useT();
  const [show, setShow] = useState(false);
  return (
    <div className="flex min-h-12 min-w-0 flex-1 items-center gap-1 rounded-2xl border border-line bg-white pl-3 focus-within:border-verdigris">
      <input aria-label={label} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent py-2 text-lg outline-none" type={show ? "text" : "password"} autoComplete="new-password" value={value} onChange={(e) => onChange(e.target.value.slice(0, 128))} />
      <button type="button" className="grid h-12 w-12 shrink-0 place-items-center text-ink-2" onClick={() => setShow((v) => !v)} aria-pressed={show} aria-label={show ? t({ en: "Hide password", hi: "पासवर्ड छिपाओ", bn: "পাসওয়ার্ড লুকাও" }) : t({ en: "Show password", hi: "पासवर्ड दिखाओ", bn: "পাসওয়ার্ড দেখাও" })}>{show ? <EyeOff size={22} /> : <Eye size={22} />}</button>
    </div>
  );
}
const cls = "min-h-12 rounded-2xl border border-line bg-white px-3 text-lg outline-none focus:border-verdigris";

/** Everyone: the email or mobile number and password they log back in with on a new phone. */
export function MyLogin() {
  const t = useT(), errText = useLoginErr();
  const [cur, setCur] = useState<string | null | undefined>(undefined), [l, setL] = useState(""), [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { myAccount().then((a) => setCur(a.login)).catch(() => setCur(undefined)); }, []);
  const save = async () => {
    setBusy(true); setMsg(null);
    try { const r = await setMyCredentials(l, pw); setCur(r.login); setL(""); setPw(""); setMsg({ ok: true, text: t({ en: "Saved. You can log in with this on a new phone.", hi: "सेव हुआ। नए फ़ोन पर इससे लॉगिन कर सकते हो।", bn: "সেভ হয়েছে। নতুন ফোনে এটা দিয়ে লগইন করা যাবে।" }) }); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
    setBusy(false);
  };
  return (
    <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><KeyRound size={22} className="text-verdigris" />{t({ en: "My login", hi: "मेरा लॉगिन", bn: "আমার লগইন" })}</h2>
      <p className="text-ink-2">{cur ? <>{t({ en: "Saved:", hi: "सेव है:", bn: "সেভ আছে:" })} <b className="num">{cur}</b></> : cur === null ? t({ en: "Not added yet. Add an email or number and a password so you can log back in if you change phones.", hi: "अभी नहीं जोड़ा। ईमेल या नंबर और पासवर्ड जोड़ो ताकि फ़ोन बदलने पर फिर लॉगिन कर सको।", bn: "এখনও যোগ করা হয়নি। ইমেল বা নম্বর আর পাসওয়ার্ড যোগ করো, যাতে ফোন বদলালে আবার লগইন করা যায়।" }) : t({ en: "Needs the shop computer to show.", hi: "दिखाने के लिए दुकान का कंप्यूटर चाहिए।", bn: "দেখাতে দোকানের কম্পিউটার লাগবে।" })}</p>
      <input aria-label={t({ en: "Email or mobile number", hi: "ईमेल या मोबाइल नंबर", bn: "ইমেল বা মোবাইল নম্বর" })} className={cls} value={l} onChange={(e) => setL(e.target.value.slice(0, 120))} inputMode="email" autoCapitalize="none" autoComplete="username" placeholder="name@mail.com / 9876543210" />
      <div className="flex gap-2">
        <PwBox value={pw} onChange={setPw} label={t({ en: "New password", hi: "नया पासवर्ड", bn: "নতুন পাসওয়ার্ড" })} placeholder={t({ en: "New password (6+)", hi: "नया पासवर्ड (6+)", bn: "নতুন পাসওয়ার্ড (৬+)" })} />
        <button className="btn btn-yes shrink-0" disabled={busy || !l.trim() || pw.length < 6} onClick={save}><Save size={20} />{t({ en: "Save", hi: "सेव", bn: "সেভ" })}</button>
      </div>
      {msg && <p role="status" className={`font-semibold ${msg.ok ? "text-verdigris" : "text-terracotta"}`}>{msg.text}</p>}
    </section>
  );
}

/** Owner only: make a helper's account (or set a new password for a helper who forgot theirs). The helper logs in on their own phone. */
export function AddHelper() {
  const t = useT(), errText = useLoginErr();
  const [n, setN] = useState(""), [l, setL] = useState(""), [pw, setPw] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true); setMsg(null);
    try { await addHelper({ name: n.trim(), login: l, password: pw }); setMsg({ ok: true, text: t({ en: `Done. ${n.trim()} can now log in on their phone with this email/number and password.`, hi: `हो गया। ${n.trim()} अब अपने फ़ोन पर इस ईमेल/नंबर और पासवर्ड से लॉगिन कर सकते हैं।`, bn: `হয়ে গেছে। ${n.trim()} এখন নিজের ফোনে এই ইমেল/নম্বর আর পাসওয়ার্ড দিয়ে লগইন করতে পারবে।` }) }); setN(""); setL(""); setPw(""); }
    catch (e) { setMsg({ ok: false, text: errText(e) }); }
    setBusy(false);
  };
  return (
    <div className="grid gap-2 rounded-2xl border-2 border-gold p-4">
      <h3 className="flex items-center gap-2 text-lg font-semibold"><UserPlus size={20} className="text-gold-deep" />{t({ en: "Add a helper", hi: "हेल्पर जोड़ो", bn: "সহকারী যোগ করো" })}</h3>
      <input aria-label={t({ en: "Helper's name", hi: "हेल्पर का नाम", bn: "সহকারীর নাম" })} placeholder={t({ en: "Helper's name", hi: "हेल्पर का नाम", bn: "সহকারীর নাম" })} className={cls} value={n} onChange={(e) => setN(e.target.value.slice(0, 60))} />
      <input aria-label={t({ en: "Helper's email or mobile number", hi: "हेल्पर का ईमेल या मोबाइल नंबर", bn: "সহকারীর ইমেল বা মোবাইল নম্বর" })} placeholder="name@mail.com / 9876543210" className={cls} value={l} onChange={(e) => setL(e.target.value.slice(0, 120))} inputMode="email" autoCapitalize="none" autoComplete="off" />
      <PwBox value={pw} onChange={setPw} label={t({ en: "Password for the helper", hi: "हेल्पर का पासवर्ड", bn: "সহকারীর পাসওয়ার্ড" })} placeholder={t({ en: "Password (6+)", hi: "पासवर्ड (6+)", bn: "পাসওয়ার্ড (৬+)" })} />
      <button className="btn btn-gold" disabled={busy || !n.trim() || !l.trim() || pw.length < 6} onClick={save}><Save size={20} />{t({ en: "Save helper", hi: "हेल्पर सेव करो", bn: "সহকারী সেভ করো" })}</button>
      <p className="text-sm text-ink-2">{t({ en: "If a helper forgot the password, enter the same email/number here with a new password.", hi: "हेल्पर पासवर्ड भूल जाए तो वही ईमेल/नंबर नए पासवर्ड के साथ यहाँ डालो।", bn: "সহকারী পাসওয়ার্ড ভুলে গেলে একই ইমেল/নম্বর নতুন পাসওয়ার্ড দিয়ে এখানে দাও।" })}</p>
      {msg && <p role="status" className={`font-semibold ${msg.ok ? "text-verdigris" : "text-terracotta"}`}>{msg.text}</p>}
    </div>
  );
}
