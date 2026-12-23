"use client";
// Speaking to Tara, offline. Press the microphone, speak, press it again. The words are worked out ON THIS PHONE by the installed voice pack,
// then shown here to read, hear and correct. Only when the person presses the green button does the text go to Tara, through the same
// TaraAssistant and TaraGateway as typed text, and a sale or payment still needs its own Yes on the preview. Recognised words never save
// anything by themselves. If anything goes wrong, nothing is saved and the person can record again or type.
import { useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Mic, RotateCcw, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFmt } from "@/core/ledger/fmt";
import { getCore } from "@/core/ledger/client";
import { SpeechCommandFlow, type Review, type SpeechFlowResult } from "@/ai/speech/flow";
import { SpeechError, type SpeechLang } from "@/ai/speech/contract";
import type { FlowGateway } from "@/ai/speech/flow";
import { cancelRecording, loadVoice, refreshPacks, startRecording, stopAndTranscribe, stopVoiceEngine, useVoice, voiceSupported } from "@/lib/speech";
import type { Lang } from "@/lib/store";
import { Speak } from "@/components/ui";
import { errorText } from "./VoicePacks";

export type VoicePhase = "idle" | "recording" | "working" | "review";
const LANG_NAME: Record<SpeechLang, { en: string; hi: string; bn: string }> = { hi: { en: "Hindi", hi: "हिंदी", bn: "হিন্দি" }, bn: { en: "Bengali", hi: "बांग्ला", bn: "বাংলা" }, en: { en: "English", hi: "अंग्रेज़ी", bn: "ইংরেজি" }, hinglish: { en: "Hinglish", hi: "हिंग्लिश", bn: "হিংলিশ" } };

/** one review flow per Tara window; its gateway is lent by TaraAssistant.heard() for the single submit */
export function useOfflineVoice(uiLang: Lang) {
  const t = useT(), ready = useVoice((s) => s.ready), [phase, setPhase] = useState<VoicePhase>("idle"), [lang, setLang] = useState<SpeechLang | null>(null);
  const [review, setReview] = useState<Review | null>(null), [text, setText] = useState(""), [problem, setProblem] = useState<string | null>(null);
  const lent = useRef<FlowGateway | null>(null);
  const flow = useRef<SpeechCommandFlow | null>(null);
  if (!flow.current) flow.current = new SpeechCommandFlow({ handle: (s, o) => (lent.current ? lent.current.handle(s, o) : Promise.reject(new Error("no gateway"))) }, { book: () => getCore()!.book });
  useEffect(() => { if (voiceSupported()) void refreshPacks(); }, []);
  useEffect(() => { if (!ready.length) { setLang(null); return; } setLang((l) => (l && ready.includes(l) ? l : ready.includes(uiLang as SpeechLang) ? (uiLang as SpeechLang) : ready.includes("hi") ? "hi" : ready[0])); }, [ready, uiLang]);
  useEffect(() => () => { void cancelRecording(); }, []);
  // the app went to the background: lib/speech already stopped the microphone; show it here too, instead of a stale "Listening"
  useEffect(() => {
    const hide = () => { if (document.visibilityState === "hidden") setPhase((p) => { if (p !== "recording") return p; setProblem(say("recording_cancelled")); return "idle"; }); };
    document.addEventListener("visibilitychange", hide); return () => document.removeEventListener("visibilitychange", hide);
  }); // eslint-disable-line react-hooks/exhaustive-deps

  const say = (code: string) => {
    const m: Record<string, string> = {
      permission_denied: t({ en: "The microphone is not allowed. Allow it in the phone's settings, or type.", hi: "माइक की अनुमति नहीं है। फ़ोन की सेटिंग में अनुमति दो, या लिखो।", bn: "মাইকের অনুমতি নেই। ফোনের সেটিংসে অনুমতি দাও, বা লেখো।" }),
      audio_silent: t({ en: "I heard nothing. Hold the phone closer and speak again.", hi: "कुछ सुनाई नहीं दिया। फ़ोन पास रखकर फिर बोलो।", bn: "কিছু শুনতে পাইনি। ফোনটা কাছে ধরে আবার বলো।" }),
      audio_too_short: t({ en: "That was too short. Press the microphone and say the whole sentence.", hi: "बहुत छोटा था। माइक दबाकर पूरा वाक्य बोलो।", bn: "খুব ছোট ছিল। মাইক চেপে পুরো বাক্যটা বলো।" }),
      audio_clipped: t({ en: "That was too loud to understand. Speak a little softer or hold the phone further away.", hi: "बहुत ज़ोर से था। थोड़ा धीरे बोलो या फ़ोन थोड़ा दूर रखो।", bn: "খুব জোরে ছিল। একটু আস্তে বলো বা ফোন একটু দূরে ধরো।" }),
      invalid_audio: t({ en: "The recording did not work. Please try again or type.", hi: "रिकॉर्डिंग नहीं हुई। फिर कोशिश करो या लिखो।", bn: "রেকর্ডিং হয়নি। আবার চেষ্টা করো বা লেখো।" }),
      timeout: t({ en: "Understanding took too long and was stopped. Nothing was saved. Try a shorter sentence or type.", hi: "समझने में बहुत देर लगी, रोक दिया। कुछ सेव नहीं हुआ। छोटा वाक्य बोलो या लिखो।", bn: "বুঝতে খুব দেরি হচ্ছিল, থামানো হলো। কিছু সেভ হয়নি। ছোট বাক্য বলো বা লেখো।" }),
      transcription_failed: t({ en: "I could not make out the words. Nothing was saved. Please speak again or type.", hi: "शब्द समझ नहीं आए। कुछ सेव नहीं हुआ। फिर बोलो या लिखो।", bn: "কথাগুলো বুঝতে পারিনি। কিছু সেভ হয়নি। আবার বলো বা লেখো।" }),
      cancelled: t({ en: "Stopped. Nothing was saved.", hi: "रोक दिया। कुछ सेव नहीं हुआ।", bn: "থামানো হলো। কিছু সেভ হয়নি।" }),
      recording_cancelled: t({ en: "Stopped. Nothing was saved.", hi: "रोक दिया। कुछ सेव नहीं हुआ।", bn: "থামানো হলো। কিছু সেভ হয়নি।" }),
      review_expired: t({ en: "These words are too old now. Please speak again.", hi: "ये शब्द अब पुराने हो गए। फिर से बोलो।", bn: "এই কথাগুলো এখন পুরোনো। আবার বলো।" }),
      correction_required: t({ en: "These words did not come out right. Fix them in the box, or speak again.", hi: "ये शब्द ठीक से नहीं आए। बॉक्स में ठीक करो, या फिर बोलो।", bn: "কথাগুলো ঠিকমতো আসেনি। বাক্সে ঠিক করো, বা আবার বলো।" }),
      text_invalid: t({ en: "The box is empty or too long.", hi: "बॉक्स खाली है या बहुत लंबा है।", bn: "বাক্স খালি বা খুব লম্বা।" }),
    };
    return m[code] ?? errorText(t, code);
  };

  /** first press: open the microphone (the model loads meanwhile); second press: stop and work out the words */
  const press = async (beforeStart: () => void) => {
    if (!lang) return;
    if (phase === "recording") {
      setPhase("working"); setProblem(null);
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const hard = new Promise<never>((_, no) => { timer = setTimeout(() => { stopVoiceEngine(); no(new SpeechError("timeout")); }, 70_000); });
        const r = await Promise.race([stopAndTranscribe(lang), hard]);
        const rv = flow.current!.review(r); setReview(rv); setText(rv.heard); setPhase("review");
      } catch (e) { setProblem(say((e as SpeechError).code ?? "transcription_failed")); setPhase("idle"); }
      finally { clearTimeout(timer); }
      return;
    }
    if (phase !== "idle") return;
    beforeStart(); setReview(null); setProblem(null);
    // the model loads while the person speaks; if it cannot load (damaged pack, low memory) the recording is stopped at once, so nobody talks for nothing
    try { await startRecording(); setPhase("recording"); void loadVoice(lang).catch(async (e) => { await cancelRecording(); setPhase("idle"); setProblem(say((e as SpeechError).code ?? "transcription_failed")); void refreshPacks(); }); }
    catch (e) { setProblem(say((e as SpeechError).code ?? "permission_denied")); setPhase("idle"); }
  };
  const cancel = async () => { if (phase === "working") stopVoiceEngine(); await cancelRecording(); setPhase("idle"); setReview(null); setProblem(say("cancelled")); };
  const discard = () => { setReview(null); setText(""); setPhase("idle"); };
  /** the person confirmed the (possibly corrected) words: judged by Tara exactly like typed text */
  const use = async (heard: (submit: (g: FlowGateway) => Promise<SpeechFlowResult>) => Promise<void>) => {
    if (!review) return;
    const id = review.reviewId, txt = text;
    try { await heard(async (g) => { lent.current = g; try { return await flow.current!.submit(id, txt); } finally { lent.current = null; } }); setReview(null); setText(""); setPhase("idle"); }
    catch (e) { const c = (e as SpeechError).code ?? "transcription_failed"; setProblem(say(c)); if (c !== "correction_required" && c !== "text_invalid") { setReview(null); setPhase("idle"); } }
  };
  const pick = (i: number, optionId: string) => { if (!review) return; const a = flow.current!.select(review.reviewId, i, optionId); if (a.ok) setText(a.text); };
  return { ready, lang, setLang, phase, review, text, setText, problem, setProblem, press, cancel, discard, use, pick, available: ready.length > 0 && voiceSupported() };
}
export type OfflineVoice = ReturnType<typeof useOfflineVoice>;

/** the words the phone heard, to read, hear, correct, and then send or throw away */
export function VoiceReview({ v, onUse }: { v: OfflineVoice; onUse: () => void }) {
  const t = useT(), { money } = useFmt(), r = v.review; if (!r) return null;
  const edited = v.text.normalize("NFC").replace(/\s+/g, " ").trim() !== r.heard;
  const blocked = r.requiresCorrection && !edited;
  const has = (c: string) => r.risks.some((x) => x.code === c);
  const notes: string[] = [];
  if (r.requiresCorrection) notes.push(t({ en: "These words did not come out right. Fix them, or speak again.", hi: "ये शब्द ठीक से नहीं आए। ठीक करो, या फिर बोलो।", bn: "কথাগুলো ঠিকমতো আসেনি। ঠিক করো, বা আবার বলো।" }));
  if (has("negation_heard")) notes.push(t({ en: "I heard a 'no' or 'not'. Check it is meant.", hi: "मुझे 'नहीं' या 'मत' सुनाई दिया। देखो कि सही है।", bn: "আমি 'না' শুনেছি। ঠিক কিনা দেখো।" }));
  if (has("confusable_number")) notes.push(t({ en: "Numbers like 15 and 50 sound alike. Check the number.", hi: "15 और 50 जैसे अंक एक जैसे सुनाई देते हैं। अंक जाँचो।", bn: "15 আর 50-এর মতো সংখ্যা একই রকম শোনায়। সংখ্যাটা দেখো।" }));
  if (has("upi_not_bank_verified")) notes.push(t({ en: "A spoken UPI payment is not checked with the bank.", hi: "बोला गया UPI भुगतान बैंक से नहीं जाँचा जाता।", bn: "বলা UPI পেমেন্ট ব্যাঙ্কের সাথে মেলানো হয় না।" }));
  if (has("bengali_commands_not_ready")) notes.push(t({ en: "In Bengali you can ask questions; sales and money are written with the buttons.", hi: "बांग्ला में सवाल पूछ सकते हो; बिक्री और पैसे बटनों से लिखो।", bn: "বাংলায় প্রশ্ন করা যায়; বিক্রি আর টাকা বোতাম দিয়ে লেখো।" }));
  const readback = [...r.readback.amountsPaise.map((p) => t({ en: `Amount ${money(p)}`, hi: `रकम ${money(p)}`, bn: `টাকা ${money(p)}` })), ...r.readback.quantities.map((q) => t({ en: `Quantity ${q}`, hi: `मात्रा ${q}`, bn: `পরিমাণ ${q}` }))];
  return (
    <div className="tz-msg grid gap-3" data-voice-review>
      <p className="text-[15px] font-semibold">{t({ en: "I heard this. Is it right? You can change the words.", hi: "मुझे यह सुनाई दिया। सही है? शब्द बदल सकते हो।", bn: "আমি এটা শুনেছি। ঠিক আছে? কথা বদলাতে পারো।" })}</p>
      <textarea value={v.text} onChange={(e) => v.setText(e.target.value)} rows={2} maxLength={400} aria-label={t({ en: "Words heard", hi: "सुने गए शब्द", bn: "শোনা কথা" })} className="min-h-[64px] w-full rounded-2xl bg-white/15 p-3 text-[19px] leading-snug text-inherit outline-none ring-1 ring-white/25 focus:ring-[#ffc83d]" />
      {edited && <p className="tz-quiet">{t({ en: `First heard: "${r.heard}"`, hi: `पहले सुना: "${r.heard}"`, bn: `প্রথমে শোনা: "${r.heard}"` })}</p>}
      {readback.length > 0 && <div className="flex flex-wrap gap-2">{readback.map((x) => <span key={x} className="rounded-full bg-white/15 px-3 py-1 text-[15px] font-semibold">{x}</span>)}</div>}
      {notes.length > 0 && <ul className="grid gap-1">{notes.map((n) => <li key={n} className="flex items-start gap-2 text-[15px]"><AlertTriangle size={18} className="mt-0.5 shrink-0 text-[#ffc83d]" />{n}</li>)}</ul>}
      {r.suggestions?.candidates.map((c, i) => c.options.length > 0 && <div key={i} className="grid gap-1"><p className="text-[15px]">{t({ en: `"${c.text}": did you mean`, hi: `"${c.text}": क्या मतलब था`, bn: `"${c.text}": তুমি কি বোঝাতে চেয়েছ`})}</p>
        <div className="flex flex-wrap gap-2">{c.options.slice(0, 4).map((o) => <button key={o.id} type="button" className="tz-pick" onClick={() => v.pick(i, o.id)}>{o.label}</button>)}</div></div>)}
      <Speak text={v.text} className="tz-listen justify-self-start !min-h-11 !px-4" />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-no min-h-12" onClick={v.discard}><X size={22} />{t({ en: "No", hi: "नहीं", bn: "না" })}</button>
        <button type="button" className="btn btn-yes min-h-12" disabled={blocked || !v.text.trim()} onClick={onUse}><Check size={22} />{t({ en: "Yes, send", hi: "हाँ, भेजो", bn: "হ্যাঁ, পাঠাও" })}</button>
      </div>
    </div>
  );
}

/** the strip above the text box while voice is in use: which language, and what is happening */
export function VoiceStatus({ v }: { v: OfflineVoice }) {
  const t = useT();
  return (
    <div className="mx-5 mb-1 grid flex-none gap-2">
      {v.ready.length > 1 && v.phase === "idle" && <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t({ en: "Voice language", hi: "आवाज़ की भाषा", bn: "কণ্ঠের ভাষা" })}>
        <Mic size={18} className="text-[#ffc83d]" />{v.ready.map((l) => <button key={l} type="button" aria-pressed={v.lang === l} onClick={() => v.setLang(l)} className={`tz-pick !min-h-12 !px-4 ${v.lang === l ? "!bg-[#ffc83d] !text-[#1b1408]" : ""}`}>{t(LANG_NAME[l])}</button>)}</div>}
      {v.phase === "recording" && <p role="status" className="flex items-center gap-2 text-[15px] font-semibold"><span className="inline-block h-3 w-3 animate-pulse rounded-full bg-[#e5484d]" />{t({ en: `Listening (${v.lang ? LANG_NAME[v.lang].en : ""}). Press the square when you finish.`, hi: `सुन रही हूँ (${v.lang ? LANG_NAME[v.lang].hi : ""})। बोलकर चौकोर दबाओ।`, bn: `শুনছি (${v.lang ? LANG_NAME[v.lang].bn : ""})। বলা শেষ হলে চৌকো চাপো।` })}</p>}
      {v.phase === "working" && <p role="status" className="text-[15px] font-semibold">{t({ en: "Working out the words on this phone…", hi: "इसी फ़ोन पर शब्द समझ रही हूँ…", bn: "এই ফোনেই কথা বুঝছি…" })}</p>}
      {(v.phase === "recording" || v.phase === "working") && <button type="button" className="btn btn-no !min-h-12 justify-self-start" onClick={() => void v.cancel()}><RotateCcw size={20} />{t({ en: "Cancel", hi: "रद्द करो", bn: "বাতিল" })}</button>}
      {v.problem && v.phase === "idle" && <p role="alert" className="text-[15px] font-semibold">{v.problem}</p>}
    </div>
  );
}
