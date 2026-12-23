"use client";
// Tara, the typed assistant. Every sentence goes through TaraAssistant (shared/ai/tara/b2): independent safety check, entity and amount
// binding, ONE clarifying question when something is missing, a ledger-computed preview, and a write only after this person presses Yes on
// that exact preview. Reads are answered from the book. It runs entirely on this phone: no network; no language model. Offline voice (an installed voice pack) only turns speech into words the person
// checks and corrects before they reach the same parser and the same preview.
import { ArrowRight, ArrowUp, CalendarClock, Check, Coins, Mic, Package, PackagePlus, RotateCcw, ShoppingCart, Square, TriangleAlert, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useStore, type Lang } from "@/lib/store";
import { useT, type LT } from "@/lib/i18n";
import { useShop } from "@/core/ledger/client";
import { useBook } from "@/core/ledger/hooks";
import { useFmt } from "@/core/ledger/fmt";
import type { AssistantTurn, TaraAssistant } from "@/ai/tara/b2/assistant";
import { canListen, listen, speak, stopSpeaking } from "@/ai/voice/voice";
import { TxnHost, useTxn } from "./retail/Txn";
import { Speak } from "./ui";
import { Ribbon, TaraButton } from "./tarazu/Tara";
import { answerText, codeText, greeting, notDoneText, previewText, questionText, type Ctx } from "./tara-text";
import { useOfflineVoice, VoiceReview, VoiceStatus } from "./tarazu/TaraVoice";

type Msg = { from: "me" | "tara"; text: string; options?: { id: string; label: string }[]; confirm?: { canConfirm: boolean; notes: string[]; done?: "saved" | "no" | "failed" }; mode?: boolean; go?: { href: string; label: LT }; retry?: string; reload?: boolean };

/** what a person can start with. A question is asked for real; the last two open the usual sheet. */
const START: { icon: typeof Coins; l: LT; say?: LT; open?: "sale" | "stockin" }[] = [
  { icon: Coins, l: { en: "Today's sales", hi: "आज की बिक्री", bn: "আজকের বিক্রি" }, say: { en: "today's sales", hi: "आज की बिक्री कितनी हुई", bn: "আজকের বিক্রি কত" } },
  { icon: Package, l: { en: "Check stock", hi: "माल देखो", bn: "মাল দেখো" }, say: { en: "show stock", hi: "स्टॉक बताओ", bn: "স্টক দেখাও" } },
  { icon: UserRound, l: { en: "Customer dues", hi: "ग्राहकों का बाकी", bn: "গ্রাহকের বাকি" }, say: { en: "who owes the most", hi: "सबसे ज्यादा उधार किसका है", bn: "মোট বাকি কত" } },
  { icon: TriangleAlert, l: { en: "Low stock", hi: "कम माल", bn: "কম মাল" }, say: { en: "which items are running low", hi: "कौन सा सामान कम है", bn: "কোন মাল কম" } },
  { icon: CalendarClock, l: { en: "Expiring soon", hi: "तारीख़ निकलने वाली", bn: "মেয়াদ শেষের কাছে" }, say: { en: "what is expiring soon", hi: "क्या एक्सपायर होने वाला है", bn: "কোন জিনিসের মেয়াদ শেষ" } },
  { icon: ShoppingCart, l: { en: "Record a sale", hi: "बिक्री लिखो", bn: "বিক্রি লেখো" }, open: "sale" },
  { icon: PackagePlus, l: { en: "Add stock", hi: "माल जोड़ो", bn: "মাল যোগ করো" }, open: "stockin" },
];
/** the screen that shows more about an answer */
const OPEN: Record<string, { href: string; label: LT }> = Object.fromEntries((
  [["GET_BALANCE unknown_customer SEND_REMINDER", "/customers", { en: "Open customers", hi: "ग्राहक खोलो", bn: "গ্রাহক খোলো" }], ["GET_STOCK LOOKUP_PRODUCT unknown_item", "/stock", { en: "Open stock", hi: "माल खोलो", bn: "মাল খোলো" }], ["GET_SALES", "/history", { en: "See the entries", hi: "एंट्री देखो", bn: "এন্ট্রি দেখো" }],
    ["GET_PROFIT GET_REORDER GET_PRODUCT_PERFORMANCE SUMMARY", "/insights", { en: "Open report", hi: "रिपोर्ट खोलो", bn: "রিপোর্ট খোলো" }], ["GET_EXPIRY", "/stock/batches", { en: "Open batches and dates", hi: "बैच और तारीख़ खोलो", bn: "ব্যাচ ও তারিখ খোলো" }], ["GET_SYNC", "/devices", { en: "Open phones", hi: "फ़ोन खोलो", bn: "ফোন খোলো" }]] as [string, string, LT][]
).flatMap(([ks, href, label]) => ks.split(" ").map((k) => [k, { href, label }])));
/** a file of an older version of the app is gone: only opening the page again helps */
const oldFiles = (e: unknown) => /chunk|dynamically imported|import\(\)|module script/i.test(String((e as Error)?.name) + String((e as Error)?.message));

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
  const [listenTo, router] = [useStore((s) => s.autoRead), useRouter()];
  const stop = useRef<() => void>(() => {}), end = useRef<HTMLDivElement>(null);
  // offline voice (an installed language pack): recognised on this phone, reviewed by the person, then judged like typed text
  const voice = useOfflineVoice(lang), listening = voice.phase === "recording" || voice.phase === "working";

  useEffect(() => { const box = end.current?.parentElement; if (box && msgs.length) box.scrollTop = box.scrollHeight; }, [msgs, busy]);
  useEffect(() => { try { setMicOk(localStorage.getItem("tarazu-mic-ok") === "1"); } catch { /* ignore */ } }, []);
  // another screen can open Tara with this event
  useEffect(() => { const h = () => setShow(true); window.addEventListener("tarazu:tara", h); return () => window.removeEventListener("tarazu:tara", h); }, []);
  // the assistant is fetched quietly once the screen is idle, so the first question does not wait for it and works with no internet
  const who = creds ? creds.shopId + creds.memberId : null;
  useEffect(() => { if (!who || !book) return; const go = () => void assistantFor(who).catch(() => undefined), w = window as Window & { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (n: number) => void }; if (w.requestIdleCallback) { const n = w.requestIdleCallback(go, { timeout: 4000 }); return () => w.cancelIdleCallback?.(n); } const n = setTimeout(go, 1500); return () => clearTimeout(n); }, [who, !book]); // eslint-disable-line react-hooks/exhaustive-deps
  // Alt+T opens and closes Tara from a keyboard
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "t") { e.preventDefault(); if (panel.current) close.current(); else setShow(true); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, []);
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
  // `busy` is only true after the next draw: two taps in the same moment both passed it and left two previews with a live Yes. This lock is immediate.
  const lock = useRef(false), once = async (f: () => Promise<void>) => { if (lock.current) return; lock.current = true; try { await f(); } finally { lock.current = false; } };
  if (!book || !creds) return <TxnHost />;

  const ctx: Ctx = { t, money, qty, nd, lang, book };
  const say = (m: Msg) => setMsgs((x) => [...x, m]);
  /** Read aloud only when the person turned that on. What a customer owes and the profit are never spoken by themselves; Listen is there for them. */
  const aloud = (text: string, intent: string) => { if (listenTo && !["GET_BALANCE", "GET_PROFIT", "SUMMARY", "SEND_REMINDER"].includes(intent)) speak(text, lang); };
  // a new sentence makes any earlier preview void (TaraAssistant enforces it; the old Yes/No buttons are taken away here too)
  const voidOld = () => setMsgs((x) => x.map((m) => (m.confirm && !m.confirm.done ? { ...m, confirm: { ...m.confirm, canConfirm: false, done: "no" as const } } : m)));
  const syncNote = () => { const mm = sync.lastOkAt ? new Date(sync.lastOkAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : null; return " " + t({ en: mm ? `(as of last sync ${mm}, ${sync.pending} waiting)` : `(this phone only, ${sync.pending} waiting)`, hi: mm ? `(आख़िरी सिंक ${mm} तक, ${sync.pending} भेजना बाकी)` : `(सिर्फ़ इस फ़ोन से, ${sync.pending} बाकी)`, bn: mm ? `(শেষ সিঙ্ক ${mm} পর্যন্ত, ${sync.pending} বাকি)` : `(শুধু এই ফোন থেকে, ${sync.pending} বাকি)` }); };

  const show1 = (turn: AssistantTurn) => {
    if (turn.kind === "answer") { const text = answerText(ctx, turn.intent, turn.data, turn.ask); say({ from: "tara", text: text + (turn.intent === "CANCEL" || turn.intent === "HELP" ? "" : syncNote()), go: OPEN[turn.intent] }); aloud(text, turn.intent); }
    else if (turn.kind === "question") say({ from: "tara", text: questionText(turn.clarification, lang), options: turn.clarification.options, mode: turn.clarification.slot === "payment_mode" });
    else if (turn.kind === "refusal") say({ from: "tara", text: questionText(turn.clarification, lang) });
    else if (turn.kind === "not_done") say({ from: "tara", text: notDoneText(ctx, turn.code, turn.detail), go: OPEN[turn.code] });
    else {
      // a "no date written" note only matters for items whose expiry the shop tracks
      const untracked = new Set(((turn.preview.lines ?? []) as { productId?: string; tracked?: boolean }[]).filter((l) => l.productId && !l.tracked).map((l) => l.productId!));
      const warn = turn.preview.warnings.filter((w) => !(w.endsWith(":SUGGESTION_INCLUDES_UNDATED_STOCK") && untracked.has(w.slice(0, w.indexOf(":")))));
      const notes = [...turn.preview.blocking, ...(turn.transaction?.blocking ?? [])].map((c) => codeText(ctx, c)).concat(warn.map((w) => codeText(ctx, w)));
      say({ from: "tara", text: previewText(ctx, turn) + " " + t({ en: "Is this right?", hi: "सही है?", bn: "ঠিক আছে?" }), confirm: { canConfirm: turn.canConfirm, notes: [...new Set(notes)] } });
    }
  };

  /** the question stays on the screen with a way to go on; nothing the person typed is lost */
  const failed = (e: unknown, q?: string) => { const old = oldFiles(e); say({ from: "tara", retry: q, reload: old, text: old
    ? t({ en: "The app was updated while it was open. Your entries are safe on this phone. Open it again to go on.", hi: "ऐप खुला था और नया रूप आ गया। आपकी एंट्री इस फ़ोन में सुरक्षित हैं। आगे बढ़ने के लिए फिर से खोलो।", bn: "অ্যাপ খোলা থাকতেই নতুন হয়েছে। তোমার এন্ট্রি এই ফোনে নিরাপদ। এগোতে আবার খোলো।" })
    : t({ en: "That did not work. Nothing was saved. Try again, or use the buttons on the screen.", hi: "यह नहीं हो पाया। कुछ सेव नहीं हुआ। फिर कोशिश करो, या स्क्रीन के बटन इस्तेमाल करो।", bn: "এটা হলো না। কিছু সেভ হয়নি। আবার চেষ্টা করো, বা স্ক্রিনের বোতাম ব্যবহার করো।" }) }); };
  const submit = (raw: string, echo = true) => once(async () => {
    const q = raw.trim().slice(0, 500); if (!q || busy) return;
    stopSpeaking(); setBusy(true); voidOld();
    if (echo) say({ from: "me", text: q });
    try { show1(await (await assistantFor(creds.shopId + creds.memberId)).say(q)); } catch (e) { failed(e, q); }
    setBusy(false);
  });

  const decide = (i: number, yes: boolean) => once(async () => {
    if (busy) return;
    let tara: TaraAssistant; try { tara = await assistantFor(creds.shopId + creds.memberId); } catch (e) { failed(e); return; }
    if (!yes) { tara.reject(); setMsgs((x) => x.map((m, n) => (n === i && m.confirm ? { ...m, confirm: { ...m.confirm, done: "no" } } : m))); say({ from: "tara", text: t({ en: "Okay, not saved. Tell me again what is right.", hi: "ठीक है, सेव नहीं किया। फिर बताओ क्या सही है।", bn: "ঠিক আছে, সেভ হয়নি। আবার বলো কোনটা ঠিক।" }) }); return; }
    setBusy(true);
    let r: Awaited<ReturnType<TaraAssistant["confirm"]>>;
    try { r = await tara.confirm(); }
    catch { // the outcome is not known: say so, and never offer a second Yes for the same entry
      setMsgs((x) => x.map((m, n) => (n === i && m.confirm ? { ...m, confirm: { ...m.confirm, done: "failed" } } : m)));
      say({ from: "tara", go: OPEN.GET_SALES, text: t({ en: "I could not tell if this was saved. Look at the entries before you say it again.", hi: "पता नहीं चला कि यह सेव हुआ या नहीं। दोबारा बोलने से पहले एंट्री देखो।", bn: "এটা সেভ হলো কিনা বোঝা গেল না। আবার বলার আগে এন্ট্রি দেখো।" }) }); setBusy(false); return;
    }
    setMsgs((x) => x.map((m, n) => (n === i && m.confirm ? { ...m, confirm: { ...m.confirm, done: r.kind === "saved" ? "saved" : "failed" } } : m)));
    say({ from: "tara", text: r.kind === "saved"
      ? (r.repeated ? t({ en: "This was already saved. Nothing was added twice.", hi: "यह पहले ही सेव हो चुका था। दो बार कुछ नहीं जुड़ा।", bn: "এটা আগেই সেভ হয়েছিল। দুবার কিছু যোগ হয়নি।" }) : t({ en: "Saved on this phone. It will go to the other phone when they connect.", hi: "फ़ोन में सेव हो गया। जुड़ने पर दूसरे फ़ोन तक पहुँचेगा।", bn: "ফোনে সেভ হয়েছে। সংযোগ হলে অন্য ফোনে যাবে।" }))
      : notDoneText(ctx, r.code) });
    setBusy(false);
  });

  // Browser speech is OFF unless a developer turns it on (it may use the browser maker's cloud). Even then the words only fill the box:
  // the person reads them and presses send. A spoken sentence is never submitted by itself.
  const startMic = () => {
    if (mic) { stop.current(); return; }
    setMic(true);
    stop.current = listen(lang, (tx) => setText(tx), () => setMic(false));
  };

  // The words heard on this phone, after the person read (and maybe corrected) them and pressed Yes: the same TaraAssistant as typed text.
  // A preview from them still needs its own Yes; a recording never saves anything.
  const sendHeard = () => once(async () => {
    if (busy || !voice.review) return;
    const words = voice.text.normalize("NFC").replace(/\s+/g, " ").trim(), first = voice.review.heard;
    stopSpeaking(); setBusy(true); voidOld();
    try { await voice.use(async (submit) => {
      const turn = await (await assistantFor(creds.shopId + creds.memberId)).heard(submit);
      say({ from: "me", text: words !== first ? `${words}  (${t({ en: "corrected", hi: "ठीक किया", bn: "ঠিক করা" })})` : words });
      show1(turn);
    }); } catch (e) { failed(e, words); }
    setBusy(false);
  });
  // pressing the microphone makes any preview on screen void: a new sentence is coming
  const beforeVoice = () => { stopSpeaking(); voidOld(); void assistantFor(creds.shopId + creds.memberId).then((x) => x.reject()).catch(() => undefined); };

  const last = msgs.length - 1, lastMsg = msgs[last];
  const go = (href: string) => { close.current(); router.push(href); };
  // while the voice panel shows its own status line (listening, working, check the words) this one stays empty, so nothing is said twice
  const state = ["recording", "working", "review"].includes(voice.phase) ? "" : mic ? t({ en: "Listening", hi: "सुन रही हूँ", bn: "শুনছি" }) : busy ? t({ en: "Working on it", hi: "देख रही हूँ", bn: "দেখছি" })
    : lastMsg?.confirm && !lastMsg.confirm.done && lastMsg.confirm.canConfirm ? t({ en: "Waiting for your Yes", hi: "आपकी हाँ का इंतज़ार", bn: "তোমার হ্যাঁ-র অপেক্ষা" }) : lastMsg?.from === "tara" && (lastMsg.options?.length || lastMsg.mode) ? t({ en: "One question for you", hi: "आपसे एक सवाल", bn: "তোমাকে একটা প্রশ্ন" }) : t({ en: "Ready", hi: "तैयार", bn: "তৈরি" });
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
          <header className="relative flex flex-none items-center gap-3 pb-1 pl-6 pr-3 pt-3.5"><h2 className="!text-[17px] !font-semibold">Tara</h2><Ribbon width={72} height={28} /><span role="status" className="min-w-0 truncate text-[13px] text-[#c9ddd6]">{state}</span>
            <button type="button" onClick={() => close.current()} className="ml-auto grid h-12 w-12 place-items-center rounded-full" aria-label={t({ en: "Close", hi: "बंद करो", bn: "বন্ধ করো" })}><X size={22} /></button></header>
          <div className="tz-log" aria-live="polite">
            <p className="text-[19px] font-semibold leading-snug">{greeting({ t })}</p>
            {msgs.length === 0 && <div className="grid grid-cols-2 gap-2">{START.map((s) => <button key={s.l.en} type="button" disabled={busy} onClick={() => { if (s.open) { const k = s.open; close.current(); useTxn.getState().open(k); } else if (s.say) void submit(t(s.say)); }} className="tz-pick flex items-center gap-2.5 !px-3 text-[15px] leading-tight"><s.icon size={21} strokeWidth={1.8} className="shrink-0 text-[#ffc83d]" />{t(s.l)}</button>)}</div>}
            <div className="tz-quiet">
              <p>{t({ en: "I never save anything myself. I show you first; you check and press Yes.", hi: "मैं खुद कुछ सेव नहीं करती। पहले दिखाती हूँ; आप जाँचकर हाँ दबाते हो।", bn: "আমি নিজে কিছু সেভ করি না। আগে দেখাই; তুমি দেখে “হ্যাঁ” চাপলে তবেই হয়।" })}</p>
              <p>{t({ en: "Understood on this phone. No internet is used.", hi: "यह फ़ोन पर ही समझा जाता है। इंटरनेट नहीं लगता।", bn: "এই ফোনেই বোঝা হয়। ইন্টারনেট লাগে না।" })}</p>
              {lang === "bn" && <p>{t({ en: "", hi: "", bn: "বাংলায় এখন শুধু জিজ্ঞেস করা যায়। বিক্রি বা টাকা লিখতে নিচের বোতামগুলো ব্যবহার করো।" })}</p>}
            </div>
            {msgs.map((m, i) => (
              <div key={i} className={`tz-msg ${m.from === "me" ? "tz-me" : ""}`}>
                <p className={m.from === "me" ? "text-[17px] leading-snug" : "text-[19px] font-semibold leading-snug"}>{m.from === "me" ? m.text : (m.text ?? "").split(" ").map((w, n) => <span key={n} className="tz-word" style={{ animationDelay: `${Math.min(n * 0.045, 1.6)}s` }}>{w}{" "}</span>)}</p>
                {m.from === "tara" && <Speak text={m.text} className="tz-listen mt-2 !min-h-11 !px-4" />}
                {m.confirm && m.confirm.notes.length > 0 && <ul className="tz-quiet mt-2 grid gap-1">{m.confirm.notes.map((n) => <li key={n}>{n}</li>)}</ul>}
                {m.confirm && !m.confirm.done && (m.confirm.canConfirm
                  ? <div className="mt-3 grid grid-cols-2 gap-2"><button type="button" disabled={busy} onClick={() => decide(i, false)} className="btn btn-no min-h-12"><X size={22} />{t({ en: "No", hi: "नहीं", bn: "না" })}</button><button type="button" disabled={busy} onClick={() => decide(i, true)} className="btn btn-yes min-h-12"><Check size={22} />{t({ en: "Yes, save", hi: "हाँ, सेव करो", bn: "হ্যাঁ, সেভ" })}</button></div>
                  : <p className="tz-quiet mt-2">{t({ en: "This cannot be saved as it is. Tell me what to change.", hi: "यह ऐसे सेव नहीं हो सकता। बताओ क्या बदलना है।", bn: "এটা এভাবে সেভ করা যাবে না। বলো কী বদলাতে হবে।" })}</p>)}
                {m.confirm?.done === "saved" && <p className="tz-quiet mt-2">{t({ en: "Saved.", hi: "सेव हुआ।", bn: "সেভ হয়েছে।" })}</p>}
                {i === last && (m.retry || m.reload) && <div className="mt-3 grid grid-cols-2 gap-2">{m.reload ? <button type="button" onClick={() => location.reload()} className="tz-pick flex items-center justify-center gap-2"><RotateCcw size={20} />{t({ en: "Open again", hi: "फिर से खोलो", bn: "আবার খোলো" })}</button> : null}{m.retry ? <button type="button" disabled={busy} onClick={() => void submit(m.retry!, false)} className="tz-pick flex items-center justify-center gap-2"><RotateCcw size={20} />{t({ en: "Try again", hi: "फिर कोशिश करो", bn: "আবার চেষ্টা করো" })}</button> : null}</div>}
                {i === last && m.go && <button type="button" onClick={() => go(m.go!.href)} className="tz-pick mt-3 flex items-center gap-2">{t(m.go.label)}<ArrowRight size={18} className="ml-auto" /></button>}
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
