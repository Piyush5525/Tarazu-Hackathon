"use client";
import { AnimatePresence, motion } from "framer-motion";
import { KeyRound, Phone, Save } from "lucide-react";
import { useEffect, useState } from "react";
import { useT } from "@/lib/i18n";
import { myAccount, pendingOtps, setMyPhone, type PendingOtp } from "@/core/ledger/client";
import { Speak } from "@/components/ui";

/** Owner only: login codes waiting right now, so a helper with a new phone can be let in. Refreshes every few seconds while open. */
export function PendingCodes() {
  const t = useT();
  const [items, setItems] = useState<PendingOtp[] | null>(null), [now, setNow] = useState(Date.now());
  useEffect(() => {
    let on = true;
    const load = () => { if (document.visibilityState === "visible") pendingOtps().then((x) => on && setItems(x)).catch(() => on && setItems((p) => p ?? [])); };
    load(); const a = setInterval(load, 4000), b = setInterval(() => setNow(Date.now()), 1000);
    return () => { on = false; clearInterval(a); clearInterval(b); };
  }, []);
  const live = (items ?? []).filter((i) => i.expiresAt > now);
  return (
    <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4" aria-live="polite">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><KeyRound size={22} className="text-gold-deep" />{t({ en: "Login codes waiting", hi: "लॉगिन कोड इंतज़ार में", bn: "অপেক্ষমাণ লগইন কোড" })}</h2>
      {live.length === 0 && <p className="text-ink-3">{t({ en: "None right now. When someone logs in on a new phone, their code shows here and on the shop computer.", hi: "अभी कोई नहीं। कोई नए फ़ोन पर लॉगिन करेगा तो उसका कोड यहाँ और दुकान के कंप्यूटर पर दिखेगा।", bn: "এখন কিছু নেই। কেউ নতুন ফোনে লগইন করলে কোড এখানে আর দোকানের কম্পিউটারে দেখাবে।" })}</p>}
      <AnimatePresence initial={false}>
        {live.map((i) => {
          const s = Math.max(0, Math.round((i.expiresAt - now) / 1000));
          const digits = i.code.split("").join(" ");
          const say = t({ en: `Login code for ${i.memberName}: ${digits}`, hi: `${i.memberName} का लॉगिन कोड: ${digits}`, bn: `${i.memberName}-এর লগইন কোড: ${digits}` });
          return (
            <motion.div key={i.code + i.memberName} layout initial={{ opacity: 0, y: 12, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }} className="glass-ink grid gap-2 p-4">
              <p className="font-bold">{i.memberName} <span className="font-semibold text-gold-2">· {i.role === "owner" ? t({ en: "owner", hi: "मालिक", bn: "মালিক" }) : t({ en: "helper", hi: "हेल्पर", bn: "সহকারী" })} · {i.phone}</span></p>
              <p className="num text-5xl font-bold tracking-[0.18em] text-gold-2">{i.code.slice(0, 3)} {i.code.slice(3)}</p>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm text-ivory/80">{t({ en: `Valid ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} more. Tell it only to ${i.memberName}, face to face.`, hi: `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} और चलेगा। सिर्फ़ ${i.memberName} को, आमने-सामने बताओ।`, bn: `আর ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")} চলবে। শুধু ${i.memberName}-কে, সামনাসামনি বলো।` })}</span>
                <Speak text={say} className="ml-auto !bg-white/10 !text-gold-2" />
              </div>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </section>
  );
}

/** Everyone: the number they log back in with on a new phone. */
export function MyLoginNumber() {
  const t = useT();
  const [cur, setCur] = useState<string | null | undefined>(undefined), [v, setV] = useState(""), [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { myAccount().then((a) => setCur(a.phone)).catch(() => setCur(undefined)); }, []);
  const save = async () => {
    setBusy(true); setMsg(null);
    try { const r = await setMyPhone(v); setCur(r.phone); setV(""); setMsg({ ok: true, text: t({ en: "Saved. You can log in with this number on a new phone.", hi: "सेव हुआ। नए फ़ोन पर इस नंबर से लॉगिन कर सकते हो।", bn: "সেভ হয়েছে। নতুন ফোনে এই নম্বর দিয়ে লগইন করা যাবে।" }) }); }
    catch (e) {
      const c = (e as { code?: string }).code;
      setMsg({ ok: false, text: c === "bad_phone" ? t({ en: "Enter a 10-digit mobile number.", hi: "10 अंकों का मोबाइल नंबर डालो।", bn: "১০ সংখ্যার মোবাইল নম্বর দাও।" }) : c === "phone_taken" ? t({ en: "This number is already used by someone in a shop.", hi: "यह नंबर किसी और के नाम पर है।", bn: "এই নম্বর অন্য কারও নামে আছে।" }) : t({ en: "Needs the shop computer. Try on the shop Wi-Fi.", hi: "दुकान का कंप्यूटर चाहिए। दुकान के वाई-फ़ाई पर कोशिश करो।", bn: "দোকানের কম্পিউটার লাগবে। দোকানের ওয়াই-ফাইয়ে চেষ্টা করো।" }) });
    }
    setBusy(false);
  };
  return (
    <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><Phone size={22} className="text-verdigris" />{t({ en: "My login number", hi: "मेरा लॉगिन नंबर", bn: "আমার লগইন নম্বর" })}</h2>
      <p className="text-ink-2">{cur ? <>{t({ en: "Saved:", hi: "सेव है:", bn: "সেভ আছে:" })} <b className="num">+91 {cur}</b></> : cur === null ? t({ en: "Not added yet. Add it so you can log back in if you change phones.", hi: "अभी नहीं जोड़ा। जोड़ो ताकि फ़ोन बदलने पर फिर लॉगिन कर सको।", bn: "এখনও যোগ করা হয়নি। যোগ করো, যাতে ফোন বদলালে আবার লগইন করা যায়।" }) : t({ en: "Needs the shop computer to show.", hi: "दिखाने के लिए दुकान का कंप्यूटर चाहिए।", bn: "দেখাতে দোকানের কম্পিউটার লাগবে।" })}</p>
      <div className="flex gap-2">
        <div className="flex min-h-12 min-w-0 flex-1 items-center gap-2 rounded-2xl border border-line bg-white px-3 focus-within:border-verdigris">
          <span className="num text-ink-3">+91</span>
          <input aria-label={t({ en: "Mobile number", hi: "मोबाइल नंबर", bn: "মোবাইল নম্বর" })} className="num min-w-0 flex-1 bg-transparent py-2 text-lg outline-none" value={v} onChange={(e) => setV(e.target.value.replace(/[^\d\s+-]/g, "").slice(0, 16))} inputMode="tel" placeholder="98765 43210" />
        </div>
        <button className="btn btn-yes shrink-0" disabled={busy || v.replace(/\D/g, "").length < 10} onClick={save}><Save size={20} />{t({ en: "Save", hi: "सेव", bn: "সেভ" })}</button>
      </div>
      {msg && <p role="status" className={`font-semibold ${msg.ok ? "text-verdigris" : "text-terracotta"}`}>{msg.text}</p>}
    </section>
  );
}
