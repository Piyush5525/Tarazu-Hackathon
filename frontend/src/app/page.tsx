"use client";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowLeft, KeyRound, Laptop, Phone, QrCode, Smartphone, Store, UserPlus } from "lucide-react";
import { useT } from "@/lib/i18n";
import { otpRequest, otpVerify, pairCreate, pairCreateLocal, pairJoin, useShop } from "@/core/ledger/client";
import { HelperConnect } from "@/components/retail/PeerConnect";
import { Field, inputCls } from "@/components/retail/primitives";
import { Speak } from "@/components/ui";
import { Scene3D } from "@/components/motion";
import OtpField, { OTP_LEN, type OtpPhase } from "@/components/auth/OtpField";

type Mode = "pick" | "create" | "join" | "phone" | "code" | "peer";
const spring = { type: "spring", stiffness: 300, damping: 30 } as const;

export default function Home() {
  const phase = useShop((s) => s.phase), router = useRouter(), t = useT();
  const [mode, setMode] = useState<Mode>("pick");
  const [shop, setShop] = useState(""), [name, setName] = useState(""), [dev, setDev] = useState(""), [code, setCode] = useState(""), [phone, setPhone] = useState("");
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const celebrating = useRef(false);
  useEffect(() => { if (phase === "ready" && !celebrating.current) router.replace("/counter"); }, [phase, router]);
  useEffect(() => { const c = new URLSearchParams(location.search).get("code"); if (c) { setCode(c); setMode("join"); } }, []);

  const errText = (e: unknown) => {
    const c = (e as { code?: string }).code;
    if ((e as Error).message === "unreachable") return t({ en: "Cannot reach the shop computer. Connect to the shop Wi-Fi and try again.", hi: "दुकान का कंप्यूटर नहीं मिला। दुकान के वाई-फ़ाई से जुड़ो और फिर कोशिश करो।", bn: "দোকানের কম্পিউটার পাওয়া যাচ্ছে না। দোকানের ওয়াই-ফাইয়ে যুক্ত হয়ে আবার চেষ্টা করো।" });
    if (c === "code_used") return t({ en: "This code was already used. Ask the owner for a new one.", hi: "यह कोड पहले इस्तेमाल हो चुका है। मालिक से नया माँगो।", bn: "এই কোড আগেই ব্যবহার হয়েছে। মালিকের কাছে নতুন চাও।" });
    if (c === "code_expired") return t({ en: "This code has expired. Ask the owner for a new one.", hi: "यह कोड पुराना हो गया। मालिक से नया माँगो।", bn: "এই কোডের মেয়াদ শেষ। মালিকের কাছে নতুন চাও।" });
    if (c === "bad_phone") return t({ en: "Enter a 10-digit mobile number.", hi: "10 अंकों का मोबाइल नंबर डालो।", bn: "১০ সংখ্যার মোবাইল নম্বর দাও।" });
    if (c === "phone_taken") return t({ en: "This number is already used by someone in a shop.", hi: "यह नंबर किसी और के नाम पर है।", bn: "এই নম্বর অন্য কারও নামে আছে।" });
    if (c === "wait_resend") return t({ en: "A code was just made. Wait a few seconds.", hi: "कोड अभी बना है। कुछ सेकंड रुको।", bn: "কোড এইমাত্র তৈরি হয়েছে। কয়েক সেকেন্ড অপেক্ষা করো।" });
    if (c === "slow_down") return t({ en: "Too many tries. Wait a minute.", hi: "बहुत बार कोशिश हुई। एक मिनट रुको।", bn: "অনেকবার চেষ্টা হয়েছে। এক মিনিট অপেক্ষা করো।" });
    return t({ en: "That did not work. Check the details.", hi: "नहीं हुआ। जानकारी जाँचो।", bn: "হয়নি। তথ্য দেখে নাও।" });
  };

  const goLocal = async () => {
    setBusy(true); setErr(null);
    try { await pairCreateLocal({ shopName: shop, ownerName: name, deviceName: dev || "Owner phone" }); }
    catch (e) { setErr(errText(e)); setBusy(false); }
  };

  const go = async () => {
    setBusy(true); setErr(null);
    try {
      if (mode === "create") await pairCreate({ shopName: shop, ownerName: name, deviceName: dev || "Owner phone", phone: phone || undefined });
      else if (mode === "join") await pairJoin({ code, name, deviceName: dev || "Helper phone", phone: phone || undefined });
      else if (mode === "phone") { await otpRequest(phone); setMode("code"); setBusy(false); }
    } catch (e) { setErr(errText(e)); setBusy(false); }
  };

  if (phase === "boot" || (phase === "ready" && !celebrating.current)) return <div className="grid min-h-[50vh] place-items-center"><Image src="/assets/logo-tarazu.svg" alt="" width={72} height={72} /></div>;

  const back = (to: Mode) => <button className="glass grid h-12 w-12 shrink-0 place-items-center !rounded-2xl" onClick={() => { setErr(null); setMode(to); }} aria-label={t({ en: "Back", hi: "पीछे", bn: "পেছনে" })}><ArrowLeft size={22} /></button>;
  const phoneField = (optional: boolean) => (
    <Field label={optional ? t({ en: "Mobile number for login (optional)", hi: "लॉगिन के लिए मोबाइल नंबर (ज़रूरी नहीं)", bn: "লগইনের মোবাইল নম্বর (ঐচ্ছিক)" }) : t({ en: "Your mobile number", hi: "आपका मोबाइल नंबर", bn: "আপনার মোবাইল নম্বর" })}
      hint={optional ? t({ en: "Lets you log back in on a new phone with a code.", hi: "नए फ़ोन पर कोड से फिर लॉगिन कर सकोगे।", bn: "নতুন ফোনে কোড দিয়ে আবার লগইন করা যাবে।" }) : undefined}>
      <div className="flex min-h-14 items-center gap-2 rounded-2xl border border-line bg-white px-3 focus-within:border-verdigris">
        <span className="num rounded-xl bg-ivory-2 px-2 py-1 text-base font-bold text-ink-2">+91</span>
        <input className="num min-w-0 flex-1 bg-transparent py-2 text-xl tracking-wider outline-none" value={phone} onChange={(e) => setPhone(e.target.value.replace(/[^\d\s+-]/g, "").slice(0, 16))} inputMode="tel" autoComplete="tel-national" placeholder="98765 43210" />
      </div>
    </Field>
  );

  return (
    <div className="mx-auto grid max-w-xl gap-4 pt-2">
      <AnimatePresence mode="wait" initial={false}>
        {mode === "pick" && (
          <motion.div key="pick" className="grid gap-4" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -12 }} transition={spring}>
            <div className="text-center">
              <h1 className="text-4xl font-semibold">Tarazu <span className="gold-text">तराज़ू</span></h1>
              <p className="mt-1 text-lg text-ink-2">{t({ en: "The shop book that works without internet.", hi: "दुकान का वो खाता जो बिना इंटरनेट चलता है।", bn: "ইন্টারনেট ছাড়াই চলা দোকানের খাতা।" })}</p>
            </div>
            <div className="stage"><Scene3D kind="scale" height={200} /></div>
            <div className="grid gap-3">
              <motion.button whileTap={{ scale: 0.97, y: 3 }} className="btn btn-gold btn-xl sheen" onClick={() => setMode("create")}><Store size={26} />{t({ en: "I am the owner: start my shop", hi: "मैं मालिक हूँ: दुकान शुरू करो", bn: "আমি মালিক: দোকান শুরু করো" })}</motion.button>
              <motion.button whileTap={{ scale: 0.97, y: 3 }} className="btn btn-ink btn-xl" onClick={() => setMode("phone")}><KeyRound size={26} />{t({ en: "Log in with my phone number", hi: "मोबाइल नंबर से लॉगिन करो", bn: "মোবাইল নম্বর দিয়ে লগইন" })}</motion.button>
              <motion.button whileTap={{ scale: 0.97, y: 3 }} className="btn btn-ghost btn-xl" onClick={() => setMode("join")}><UserPlus size={26} />{t({ en: "I am the helper: I have a code", hi: "मैं हेल्पर हूँ: मेरे पास कोड है", bn: "আমি সহকারী: আমার কাছে কোড আছে" })}</motion.button>
              <p className="glass flex items-start gap-2 p-3 text-sm text-ink-2"><QrCode size={20} className="mt-0.5 shrink-0" />{t({ en: "First setup needs the shop computer once (same Wi-Fi). After that this phone works with no internet at all.", hi: "पहली बार दुकान के कंप्यूटर से एक बार जुड़ना है (एक ही वाई-फ़ाई)। उसके बाद यह फ़ोन बिना इंटरनेट के चलेगा।", bn: "প্রথমবার একবার দোকানের কম্পিউটারের সাথে যুক্ত হতে হবে (একই ওয়াই-ফাই)। তারপর এই ফোন ইন্টারনেট ছাড়াই চলবে।" })}</p>
            </div>
          </motion.div>
        )}

        {(mode === "create" || mode === "join") && (
          <motion.div key={mode} className="grid gap-3" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={spring}>
            <div className="flex items-center gap-3">{back("pick")}<h1 className="text-3xl font-semibold">{mode === "create" ? t({ en: "Start my shop", hi: "दुकान शुरू करो", bn: "দোকান শুরু করো" }) : t({ en: "Join the shop", hi: "दुकान से जुड़ो", bn: "দোকানে যোগ দাও" })}</h1></div>
            <div className="card grid gap-3 p-4">
              {mode === "create" && <Field label={t({ en: "Shop name", hi: "दुकान का नाम", bn: "দোকানের নাম" })}><input className={inputCls} value={shop} onChange={(e) => setShop(e.target.value)} /></Field>}
              {mode === "join" && <Field label={t({ en: "Code from the owner", hi: "मालिक से मिला कोड", bn: "মালিকের কোড" })}><input className={`${inputCls} num uppercase tracking-widest`} value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" /></Field>}
              <Field label={t({ en: "Your name", hi: "आपका नाम", bn: "আপনার নাম" })}><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
              {phoneField(true)}
              <Field label={t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })}><input className={inputCls} value={dev} onChange={(e) => setDev(e.target.value)} placeholder={mode === "create" ? "Owner phone" : "Helper phone"} /></Field>
              {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
              <button className="btn btn-yes btn-xl sheen" disabled={busy || !name.trim() || (mode === "create" ? !shop.trim() : code.trim().length < 6)} onClick={go}>{t({ en: "Continue", hi: "आगे बढ़ो", bn: "এগোও" })}</button>
              {mode === "create" && <button className="btn btn-gold btn-xl" data-testid="start-local" disabled={busy || !name.trim() || !shop.trim()} onClick={goLocal}><Smartphone size={26} />{t({ en: "No computer: use this phone as the main phone", hi: "कंप्यूटर नहीं: इस फ़ोन को मुख्य फ़ोन बनाओ", bn: "কম্পিউটার নেই: এই ফোনকে মূল ফোন করো" })}</button>}
              {mode === "join" && <button className="btn btn-gold btn-xl" data-testid="join-peer" disabled={!name.trim()} onClick={() => setMode("peer")}><Smartphone size={26} />{t({ en: "No computer: connect to the owner's phone", hi: "कंप्यूटर नहीं: मालिक के फ़ोन से जुड़ो", bn: "কম্পিউটার নেই: মালিকের ফোনের সঙ্গে জোড়ো" })}</button>}
            </div>
          </motion.div>
        )}

        {mode === "peer" && (
          <motion.div key="peer" className="grid gap-3" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={spring}>
            <div className="flex items-center gap-3">{back("join")}<h1 className="text-3xl font-semibold">{t({ en: "Connect to the owner's phone", hi: "मालिक के फ़ोन से जुड़ो", bn: "মালিকের ফোনের সঙ্গে জোড়ো" })}</h1></div>
            <div className="card grid gap-3 p-4"><HelperConnect join name={name} deviceName={dev || "Helper phone"} /></div>
          </motion.div>
        )}

        {mode === "phone" && (
          <motion.div key="phone" className="grid gap-3" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={spring}>
            <div className="flex items-center gap-3">{back("pick")}<div><h1 className="text-3xl font-semibold">{t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" })}</h1><p className="font-semibold text-gold-deep">{t({ en: "with the number you gave the shop", hi: "दुकान में दिए नंबर से", bn: "দোকানে দেওয়া নম্বর দিয়ে" })}</p></div></div>
            <div className="card grid gap-3 p-4">
              {phoneField(false)}
              <Field label={t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })}><input className={inputCls} value={dev} onChange={(e) => setDev(e.target.value)} placeholder="New phone" /></Field>
              {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
              <button className="btn btn-yes btn-xl sheen" disabled={busy || phone.replace(/\D/g, "").length < 10} onClick={go}><Phone size={24} />{t({ en: "Get my login code", hi: "लॉगिन कोड लो", bn: "লগইন কোড নাও" })}</button>
            </div>
            <WhereCode />
          </motion.div>
        )}

        {mode === "code" && (
          <motion.div key="code" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={spring}>
            <CodeStep phone={phone} deviceName={dev || "New phone"} onBack={() => { setErr(null); setMode("phone"); }} onCelebrate={() => { celebrating.current = true; }} onDone={() => router.replace("/counter")} errText={errText} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function WhereCode() {
  const t = useT();
  return (
    <div className="glass grid gap-2 p-4 text-ink-2">
      <p className="font-bold text-ink">{t({ en: "Where does the code come from?", hi: "कोड कहाँ आएगा?", bn: "কোড কোথায় আসবে?" })}</p>
      <p className="flex items-start gap-2"><Laptop size={20} className="mt-0.5 shrink-0 text-verdigris" />{t({ en: "On the shop computer's screen.", hi: "दुकान के कंप्यूटर की स्क्रीन पर।", bn: "দোকানের কম্পিউটারের পর্দায়।" })}</p>
      <p className="flex items-start gap-2"><Smartphone size={20} className="mt-0.5 shrink-0 text-gold-deep" />{t({ en: "On the owner's phone, in Phones & backup.", hi: "मालिक के फ़ोन पर, “फ़ोन और बैकअप” में।", bn: "মালিকের ফোনে, “ফোন ও ব্যাকআপ”-এ।" })}</p>
      <p className="text-sm">{t({ en: "No SMS and no internet are used.", hi: "कोई SMS या इंटरनेट नहीं लगता।", bn: "কোনো SMS বা ইন্টারনেট লাগে না।" })}</p>
    </div>
  );
}

function CodeStep({ phone, deviceName, onBack, onCelebrate, onDone, errText }: { phone: string; deviceName: string; onBack: () => void; onCelebrate: () => void; onDone: () => void; errText: (e: unknown) => string }) {
  const t = useT();
  const [value, setValue] = useState(""), [phase, setPhase] = useState<OtpPhase>("idle"), [show, setShow] = useState(false);
  const [hint, setHint] = useState<{ tone: "plain" | "warn" | "ok"; text: string } | null>(null);
  const [shake, setShake] = useState(0), [wait, setWait] = useState(30);
  const input = useRef<HTMLInputElement>(null);
  const masked = (() => { const d = phone.replace(/\D/g, "").slice(-10); return d.length === 10 ? d.slice(0, 2) + "••••" + d.slice(-4) : phone; })();
  useEffect(() => { input.current?.focus(); }, []);
  useEffect(() => { if (wait <= 0) return; const id = setTimeout(() => setWait((w) => w - 1), 1000); return () => clearTimeout(id); }, [wait]);
  const busy = phase !== "idle";

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    if (value.length < OTP_LEN) { setShake((n) => n + 1); input.current?.focus(); return; }
    setShow(false); setPhase("checking"); setHint(null);
    try {
      onCelebrate();
      await otpVerify({ phone, code: value, deviceName });
      setPhase("merge");
    } catch (er) {
      const c = (er as { code?: string; left?: number });
      const left = c.left;
      setPhase("break");
      setHint({ tone: "warn", text: c.code === "bad_otp" ? t({ en: `Wrong code.${left !== undefined ? ` ${left} tries left.` : ""}`, hi: `गलत कोड।${left !== undefined ? ` ${left} बार और।` : ""}`, bn: `ভুল কোড।${left !== undefined ? ` আর ${left} বার।` : ""}` })
        : c.code === "otp_locked" ? t({ en: "Too many wrong tries. Ask for a new code.", hi: "बहुत बार गलत। नया कोड माँगो।", bn: "অনেকবার ভুল। নতুন কোড চাও।" })
        : c.code === "otp_expired" ? t({ en: "This code has expired. Ask for a new one.", hi: "कोड पुराना हो गया। नया माँगो।", bn: "কোডের মেয়াদ শেষ। নতুন চাও।" }) : errText(er) });
    }
  };
  const onBreakDone = useCallback(() => { setValue(""); setPhase("idle"); requestAnimationFrame(() => input.current?.focus()); }, []);
  const onMergeDone = useCallback(() => { setPhase("done"); setHint({ tone: "ok", text: t({ en: "Logged in. Opening the shop book…", hi: "लॉगिन हो गया। खाता खुल रहा है…", bn: "লগইন হয়েছে। খাতা খুলছে…" }) }); setTimeout(onDone, 1100); }, [onDone, t]);
  const resend = async () => {
    if (wait > 0 || busy) return;
    try { await otpRequest(phone); setWait(30); setValue(""); setHint({ tone: "plain", text: t({ en: "A new code is on the shop computer and the owner's phone.", hi: "नया कोड दुकान के कंप्यूटर और मालिक के फ़ोन पर है।", bn: "নতুন কোড দোকানের কম্পিউটার আর মালিকের ফোনে আছে।" }) }); }
    catch (e) { setHint({ tone: "warn", text: errText(e) }); }
  };

  const say = t({ en: `Type the 6-digit code shown on the shop computer or on the owner's phone.`, hi: `दुकान के कंप्यूटर या मालिक के फ़ोन पर दिखा 6 अंकों का कोड लिखो।`, bn: `দোকানের কম্পিউটারে বা মালিকের ফোনে দেখানো ৬ সংখ্যার কোড লেখো।` });
  const labels = [t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" }), t({ en: "Checking", hi: "जाँच रहे हैं", bn: "দেখা হচ্ছে" }), t({ en: "Logged in", hi: "लॉगिन हो गया", bn: "লগইন হয়েছে" })];
  const step = phase === "checking" ? 1 : phase === "merge" || phase === "done" ? 2 : 0;
  const status = hint?.text ? hint : value.length === OTP_LEN ? { tone: "ok" as const, text: t({ en: "All 6 digits. Press Log in.", hi: "सभी 6 अंक। लॉगिन दबाओ।", bn: "৬টি সংখ্যাই। লগইন চাপো।" }) }
    : { tone: "plain" as const, text: t({ en: `${value.length} of 6 digits`, hi: `6 में से ${value.length} अंक`, bn: `৬-এর মধ্যে ${value.length}টি সংখ্যা` }) };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4">
      <div className="flex items-center gap-3">
        <button type="button" className="glass grid h-12 w-12 shrink-0 place-items-center !rounded-2xl" onClick={onBack} disabled={busy} aria-label={t({ en: "Change number", hi: "नंबर बदलो", bn: "নম্বর বদলাও" })}><ArrowLeft size={22} /></button>
        <div><h1 className="text-3xl font-semibold">{t({ en: "Enter your code", hi: "अपना कोड लिखो", bn: "তোমার কোড লেখো" })}</h1><p className="num font-semibold text-gold-deep">+91 {masked}</p></div>
      </div>
      <div className="stage-ink"><Scene3D kind="orb" height={150} /></div>
      <div className="card grid gap-3 p-4">
        <p className="text-lg font-semibold leading-snug">{say}</p>
        <Speak text={say} className="justify-self-start" />
        <motion.div key={shake} animate={shake ? { x: [0, -10, 10, -7, 7, -3, 0] } : undefined} transition={{ duration: 0.45 }} className="pt-1 pb-3">
          <OtpField value={value} phase={phase} show={show} onToggleShow={() => { setShow((s) => !s); input.current?.focus(); }} onBreakDone={onBreakDone} onMergeDone={onMergeDone}
            label={t({ en: "6-digit login code", hi: "6 अंकों का लॉगिन कोड", bn: "৬ সংখ্যার লগইন কোড" })}
            inputProps={{ ref: input, value, inputMode: "numeric", autoComplete: "one-time-code", pattern: "[0-9]*", maxLength: OTP_LEN, readOnly: busy, "aria-describedby": "otp-hint",
              onChange: (e) => { if (!busy) { setHint(null); setValue(e.target.value.replace(/\D/g, "").slice(0, OTP_LEN)); } } }} />
        </motion.div>
        <p id="otp-hint" aria-live="polite" className={`min-h-6 font-semibold ${status.tone === "warn" ? "text-terracotta" : status.tone === "ok" ? "text-verdigris" : "text-ink-3"}`}>{status.text}</p>
        <button type="submit" disabled={busy} aria-label={labels[step]} className={`btn btn-xl relative overflow-hidden ${step === 2 ? "btn-yes" : "btn-yes sheen"}`}>
          <span className="relative block h-7 w-full overflow-hidden" aria-hidden="true">
            <motion.span className="absolute inset-x-0 top-0 grid" animate={{ y: `${-step * 28}px` }} transition={{ type: "spring", stiffness: 320, damping: 28 }}>
              <span className="flex h-7 items-center justify-center gap-2">{labels[0]}</span>
              <span className="flex h-7 items-center justify-center gap-2"><i className="h-5 w-5 animate-spin rounded-full border-[3px] border-white/40 border-t-white" aria-hidden="true" />{labels[1]}</span>
              <span className="flex h-7 items-center justify-center gap-2">{labels[2]}</span>
            </motion.span>
          </span>
        </button>
        {step < 2 && <button type="button" onClick={resend} disabled={wait > 0 || busy} className="btn btn-ghost">{wait > 0 ? t({ en: `New code in ${wait}s`, hi: `${wait} सेकंड में नया कोड`, bn: `${wait} সেকেন্ডে নতুন কোড` }) : t({ en: "Send a new code", hi: "नया कोड भेजो", bn: "নতুন কোড পাঠাও" })}</button>}
      </div>
      <WhereCode />
    </form>
  );
}
