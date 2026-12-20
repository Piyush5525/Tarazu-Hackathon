"use client";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useT, LANGS } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { speak, stopSpeaking } from "@/ai/voice/voice";
import { passwordLogin, pairCreate, pairCreateLocal, useShop } from "@/core/ledger/client";
import { HelperConnect } from "@/components/retail/PeerConnect";
import "@/components/auth/login.css";

type View = "login" | "create" | "peer";

/** Scale mark for the card's logo tile. */
const Mark = () => (
  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M12 3v17M7 21h10M4 7h16" /><path d="M4 7 1.5 13a3 3 0 0 0 5 0Z" /><path d="M20 7l-2.5 6a3 3 0 0 0 5 0Z" /><circle cx="12" cy="4.5" r="1.2" />
  </svg>
);

export default function Home() {
  const phase = useShop((s) => s.phase), router = useRouter(), t = useT();
  const { lang, setLang } = useStore();
  const [view, setView] = useState<View>("login");
  const celebrating = useRef(false);
  useEffect(() => { if (phase === "ready" && !celebrating.current) router.replace("/counter"); }, [phase, router]);

  if (phase === "boot" || (phase === "ready" && !celebrating.current)) return <div className="grid min-h-[60vh] place-items-center"><Image src="/assets/logo-tarazu.svg" alt="" width={72} height={72} /></div>;

  return (
    <div className="lg">
      <div className="lg-stage">
        <div className="lg-top">
          <span className="lg-brand"><span className="lg-logo"><Mark /></span>Tarazu</span>
          <div className="lg-langs" role="group" aria-label="Language">
            {LANGS.map((l) => <button key={l.id} type="button" onClick={() => setLang(l.id)} aria-pressed={lang === l.id}>{l.id === "en" ? "EN" : l.label}</button>)}
          </div>
        </div>
        <div className="lg-wrap">
          <span className="lg-glow" aria-hidden="true" />
          {view === "login" ? <LoginCard key="login" onSwitch={setView} onCelebrate={() => { celebrating.current = true; }} onDone={() => router.replace("/counter")} />
            : view === "create" ? <SetupCard key="create" onSwitch={setView} />
            : <PeerCard key="peer" onSwitch={setView} />}
        </div>
        <p className="lg-foot">{t({ en: "First setup needs the shop computer once (same Wi-Fi). After that this phone works with no internet at all.", hi: "पहली बार दुकान के कंप्यूटर से एक बार जुड़ना है (एक ही वाई-फ़ाई)। उसके बाद यह फ़ोन बिना इंटरनेट के चलेगा।", bn: "প্রথমবার একবার দোকানের কম্পিউটারের সাথে যুক্ত হতে হবে (একই ওয়াই-ফাই)। তারপর এই ফোন ইন্টারনেট ছাড়াই চলবে।" })}</p>
      </div>
    </div>
  );
}

function useErrText() {
  const t = useT();
  return (e: unknown) => {
    const c = (e as { code?: string }).code;
    if ((e as Error).message === "unreachable") return t({ en: "Cannot reach the shop computer. Connect to the shop Wi-Fi and try again.", hi: "दुकान का कंप्यूटर नहीं मिला। दुकान के वाई-फ़ाई से जुड़ो और फिर कोशिश करो।", bn: "দোকানের কম্পিউটার পাওয়া যাচ্ছে না। দোকানের ওয়াই-ফাইয়ে যুক্ত হয়ে আবার চেষ্টা করো।" });
    if (c === "bad_login") return t({ en: "Enter a valid email, or a 10-digit mobile number.", hi: "सही ईमेल या 10 अंकों का मोबाइल नंबर डालो।", bn: "সঠিক ইমেল বা ১০ সংখ্যার মোবাইল নম্বর দাও।" });
    if (c === "login_taken") return t({ en: "This email or number is already used by someone in a shop.", hi: "यह ईमेल या नंबर किसी और के नाम पर है।", bn: "এই ইমেল বা নম্বর অন্য কারও নামে আছে।" });
    if (c === "weak_password") return t({ en: "Password needs at least 6 characters.", hi: "पासवर्ड में कम से कम 6 अक्षर चाहिए।", bn: "পাসওয়ার্ডে অন্তত ৬টি অক্ষর লাগবে।" });
    if (c === "bad_login_or_password") return t({ en: "Wrong email/number or password.", hi: "ईमेल/नंबर या पासवर्ड गलत है।", bn: "ইমেল/নম্বর বা পাসওয়ার্ড ভুল।" });
    if (c === "locked") return t({ en: "Too many wrong tries. Wait 5 minutes.", hi: "बहुत बार गलत। 5 मिनट रुको।", bn: "অনেকবার ভুল। ৫ মিনিট অপেক্ষা করো।" });
    if (c === "slow_down") return t({ en: "Too many tries. Wait a minute.", hi: "बहुत बार कोशिश हुई। एक मिनट रुको।", bn: "অনেকবার চেষ্টা হয়েছে। এক মিনিট অপেক্ষা করো।" });
    return t({ en: "That did not work. Check the details.", hi: "नहीं हुआ। जानकारी जाँचो।", bn: "হয়নি। তথ্য দেখে নাও।" });
  };
}

function SubmitTrack({ labels, step, off }: { labels: [string, string, string]; step: number; off?: boolean }) {
  return (
    <button className="lg-submit" type="submit" disabled={step > 0} data-step={step} data-off={off} aria-label={labels[step]}>
      <span className="lg-track" aria-hidden="true">
        <span>{labels[0]}</span>
        <span><i className="lg-spin" />{labels[1]}</span>
        <span>{labels[2]}</span>
      </span>
    </button>
  );
}

function PasswordInput({ id, value, onChange, auto, disabled }: { id: string; value: string; onChange: (v: string) => void; auto: string; disabled?: boolean }) {
  const t = useT();
  const [show, setShow] = useState(false);
  return (
    <div className="lg-pwrap">
      <input id={id} className="lg-field" type={show ? "text" : "password"} value={value} disabled={disabled} autoComplete={auto} onChange={(e) => onChange(e.target.value.slice(0, 128))} />
      <button type="button" className="lg-eye" onClick={() => setShow((s) => !s)} aria-pressed={show}
        aria-label={show ? t({ en: "Hide password", hi: "पासवर्ड छिपाओ", bn: "পাসওয়ার্ড লুকাও" }) : t({ en: "Show password", hi: "पासवर्ड दिखाओ", bn: "পাসওয়ার্ড দেখাও" })}>{show ? <EyeOff size={22} /> : <Eye size={22} />}</button>
    </div>
  );
}

function LoginInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return <input id={id} className="lg-field" value={value} onChange={(e) => onChange(e.target.value.slice(0, 120))} inputMode="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} autoComplete="username" placeholder="name@mail.com / 9876543210" />;
}

function LoginCard({ onSwitch, onCelebrate, onDone }: { onSwitch: (v: View) => void; onCelebrate: () => void; onDone: () => void }) {
  const t = useT(), errText = useErrText(), lang = useStore((s) => s.lang);
  const [login, setLogin] = useState(""), [pw, setPw] = useState(""), [dev, setDev] = useState(""), [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState(0), [shake, setShake] = useState(0);
  useEffect(() => () => stopSpeaking(), []);
  const say = t({ en: "Type your email or mobile number and your password, then press Log in.", hi: "अपना ईमेल या मोबाइल नंबर और पासवर्ड लिखो, फिर लॉगिन दबाओ।", bn: "তোমার ইমেল বা মোবাইল নম্বর আর পাসওয়ার্ড লেখো, তারপর লগইন চাপো।" });
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (step > 0) return;
    if (!login.trim() || !pw) { setShake((n) => n + 1); return; }
    setStep(1); setErr(null);
    try { onCelebrate(); await passwordLogin({ login, password: pw, deviceName: dev.trim() || "New phone" }); setStep(2); setTimeout(onDone, 900); }
    catch (er) { setErr(errText(er)); setStep(0); setShake((n) => n + 1); }
  };
  return (
    <form className="lg-card" onSubmit={submit} noValidate>
      <header className="lg-head">
        <span className="lg-logo"><Mark /></span>
        <div><h1>{t({ en: "Welcome back", hi: "फिर से स्वागत है", bn: "আবার স্বাগতম" })}</h1>
          <p>{t({ en: "Log in with your email or mobile number and password.", hi: "ईमेल या मोबाइल नंबर और पासवर्ड से लॉगिन करो।", bn: "ইমেল বা মোবাইল নম্বর আর পাসওয়ার্ড দিয়ে লগইন করো।" })}</p></div>
      </header>
      <div className={shake ? "lg-shake" : ""} key={`l${shake}`}>
        <label className="lg-label" htmlFor="lg-login">{t({ en: "Email or mobile number", hi: "ईमेल या मोबाइल नंबर", bn: "ইমেল বা মোবাইল নম্বর" })}</label>
        <LoginInput id="lg-login" value={login} onChange={(v) => { setLogin(v); setErr(null); }} />
        <label className="lg-label" htmlFor="lg-pw">{t({ en: "Password", hi: "पासवर्ड", bn: "পাসওয়ার্ড" })}</label>
        <PasswordInput id="lg-pw" value={pw} onChange={(v) => { setPw(v); setErr(null); }} auto="current-password" disabled={step > 0} />
      </div>
      <label className="lg-label" htmlFor="lg-dev">{t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })}</label>
      <input id="lg-dev" className="lg-field" value={dev} onChange={(e) => setDev(e.target.value)} placeholder="New phone" />
      {err && <p className="lg-err" role="alert">{err}</p>}
      <SubmitTrack labels={[t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" }), t({ en: "Checking", hi: "जाँच रहे हैं", bn: "দেখা হচ্ছে" }), t({ en: "Logged in", hi: "लॉगिन हो गया", bn: "লগইন হয়েছে" })]} step={step} off={!login.trim() || !pw} />
      <div className="lg-row"><button type="button" className="lg-ghost" onClick={() => speak(say, lang)}>{t({ en: "Listen", hi: "सुनो", bn: "শোনো" })}</button></div>
      <p className="lg-note">{t({ en: "Forgot the password? Ask the owner to set a new one for you (Phones & backup → Add a helper).", hi: "पासवर्ड भूल गए? मालिक से नया पासवर्ड बनवाओ (फ़ोन और बैकअप → हेल्पर जोड़ो)।", bn: "পাসওয়ার্ড ভুলে গেছ? মালিকের কাছে নতুন পাসওয়ার্ড বানিয়ে নাও (ফোন ও ব্যাকআপ → সহকারী যোগ করো)।" })}</p>
      <p className="lg-switch">
        {t({ en: "New shop?", hi: "नई दुकान?", bn: "নতুন দোকান?" })} <button type="button" onClick={() => onSwitch("create")}>{t({ en: "Start my shop", hi: "दुकान शुरू करो", bn: "দোকান শুরু করো" })}</button><br />
        {t({ en: "Helper with no computer?", hi: "हेल्पर, कंप्यूटर नहीं?", bn: "সহকারী, কম্পিউটার নেই?" })} <button type="button" onClick={() => onSwitch("peer")}>{t({ en: "Connect to the owner's phone", hi: "मालिक के फ़ोन से जुड़ो", bn: "মালিকের ফোনের সঙ্গে জোড়ো" })}</button>
      </p>
    </form>
  );
}

function SetupCard({ onSwitch }: { onSwitch: (v: View) => void }) {
  const t = useT(), errText = useErrText();
  const [shop, setShop] = useState(""), [name, setName] = useState(""), [dev, setDev] = useState(""), [login, setLogin] = useState(""), [pw, setPw] = useState("");
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [shake, setShake] = useState(0);
  const ready = !!shop.trim() && !!name.trim() && !!login.trim() && pw.length >= 6;
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    if (!ready) { setShake((n) => n + 1); return; }
    setBusy(true); setErr(null);
    try { await pairCreate({ shopName: shop, ownerName: name, deviceName: dev || "Owner phone", login: login.trim(), password: pw }); }
    catch (er) { setErr(errText(er)); setBusy(false); setShake((n) => n + 1); }
  };
  const local = async () => {
    if (busy || !shop.trim() || !name.trim()) { setShake((n) => n + 1); return; }
    setBusy(true); setErr(null);
    try { await pairCreateLocal({ shopName: shop, ownerName: name, deviceName: dev || "Owner phone" }); }
    catch (er) { setErr(errText(er)); setBusy(false); }
  };
  return (
    <form className="lg-card" onSubmit={submit} noValidate>
      <header className="lg-head">
        <span className="lg-logo"><Mark /></span>
        <div><h1>{t({ en: "Start my shop", hi: "दुकान शुरू करो", bn: "দোকান শুরু করো" })}</h1>
          <p>{t({ en: "You are the owner. This phone becomes the owner's phone.", hi: "आप मालिक हैं। यह फ़ोन मालिक का फ़ोन बनेगा।", bn: "আপনি মালিক। এই ফোন মালিকের ফোন হবে।" })}</p></div>
      </header>
      <div className={shake ? "lg-shake" : ""} key={`s${shake}`}>
        <label className="lg-label" htmlFor="lg-shop">{t({ en: "Shop name", hi: "दुकान का नाम", bn: "দোকানের নাম" })}</label>
        <input id="lg-shop" className="lg-field" value={shop} onChange={(e) => setShop(e.target.value)} />
        <label className="lg-label" htmlFor="lg-name">{t({ en: "Your name", hi: "आपका नाम", bn: "আপনার নাম" })}</label>
        <input id="lg-name" className="lg-field" value={name} onChange={(e) => setName(e.target.value)} />
        <label className="lg-label" htmlFor="lg-login">{t({ en: "Email or mobile number (for login)", hi: "ईमेल या मोबाइल नंबर (लॉगिन के लिए)", bn: "ইমেল বা মোবাইল নম্বর (লগইনের জন্য)" })}</label>
        <LoginInput id="lg-login" value={login} onChange={setLogin} />
        <label className="lg-label" htmlFor="lg-pw">{t({ en: "Make a password (6+ characters)", hi: "पासवर्ड बनाओ (6+ अक्षर)", bn: "পাসওয়ার্ড বানাও (৬+ অক্ষর)" })}</label>
        <PasswordInput id="lg-pw" value={pw} onChange={setPw} auto="new-password" />
      </div>
      <label className="lg-label" htmlFor="lg-dev">{t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })}</label>
      <input id="lg-dev" className="lg-field" value={dev} onChange={(e) => setDev(e.target.value)} placeholder="Owner phone" />
      {err && <p className="lg-err" role="alert">{err}</p>}
      <SubmitTrack labels={[t({ en: "Continue", hi: "आगे बढ़ो", bn: "এগোও" }), t({ en: "Setting up", hi: "तैयार हो रहा है", bn: "তৈরি হচ্ছে" }), ""]} step={busy ? 1 : 0} off={!ready} />
      <div className="lg-row"><button type="button" className="lg-ghost" data-testid="start-local" disabled={busy} onClick={local}>{t({ en: "No computer: use this phone as the main phone", hi: "कंप्यूटर नहीं: इस फ़ोन को मुख्य फ़ोन बनाओ", bn: "কম্পিউটার নেই: এই ফোনকে মূল ফোন করো" })}</button></div>
      <p className="lg-switch">{t({ en: "Already in a shop?", hi: "पहले से दुकान में हो?", bn: "আগে থেকেই দোকানে আছ?" })} <button type="button" onClick={() => onSwitch("login")}>{t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" })}</button></p>
    </form>
  );
}

function PeerCard({ onSwitch }: { onSwitch: (v: View) => void }) {
  const t = useT();
  const [name, setName] = useState(""), [dev, setDev] = useState(""), [go, setGo] = useState(false);
  return (
    <div className="lg-card">
      <header className="lg-head">
        <span className="lg-logo"><Mark /></span>
        <div><h1>{t({ en: "Connect to the owner's phone", hi: "मालिक के फ़ोन से जुड़ो", bn: "মালিকের ফোনের সঙ্গে জোড়ো" })}</h1>
          <p>{t({ en: "For shops with no computer. The owner shows a connect code on their phone.", hi: "बिना कंप्यूटर वाली दुकान के लिए। मालिक अपने फ़ोन पर कनेक्ट कोड दिखाएगा।", bn: "কম্পিউটার ছাড়া দোকানের জন্য। মালিক নিজের ফোনে কানেক্ট কোড দেখাবেন।" })}</p></div>
      </header>
      {!go ? (
        <>
          <label className="lg-label" htmlFor="lg-name">{t({ en: "Your name", hi: "आपका नाम", bn: "আপনার নাম" })}</label>
          <input id="lg-name" className="lg-field" value={name} onChange={(e) => setName(e.target.value)} />
          <label className="lg-label" htmlFor="lg-dev">{t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })}</label>
          <input id="lg-dev" className="lg-field" value={dev} onChange={(e) => setDev(e.target.value)} placeholder="Helper phone" />
          <button type="button" className="lg-submit" data-testid="join-peer" data-step={0} data-off={!name.trim()} disabled={!name.trim()} onClick={() => setGo(true)}><span className="lg-track"><span>{t({ en: "Continue", hi: "आगे बढ़ो", bn: "এগোও" })}</span></span></button>
        </>
      ) : <HelperConnect join name={name} deviceName={dev || "Helper phone"} />}
      <p className="lg-switch">{t({ en: "Have a login?", hi: "लॉगिन है?", bn: "লগইন আছে?" })} <button type="button" onClick={() => onSwitch("login")}>{t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" })}</button></p>
    </div>
  );
}
