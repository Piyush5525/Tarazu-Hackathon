"use client";
// Voice settings: offline language packs for speaking to Tara. Nothing installs by itself; each pack shows its size first, downloads only
// when the person presses Install (resumable, every file checked), and can be checked or deleted. Typing always works without any pack.
import { useEffect, useState } from "react";
import Link from "next/link";
import { Activity, CheckCircle2, Download, FileText, HardDrive, Mic, MicOff, RefreshCw, ShieldAlert, Trash2, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { PHONE_ONLY } from "@/lib/host";
import { cancelInstall, installPack, refreshPacks, removePack, useVoice, verifyPack, voiceSupported } from "@/lib/speech";
import type { PackView } from "@/ai/speech/browser/protocol";
import { Speak } from "@/components/ui";

const MB = (b: number) => (b / 2 ** 20).toFixed(b < 10 * 2 ** 20 ? 1 : 0);
const LANG = { hi: { en: "Hindi", hi: "हिंदी", bn: "হিন্দি" }, bn: { en: "Bengali", hi: "बांग्ला", bn: "বাংলা" }, en: { en: "English", hi: "अंग्रेज़ी", bn: "ইংরেজি" }, hinglish: { en: "Hinglish", hi: "हिंग्लिश", bn: "হিংলিশ" } } as const;

export function errorText(t: ReturnType<typeof useT>, code: string): string {
  switch (code) {
    case "license_not_reviewed": return t({ en: "This voice pack cannot be installed yet: its licence has not been checked by the shop owner. Please type to Tara.", hi: "यह वॉइस पैक अभी नहीं लग सकता: इसका लाइसेंस दुकान मालिक ने नहीं जाँचा है। कृपया Tara को लिखो।", bn: "এই ভয়েস প্যাক এখনো বসানো যাবে না: এর লাইসেন্স দোকানের মালিক দেখেননি। দয়া করে Tara-কে লেখো।" });
    case "storage_full": return t({ en: "Not enough space on this phone. Free some space and try again; the part already downloaded is kept.", hi: "फ़ोन में जगह कम है। थोड़ी जगह खाली करके फिर कोशिश करो; जितना आ चुका है वह रखा है।", bn: "ফোনে জায়গা কম। একটু জায়গা খালি করে আবার চেষ্টা করো; যতটা নামানো হয়েছে তা রাখা আছে।" });
    case "network_unavailable": case "download_interrupted": return t({ en: "The download stopped (no connection to the shop computer). Press Install again to continue from where it stopped.", hi: "डाउनलोड रुक गया (दुकान के कंप्यूटर से जुड़ाव नहीं)। जहाँ रुका वहीं से आगे के लिए फिर लगाओ दबाओ।", bn: "ডাউনলোড থেমে গেছে (দোকানের কম্পিউটারের সাথে সংযোগ নেই)। যেখানে থেমেছে সেখান থেকে চালাতে আবার বসাও চাপো।" });
    case "model_corrupt": return t({ en: "A file of this voice pack is damaged or missing. Delete the pack and install it again (More, Phones, Voice). You can type meanwhile.", hi: "इस वॉइस पैक की एक फ़ाइल खराब है या नहीं है। पैक हटाकर फिर लगाओ (और, फ़ोन, आवाज़)। तब तक लिख सकते हो।", bn: "এই ভয়েস প্যাকের একটা ফাইল নষ্ট বা নেই। প্যাক মুছে আবার বসাও (আরও, ফোন, কণ্ঠ)। ততক্ষণ লিখতে পারো।" });
    case "model_missing": return t({ en: "This voice pack is not on the shop computer any more.", hi: "यह वॉइस पैक अब दुकान के कंप्यूटर पर नहीं है।", bn: "এই ভয়েস প্যাক আর দোকানের কম্পিউটারে নেই।" });
    case "low_memory": return t({ en: "This phone does not have enough free memory for the voice model. Close other apps and try again, or type.", hi: "इस फ़ोन में आवाज़ मॉडल के लिए खाली मेमोरी कम है। दूसरे ऐप बंद करके फिर कोशिश करो, या लिखो।", bn: "এই ফোনে ভয়েস মডেলের জন্য যথেষ্ট খালি মেমরি নেই। অন্য অ্যাপ বন্ধ করে আবার চেষ্টা করো, বা লেখো।" });
    case "cancelled": return t({ en: "Stopped. The part already downloaded is kept.", hi: "रोक दिया। जितना आ चुका है वह रखा है।", bn: "থামানো হয়েছে। যতটা নামানো হয়েছে তা রাখা আছে।" });
    default: return t({ en: "The voice pack could not be set up. Please type to Tara.", hi: "वॉइस पैक नहीं लग पाया। कृपया Tara को लिखो।", bn: "ভয়েস প্যাক বসানো গেল না। দয়া করে Tara-কে লেখো।" });
  }
}

/** The public app offers no voice packs while their licences are open, so it does not show an Install that cannot work. */
export default function VoicePacks() { return PHONE_ONLY ? <NoVoice /> : <Packs />; }
function NoVoice() {
  const t = useT(), s = t({ en: "Speaking to Tara is not in this version yet. You can type to Tara, with or without internet.", hi: "Tara से बोलकर बात करना अभी इस वर्शन में नहीं है। आप Tara को लिख सकते हो, इंटरनेट हो या न हो।", bn: "Tara-র সাথে মুখে কথা বলা এখনো এই সংস্করণে নেই। ইন্টারনেট থাকুক বা না থাকুক, Tara-কে লিখতে পারো।" });
  return <section className="card grid gap-3 p-4" aria-label={t({ en: "Voice", hi: "आवाज़", bn: "কণ্ঠ" })}><h2 className="flex items-center gap-2 text-xl font-semibold"><MicOff size={22} className="text-ink-3" />{t({ en: "Voice", hi: "आवाज़", bn: "কণ্ঠ" })}</h2><p className="text-ink-2">{s}</p><Speak text={s} className="justify-self-start" /></section>;
}
function Packs() {
  const t = useT(), v = useVoice(), [ok, setOk] = useState<boolean | null>(null), [checked, setChecked] = useState<Record<string, string>>({});
  useEffect(() => { const s = voiceSupported(); setOk(s); if (s) void refreshPacks(); }, []);
  const k = (p: PackView) => `${p.id}@${p.packVersion}`;
  const intro = t({ en: "Speaking to Tara needs an offline voice pack for your language. It is about 200 MB, comes from the shop computer, and Tarazu never downloads one by itself. After it is installed, your voice is understood on this phone only; no internet is used. You can always type instead.", hi: "Tara से बोलने के लिए आपकी भाषा का ऑफ़लाइन वॉइस पैक चाहिए। यह करीब 200 MB है, दुकान के कंप्यूटर से आता है, और तराज़ू इसे खुद कभी डाउनलोड नहीं करता। लगने के बाद आपकी आवाज़ सिर्फ़ इसी फ़ोन पर समझी जाती है; इंटरनेट नहीं लगता। आप हमेशा लिख भी सकते हो।", bn: "Tara-র সাথে কথা বলতে তোমার ভাষার অফলাইন ভয়েস প্যাক লাগে। এটা প্রায় 200 MB, দোকানের কম্পিউটার থেকে আসে, আর তারাজু নিজে কখনো নামায় না। বসানোর পরে তোমার কণ্ঠ শুধু এই ফোনেই বোঝা হয়; ইন্টারনেট লাগে না। তুমি সবসময় লিখতেও পারো।" });
  return (
    <section className="card grid gap-3 p-4" aria-label={t({ en: "Voice", hi: "आवाज़", bn: "কণ্ঠ" })}>
      <h2 className="flex items-center gap-2 text-xl font-semibold">{v.ready.length ? <Mic size={22} className="text-verdigris" /> : <MicOff size={22} className="text-ink-3" />}{t({ en: "Voice", hi: "आवाज़", bn: "কণ্ঠ" })}</h2>
      <p className="text-ink-2">{intro}</p>
      <Speak text={intro} className="justify-self-start" />
      {ok === false && <p className="text-ink-2">{t({ en: "This browser cannot run the offline voice engine. Please type to Tara.", hi: "यह ब्राउज़र ऑफ़लाइन आवाज़ नहीं चला सकता। कृपया Tara को लिखो।", bn: "এই ব্রাউজার অফলাইন কণ্ঠ চালাতে পারে না। দয়া করে Tara-কে লেখো।" })}</p>}
      {/* a list kept from the last visit is still shown when the shop computer is out of reach, so say so: Install would not work now */}
      {ok && v.listed && !v.serverReachable && v.packs.length > 0 && <p className="text-ink-2">{t({ en: "Cannot reach the shop computer right now. Voice packs already on this phone still work; to install one, connect to the shop Wi-Fi and press Refresh.", hi: "अभी दुकान का कंप्यूटर नहीं मिल रहा। जो वॉइस पैक फ़ोन पर हैं वे चलते रहेंगे; नया लगाने के लिए दुकान के वाई-फ़ाई से जुड़कर ताज़ा करो दबाओ।", bn: "এখন দোকানের কম্পিউটার পাওয়া যাচ্ছে না। ফোনে থাকা ভয়েস প্যাক চলতে থাকবে; নতুন বসাতে দোকানের ওয়াই-ফাইয়ে যুক্ত হয়ে রিফ্রেশ চাপো।" })}</p>}
      {ok && v.listed && !v.packs.length && <p className="text-ink-2">{v.serverReachable ? t({ en: "The shop computer has no voice packs to offer yet.", hi: "दुकान के कंप्यूटर पर अभी कोई वॉइस पैक नहीं है।", bn: "দোকানের কম্পিউটারে এখনো কোনো ভয়েস প্যাক নেই।" }) : t({ en: "Cannot reach the shop computer to see voice packs. Connect to the shop Wi-Fi and press Refresh.", hi: "वॉइस पैक देखने के लिए दुकान का कंप्यूटर नहीं मिला। दुकान के वाई-फ़ाई से जुड़कर ताज़ा करो दबाओ।", bn: "ভয়েস প্যাক দেখতে দোকানের কম্পিউটার পাওয়া যাচ্ছে না। দোকানের ওয়াই-ফাইয়ে যুক্ত হয়ে রিফ্রেশ চাপো।" })}</p>}
      {v.packs.map((p) => {
        const busy = v.busy?.kind === "install" && v.busy.key === k(p) ? v.busy : null, pct = busy && busy.total ? Math.floor((100 * busy.done) / busy.total) : null;
        return (
          <div key={k(p)} className="grid gap-2 rounded-2xl border border-ink/10 bg-white/50 p-3" data-pack={k(p)}>
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-lg">{t(LANG[p.lang])}</strong>
              <span className="chip">{MB(p.totalBytes)} MB</span>
              {p.status === "installed" && <span className="chip chip-ok inline-flex items-center gap-1"><CheckCircle2 size={16} />{t({ en: "On this phone", hi: "फ़ोन में है", bn: "ফোনে আছে" })}</span>}
              {p.status === "partial" && !busy && <span className="chip chip-warn">{t({ en: `Half downloaded (${MB(p.downloadedBytes)} MB)`, hi: `आधा आया (${MB(p.downloadedBytes)} MB)`, bn: `অর্ধেক নামানো (${MB(p.downloadedBytes)} MB)` })}</span>}
              {p.status === "corrupt" && <span className="chip chip-warn">{t({ en: "Damaged", hi: "खराब", bn: "নষ্ট" })}</span>}
              <span className="chip">{t({ en: "Trial", hi: "परीक्षण", bn: "পরীক্ষামূলক" })}</span>
            </div>
            {!p.license.reviewed && <p className="flex items-start gap-2 text-sm text-ink-2"><ShieldAlert size={18} className="mt-0.5 shrink-0 text-terracotta" />{t({ en: "Licence not checked yet by the shop owner: it cannot be installed.", hi: "लाइसेंस अभी दुकान मालिक ने नहीं जाँचा: लगाया नहीं जा सकता।", bn: "লাইসেন্স এখনো দোকানের মালিক দেখেননি: বসানো যাবে না।" })}</p>}
            {p.status !== "installed" && !p.enoughSpace && <p className="flex items-center gap-2 text-sm text-ink-2"><HardDrive size={18} />{t({ en: `Needs ${MB(p.remainingBytes)} MB free; this phone has ${MB(p.freeBytes)} MB for the app.`, hi: `${MB(p.remainingBytes)} MB खाली चाहिए; फ़ोन में ऐप के लिए ${MB(p.freeBytes)} MB है।`, bn: `${MB(p.remainingBytes)} MB খালি লাগবে; ফোনে অ্যাপের জন্য ${MB(p.freeBytes)} MB আছে।` })}</p>}
            {busy && <div className="grid gap-1" role="status"><div className="h-3 overflow-hidden rounded-full bg-ink/10"><div className="h-full bg-verdigris transition-all" style={{ width: `${pct ?? 0}%` }} /></div>
              <p className="text-sm text-ink-2">{busy.phase === "verify" ? t({ en: "Checking the files…", hi: "फ़ाइलें जाँच रहे हैं…", bn: "ফাইল দেখা হচ্ছে…" }) : t({ en: `Downloading ${pct ?? 0}% (${MB(busy.done)} of ${MB(busy.total)} MB)`, hi: `डाउनलोड ${pct ?? 0}% (${MB(busy.total)} में से ${MB(busy.done)} MB)`, bn: `নামানো হচ্ছে ${pct ?? 0}% (${MB(busy.total)} এর মধ্যে ${MB(busy.done)} MB)` })}</p></div>}
            <div className="flex flex-wrap gap-2">
              {busy ? <button type="button" className="btn btn-no" onClick={() => void cancelInstall()}><X size={20} />{t({ en: "Stop download", hi: "डाउनलोड रोको", bn: "নামানো থামাও" })}</button>
                : p.status !== "installed" ? <button type="button" className="btn btn-yes" disabled={!!v.busy || !p.license.reviewed || !p.onServer || !p.enoughSpace} onClick={() => void installPack(p)}><Download size={20} />{p.status === "partial" ? t({ en: "Continue download", hi: "डाउनलोड आगे करो", bn: "নামানো চালাও" }) : t({ en: "Install", hi: "लगाओ", bn: "বসাও" })}</button> : null}
              {(p.status === "installed" || p.status === "corrupt") && !busy && <button type="button" className="btn btn-ghost" onClick={async () => setChecked({ ...checked, [k(p)]: await verifyPack(p) })}><CheckCircle2 size={20} />{t({ en: "Check files", hi: "फ़ाइलें जाँचो", bn: "ফাইল দেখো" })}</button>}
              {p.status !== "not_installed" && !busy && <button type="button" className="btn btn-ghost" onClick={() => void removePack(p)}><Trash2 size={20} />{t({ en: "Delete", hi: "हटाओ", bn: "মুছে দাও" })}</button>}
            </div>
            {checked[k(p)] && <p role="status" className="text-sm font-semibold">{checked[k(p)] === "installed" ? t({ en: "All files are correct.", hi: "सब फ़ाइलें सही हैं।", bn: "সব ফাইল ঠিক আছে।" }) : t({ en: "Some files are damaged. Delete and install again.", hi: "कुछ फ़ाइलें खराब हैं। हटाकर फिर लगाओ।", bn: "কিছু ফাইল নষ্ট। মুছে আবার বসাও।" })}</p>}
          </div>
        );
      })}
      {v.error && <p role="alert" className="rounded-2xl bg-ink p-3 font-semibold text-ivory">{errorText(t, v.error.code)}</p>}
      <div className="flex flex-wrap gap-2">
        {ok && <button type="button" className="btn btn-ghost" disabled={!!v.busy} onClick={() => void refreshPacks()}><RefreshCw size={20} />{t({ en: "Refresh", hi: "ताज़ा करो", bn: "রিফ্রেশ" })}</button>}
        <Link href="/voice-check" className="btn btn-ghost"><Activity size={20} />{t({ en: "Voice check", hi: "आवाज़ जाँच", bn: "কণ্ঠ পরীক্ষা" })}</Link>
        <a href="/licenses/voice.txt" target="_blank" rel="noopener" className="btn btn-ghost"><FileText size={20} />{t({ en: "Licences", hi: "लाइसेंस", bn: "লাইসেন্স" })}</a>
      </div>
      <p className="text-sm text-ink-3">{t({ en: "Voice model: IndicConformer by AI4Bharat (MIT); ONNX export by Hugging Face user sulabhkatiyar (CC BY 4.0), changed for Tarazu (made smaller, INT8); run with ONNX Runtime Web (MIT). Trial quality: always check the words before sending.", hi: "आवाज़ मॉडल: AI4Bharat का IndicConformer (MIT); ONNX रूप Hugging Face यूज़र sulabhkatiyar का (CC BY 4.0), तराज़ू के लिए बदला गया (छोटा किया, INT8); ONNX Runtime Web (MIT) से चलता है। परीक्षण गुणवत्ता: भेजने से पहले शब्द हमेशा जाँचो।", bn: "কণ্ঠ মডেল: AI4Bharat-এর IndicConformer (MIT); ONNX রূপ Hugging Face ইউজার sulabhkatiyar-এর (CC BY 4.0), তারাজুর জন্য বদলানো (ছোট করা, INT8); ONNX Runtime Web (MIT) দিয়ে চলে। পরীক্ষামূলক মান: পাঠানোর আগে শব্দ সবসময় দেখে নাও।" })}</p>
    </section>
  );
}
