"use client";
// Login, signup, forgot password and helper connect, on the card from "Login Animation v5" by CodeXr UI
// (https://codexrui.com, (c) 2026 CodeXr UI, used under the CodeXr UI License: do not publish or share this source).
import Image from "next/image";
import { Inter } from "next/font/google";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent, type MutableRefObject, type ReactNode, type SyntheticEvent } from "react";
import { useT, LANGS } from "@/lib/i18n";
import { useStore } from "@/lib/store";
import { confirmPasswordReset, passwordLogin, requestPasswordReset, pairCreate, pairCreateLocal, useShop } from "@/core/ledger/client";
import { HelperConnect } from "@/components/retail/PeerConnect";
import PasswordField, { type Ch, type Phase } from "@/components/auth/PasswordField";
import { PHONE_ONLY } from "@/lib/host";
import { RestoreShop } from "@/components/retail/BackupPanel";
import { MIN, rate, type Rating } from "@/components/auth/strength";
import "@/components/auth/login.css";

const inter = Inter({ subsets: ["latin"], variable: "--lg-font", display: "swap" });
type View = "signup" | "login" | "peer" | "forgot" | "restore";
/** What the person typed, kept while they move between the cards. */
type Draft = { login: string; shop: string; name: string; device: string };
type CardProps = { draft: Draft; set: (p: Partial<Draft>) => void; go: (v: View) => void; celebrate: (on: boolean) => void; done: () => void };

const KNOWN = "tarazu-has-account";
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** An email, or a mobile number of at least 10 digits. The shop computer makes the final check. */
const okLogin = (s: string) => /^\S+@\S+\.\S+$/.test(s.trim()) || (/^[+\d\s()-]+$/.test(s) && s.replace(/\D/g, "").length >= 10);

const Mark = () => (
  <span className="lg-logo" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 3.5v16M7.5 20.5h9M4.5 7h15M4.5 7 2 13a2.8 2.8 0 0 0 5 0ZM19.5 7 17 13a2.8 2.8 0 0 0 5 0Z" />
    </svg>
  </span>
);

export default function Home() {
  const phase = useShop((s) => s.phase), router = useRouter(), t = useT();
  const { lang, setLang } = useStore();
  const [view, setView] = useState<View>("signup"), [draft, setDraft] = useState<Draft>({ login: "", shop: "", name: "", device: "" });
  const [naming, setNaming] = useState(false), local = useRef<() => void>(() => {}), celebrating = useRef(false);
  // someone who has logged in on this phone before sees Log in first
  useEffect(() => { try { if (!PHONE_ONLY && localStorage.getItem(KNOWN)) setView("login"); } catch { /* storage blocked */ } }, []);
  useEffect(() => {
    if (phase !== "ready") return;
    try { localStorage.setItem(KNOWN, "1"); } catch { /* storage blocked */ }
    const m = useShop.getState().movedHere; // right after a restore the owner first looks at the list of phones
    if (!celebrating.current) router.replace(m && !m.seen ? "/devices" : "/counter");
  }, [phase, router]);
  // this phone already asked a far-away owner to let it in: show the wait, also after the app was closed
  const asking = useShop((s) => s.phase === "unpaired" && (s.remote?.status === "pending" || s.remote?.status === "refused"));
  useEffect(() => { if (asking) setView("peer"); }, [asking]);
  if (phase === "boot" || (phase === "ready" && !celebrating.current)) return <div className="grid min-h-[60vh] place-items-center"><Image src="/images/logo-tarazu.svg" alt="" width={72} height={72} /></div>;

  const card: CardProps = { draft, set: (p) => setDraft((d) => ({ ...d, ...p })), go: setView, celebrate: (on) => { celebrating.current = on; }, done: () => router.replace("/counter") };
  const again = <button type="button" className="lg-pill" data-testid="go-restore" onClick={() => setView("restore")}>{t({ en: "Lost your phone? Get your shop back", hi: "फ़ोन खो गया? दुकान वापस लाओ", bn: "ফোন হারিয়েছে? দোকান ফিরিয়ে আনো" })}</button>;
  return (
    <div className={`lg ${inter.variable}`}>
      <div className="lg-stage">
        <div className="lg-langs" role="group" aria-label="Language">
          {LANGS.map((l) => <button key={l.id} type="button" onClick={() => setLang(l.id)} aria-pressed={lang === l.id}>{l.label}</button>)}
        </div>
        <div className="lg-card-wrap">
          <span className="lg-card-glow" aria-hidden="true" />
          {view === "signup" && PHONE_ONLY ? <StartCard key="start" {...card} />
            : view === "signup" ? <SignupCard key="signup" {...card} naming={naming} local={local} />
            : view === "login" ? <LoginCard key="login" {...card} />
            : view === "forgot" ? <ForgotCard key="forgot" {...card} />
            : view === "restore" ? <RestoreCard key="restore" {...card} />
            : <PeerCard key="peer" {...card} />}
        </div>
        {view === "signup" && PHONE_ONLY && <div className="lg-under"><button type="button" className="lg-pill" data-testid="go-helper" onClick={() => setView("peer")}>{t({ en: "Helper? Connect to the owner's phone", hi: "हेल्पर? मालिक के फ़ोन से जुड़ो", bn: "সহকারী? মালিকের ফোনের সঙ্গে জোড়ো" })}</button>{again}</div>}
        {view === "signup" && !PHONE_ONLY && <div className="lg-under">
          <button type="button" className="lg-pill" data-testid="start-local" onClick={() => local.current()}>{t({ en: "No computer? Use this phone as the main phone", hi: "कंप्यूटर नहीं? इस फ़ोन को मुख्य फ़ोन बनाओ", bn: "কম্পিউটার নেই? এই ফোনকে মূল ফোন করো" })}</button>
          <button type="button" className="lg-pill" onClick={() => setView("peer")}>{t({ en: "Helper? Connect to the owner's phone", hi: "हेल्पर? मालिक के फ़ोन से जुड़ो", bn: "সহকারী? মালিকের ফোনের সঙ্গে জোড়ো" })}</button>
          {again}
          {!naming && <button type="button" className="lg-pill" onClick={() => setNaming(true)}>{t({ en: "Name this phone", hi: "इस फ़ोन को नाम दो", bn: "এই ফোনের নাম দাও" })}</button>}
        </div>}
        {view === "login" && <div className="lg-under"><button type="button" className="lg-pill" onClick={() => setView("forgot")}>{t({ en: "Forgot password?", hi: "पासवर्ड भूल गए?", bn: "পাসওয়ার্ড ভুলে গেছ?" })}</button></div>}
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
    if (c === "bad_email") return t({ en: "Enter the email address you log in with.", hi: "जिस ईमेल से लॉगिन करते हो वह डालो।", bn: "যে ইমেল দিয়ে লগইন করো সেটা দাও।" });
    if (c === "bad_reset") { const left = (e as { left?: number }).left; return t({ en: `Wrong code.${left !== undefined ? ` ${left} tries left.` : ""}`, hi: `गलत कोड।${left !== undefined ? ` ${left} बार और।` : ""}`, bn: `ভুল কোড।${left !== undefined ? ` আর ${left} বার।` : ""}` }); }
    if (c === "reset_locked") return t({ en: "Too many wrong tries. Ask for a new code.", hi: "बहुत बार गलत। नया कोड माँगो।", bn: "অনেকবার ভুল। নতুন কোড চাও।" });
    if (c === "reset_expired") return t({ en: "This code has expired. Ask for a new one.", hi: "कोड पुराना हो गया। नया माँगो।", bn: "কোডের মেয়াদ শেষ। নতুন চাও।" });
    if (c === "wait_resend") return t({ en: "A code was just sent. Wait a few seconds.", hi: "कोड अभी भेजा है। कुछ सेकंड रुको।", bn: "কোড এইমাত্র পাঠানো হয়েছে। কয়েক সেকেন্ড অপেক্ষা করো।" });
    if (c === "slow_down") return t({ en: "Too many tries. Wait a minute.", hi: "बहुत बार कोशिश हुई। एक मिनट रुको।", bn: "অনেকবার চেষ্টা হয়েছে। এক মিনিট অপেক্ষা করো।" });
    return t({ en: "That did not work. Check the details.", hi: "नहीं हुआ। जानकारी जाँचो।", bn: "হয়নি। তথ্য দেখে নাও।" });
  };
}


/** The words under the password field. */
function useHint() {
  const t = useT();
  return (r: Rating) => r.level === "empty" ? t({ en: `${MIN}+ characters. A few words work well.`, hi: `${MIN}+ अक्षर। कुछ शब्द मिलाकर लिखो।`, bn: `${MIN}+ অক্ষর। কয়েকটা শব্দ মিলিয়ে লেখো।` })
    : r.level === "common" ? t({ en: "Common pattern. Length beats symbols.", hi: "यह आसान पासवर्ड है। लंबा पासवर्ड बेहतर है।", bn: "এটা সহজ পাসওয়ার্ড। লম্বা হলে ভালো।" })
    : r.level === "weak" ? t({ en: `Weak. Add ${r.words} more word${r.words === 1 ? "" : "s"}.`, hi: `कमज़ोर। ${r.words} शब्द और जोड़ो।`, bn: `দুর্বল। আরও ${r.words}টি শব্দ যোগ করো।` })
    : t({ en: "Strong. Long beats clever.", hi: "मज़बूत। लंबा पासवर्ड सबसे अच्छा।", bn: "শক্ত। লম্বা পাসওয়ার্ডই সেরা।" });
}

let nextId = 1;
/** Everything the animated password field needs, as in the original card. */
function usePassword(id: string, autoComplete: string) {
  const t = useT();
  const [chars, setChars] = useState<Ch[]>([]), [revealId, setRevealId] = useState<number | null>(null), [phase, setPhase] = useState<Phase>("idle");
  const [show, setShow] = useState(false), [focused, setFocused] = useState(false), [err, setErr] = useState<string | null>(null), [shake, setShake] = useState(0);
  const input = useRef<HTMLInputElement>(null), after = useRef<() => void>(() => {}), alive = useRef(true);
  const value = chars.map((c) => c.ch).join(""), busy = phase !== "idle";
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  // the newest letter shows for a moment, then turns into a dot
  useEffect(() => { if (revealId === null) return; const id = setTimeout(() => setRevealId(null), 650); return () => clearTimeout(id); }, [revealId]);
  const onChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (busy) return;
    const next = e.target.value.slice(0, 128); let same = 0;
    while (same < chars.length && same < next.length && chars[same].ch === next[same]) same++;
    const added = next.slice(same).split("").map((ch) => ({ id: nextId++, ch }));
    setChars([...chars.slice(0, same), ...added]); setRevealId(added.length === 1 ? added[0].id : null); setErr(null);
  };
  const keepCaretAtEnd = (e: SyntheticEvent<HTMLInputElement>) => { const el = e.currentTarget, end = el.value.length; if (el.selectionStart !== end || el.selectionEnd !== end) el.setSelectionRange(end, end); };
  const onBreakDone = useCallback(() => { setChars([]); setPhase("idle"); requestAnimationFrame(() => input.current?.focus()); }, []);
  const onMergeDone = useCallback(() => { setPhase("done"); setTimeout(() => { if (alive.current) after.current(); }, 1300); }, []);
  const snap = (why?: string) => { setRevealId(null); setErr(why ?? null); setPhase("break"); };
  /** Runs the real work under "Creating account", then plays the check. `false` means it failed and nothing was celebrated. */
  const run = async (work: () => Promise<unknown>, then: () => void) => {
    setRevealId(null); setShow(false); setErr(null); setPhase("creating"); after.current = then;
    const t0 = performance.now();
    await work();
    await wait(Math.max(0, 1150 - (performance.now() - t0)));
    if (alive.current) setPhase("merge");
  };
  const field = (level: string) => (
    <div className={shake && !value ? "lg-shake" : ""} key={`p${shake}`}>
      <PasswordField chars={chars} revealId={revealId} level={level} phase={phase} show={show} focused={focused} onBreakDone={onBreakDone} onMergeDone={onMergeDone}
        onToggleShow={() => { setShow((s) => !s); input.current?.focus(); }}
        eyeLabel={show ? t({ en: "Hide password", hi: "पासवर्ड छिपाओ", bn: "পাসওয়ার্ড লুকাও" }) : t({ en: "Show password", hi: "पासवर्ड दिखाओ", bn: "পাসওয়ার্ড দেখাও" })}
        inputProps={{ id, ref: input, className: "pw-input", type: show ? "text" : "password", autoComplete, value, onChange, onSelect: keepCaretAtEnd, onFocus: () => setFocused(true), onBlur: () => setFocused(false), readOnly: busy, spellCheck: false, autoCapitalize: "none", "aria-describedby": `${id}-hint` }} />
    </div>
  );
  const hint = (level: string, text: string) => <p id={`${id}-hint`} className="lg-hint" data-level={err ? "common" : level} data-phase={phase} aria-live="polite">{err ?? text}</p>;
  return { value, phase, setPhase, busy, err, setErr, shake, bump: () => setShake((n) => n + 1), input, snap, run, field, hint };
}
type Pw = ReturnType<typeof usePassword>;

function Head({ title, sub }: { title: ReactNode; sub: ReactNode }) { return <header className="lg-head"><Mark /><div><h1>{title}</h1><p>{sub}</p></div></header>; }

function Text({ id, label, value, onChange, bad, shake, disabled, ...rest }: { id: string; label: string; value: string; onChange: (v: string) => void; bad: boolean; shake: number; disabled?: boolean; type?: string; inputMode?: "email" | "numeric"; autoComplete?: string; placeholder?: string; maxLength?: number; autoCapitalize?: string }) {
  return (<>
    <label className="lg-label" htmlFor={id}>{label}</label>
    <input id={id} key={`${id}${bad ? shake : ""}`} className={`lg-field${shake && bad ? " lg-shake" : ""}`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value.slice(0, 120))} spellCheck={false} {...rest} />
  </>);
}

function Submit({ labels, step, disabled }: { labels: [string, string, string]; step: number; disabled?: boolean }) {
  return (
    <button className="lg-submit" type="submit" disabled={disabled || step > 0} data-step={step} aria-label={labels[step]}>
      <span className="lg-submit-track" aria-hidden="true"><span>{labels[0]}</span><span><i className="lg-spin" />{labels[1]}</span><span>{labels[2]}</span></span>
    </button>
  );
}
const stepOf = (p: Phase) => (p === "creating" ? 1 : p === "merge" || p === "done" ? 2 : 0);

/** Puts the cursor in the first empty box. On first load only with a mouse, so a phone keyboard does not cover the card. */
let opened = false;
function useFirstBox(ids: string[]) {
  useEffect(() => {
    const first = !opened; opened = true;
    if (first && !matchMedia("(pointer: fine)").matches) return;
    const id = requestAnimationFrame(() => { const all = ids.map((x) => document.getElementById(x) as HTMLInputElement | null).filter(Boolean); (all.find((e) => !e!.value) ?? all[all.length - 1])?.focus(); });
    return () => cancelAnimationFrame(id);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
}

function LoginBox({ draft, set, pw, busy }: { draft: Draft; set: CardProps["set"]; pw: Pw; busy: boolean }) {
  const t = useT();
  return <Text id="lg-login" label={t({ en: "Email or mobile number", hi: "ईमेल या मोबाइल नंबर", bn: "ইমেল বা মোবাইল নম্বর" })} value={draft.login} onChange={(v) => { set({ login: v }); pw.setErr(null); }} bad={!okLogin(draft.login)} shake={pw.shake} disabled={busy} inputMode="email" autoComplete="username" autoCapitalize="none" placeholder="name@mail.com / 9876543210" />;
}

function SignupCard({ draft, set, go, celebrate, done, naming, local }: CardProps & { naming: boolean; local: MutableRefObject<() => void> }) {
  const t = useT(), errText = useErrText(), hintText = useHint(), pw = usePassword("lg-pw", "new-password"), strength = rate(pw.value);
  useFirstBox(["lg-shop", "lg-name", "lg-login", "lg-pw"]);
  const [lone, setLone] = useState(false); // "no computer" needs only the two names
  const device = draft.device.trim() || "Owner phone";
  const start = async (work: () => Promise<unknown>) => {
    try { celebrate(true); await pw.run(work, done); }
    catch (e) { celebrate(false); pw.setPhase("idle"); pw.setErr(errText(e)); pw.bump(); }
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (pw.busy) return;
    setLone(false);
    if (!draft.shop.trim() || !draft.name.trim() || !okLogin(draft.login) || !pw.value) { pw.bump(); if (!pw.value && draft.shop.trim() && draft.name.trim() && okLogin(draft.login)) pw.input.current?.focus(); return; }
    if (strength.level !== "strong") return pw.snap();
    void start(() => pairCreate({ shopName: draft.shop, ownerName: draft.name, deviceName: device, login: draft.login.trim(), password: pw.value }));
  };
  local.current = () => {
    if (pw.busy) return;
    setLone(true);
    if (!draft.shop.trim() || !draft.name.trim()) { pw.setErr(t({ en: "Write the shop name and your name first.", hi: "पहले दुकान का नाम और अपना नाम लिखो।", bn: "আগে দোকানের নাম আর নিজের নাম লেখো।" })); pw.bump(); document.getElementById(draft.shop.trim() ? "lg-name" : "lg-shop")?.focus(); return; }
    void start(() => pairCreateLocal({ shopName: draft.shop, ownerName: draft.name, deviceName: device }));
  };
  return (
    <form className="lg-card" onSubmit={submit} noValidate>
      <Head title={t({ en: "Join Tarazu", hi: "Tarazu से जुड़ो", bn: "Tarazu-তে যোগ দাও" })} sub={t({ en: "Create your account and start your shop.", hi: "खाता बनाओ और दुकान शुरू करो।", bn: "অ্যাকাউন্ট বানাও আর দোকান শুরু করো।" })} />
      <Text id="lg-shop" label={t({ en: "Shop name", hi: "दुकान का नाम", bn: "দোকানের নাম" })} value={draft.shop} onChange={(v) => { set({ shop: v }); pw.setErr(null); }} bad={!draft.shop.trim()} shake={pw.shake} disabled={pw.busy} autoComplete="organization" />
      <Text id="lg-name" label={t({ en: "Your name", hi: "आपका नाम", bn: "আপনার নাম" })} value={draft.name} onChange={(v) => { set({ name: v }); pw.setErr(null); }} bad={!draft.name.trim()} shake={pw.shake} disabled={pw.busy} autoComplete="name" />
      {naming && <Text id="lg-dev" label={t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })} value={draft.device} onChange={(v) => set({ device: v })} bad={false} shake={0} disabled={pw.busy} placeholder="Owner phone" />}
      <Text id="lg-login" label={t({ en: "Email or mobile number", hi: "ईमेल या मोबाइल नंबर", bn: "ইমেল বা মোবাইল নম্বর" })} value={draft.login} onChange={(v) => { set({ login: v }); pw.setErr(null); }} bad={!lone && !okLogin(draft.login)} shake={pw.shake} disabled={pw.busy} inputMode="email" autoComplete="username" autoCapitalize="none" placeholder="name@mail.com / 9876543210" />
      <label className="lg-label" htmlFor="lg-pw">{t({ en: "Password", hi: "पासवर्ड", bn: "পাসওয়ার্ড" })}</label>
      {pw.field(strength.level)}
      {pw.hint(strength.level, hintText(strength))}
      <Submit step={stepOf(pw.phase)} disabled={pw.busy} labels={lone && pw.busy ? [t({ en: "Create account", hi: "खाता बनाओ", bn: "অ্যাকাউন্ট বানাও" }), t({ en: "Setting up your shop", hi: "दुकान तैयार हो रही है", bn: "দোকান তৈরি হচ্ছে" }), t({ en: "Shop is ready", hi: "दुकान तैयार है", bn: "দোকান তৈরি" })] : [t({ en: "Create account", hi: "खाता बनाओ", bn: "অ্যাকাউন্ট বানাও" }), t({ en: "Creating account", hi: "खाता बन रहा है", bn: "অ্যাকাউন্ট তৈরি হচ্ছে" }), t({ en: "Account created", hi: "खाता बन गया", bn: "অ্যাকাউন্ট হয়ে গেছে" })]} />
      <p className="lg-switch">{t({ en: "Already have an account?", hi: "पहले से खाता है?", bn: "আগে থেকেই অ্যাকাউন্ট আছে?" })}{" "}<button type="button" onClick={() => !pw.busy && go("login")}>{t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" })}</button></p>
    </form>
  );
}

/** The public app: a shop is started on this phone with two names. There is no account and no password, because there is no server that would keep them. */
function StartCard({ draft, set, celebrate, done }: CardProps) {
  const t = useT(), [shake, setShake] = useState(0), [step, setStep] = useState(0), [err, setErr] = useState("");
  useFirstBox(["lg-shop", "lg-name"]);
  const submit = async (e: FormEvent) => {
    e.preventDefault(); if (step) return;
    if (!draft.shop.trim() || !draft.name.trim()) { setErr(t({ en: "Write the shop name and your name first.", hi: "पहले दुकान का नाम और अपना नाम लिखो।", bn: "আগে দোকানের নাম আর নিজের নাম লেখো।" })); setShake((n) => n + 1); document.getElementById(draft.shop.trim() ? "lg-name" : "lg-shop")?.focus(); return; }
    try { celebrate(true); setStep(1); await pairCreateLocal({ shopName: draft.shop.trim(), ownerName: draft.name.trim(), deviceName: draft.device.trim() || "Owner phone" }); setStep(2); await wait(700); done(); }
    catch { celebrate(false); setStep(0); setErr(t({ en: "This phone could not save the shop. Free some space, or leave private mode, and try again.", hi: "यह फ़ोन दुकान सेव नहीं कर पाया। थोड़ी जगह ख़ाली करो या प्राइवेट मोड बंद करो, फिर कोशिश करो।", bn: "এই ফোন দোকান সেভ করতে পারেনি। একটু জায়গা খালি করো বা প্রাইভেট মোড বন্ধ করো, আবার চেষ্টা করো।" })); }
  };
  return (
    <form className="lg-card" onSubmit={submit} noValidate>
      <Head title={t({ en: "Start your shop", hi: "अपनी दुकान शुरू करो", bn: "নিজের দোকান শুরু করো" })} sub={t({ en: "This phone keeps the shop's book. It works without internet.", hi: "यह फ़ोन दुकान का खाता रखेगा। बिना इंटरनेट चलता है।", bn: "এই ফোন দোকানের খাতা রাখবে। ইন্টারনেট ছাড়াই চলে।" })} />
      <Text id="lg-shop" label={t({ en: "Shop name", hi: "दुकान का नाम", bn: "দোকানের নাম" })} value={draft.shop} onChange={(v) => { set({ shop: v }); setErr(""); }} bad={!draft.shop.trim()} shake={shake} disabled={step > 0} autoComplete="organization" maxLength={60} />
      <Text id="lg-name" label={t({ en: "Your name", hi: "आपका नाम", bn: "আপনার নাম" })} value={draft.name} onChange={(v) => { set({ name: v }); setErr(""); }} bad={!draft.name.trim()} shake={shake} disabled={step > 0} autoComplete="name" maxLength={60} />
      {err && <p className="lg-hint" data-level="common" role="alert">{err}</p>}
      <Submit step={step} labels={[t({ en: "Start my shop", hi: "दुकान शुरू करो", bn: "দোকান শুরু করো" }), t({ en: "Setting up your shop", hi: "दुकान तैयार हो रही है", bn: "দোকান তৈরি হচ্ছে" }), t({ en: "Shop is ready", hi: "दुकान तैयार है", bn: "দোকান তৈরি" })]} />
    </form>
  );
}

function LoginCard({ draft, set, go, celebrate, done }: CardProps) {
  const t = useT(), errText = useErrText(), pw = usePassword("lg-pw", "current-password");
  useFirstBox(["lg-login", "lg-pw"]);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (pw.busy) return;
    if (!okLogin(draft.login) || !pw.value) { pw.bump(); if (okLogin(draft.login)) pw.input.current?.focus(); return; }
    try { celebrate(true); await pw.run(() => passwordLogin({ login: draft.login, password: pw.value, deviceName: "New phone" }), done); }
    catch (er) {
      celebrate(false);
      if ((er as { code?: string }).code === "bad_login_or_password") return pw.snap(errText(er)); // a wrong password falls off the line too
      pw.setPhase("idle"); pw.setErr(errText(er));
    }
  };
  return (
    <form className="lg-card" onSubmit={submit} noValidate>
      <Head title={t({ en: "Welcome back", hi: "फिर से स्वागत है", bn: "আবার স্বাগতম" })} sub={t({ en: "Log in to Tarazu and pick up where you left off.", hi: "Tarazu में लॉगिन करो और वहीं से शुरू करो जहाँ छोड़ा था।", bn: "Tarazu-তে লগইন করো, যেখানে ছেড়েছিলে সেখান থেকে শুরু করো।" })} />
      <LoginBox draft={draft} set={set} pw={pw} busy={pw.busy} />
      <label className="lg-label" htmlFor="lg-pw">{t({ en: "Password", hi: "पासवर्ड", bn: "পাসওয়ার্ড" })}</label>
      {pw.field(pw.value ? "strong" : "empty")}
      {pw.hint(pw.value ? "strong" : "empty", pw.value ? "" : t({ en: "Use the password you signed up with.", hi: "वही पासवर्ड डालो जो खाता बनाते समय रखा था।", bn: "অ্যাকাউন্ট বানানোর সময়ের পাসওয়ার্ডটি দাও।" }))}
      <Submit step={stepOf(pw.phase)} disabled={pw.busy} labels={[t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" }), t({ en: "Checking", hi: "जाँच रहे हैं", bn: "দেখা হচ্ছে" }), t({ en: "Logged in", hi: "लॉगिन हो गया", bn: "লগইন হয়েছে" })]} />
      <p className="lg-switch">{t({ en: "New here?", hi: "पहली बार आए हो?", bn: "প্রথমবার এলে?" })}{" "}<button type="button" onClick={() => !pw.busy && go("signup")}>{t({ en: "Create an account", hi: "खाता बनाओ", bn: "অ্যাকাউন্ট বানাও" })}</button></p>
    </form>
  );
}

/** The owner's phone was lost or changed: the recovery code brings the shop to this phone. */
function RestoreCard({ go }: CardProps) {
  const t = useT();
  return (
    <div className="lg-card">
      <Head title={t({ en: "Get my shop back", hi: "मेरी दुकान वापस लाओ", bn: "আমার দোকান ফিরিয়ে আনো" })} sub={t({ en: "For the owner, on a new phone. You need the recovery code you wrote on paper.", hi: "मालिक के लिए, नए फ़ोन पर। काग़ज़ पर लिखा कोड चाहिए।", bn: "মালিকের জন্য, নতুন ফোনে। কাগজে লেখা কোড লাগবে।" })} />
      <div className="lg-peer"><RestoreShop deviceName="Owner phone" /></div>
      <p className="lg-switch"><button type="button" onClick={() => go("signup")}>{t({ en: "Go back", hi: "वापस जाओ", bn: "ফিরে যাও" })}</button></p>
    </div>
  );
}

function PeerCard({ draft, set, go }: CardProps) {
  const t = useT(), asking = useShop((s) => s.remote?.status === "pending" || s.remote?.status === "refused"), [ready, setReady] = useState(asking), [shake, setShake] = useState(0);
  useFirstBox(["lg-name"]);
  return (
    <form className="lg-card" noValidate onSubmit={(e) => { e.preventDefault(); if (draft.name.trim()) setReady(true); else setShake((n) => n + 1); }}>
      <Head title={t({ en: "Connect to the owner's phone", hi: "मालिक के फ़ोन से जुड़ो", bn: "মালিকের ফোনের সঙ্গে জোড়ো" })} sub={t({ en: "For shops with no computer. The owner shows a connect code on their phone.", hi: "बिना कंप्यूटर वाली दुकान के लिए। मालिक अपने फ़ोन पर कनेक्ट कोड दिखाएगा।", bn: "কম্পিউটার ছাড়া দোকানের জন্য। মালিক নিজের ফোনে কানেক্ট কোড দেখাবেন।" })} />
      {!ready && !asking ? <>
        <Text id="lg-name" label={t({ en: "Your name", hi: "आपका नाम", bn: "আপনার নাম" })} value={draft.name} onChange={(v) => set({ name: v })} bad={!draft.name.trim()} shake={shake} autoComplete="name" />
        <Text id="lg-dev" label={t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })} value={draft.device} onChange={(v) => set({ device: v })} bad={false} shake={0} placeholder="Helper phone" />
        <button type="submit" className="lg-submit" data-testid="join-peer" data-step={0}><span className="lg-submit-track"><span>{t({ en: "Continue", hi: "आगे बढ़ो", bn: "এগোও" })}</span></span></button>
      </> : <div className="lg-peer"><HelperConnect join name={draft.name} deviceName={draft.device.trim() || "Helper phone"} /></div>}
      {PHONE_ONLY ? <p className="lg-switch">{t({ en: "Starting your own shop?", hi: "अपनी दुकान शुरू करनी है?", bn: "নিজের দোকান শুরু করবে?" })}{" "}<button type="button" onClick={() => go("signup")}>{t({ en: "Go back", hi: "वापस जाओ", bn: "ফিরে যাও" })}</button></p>
        : <p className="lg-switch">{t({ en: "Have a login?", hi: "लॉगिन है?", bn: "লগইন আছে?" })}{" "}<button type="button" onClick={() => go("login")}>{t({ en: "Log in", hi: "लॉगिन", bn: "লগইন" })}</button></p>}
    </form>
  );
}

function ForgotCard({ draft, set, go }: CardProps) {
  const t = useT(), errText = useErrText(), hintText = useHint(), pw = usePassword("lg-fp", "new-password"), strength = rate(pw.value);
  const [code, setCode] = useState(""), [sent, setSent] = useState(false), [asking, setAsking] = useState(false), [left, setLeft] = useState(0);
  useFirstBox(["lg-fe"]);
  useEffect(() => { if (left <= 0) return; const id = setTimeout(() => setLeft((n) => n - 1), 1000); return () => clearTimeout(id); }, [left]);
  const email = draft.login.trim(), okEmail = /^\S+@\S+\.\S+$/.test(email);
  const ask = async () => {
    setAsking(true); pw.setErr(null);
    try { await requestPasswordReset(email); setSent(true); setLeft(30); requestAnimationFrame(() => document.getElementById("lg-fc")?.focus()); }
    catch (e) { pw.setErr(errText(e)); pw.bump(); }
    setAsking(false);
  };
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (asking || pw.busy) return;
    if (!sent) { if (!okEmail) { pw.setErr(errText({ code: "bad_email" })); pw.bump(); return; } return void ask(); }
    if (code.length !== 6 || !pw.value) { pw.bump(); return; }
    if (strength.level !== "strong") return pw.snap();
    try { await pw.run(() => confirmPasswordReset({ login: email, code, password: pw.value }), () => go("login")); }
    catch (er) { pw.setPhase("idle"); pw.setErr(errText(er)); pw.bump(); }
  };
  return (
    <form className="lg-card" onSubmit={submit} noValidate>
      <Head title={t({ en: "Forgot password", hi: "पासवर्ड भूल गए", bn: "পাসওয়ার্ড ভুলে গেছ" })} sub={sent ? t({ en: "We sent a 6-digit code to your email.", hi: "आपके ईमेल पर 6 अंकों का कोड भेजा है।", bn: "তোমার ইমেলে ৬ সংখ্যার কোড পাঠানো হয়েছে।" }) : t({ en: "We email a code to the address you log in with.", hi: "जिस ईमेल से लॉगिन करते हो उस पर कोड भेजेंगे।", bn: "যে ইমেল দিয়ে লগইন করো সেখানে কোড পাঠাব।" })} />
      <Text id="lg-fe" type="email" label={t({ en: "Email", hi: "ईमेल", bn: "ইমেল" })} value={draft.login} onChange={(v) => { set({ login: v }); pw.setErr(null); }} bad={!okEmail} shake={pw.shake} disabled={sent || asking} inputMode="email" autoComplete="username" autoCapitalize="none" placeholder="name@mail.com" />
      {sent ? <>
        <Text id="lg-fc" label={t({ en: "6-digit code from the email", hi: "ईमेल का 6 अंकों का कोड", bn: "ইমেলের ৬ সংখ্যার কোড" })} value={code} onChange={(v) => { setCode(v.replace(/\D/g, "").slice(0, 6)); pw.setErr(null); }} bad={code.length !== 6} shake={pw.shake} disabled={pw.busy} inputMode="numeric" autoComplete="one-time-code" />
        <label className="lg-label" htmlFor="lg-fp">{t({ en: "New password", hi: "नया पासवर्ड", bn: "নতুন পাসওয়ার্ড" })}</label>
        {pw.field(strength.level)}
        {pw.hint(strength.level, hintText(strength))}
      </> : pw.err ? <p role="alert" className="lg-note lg-err">{pw.err}</p>
        : <p className="lg-note">{t({ en: "Logging in with a mobile number? Ask the owner to set a new password for you.", hi: "मोबाइल नंबर से लॉगिन करते हो? मालिक से नया पासवर्ड बनवाओ।", bn: "মোবাইল নম্বর দিয়ে লগইন করো? মালিকের কাছে নতুন পাসওয়ার্ড বানিয়ে নাও।" })}</p>}
      {sent ? <Submit key="set" step={stepOf(pw.phase)} disabled={pw.busy} labels={[t({ en: "Set new password", hi: "नया पासवर्ड रखो", bn: "নতুন পাসওয়ার্ড রাখো" }), t({ en: "Please wait", hi: "रुको", bn: "অপেক্ষা করো" }), t({ en: "Password changed", hi: "पासवर्ड बदल गया", bn: "পাসওয়ার্ড বদলে গেছে" })]} />
        : <Submit key="ask" step={asking ? 1 : 0} labels={[t({ en: "Send me a code", hi: "मुझे कोड भेजो", bn: "আমাকে কোড পাঠাও" }), t({ en: "Please wait", hi: "रुको", bn: "অপেক্ষা করো" }), ""]} />}
      <p className="lg-switch">{sent && <><button type="button" disabled={left > 0 || asking || pw.busy} onClick={ask}>{left > 0 ? t({ en: `New code in ${left}s`, hi: `${left} सेकंड में नया कोड`, bn: `${left} সেকেন্ডে নতুন কোড` }) : t({ en: "Send a new code", hi: "नया कोड भेजो", bn: "নতুন কোড পাঠাও" })}</button>{" · "}</>}<button type="button" onClick={() => !pw.busy && go("login")}>{t({ en: "Back to log in", hi: "लॉगिन पर वापस", bn: "লগইনে ফিরে যাও" })}</button></p>
    </form>
  );
}
