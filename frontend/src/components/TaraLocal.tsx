"use client";
// Tara, the typed assistant. Every sentence goes through TaraAssistant (shared/ai/tara/b2): independent safety check, entity and amount
// binding, ONE clarifying question when something is missing, a ledger-computed preview, and a write only after this person presses Yes on
// that exact preview. Reads are answered from the book. It runs entirely on this phone: no network; no language model. Offline voice (an installed voice pack) only turns speech into words the person
// checks and corrects before they reach the same parser and the same preview.
import { ArrowUp, Check, Coins, Mic, Package, Square, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useStore, type Lang } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { useShop } from "@/core/ledger/client";
import { useBook } from "@/core/ledger/hooks";
import { useFmt } from "@/core/ledger/fmt";
import type { AssistantTurn, TaraAssistant } from "@/ai/tara/b2/assistant";
import { canListen, listen, stopSpeaking } from "@/ai/voice/voice";
import { TxnHost } from "./retail/Txn";
import { Speak } from "./ui";
import { Ribbon, TaraButton } from "./tarazu/Tara";
import { answerText, codeText, notDoneText, previewText, questionText, type Ctx } from "./tara-text";
import { useOfflineVoice, VoiceReview, VoiceStatus } from "./tarazu/TaraVoice";

type Msg = { from: "me" | "tara"; text: string; options?: { id: string; label: string }[]; confirm?: { canConfirm: boolean; notes: string[]; done?: "saved" | "no" | "failed" }; mode?: boolean };

const EXAMPLES = [
  { en: "Ramesh ko do packet Maggi udhaar de do", hi: "रमेश को दो पैकेट मैगी उधार दे दो" },
  { en: "Ramesh ne 500 diye", hi: "रमेश ने 500 दिए" },
  { en: "Ramesh ka kitna baaki hai", hi: "रमेश का कितना बाकी है" },
  { en: "aaj ki bikri kitni hui", hi: "आज की बिक्री कितनी हुई" },
];

/** One assistant per open shop (it holds the unfinished question and the pending preview). Loaded only when Tara is first opened. */
let made: { key: string; tara: Promise<TaraAssistant> } | null = null;
function assistantFor(key: string): Promise<TaraAssistant> {
  if (made?.key === key) return made.tara;
  const tara = (async () => {
    const [{ TaraAssistant }, { clientSink }, { systemAPort, tzOffsetMin }] = await Promise.all([import("@/ai/tara/b2/assistant"), import("@/core/shop/client-sink"), import("@/lib/system-a")]);
    const c = useShop.getState().creds!;
    return new TaraAssistant({ sink: clientSink(), shopId: c.shopId, deviceId: c.deviceId, actorId: c.memberId, tzOffsetMin: tzOffsetMin(), analytics: systemAPort, sync: () => useShop.getState().sync, shopName: c.shopName });
  })();
  made = { key, tara };
  tara.catch(() => { if (made?.tara === tara) made = null; });
  return tara;
}

export default function TaraLocal() {
  const t = useT(), lang = useStore((s) => s.lang), book = useBook(), creds = useShop((s) => s.creds), sync = useShop((s) => s.sync);
  const { money, qty, nd } = useFmt();
  const [show, setShow] = useState(false), [msgs, setMsgs] = useState<Msg[]>([]), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const [mic, setMic] = useState(false), [micOk, setMicOk] = useState(false);
  const stop = useRef<() => void>(() => {}), end = useRef<HTMLDivElement>(null);
  // offline voice (an installed language pack): recognised on this phone, reviewed by the person, then judged like typed text
  const voice = useOfflineVoice(lang), listening = voice.phase === "recording" || voice.phase === "working";

  useEffect(() => { const box = end.current?.parentElement; if (box && msgs.length) box.scrollTop = box.scrollHeight; }, [msgs, busy]);
  useEffect(() => { try { setMicOk(localStorage.getItem("tarazu-mic-ok") === "1"); } catch { /* ignore */ } }, []);
  // another screen can open Tara with this event
  useEffect(() => { const h = () => setShow(true); window.addEventListener("tarazu:tara", h); return () => window.removeEventListener("tarazu:tara", h); }, []);
  // a different shop or person on this phone: start a fresh conversation
  useEffect(() => { setMsgs([]); }, [creds?.shopId, creds?.memberId]);
  const panel = useRef<HTMLElement>(null), path = usePathname(), closing = useRef(false), [askMic, setAskMic] = useState(false);
  const close = useRef(() => {});
  close.current = () => {
    if (closing.current) return;
    stop.current(); stopSpeaking(); if (listening) void voice.cancel();
    const done = () => { closing.current = false; setAskMic(false); setShow(false); };
    if (!panel.current?.animate || matchMedia("(prefers-reduced-motion: reduce)").matches) return done();
    closing.current = true;
    const a = panel.current.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(20px) scale(0.2)", opacity: 0 }], { duration: 220, easing: "cubic-bezier(0.5,0,0.8,0.4)", fill: "forwards" });
    a.onfinish = done; a.oncancel = done;
  };
  useEffect(() => {
    if (!show) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    const old = document.body.style.overflow; document.body.style.overflow = "hidden"; panel.current?.focus({ preventScroll: true });
    // keep the window above the on-screen keyboard
    const v = window.visualViewport, lift = () => { const p = panel.current; if (!p || !v) return; const kb = window.innerHeight - v.height - v.offsetTop; p.style.bottom = kb > 120 ? `${kb + 10}px` : ""; p.style.height = kb > 120 ? `${Math.min(530, v.height - 24)}px` : ""; };
    window.addEventListener("keydown", key); v?.addEventListener("resize", lift);
    return () => { window.removeEventListener("keydown", key); v?.removeEventListener("resize", lift); document.body.style.overflow = old; };
  }, [show]);
  if (!book || !creds) return <TxnHost />;

  const ctx: Ctx = { t, money, qty, nd, lang, book };
  const say = (m: Msg) => setMsgs((x) => [...x, m]);
  // a new sentence makes any earlier preview void (TaraAssistant enforces it; the old Yes/No buttons are taken away here too)
  const voidOld = () => setMsgs((x) => x.map((m) => (m.confirm && !m.confirm.done ? { ...m, confirm: { ...m.confirm, canConfirm: false, done: "no" as const } } : m)));
  const syncNote = () => { const mm = sync.lastOkAt ? new Date(sync.lastOkAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : null; return " " + t({ en: mm ? `(as of last sync ${mm}, ${sync.pending} waiting)` : `(this phone only, ${sync.pending} waiting)`, hi: mm ? `(आख़िरी सिंक ${mm} तक, ${sync.pending} भेजना बाकी)` : `(सिर्फ़ इस फ़ोन से, ${sync.pending} बाकी)`, bn: mm ? `(শেষ সিঙ্ক ${mm} পর্যন্ত, ${sync.pending} বাকি)` : `(শুধু এই ফোন থেকে, ${sync.pending} বাকি)` }); };

  const show1 = (turn: AssistantTurn) => {
    if (turn.kind === "answer") say({ from: "tara", text: answerText(ctx, turn.intent, turn.data) + (turn.intent === "CANCEL" || turn.intent === "HELP" ? "" : syncNote()) });
    else if (turn.kind === "question") say({ from: "tara", text: questionText(turn.clarification, lang), options: turn.clarification.options, mode: turn.clarification.slot === "payment_mode" });
    else if (turn.kind === "refusal") say({ from: "tara", text: questionText(turn.clarification, lang) });
    else if (turn.kind === "not_done") say({ from: "tara", text: notDoneText(ctx, turn.code) });
    else {
      // a "no date written" note only matters for items whose expiry the shop tracks
      const untracked = new Set(((turn.preview.lines ?? []) as { productId?: string; tracked?: boolean }[]).filter((l) => l.productId && !l.tracked).map((l) => l.productId!));
      const warn = turn.preview.warnings.filter((w) => !(w.endsWith(":SUGGESTION_INCLUDES_UNDATED_STOCK") && untracked.has(w.slice(0, w.indexOf(":")))));
      const notes = [...turn.preview.blocking, ...(turn.transaction?.blocking ?? [])].map((c) => codeText(ctx, c)).concat(warn.map((w) => codeText(ctx, w)));
      say({ from: "tara", text: previewText(ctx, turn) + " " + t({ en: "Is this right?", hi: "सही है?", bn: "ঠিক আছে?" }), confirm: { canConfirm: turn.canConfirm, notes: [...new Set(notes)] } });
    }
  };

  const submit = async (raw: string, echo = true) => {
    const q = raw.trim(); if (!q || busy) return;
    stopSpeaking(); setBusy(true); voidOld();
    if (echo) say({ from: "me", text: q });
    try { show1(await (await assistantFor(creds.shopId + creds.memberId)).say(q)); }
    catch { say({ from: "tara", text: t({ en: "Something went wrong on this phone. Nothing was saved. Please use the buttons on the screen.", hi: "फ़ोन में कुछ गड़बड़ हुई। कुछ सेव नहीं हुआ। स्क्रीन के बटन इस्तेमाल करो।", bn: "ফোনে কিছু গোলমাল হয়েছে। কিছু সেভ হয়নি। স্ক্রিনের বোতাম ব্যবহার করো।" }) }); }
    setBusy(false);
  };

  const decide = async (i: number, yes: boolean) => {
    if (busy) return;
    const tara = await assistantFor(creds.shopId + creds.memberId);
    if (!yes) { tara.reject(); setMsgs((x) => x.map((m, n) => (n === i && m.confirm ? { ...m, confirm: { ...m.confirm, done: "no" } } : m))); say({ from: "tara", text: t({ en: "Okay, not saved. Tell me again what is right.", hi: "ठीक है, सेव नहीं किया। फिर बताओ क्या सही है।", bn: "ঠিক আছে, সেভ হয়নি। আবার বলো কোনটা ঠিক।" }) }); return; }
    setBusy(true);
    const r = await tara.confirm();
    setMsgs((x) => x.map((m, n) => (n === i && m.confirm ? { ...m, confirm: { ...m.confirm, done: r.kind === "saved" ? "saved" : "failed" } } : m)));
    say({ from: "tara", text: r.kind === "saved"
      ? (r.repeated ? t({ en: "This was already saved. Nothing was added twice.", hi: "यह पहले ही सेव हो चुका था। दो बार कुछ नहीं जुड़ा।", bn: "এটা আগেই সেভ হয়েছিল। দুবার কিছু যোগ হয়নি।" }) : t({ en: "Saved on this phone. It will go to the other phone when they connect.", hi: "फ़ोन में सेव हो गया। जुड़ने पर दूसरे फ़ोन तक पहुँचेगा।", bn: "ফোনে সেভ হয়েছে। সংযোগ হলে অন্য ফোনে যাবে।" }))
      : notDoneText(ctx, r.code) });
    setBusy(false);
  };

  // Browser speech is OFF unless a developer turns it on (it may use the browser maker's cloud). Even then the words only fill the box:
  // the person reads them and presses send. A spoken sentence is never submitted by itself.
  const startMic = () => {
    if (mic) { stop.current(); return; }
    setMic(true);
    stop.current = listen(lang, (tx) => setText(tx), () => setMic(false));
  };

  // The words heard on this phone, after the person read (and maybe corrected) them and pressed Yes: the same TaraAssistant as typed text.
  // A preview from them still needs its own Yes; a recording never saves anything.
  const sendHeard = async () => {
    if (busy || !voice.review) return;
    const words = voice.text.normalize("NFC").replace(/\s+/g, " ").trim(), first = voice.review.heard;
    stopSpeaking(); setBusy(true); voidOld();
    await voice.use(async (submit) => {
      const turn = await (await assistantFor(creds.shopId + creds.memberId)).heard(submit);
      say({ from: "me", text: words !== first ? `${words}  (${t({ en: "corrected", hi: "ठीक किया", bn: "ঠিক করা" })})` : words });
      show1(turn);
    });
    setBusy(false);
  };
  // pressing the microphone makes any preview on screen void: a new sentence is coming
  const beforeVoice = () => { stopSpeaking(); voidOld(); void assistantFor(creds.shopId + creds.memberId).then((x) => x.reject()).catch(() => undefined); };

  const last = msgs.length - 1;
  const enableMic = () => { try { localStorage.setItem("tarazu-mic-ok", "1"); } catch { /* ignore */ } setMicOk(true); setAskMic(false); };
  const MODES = [{ say: "cash", l: { en: "Cash", hi: "नकद", bn: "নগদ" } }, { say: "UPI", l: { en: "UPI", hi: "UPI", bn: "UPI" } }, { say: "udhaar", l: { en: "Udhaar", hi: "उधार", bn: "বাকি" } }];
  return (
    <>
      <TxnHost />
      <TaraButton open={show} busy={busy || mic || listening} hello={path === "/counter"} onTap={() => (show ? close.current() : setShow(true))} />
      {show && <>
        <button type="button" className="tz-scrim" tabIndex={-1} aria-hidden="true" onClick={() => close.current()} />
        <section ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-label={t({ en: "Tara, the assistant", hi: "Tara, सहायक", bn: "Tara, সহায়ক" })} className="tz-chat">
          <span className="tz-edge" aria-hidden="true"><i /></span>
          <header className="relative flex flex-none items-center gap-3 pb-1 pl-6 pr-3 pt-3.5"><h2 className="!text-[17px] !font-semibold">Tara</h2><Ribbon width={92} height={28} />
            <button type="button" onClick={() => close.current()} className="ml-auto grid h-12 w-12 place-items-center rounded-full" aria-label={t({ en: "Close", hi: "बंद करो", bn: "বন্ধ করো" })}><X size={22} /></button></header>
          <div className="tz-log" aria-live="polite">
            <p className="text-[19px] font-semibold leading-snug">{t({ en: "Namaste! What happened in the shop?", hi: "नमस्ते! दुकान में क्या हुआ?", bn: "নমস্কার! দোকানে কী হলো?" })}</p>
            {msgs.length === 0 && <div className="grid">{EXAMPLES.map((e, i) => { const I = [Package, Coins, UserRound, Coins][i]; return <button key={e.en} type="button" onClick={() => submit(lang === "hi" ? e.hi : e.en)} className="tz-msg flex min-h-[52px] items-center gap-4 text-left text-[17px]" style={{ animationDelay: `${0.12 + i * 0.05}s`, animationFillMode: "backwards" }}><I size={22} strokeWidth={1.8} className="shrink-0 text-[#ffc83d]" />{lang === "hi" ? e.hi : e.en}</button>; })}</div>}
            <div className="tz-quiet">
              <p>{t({ en: "I never save anything myself. I show you first; you check and press Yes.", hi: "मैं खुद कुछ सेव नहीं करती। पहले दिखाती हूँ; आप जाँचकर हाँ दबाते हो।", bn: "আমি নিজে কিছু সেভ করি না। আগে দেখাই; তুমি দেখে “হ্যাঁ” চাপলে তবেই হয়।" })}</p>
              <p>{t({ en: "Understood on this phone. No internet is used.", hi: "यह फ़ोन पर ही समझा जाता है। इंटरनेट नहीं लगता।", bn: "এই ফোনেই বোঝা হয়। ইন্টারনেট লাগে না।" })}</p>
              {lang === "bn" && <p>{t({ en: "", hi: "", bn: "বাংলায় এখন শুধু জিজ্ঞেস করা যায়। বিক্রি বা টাকা লিখতে নিচের বোতামগুলো ব্যবহার করো।" })}</p>}
            </div>
            {msgs.map((m, i) => (
              <div key={i} className={`tz-msg ${m.from === "me" ? "tz-me" : ""}`}>
                <p className={m.from === "me" ? "text-[17px] leading-snug" : "text-[19px] font-semibold leading-snug"}>{m.from === "me" ? m.text : m.text.split(" ").map((w, n) => <span key={n} className="tz-word" style={{ animationDelay: `${Math.min(n * 0.045, 1.6)}s` }}>{w}{" "}</span>)}</p>
                {m.from === "tara" && <Speak text={m.text} className="tz-listen mt-2 !min-h-11 !px-4" />}
                {m.confirm && m.confirm.notes.length > 0 && <ul className="tz-quiet mt-2 grid gap-1">{m.confirm.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
                {m.confirm && !m.confirm.done && (m.confirm.canConfirm
                  ? <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={busy} onClick={() => decide(i, false)} className="btn btn-no min-h-12"><X size={22} />{t({ en: "No", hi: "नहीं", bn: "না" })}</button><button type="button" disabled={busy} onClick={() => decide(i, true)} className="btn btn-yes min-h-12"><Check size={22} />{t({ en: "Yes, save", hi: "हाँ, सेव करो", bn: "হ্যাঁ, সেভ" })}</button></div>
                  : <p className="tz-quiet mt-2">{t({ en: "This cannot be saved as it is. Tell me what to change.", hi: "यह ऐसे सेव नहीं हो सकता। बताओ क्या बदलना है।", bn: "এটা এভাবে সেভ করা যাবে না। বলো কী বদলাতে হবে।" })}</p>)}
                {m.confirm?.done === "saved" && <p className="tz-quiet mt-2">{t({ en: "Saved.", hi: "सेव हुआ।", bn: "সেভ হয়েছে।" })}</p>}
                {i === last && m.mode && <div className="mt-3 grid grid-cols-3 gap-2">{MODES.map((o) => <button key={o.say} type="button" onClick={() => submit(o.say)} className="tz-pick !text-center">{t(o.l)}</button>)}</div>}
                {i === last && m.options && m.options.length > 0 && <div className="mt-3 grid gap-2">{m.options.map((o) => <button key={o.id} type="button" onClick={() => submit(o.label)} className="tz-pick">{o.label}</button>)}</div>}
              </div>))}
            {busy && <div role="status" aria-label={t({ en: "Thinking…", hi: "सोच रही हूँ…", bn: "ভাবছি…" })}><Ribbon width={130} height={40} /></div>}
            {askMic && <div className="tz-msg grid gap-3 rounded-3xl bg-white/10 p-4 text-[15px]"><p>{t({ en: "Voice typing in this browser may send your voice to the browser maker's speech service (it needs internet). The words only fill the box; you check them before sending.", hi: "इस ब्राउज़र में बोलकर लिखना आपकी आवाज़ ब्राउज़र कंपनी की स्पीच सेवा को भेज सकता है (इंटरनेट चाहिए)। शब्द सिर्फ़ बॉक्स में आते हैं; भेजने से पहले आप जाँचते हो।", bn: "এই ব্রাউজারে বলে লিখলে তোমার কণ্ঠ ব্রাউজার প্রস্তুতকারকের স্পিচ সার্ভিসে যেতে পারে (ইন্টারনেট লাগে)। কথাগুলো শুধু বাক্সে আসে; পাঠানোর আগে তুমি দেখে নাও।" })}</p>
              <button type="button" className="tz-pick !text-center" onClick={enableMic}>{t({ en: "I understand, enable voice", hi: "समझ गया, आवाज़ चालू करो", bn: "বুঝেছি, কথা চালু করো" })}</button></div>}
            {voice.phase === "review" && <VoiceReview v={voice} onUse={() => void sendHeard()} />}
            {!canListen() && !voice.available && msgs.length === 0 && <p className="tz-quiet">{t({ en: "Voice needs an offline voice pack, and none is installed on this phone yet (More, Phones, Voice). Please type.", hi: "आवाज़ के लिए ऑफ़लाइन वॉइस पैक चाहिए, जो अभी इस फ़ोन में नहीं है (और, फ़ोन, आवाज़)। कृपया लिखो।", bn: "কথার জন্য অফলাইন ভয়েস প্যাক লাগে, যা এখনো এই ফোনে নেই (আরও, ফোন, কণ্ঠ)। দয়া করে লেখো।" })}</p>}
            <div ref={end} />
          </div>
          {(mic || voice.phase === "recording") && <div className="relative mx-5 mb-1 flex-none"><Ribbon width="100%" height={46} /></div>}
          {voice.available && <VoiceStatus v={voice} />}
          <form className="tz-ask" onSubmit={(e) => { e.preventDefault(); const v = text; setText(""); void submit(v); }}>
            <input value={text} disabled={listening} onChange={(e) => setText(e.target.value)} placeholder={t({ en: "Ask or tell Tara", hi: "Tara से पूछो या बताओ", bn: "Tara-কে বলো বা লেখো" })} aria-label="Tara" />
            {text.trim() || (!canListen() && !voice.available) ? <button type="submit" disabled={busy || !text.trim()} className="tz-round !bg-[#ffc83d]" aria-label="send"><ArrowUp size={24} /></button>
              : voice.available
                ? <button type="button" disabled={busy || voice.phase === "working" || voice.phase === "review"} onClick={() => void voice.press(beforeVoice)} className="tz-round" aria-pressed={voice.phase === "recording"} aria-label={voice.phase === "recording" ? t({ en: "Stop", hi: "रोको", bn: "থামো" }) : t({ en: "Speak", hi: "बोलो", bn: "বলো" })}>{voice.phase === "recording" ? <Square size={18} fill="currentColor" /> : <Mic size={24} />}</button>
                : <button type="button" onClick={() => { if (!micOk) setAskMic(true); else startMic(); }} className="tz-round" aria-pressed={mic} aria-label={mic ? t({ en: "Stop", hi: "रोको", bn: "থামো" }) : t({ en: "Speak", hi: "बोलो", bn: "বলো" })}>{mic ? <Square size={18} fill="currentColor" /> : <Mic size={24} />}</button>}
          </form>
        </section>
      </>}
    </>
  );
}

export type { Lang };
