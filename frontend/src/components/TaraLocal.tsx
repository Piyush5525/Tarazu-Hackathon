"use client";
import { ArrowUp, Coins, Mic, Package, Square, UserRound, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { useStore, type Lang } from "@/lib/store";
import { useT } from "@/lib/i18n";
import { getCore, useShop } from "@/core/ledger/client";
import { useBook } from "@/core/ledger/hooks";
import { answer } from "@/ai/tara/answer";
import { parseRules, settled } from "@/ai/tara/rules";
import { resolve, type Ask, type Pins, type Resolved } from "@/ai/tara/resolve";
import type { Parsed } from "@/ai/tara/schema";
import { canListen, listen, speak, stopSpeaking } from "@/ai/voice/voice";
import { detectLang } from "@/ai/voice/ear";
import { TxnHost, useTxn } from "./retail/Txn";
import { Speak } from "./ui";
import { Ribbon, TaraButton } from "./tarazu/Tara";

type Src = "rules" | "model" | "unavailable" | "model-rejected" | "rules-fallback";
type Msg = { from: "me" | "tara"; text: string; ask?: Ask; parsed?: Parsed; src?: Src; ms?: number; model?: string };

const EXAMPLES = [
  { en: "Ramesh ko do packet Maggi udhaar de do", hi: "रमेश को दो पैकेट मैगी उधार दे दो" },
  { en: "₹500 मिले", hi: "₹500 मिले" },
  { en: "Ramesh ka kitna baaki hai", hi: "रमेश का कितना बाकी है" },
  { en: "aaj ki bikri kitni hui", hi: "आज की बिक्री कितनी हुई" },
];

export default function TaraLocal() {
  const t = useT(), lang = useStore((s) => s.lang), setLang = useStore((s) => s.setLang);
  const book = useBook(), sync = useShop((s) => s.sync), open = useTxn((s) => s.open), closeTxn = useTxn((s) => s.close);
  const [show, setShow] = useState(false), [msgs, setMsgs] = useState<Msg[]>([]), [text, setText] = useState(""), [busy, setBusy] = useState(false);
  const [useModel, setUseModel] = useState(false), [model, setModel] = useState<{ available: boolean; model?: string; reason?: string } | null>(null);
  const [mic, setMic] = useState(false), [micOk, setMicOk] = useState(false);
  const stop = useRef<() => void>(() => {}), end = useRef<HTMLDivElement>(null);
  const pending = useRef<Parsed | null>(null);

  useEffect(() => { if (show) fetch("/api/tara", { cache: "no-store" }).then((r) => r.json()).then(setModel).catch(() => setModel({ available: false, reason: "shop computer not reachable" })); }, [show]);
  useEffect(() => { const box = end.current?.parentElement; if (box && msgs.length) box.scrollTop = box.scrollHeight; }, [msgs, busy]);
  useEffect(() => { try { setMicOk(localStorage.getItem("tarazu-mic-ok") === "1"); } catch { /* ignore */ } }, []);
  // another screen can open Tara with this event
  useEffect(() => { const h = () => setShow(true); window.addEventListener("tarazu:tara", h); return () => window.removeEventListener("tarazu:tara", h); }, []);
  const panel = useRef<HTMLElement>(null), path = usePathname(), closing = useRef(false), [askMic, setAskMic] = useState(false);
  const close = useRef(() => {});
  close.current = () => {
    if (closing.current) return;
    stop.current(); stopSpeaking();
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
  if (!book) return <TxnHost />;

  const say = (m: Msg) => setMsgs((x) => [...x, m]);
  const syncNote = () => { const mm = sync.lastOkAt ? new Date(sync.lastOkAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : null; return t({ en: mm ? `(as of last sync ${mm}, ${sync.pending} waiting)` : `(this phone only, ${sync.pending} waiting)`, hi: mm ? `(आख़िरी सिंक ${mm} तक, ${sync.pending} भेजना बाकी)` : `(सिर्फ़ इस फ़ोन से, ${sync.pending} बाकी)` }); };

  const act = (r: Resolved, parsed: Parsed, src?: Src, ms?: number, mdl?: string) => {
    if (r.status === "ready") {
      say({ from: "tara", text: t({ en: "I understood. Please check it on the next screen. Nothing is saved until you say Yes.", hi: "समझ गई। अगली स्क्रीन पर जाँच लो। जब तक आप हाँ न कहें, कुछ सेव नहीं होगा।", bn: "বুঝেছি। পরের স্ক্রিনে দেখে নাও। তুমি “হ্যাঁ” না বলা পর্যন্ত কিছু সেভ হবে না।" }), src, ms, model: mdl });
      setShow(false); open(r.kind, r.draft);
    } else if (r.status === "ask") say({ from: "tara", text: t({ en: r.ask.en, hi: r.ask.hi, bn: r.ask.bn }), ask: r.ask, parsed, src, ms, model: mdl });
    else if (r.status === "query") { const a = answer(book, r, lang, syncNote()); say({ from: "tara", text: a.ok ? a.text : t({ en: "I could not check those figures, so I will not say them. Please open the screen.", hi: "मैं ये आँकड़े जाँच नहीं पाई, इसलिए नहीं बोलूँगी। स्क्रीन खोलकर देखो।", bn: "আমি এই অঙ্কগুলো যাচাই করতে পারিনি, তাই বলছি না। দয়া করে স্ক্রিন খোলো।" }), src, ms, model: mdl }); }
    else say({ from: "tara", text: t({ en: "I did not understand. Try: “Ramesh ko do packet Maggi udhaar de do”.", hi: "समझ नहीं आया। ऐसे बोलो: “रमेश को दो पैकेट मैगी उधार दे दो”।", bn: "বুঝতে পারিনি। এভাবে বলো: “রমেশকে দুই প্যাকেট ম্যাগি বাকি দাও”।" }), src, ms, model: mdl });
  };

  const submit = async (raw: string, pins: Pins = {}) => {
    const q = raw.trim(); if (!q) return;
    stopSpeaking(); setBusy(true);
    if (!pins.customerId && !pins.products) say({ from: "me", text: q });
    const l = detectLang(q, lang); if (l !== lang) setLang(l);
    const local = parseRules(q);
    if (local.parsed.intent === "cancel") { closeTxn(); pending.current = null; say({ from: "tara", text: t({ en: "Okay, cancelled. Nothing was saved.", hi: "ठीक है, रद्द। कुछ सेव नहीं हुआ।", bn: "ঠিক আছে, বাতিল। কিছু সেভ হয়নি।" }) }); setBusy(false); return; }
    let parsed = local.parsed, src: Src = "rules", ms: number | undefined, mdl: string | undefined;
    if (pending.current && !pins.customerId && !pins.products) pending.current = null;
    if (!settled(local) || useModel) {
      try {
        const c = getCore(), creds = useShop.getState().creds;
        const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 60_000), t0 = Date.now();
        const r = await fetch("/api/tara", { method: "POST", signal: ctl.signal, headers: { "content-type": "application/json", authorization: `Bearer ${creds!.token}` },
          body: JSON.stringify({ text: q, mode: useModel ? "model" : "hybrid", names: { products: [...(c?.book.products.values() ?? [])].map((p) => p.name), customers: [...(c?.book.customers.values() ?? [])].map((x) => x.name) } }) });
        clearTimeout(tm);
        const j = await r.json();
        if (j.parsed) { src = j.source === "unavailable" ? "unavailable" : j.source; parsed = j.source === "model" ? j.parsed : local.parsed; }
        ms = j.meta?.latencyMs ?? Date.now() - t0; mdl = j.meta?.model;
        if (j.source === "unavailable") say({ from: "tara", text: t({ en: `The local model is not available (${j.reason}). Using the simple on-phone understanding instead.`, hi: `लोकल मॉडल अभी नहीं मिला (${j.reason})। सादा ऑन-फ़ोन समझ इस्तेमाल कर रही हूँ।`, bn: `লোকাল মডেল পাওয়া যাচ্ছে না (${j.reason})। ফোনের সাধারণ বোঝা ব্যবহার করছি।` }), src: "unavailable" });
        if (j.source === "model-rejected") say({ from: "tara", text: t({ en: "The model's answer did not match what you said, so I ignored it.", hi: "मॉडल का जवाब आपकी बात से मेल नहीं खाया, इसलिए छोड़ दिया।", bn: "মডেলের উত্তর তোমার কথার সঙ্গে মেলেনি, তাই বাদ দিয়েছি।" }), src: "model-rejected" });
      } catch {
        src = "rules-fallback";
        say({ from: "tara", text: t({ en: "The shop computer is not reachable, so the language model is off. Using the simple on-phone understanding.", hi: "दुकान का कंप्यूटर नहीं मिला, इसलिए भाषा-मॉडल बंद है। सादा ऑन-फ़ोन समझ इस्तेमाल कर रही हूँ।", bn: "দোকানের কম্পিউটার পাওয়া যাচ্ছে না, তাই ভাষা-মডেল বন্ধ। ফোনের সাধারণ বোঝা ব্যবহার করছি।" }), src });
      }
    }
    const r = resolve(book, parsed, pins);
    pending.current = r.status === "ask" ? parsed : null;
    act(r, parsed, src, ms, mdl);
    setBusy(false);
  };

  const pick = (m: Msg, id: string, label: string) => {
    if (!m.parsed) return;
    say({ from: "me", text: label });
    const pins: Pins = m.ask?.field === "customer" ? { customerId: id } : { products: { [m.parsed.items.find((i) => !book.products.has(i.productText))?.productText ?? m.parsed.items[0]?.productText ?? ""]: id } };
    const p2 = m.ask?.field === "customer" && !m.parsed.customerText ? { ...m.parsed, customerText: label } : m.parsed;
    const r = resolve(book, p2, pins);
    pending.current = r.status === "ask" ? p2 : null;
    act(r, p2, m.src);
  };
  const answerAsk = (m: Msg, v: string) => { // free-text answer to "who paid?" / "how much?"
    if (!m.parsed || !m.ask) return;
    say({ from: "me", text: v });
    const p2: Parsed = { ...m.parsed };
    if (m.ask.code === "how_much") p2.amountText = v;
    else if (m.ask.field === "customer") p2.customerText = v;
    else if (m.ask.code === "what_item" || m.ask.field === "product") p2.items = [{ productText: v, quantityText: p2.items[0]?.quantityText ?? null, unit: p2.items[0]?.unit ?? null }];
    else if (m.ask.code === "no_qty" || m.ask.code === "no_unit" || m.ask.code === "fraction") p2.items = p2.items.map((it, i) => (i === 0 ? { ...it, quantityText: /\d|[a-z]/i.test(v) ? v.replace(/\s*(kg|kilo|g|gram|l|litre|packet)\s*$/i, "") : v, unit: /kg|kilo|किलो/i.test(v) ? "kg" : /gram|ग्राम|\bg\b/i.test(v) ? "g" : /l|litre|लीटर/i.test(v) ? "l" : it.unit } : it));
    const r = resolve(book, p2);
    pending.current = r.status === "ask" ? p2 : null;
    act(r, p2, m.src);
  };

  const startMic = () => {
    if (mic) { stop.current(); return; }
    setMic(true);
    stop.current = listen(lang, (tx, fin) => { setText(tx); if (fin) { setText(""); void submit(tx); } }, () => setMic(false));
  };

  const last = msgs.length - 1;
  const enableMic = () => { try { localStorage.setItem("tarazu-mic-ok", "1"); } catch { /* ignore */ } setMicOk(true); setAskMic(false); };
  return (
    <>
      <TxnHost />
      <TaraButton open={show} busy={busy || mic} hello={path === "/counter"} onTap={() => (show ? close.current() : setShow(true))} />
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
              <p>{t({ en: "I never save anything myself. You always check and press Yes.", hi: "मैं खुद कुछ सेव नहीं करती। आप जाँचकर हाँ दबाते हो।", bn: "আমি নিজে কিছু সেভ করি না। তুমি দেখে “হ্যাঁ” চাপলে তবেই হয়।" })}</p>
              <p>{model === null ? "…" : model.available ? t({ en: `Local model ready: ${model.model} (runs on the shop computer)`, hi: `लोकल मॉडल तैयार: ${model.model} (दुकान के कंप्यूटर पर चलता है)`, bn: `লোকাল মডেল তৈরি: ${model.model} (দোকানের কম্পিউটারে চলে)` }) : t({ en: `Local model off (${model.reason}). On-phone rules only.`, hi: `लोकल मॉडल बंद (${model.reason})। सिर्फ़ ऑन-फ़ोन नियम।`, bn: `লোকাল মডেল বন্ধ (${model.reason})। শুধু ফোনের নিয়ম।` })}</p>
              <label className="mt-1 flex min-h-12 items-center gap-3"><input type="checkbox" className="h-6 w-6 shrink-0 accent-[#ffc83d]" checked={useModel} onChange={(e) => setUseModel(e.target.checked)} />{t({ en: "Always ask the language model (slower, handles free speech)", hi: "हमेशा भाषा-मॉडल से पूछो (धीमा, खुली बोली समझता है)", bn: "সবসময় ভাষা-মডেলকে জিজ্ঞেস করো (ধীর, খোলা কথাও বোঝে)" })}</label>
            </div>
            {msgs.map((m, i) => (
              <div key={i} className={`tz-msg ${m.from === "me" ? "tz-me" : ""}`}>
                <p className={m.from === "me" ? "text-[17px] leading-snug" : "text-[19px] font-semibold leading-snug"}>{m.from === "me" ? m.text : m.text.split(" ").map((w, n) => <span key={n} className="tz-word" style={{ animationDelay: `${Math.min(n * 0.045, 1.6)}s` }}>{w}{" "}</span>)}</p>
                {m.from === "tara" && <Speak text={m.text} className="tz-listen mt-2 !min-h-11 !px-4" />}
                {m.src && <p className="tz-quiet mt-1">{m.src === "model" ? `${t({ en: "understood by local model", hi: "लोकल मॉडल ने समझा", bn: "লোকাল মডেল বুঝেছে" })} ${m.model ?? ""} · ${m.ms} ms` : m.src === "rules" ? t({ en: "understood by on-phone rules", hi: "ऑन-फ़ोन नियमों ने समझा", bn: "ফোনের নিয়মে বোঝা" }) : t({ en: "language model unavailable: on-phone rules", hi: "भाषा-मॉडल नहीं मिला: ऑन-फ़ोन नियम", bn: "ভাষা-মডেল নেই: ফোনের নিয়ম" })}</p>}
                {i === last && m.ask?.options && m.ask.options.length > 0 && <div className="mt-3 grid gap-2">{m.ask.options.map((o) => <button key={o.id} type="button" onClick={() => pick(m, o.id, o.label)} className="tz-pick">{o.label}</button>)}</div>}
                {i === last && m.ask && <AskBox onSend={(v) => answerAsk(m, v)} />}
              </div>))}
            {busy && <div role="status" aria-label={t({ en: "Thinking…", hi: "सोच रही हूँ…", bn: "ভাবছি…" })}><Ribbon width={130} height={40} /></div>}
            {askMic && <div className="tz-msg grid gap-3 rounded-3xl bg-white/10 p-4 text-[15px]"><p>{t({ en: "Voice typing in this browser may send your voice to the browser maker's speech service (it needs internet). Typing never leaves the phone.", hi: "इस ब्राउज़र में बोलकर लिखना आपकी आवाज़ ब्राउज़र कंपनी की स्पीच सेवा को भेज सकता है (इंटरनेट चाहिए)। लिखना फ़ोन से बाहर नहीं जाता।", bn: "এই ব্রাউজারে বলে লিখলে তোমার কণ্ঠ ব্রাউজার প্রস্তুতকারকের স্পিচ সার্ভিসে যেতে পারে (ইন্টারনেট লাগে)। লিখলে কিছু ফোনের বাইরে যায় না।" })}</p>
              <button type="button" className="tz-pick !text-center" onClick={enableMic}>{t({ en: "I understand, enable voice", hi: "समझ गया, आवाज़ चालू करो", bn: "বুঝেছি, কথা চালু করো" })}</button></div>}
            {!canListen() && msgs.length === 0 && <p className="tz-quiet">{t({ en: "Voice is not available in this browser. Please type.", hi: "इस ब्राउज़र में आवाज़ नहीं चलती। कृपया लिखो।", bn: "এই ব্রাউজারে কথা চলে না। দয়া করে লেখো।" })}</p>}
            <div ref={end} />
          </div>
          {mic && <div className="relative mx-5 mb-1 flex-none"><Ribbon width="100%" height={46} /></div>}
          <form className="tz-ask" onSubmit={(e) => { e.preventDefault(); const v = text; setText(""); void submit(v); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t({ en: "Ask or tell Tara", hi: "Tara से पूछो या बताओ", bn: "Tara-কে বলো বা লেখো" })} aria-label="Tara" />
            {text.trim() || !canListen() ? <button type="submit" disabled={busy || !text.trim()} className="tz-round !bg-[#ffc83d]" aria-label="send"><ArrowUp size={24} /></button>
              : <button type="button" onClick={() => { if (!micOk) setAskMic(true); else startMic(); }} className="tz-round" aria-pressed={mic} aria-label={mic ? t({ en: "Stop", hi: "रोको", bn: "থামো" }) : t({ en: "Speak", hi: "बोलो", bn: "বলো" })}>{mic ? <Square size={18} fill="currentColor" /> : <Mic size={24} />}</button>}
          </form>
        </section>
      </>}
    </>
  );
}

function AskBox({ onSend }: { onSend: (v: string) => void }) {
  const [v, setV] = useState("");
  return <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onSend(v.trim()); setV(""); } }}><input value={v} onChange={(e) => setV(e.target.value)} className="tz-field" aria-label="answer" /><button className="tz-round !w-16 !rounded-[25px] font-bold">OK</button></form>;
}
export type { Lang };
