"use client";
import Image from "next/image";
import { Cpu, Mic, MicOff, Send, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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
import { Sheet } from "./retail/primitives";
import { TxnHost, useTxn } from "./retail/Txn";
import { Speak } from "./ui";
import { Scene3D } from "@/components/motion";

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
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [msgs]);
  useEffect(() => { try { setMicOk(localStorage.getItem("tarazu-mic-ok") === "1"); } catch { /* ignore */ } }, []);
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

  // the phone tab bar opens Tara with this event (the floating button is only on wide screens)
  useEffect(() => { const h = () => setShow(true); window.addEventListener("tarazu:tara", h); return () => window.removeEventListener("tarazu:tara", h); }, []);
  return (
    <>
      <TxnHost />
      <button onClick={() => setShow(true)} aria-label="Tara" className="pulse-ring glass fixed bottom-6 right-6 z-[45] hidden h-16 w-16 place-items-center !rounded-full !border-2 !border-gold shadow-xl transition active:scale-95 xl:grid">
        <Image src="/assets/logo-tarazu.svg" alt="" width={40} height={40} />
        <span className="absolute -top-1 -right-1 rounded-full bg-verdigris px-1.5 text-[10px] font-bold text-white">Tara</span>
      </button>
      <Sheet open={show} onClose={() => { setShow(false); stop.current(); stopSpeaking(); }} title={<span className="flex items-center gap-2"><Image src="/assets/logo-tarazu.svg" alt="" width={28} height={28} />Tara</span>} wide>
        <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
          {show && <div className="stage-ink"><Scene3D kind="orb" height={mic || busy ? 150 : 120} /></div>}
          <p className="flex items-start gap-2 rounded-xl bg-ivory-2 p-2 text-sm text-ink-2"><ShieldCheck size={18} className="mt-0.5 shrink-0 text-verdigris" />
            {t({ en: "I only understand what you say. I never save anything: you always check and press Yes.", hi: "मैं सिर्फ़ आपकी बात समझती हूँ। मैं कुछ सेव नहीं करती: आप जाँचकर हाँ दबाते हो।", bn: "আমি শুধু তোমার কথা বুঝি। আমি কিছু সেভ করি না: তুমি দেখে “হ্যাঁ” চাপলে তবেই হয়।" })}</p>
          <p className="flex items-center gap-2 text-sm" aria-live="polite"><Cpu size={16} className={model?.available ? "text-verdigris" : "text-ink-3"} />
            {model === null ? "…" : model.available ? t({ en: `Local model ready: ${model.model} (runs on the shop computer)`, hi: `लोकल मॉडल तैयार: ${model.model} (दुकान के कंप्यूटर पर चलता है)`, bn: `লোকাল মডেল তৈরি: ${model.model} (দোকানের কম্পিউটারে চলে)` }) : t({ en: `Local model off (${model.reason}). On-phone rules only.`, hi: `लोकल मॉडल बंद (${model.reason})। सिर्फ़ ऑन-फ़ोन नियम।`, bn: `লোকাল মডেল বন্ধ (${model.reason})। শুধু ফোনের নিয়ম।` })}</p>
          <label className="flex min-h-12 items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-6 w-6" checked={useModel} onChange={(e) => setUseModel(e.target.checked)} />{t({ en: "Always ask the language model (slower, handles free speech)", hi: "हमेशा भाषा-मॉडल से पूछो (धीमा, खुली बोली समझता है)", bn: "সবসময় ভাষা-মডেলকে জিজ্ঞেস করো (ধীর, খোলা কথাও বোঝে)" })}</label>
          <div className="grid max-h-[38dvh] gap-2 overflow-y-auto rounded-2xl bg-ivory-2/60 p-2" aria-live="polite">
            {msgs.length === 0 && <div className="grid gap-2 p-2"><p className="font-semibold">{t({ en: "Try saying or typing:", hi: "बोलकर या लिखकर देखो:", bn: "বলো বা লেখো:" })}</p>{EXAMPLES.map((e) => <button key={e.en} onClick={() => submit(lang === "hi" ? e.hi : e.en)} className="min-h-12 rounded-xl border border-line bg-white px-3 text-left font-semibold">{lang === "hi" ? e.hi : e.en}</button>)}</div>}
            {msgs.map((m, i) => (
              <div key={i} className={`max-w-[92%] rounded-2xl p-3 ${m.from === "me" ? "ml-auto bg-gold-2/50" : "bg-white"}`}>
                <p className="text-lg">{m.text}</p>
                {m.from === "tara" && <Speak text={m.text} className="mt-1 !min-h-10 !px-3" />}
                {m.src && <p className="mt-1 text-xs text-ink-3">{m.src === "model" ? `${t({ en: "understood by local model", hi: "लोकल मॉडल ने समझा", bn: "লোকাল মডেল বুঝেছে" })} ${m.model ?? ""} · ${m.ms} ms` : m.src === "rules" ? t({ en: "understood by on-phone rules", hi: "ऑन-फ़ोन नियमों ने समझा", bn: "ফোনের নিয়মে বোঝা" }) : t({ en: "language model unavailable: on-phone rules", hi: "भाषा-मॉडल नहीं मिला: ऑन-फ़ोन नियम", bn: "ভাষা-মডেল নেই: ফোনের নিয়ম" })}</p>}
                {m.ask?.options && m.ask.options.length > 0 && i === msgs.length - 1 && <div className="mt-2 grid gap-2">{m.ask.options.map((o) => <button key={o.id} onClick={() => pick(m, o.id, o.label)} className="min-h-12 rounded-xl border-2 border-line bg-ivory px-3 text-left font-bold">{o.label}</button>)}</div>}
                {m.ask && !m.ask.options?.length && i === msgs.length - 1 && <AskBox onSend={(v) => answerAsk(m, v)} />}
                {m.ask?.options && m.ask.options.length > 0 && i === msgs.length - 1 && <AskBox onSend={(v) => answerAsk(m, v)} small />}
              </div>))}
            <div ref={end} />
          </div>
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const v = text; setText(""); void submit(v); }}>
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder={t({ en: "Type in Hindi, Hinglish or English", hi: "हिंदी, हिंग्लिश या अंग्रेज़ी में लिखो", bn: "হিন্দি, হিংলিশ বা ইংরেজিতে লেখো" })} className="min-h-14 min-w-0 flex-1 rounded-2xl border border-line bg-white px-4 text-lg outline-none focus:border-verdigris" aria-label="Tara" />
            <button type="submit" disabled={busy || !text.trim()} className="btn btn-gold !px-4" aria-label="send"><Send size={22} /></button>
          </form>
          {canListen() ? (micOk ? <button onClick={startMic} className={`btn btn-xl ${mic ? "btn-no" : "btn-ghost"}`} aria-pressed={mic}>{mic ? <MicOff size={26} /> : <Mic size={26} />}{mic ? t({ en: "Stop", hi: "रोको", bn: "থামো" }) : t({ en: "Push to talk", hi: "बोलने के लिए दबाओ", bn: "বলতে চাপো" })}</button>
            : <div className="rounded-2xl border border-line p-3 text-sm"><p>{t({ en: "Voice typing in this browser may send your voice to the browser maker's speech service (it needs internet). Typing never leaves the phone.", hi: "इस ब्राउज़र में बोलकर लिखना आपकी आवाज़ ब्राउज़र कंपनी की स्पीच सेवा को भेज सकता है (इंटरनेट चाहिए)। लिखना फ़ोन से बाहर नहीं जाता।", bn: "এই ব্রাউজারে বলে লিখলে তোমার কণ্ঠ ব্রাউজার প্রস্তুতকারকের স্পিচ সার্ভিসে যেতে পারে (ইন্টারনেট লাগে)। লিখলে কিছু ফোনের বাইরে যায় না।" })}</p>
              <button className="btn btn-ghost mt-2 w-full" onClick={() => { try { localStorage.setItem("tarazu-mic-ok", "1"); } catch { /* ignore */ } setMicOk(true); }}>{t({ en: "I understand, enable voice", hi: "समझ गया, आवाज़ चालू करो", bn: "বুঝেছি, কথা চালু করো" })}</button></div>)
            : <p className="text-sm text-ink-3">{t({ en: "Voice is not available in this browser. Please type.", hi: "इस ब्राउज़र में आवाज़ नहीं चलती। कृपया लिखो।", bn: "এই ব্রাউজারে কথা চলে না। দয়া করে লেখো।" })}</p>}
          {busy && <p className="text-center font-semibold text-ink-3" role="status">{t({ en: "Thinking…", hi: "सोच रही हूँ…", bn: "ভাবছি…" })}</p>}
        </div>
      </Sheet>
    </>
  );
}

function AskBox({ onSend, small }: { onSend: (v: string) => void; small?: boolean }) {
  const [v, setV] = useState("");
  return <form className="mt-2 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (v.trim()) { onSend(v.trim()); setV(""); } }}><input value={v} onChange={(e) => setV(e.target.value)} className={`min-w-0 flex-1 rounded-xl border border-line px-3 ${small ? "min-h-11" : "min-h-12"}`} aria-label="answer" /><button className="btn btn-ink !min-h-12 !px-4">OK</button></form>;
}
export type { Lang };
