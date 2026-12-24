"use client";
// The locked backup, in plain words: switching it on with a recovery code, its own status (never mixed up with "synced"), and getting the
// shop back on a new phone. The code is shown once and never stored on the phone or sent anywhere.
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, CloudOff, Download, KeyRound, Loader2, RefreshCw, ShieldCheck, Smartphone, Upload, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { DEFAULT_RELAY } from "@/lib/relay";
import { answerHeld, backupDownload, backupMakeCode, backupNow, backupTurnOff, backupTurnOn, getCore, heldEntries, movedHereSeen, restoreFind, restoreHere, restoreOpen, useShop, type Found, type Opened } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { useFmt } from "@/core/ledger/fmt";
import type { Ev } from "@/core/ledger/types";
import { useStore } from "@/lib/store";
import { Speak } from "@/components/ui";
import { Field, inputCls, ReadBack } from "./primitives";
import { remoteProblem } from "./RemoteConnect";

type T = ReturnType<typeof useT>;
const codeOf = (e: unknown) => (e as { code?: string }).code || (e as Error).message;
const when = (ts: number, t: T) => (ts ? new Date(ts).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : t({ en: "never", hi: "कभी नहीं", bn: "কখনো না" }));
const plain = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const problem = (t: T, code: string | undefined): string => {
  switch (code) {
    case "bad_recovery_code": return t({ en: "One letter in this code is not right. Look at it again.", hi: "इस कोड में कोई अक्षर सही नहीं है। फिर से देखो।", bn: "এই কোডের কোনো অক্ষর ঠিক নয়। আবার দেখো।" });
    case "no_backup": case "wrong_code": return t({ en: "No backup opens with this code. Check that it is the newest code you wrote down.", hi: "इस कोड से कोई बैकअप नहीं खुलता। देखो कि यह सबसे नया लिखा हुआ कोड है।", bn: "এই কোডে কোনো ব্যাকআপ খোলে না। দেখো এটা সবচেয়ে নতুন লেখা কোড কি না।" });
    case "damaged": return t({ en: "This backup is damaged and was not used. Nothing was changed.", hi: "यह बैकअप ख़राब है, इसलिए इस्तेमाल नहीं किया। कुछ नहीं बदला।", bn: "এই ব্যাকআপ নষ্ট, তাই ব্যবহার করা হয়নি। কিছু বদলায়নি।" });
    case "newer_backup": return t({ en: "A newer backup exists. Start again and use the newest one.", hi: "इससे नया बैकअप मौजूद है। फिर से शुरू करो और सबसे नया इस्तेमाल करो।", bn: "এর চেয়ে নতুন ব্যাকআপ আছে। আবার শুরু করে সবচেয়ে নতুনটা ব্যবহার করো।" });
    case "newer_app": return t({ en: "This backup was made by a newer Tarazu. Update the app here first.", hi: "यह बैकअप नए तराज़ू से बना है। पहले यहाँ ऐप अपडेट करो।", bn: "এই ব্যাকআপ নতুন তারাজু দিয়ে তৈরি। আগে এখানে অ্যাপ আপডেট করো।" });
    case "not_a_backup": return t({ en: "This is not a Tarazu backup file.", hi: "यह तराज़ू की बैकअप फ़ाइल नहीं है।", bn: "এটা তারাজুর ব্যাকআপ ফাইল নয়।" });
    case "backup_too_big": case "entry_too_big": return t({ en: "The shop's record is too large for the online backup. Save a backup file instead, and tell support.", hi: "दुकान का हिसाब ऑनलाइन बैकअप के लिए बहुत बड़ा है। बैकअप फ़ाइल सेव करो और मदद लो।", bn: "দোকানের হিসাব অনলাইন ব্যাকআপের জন্য খুব বড়। ব্যাকআপ ফাইল সেভ করো আর সাহায্য নাও।" });
    case "backup_full": case "backup_off": return t({ en: "The online backup has no room right now. Save a backup file instead. Your entries are safe on this phone.", hi: "ऑनलाइन बैकअप में अभी जगह नहीं है। बैकअप फ़ाइल सेव करो। एंट्री इस फ़ोन में सुरक्षित हैं।", bn: "অনলাইন ব্যাকআপে এখন জায়গা নেই। ব্যাকআপ ফাইল সেভ করো। এন্ট্রি এই ফোনে নিরাপদ।" });
    default: return remoteProblem(t, code);
  }
};

/** Show a new code, have its end typed back, then switch on. */
function CodeSetup({ onDone, change }: { onDone: () => void; change?: boolean }) {
  const t = useT(), [code] = useState(backupMakeCode), [step, setStep] = useState<"write" | "check">("write"), [typed, setTyped] = useState(""), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const groups = code.split("-"), last = groups.slice(-2).join("");
  const go = async () => {
    if (plain(typed) !== last) { setErr(t({ en: "This is not the end of the code. Look at your paper again.", hi: "यह कोड का आख़िरी हिस्सा नहीं है। अपना काग़ज़ फिर देखो।", bn: "এটা কোডের শেষ অংশ নয়। তোমার কাগজ আবার দেখো।" })); return; }
    setBusy(true); setErr(null);
    try { const r = await backupTurnOn(code, DEFAULT_RELAY); if (r.state === "problem") setErr(problem(t, r.detail)); else onDone(); } catch (e) { setErr(problem(t, codeOf(e))); }
    setBusy(false);
  };
  if (step === "write") return (
    <ReadBack onNo={onDone} onYes={() => setStep("check")} yesLabel={{ en: "I wrote it down", hi: "मैंने लिख लिया", bn: "আমি লিখে নিয়েছি" }} noLabel={{ en: "Not now", hi: "अभी नहीं", bn: "এখন না" }}
      say={t({ en: "Write this code on paper and keep it at home, not on this phone. If this phone is lost, only this code brings your shop back. If the code is lost too, nobody can open the backup, not even Tarazu. Show it to nobody.", hi: "यह कोड काग़ज़ पर लिखो और घर पर रखो, इस फ़ोन में नहीं। फ़ोन खो जाए तो सिर्फ़ यही कोड दुकान वापस लाएगा। कोड भी खो गया तो बैकअप कोई नहीं खोल सकता, तराज़ू भी नहीं। किसी को मत दिखाओ।", bn: "এই কোড কাগজে লিখে বাড়িতে রাখো, এই ফোনে নয়। ফোন হারালে শুধু এই কোডই দোকান ফিরিয়ে আনবে। কোডও হারালে ব্যাকআপ কেউ খুলতে পারবে না, তারাজুও না। কাউকে দেখিও না।" })}>
      <p className="grid grid-cols-2 gap-2 rounded-2xl border-2 border-gold bg-white p-3 pr-20 sm:grid-cols-4" data-testid="recovery-code" data-code={code}>{groups.map((g, i) => <b key={i} className="num py-1 text-center text-xl tracking-wider">{g}</b>)}</p>
      {change && <p className="font-semibold text-terracotta">{t({ en: "The old code stops working. Throw the old paper away.", hi: "पुराना कोड बंद हो जाएगा। पुराना काग़ज़ फेंक दो।", bn: "পুরনো কোড বন্ধ হয়ে যাবে। পুরনো কাগজ ফেলে দাও।" })}</p>}
    </ReadBack>
  );
  return (
    <ReadBack busy={busy} error={err} onNo={() => setStep("write")} onYes={go} yesLabel={{ en: "Yes, back up", hi: "हाँ, बैकअप लो", bn: "হ্যাঁ, ব্যাকআপ নাও" }} noLabel={{ en: "Show the code", hi: "कोड दिखाओ", bn: "কোড দেখাও" }}
      say={t({ en: "Now type the last 8 letters from your paper. Then a locked copy of the shop goes to the internet: only this code opens it. Tarazu's internet connection is switched on for this.", hi: "अब अपने काग़ज़ से आख़िरी 8 अक्षर लिखो। फिर दुकान की ताला लगी नक़ल इंटरनेट पर जाएगी: सिर्फ़ यही कोड उसे खोलेगा। इसके लिए तराज़ू का इंटरनेट कनेक्शन चालू होगा।", bn: "এবার কাগজ থেকে শেষ ৮টি অক্ষর লেখো। তারপর দোকানের তালা দেওয়া কপি ইন্টারনেটে যাবে: শুধু এই কোডেই খুলবে। এর জন্য তারাজুর ইন্টারনেট সংযোগ চালু হবে।" })}>
      <Field label={t({ en: "Last 8 letters", hi: "आख़िरी 8 अक्षर", bn: "শেষ ৮টি অক্ষর" })}><input data-testid="recovery-check" className={`${inputCls} num tracking-widest`} value={typed} onChange={(e) => { setTyped(e.target.value); setErr(null); }} autoCapitalize="characters" autoComplete="off" spellCheck={false} /></Field>
    </ReadBack>
  );
}

function saveFile(name: string, text: string) { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10_000); }

/** Owner's phone only. */
export default function BackupPanel() {
  const t = useT(), { nd } = useFmt(), b = useShop((s) => s.backup), online = useShop((s) => s.sync.online), away = useShop((s) => s.movedAway);
  const [setup, setSetup] = useState<"" | "new" | "change">(""), [off, setOff] = useState(false), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [saved, setSaved] = useState(false);
  if (!b || away) return null;
  const run = async (f: () => Promise<unknown>) => { setBusy(true); setErr(null); try { await f(); } catch (e) { setErr(problem(t, codeOf(e))); } setBusy(false); };
  const old = !!b.okAt && Date.now() - b.okAt > 2 * 86_400_000 && b.behind > 0;
  const line = b.busy ? { I: RefreshCw, c: "animate-spin text-gold-deep", x: t({ en: "Making the backup…", hi: "बैकअप बन रहा है…", bn: "ব্যাকআপ হচ্ছে…" }) }
    : b.problem ? { I: AlertTriangle, c: "text-terracotta", x: t({ en: "Backup needs attention.", hi: "बैकअप पर ध्यान दो।", bn: "ব্যাকআপে নজর দাও।" }) + " " + problem(t, b.problem) }
    : !b.okAt ? { I: Clock, c: "text-gold-deep", x: t({ en: "No backup yet. It starts when there is internet.", hi: "अभी कोई बैकअप नहीं। इंटरनेट मिलते ही शुरू होगा।", bn: "এখনও ব্যাকআপ হয়নি। ইন্টারনেট পেলেই শুরু হবে।" }) }
    : old ? { I: AlertTriangle, c: "text-terracotta", x: t({ en: `Backup needs attention. The last one is from ${when(b.okAt, t)}. Connect to the internet and press Back up now.`, hi: `बैकअप पर ध्यान दो। आख़िरी ${when(b.okAt, t)} का है। इंटरनेट से जुड़ो और अभी बैकअप लो दबाओ।`, bn: `ব্যাকআপে নজর দাও। শেষটা ${when(b.okAt, t)}-এর। ইন্টারনেটে যুক্ত হয়ে এখনই ব্যাকআপ নাও চাপো।` }) }
    : b.behind > 0 ? { I: online ? Clock : CloudOff, c: "text-gold-deep", x: t({ en: `Last backup completed ${when(b.okAt, t)}. ${b.behind === 1 ? "1 newer entry is" : `${nd(String(b.behind))} newer entries are`} only on this phone.`, hi: `आख़िरी बैकअप ${when(b.okAt, t)} को पूरा हुआ। ${nd(String(b.behind))} नई एंट्री सिर्फ़ इस फ़ोन में हैं।`, bn: `শেষ ব্যাকআপ ${when(b.okAt, t)}-এ হয়েছে। ${nd(String(b.behind))}টি নতুন এন্ট্রি শুধু এই ফোনে।` }) }
    : { I: CheckCircle2, c: "text-verdigris", x: t({ en: `Last backup completed ${when(b.okAt, t)}. Every entry is in it.`, hi: `आख़िरी बैकअप ${when(b.okAt, t)} को पूरा हुआ। हर एंट्री उसमें है।`, bn: `শেষ ব্যাকআপ ${when(b.okAt, t)}-এ হয়েছে। সব এন্ট্রি তাতে আছে।` }) };
  return (
    <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4" data-testid="backup-panel" aria-labelledby="bk-h">
      <h2 id="bk-h" className="flex items-center gap-2 text-xl font-semibold"><ShieldCheck size={22} className="text-ink-3" />{t({ en: "If this phone is lost", hi: "अगर यह फ़ोन खो जाए", bn: "যদি এই ফোন হারায়" })}</h2>
      {setup ? <CodeSetup change={setup === "change"} onDone={() => setSetup("")} /> : !b.on ? <>
        <p className="text-ink-2">{t({ en: "Right now your shop is only on this phone. A locked backup lets you get everything back on a new phone. It is off until you switch it on.", hi: "अभी आपकी दुकान सिर्फ़ इस फ़ोन में है। ताला लगा बैकअप नए फ़ोन पर सब वापस ला सकता है। जब तक आप चालू न करो, यह बंद है।", bn: "এখন তোমার দোকান শুধু এই ফোনে। তালা দেওয়া ব্যাকআপ নতুন ফোনে সব ফিরিয়ে আনতে পারে। তুমি চালু না করা পর্যন্ত এটা বন্ধ।" })}</p>
        <button className="btn btn-gold" data-testid="backup-on" onClick={() => setSetup("new")}><KeyRound size={20} />{t({ en: "Switch on the locked backup", hi: "ताला लगा बैकअप चालू करो", bn: "তালা দেওয়া ব্যাকআপ চালু করো" })}</button>
      </> : <>
        <p role="status" data-testid="backup-line" data-behind={b.behind} className="flex items-start gap-2 text-lg font-semibold"><line.I size={24} className={`mt-0.5 shrink-0 ${line.c}`} /><span>{line.x}</span></p><Speak text={line.x} className="justify-self-start" />
        <button className="btn btn-gold" data-testid="backup-now" disabled={b.busy || busy} onClick={() => void run(backupNow)}><RefreshCw size={20} className={b.busy ? "animate-spin" : ""} />{t({ en: "Back up now", hi: "अभी बैकअप लो", bn: "এখনই ব্যাকআপ নাও" })}</button>
        <button className="btn btn-ink" data-testid="backup-file" disabled={busy} onClick={() => void run(async () => { saveFile(`tarazu-locked-backup-${new Date().toISOString().slice(0, 10)}.json`, await backupDownload()); setSaved(true); })}><Download size={20} />{t({ en: "Save a locked backup file", hi: "ताला लगी बैकअप फ़ाइल सेव करो", bn: "তালা দেওয়া ব্যাকআপ ফাইল সেভ করো" })}</button>
        {saved && <p role="status" className="font-semibold">{t({ en: "Saved to Downloads. Copy it to another place. It opens only with your recovery code.", hi: "डाउनलोड में सेव हुई। इसे किसी और जगह भी रखो। यह सिर्फ़ आपके कोड से खुलेगी।", bn: "ডাউনলোডে সেভ হয়েছে। অন্য জায়গাতেও রাখো। শুধু তোমার কোডেই খুলবে।" })}</p>}
        <p className="flex items-start gap-2 text-sm text-ink-3"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{t({ en: "Backups run by themselves only while this app is open and there is internet. A lost phone comes back as it was at the last completed backup; helpers' phones add the entries they still have.", hi: "बैकअप अपने आप सिर्फ़ तब चलता है जब ऐप खुला हो और इंटरनेट हो। खोया फ़ोन आख़िरी पूरे बैकअप तक वापस आता है; हेल्पर के फ़ोन अपनी बची एंट्री जोड़ देते हैं।", bn: "ব্যাকআপ নিজে থেকে চলে শুধু অ্যাপ খোলা আর ইন্টারনেট থাকলে। হারানো ফোন শেষ সম্পূর্ণ ব্যাকআপ পর্যন্ত ফেরে; সহকারীদের ফোন তাদের কাছে থাকা এন্ট্রি যোগ করে।" })}</p>
        <details className="rounded-xl border border-line p-3"><summary className="flex min-h-12 cursor-pointer items-center font-bold text-ink-2">{t({ en: "Lost the code, or switch off", hi: "कोड खो गया, या बंद करना है", bn: "কোড হারিয়েছে, বা বন্ধ করতে চাও" })}</summary>
          {off ? <ReadBack busy={busy} error={err} onNo={() => setOff(false)} onYes={() => void run(async () => { await backupTurnOff(); setOff(false); })} yesLabel={{ en: "Yes, delete it", hi: "हाँ, मिटा दो", bn: "হ্যাঁ, মুছে দাও" }} noLabel={{ en: "No, keep it", hi: "नहीं, रहने दो", bn: "না, থাক" }}
            say={t({ en: "Switch the backup off and delete every online copy? If this phone is lost after that, the shop cannot be brought back.", hi: "बैकअप बंद करके इंटरनेट की हर नक़ल मिटा दें? उसके बाद फ़ोन खोया तो दुकान वापस नहीं आ सकती।", bn: "ব্যাকআপ বন্ধ করে ইন্টারনেটের সব কপি মুছে দেবে? তারপর ফোন হারালে দোকান আর ফেরানো যাবে না।" })} />
            : <div className="grid gap-2"><button className="btn btn-ghost" data-testid="backup-newcode" onClick={() => setSetup("change")}><KeyRound size={20} />{t({ en: "Make a new code", hi: "नया कोड बनाओ", bn: "নতুন কোড বানাও" })}</button><button className="btn btn-ghost" data-testid="backup-off" onClick={() => setOff(true)}><X size={20} />{t({ en: "Switch off and delete", hi: "बंद करो और मिटाओ", bn: "বন্ধ করে মুছে দাও" })}</button></div>}
        </details>
      </>}
      {err && !off && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
    </section>
  );
}

/** After a move: what the owner should look at once, and entries that the old phone handed over. */
export function MovedNotes() {
  const t = useT(), { nd } = useFmt(), lang = useStore((s) => s.lang), here = useShop((s) => s.movedHere), held = useShop((s) => s.held), away = useShop((s) => s.movedAway), toSend = useShop((s) => s.remote?.toSend ?? 0);
  const [list, setList] = useState<Ev[]>([]), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (held.count) void heldEntries().then((l) => setList(l.filter((h) => h.why !== "hidden").map((h) => h.ev as Ev))); else setList([]); }, [held.count]);
  if (away) { const say = t({ en: `This shop is on another phone now. Nothing new can be written here. ${away.left ? `${away.left === 1 ? "1 entry" : `${nd(String(away.left))} entries`} from this phone not in the backup: ${toSend ? "waiting for internet to go" : "sent"} to the new phone. The owner decides there.` : "This phone had nothing that the new phone does not have."}`, hi: `यह दुकान अब दूसरे फ़ोन पर है। यहाँ कुछ नया नहीं लिख सकते। ${away.left ? `इस फ़ोन की ${nd(String(away.left))} एंट्री जो बैकअप में नहीं थीं, नए फ़ोन को ${toSend ? "भेजने के लिए इंटरनेट का इंतज़ार है" : "भेज दी हैं"}। मालिक वहाँ फ़ैसला करेगा।` : "इस फ़ोन में ऐसा कुछ नहीं था जो नए फ़ोन में न हो।"}`, bn: `এই দোকান এখন অন্য ফোনে। এখানে নতুন কিছু লেখা যাবে না। ${away.left ? `এই ফোনের ${nd(String(away.left))}টি এন্ট্রি ব্যাকআপে ছিল না, নতুন ফোনে ${toSend ? "পাঠাতে ইন্টারনেটের অপেক্ষা" : "পাঠানো হয়েছে"}। মালিক সেখানে ঠিক করবেন।` : "এই ফোনে এমন কিছু ছিল না যা নতুন ফোনে নেই।"}` });
    return <section className="card grid gap-3 border-2 border-terracotta p-4" data-testid="moved-away"><h2 className="flex items-center gap-2 text-xl font-semibold"><Smartphone size={22} className="text-terracotta" />{t({ en: "The shop moved to another phone", hi: "दुकान दूसरे फ़ोन पर चली गई", bn: "দোকান অন্য ফোনে চলে গেছে" })}</h2><p className="font-semibold">{say}</p><Speak text={say} className="justify-self-start" /></section>; }
  const names = (e: Ev) => { try { const b = getCore()?.book; return b ? describe(e, b, lang, nd).title : e.data.k; } catch { return e.data?.k ?? "?"; } };
  return <>
    {here && !here.seen && (() => { const say = t({ en: `Your shop is on this phone now, as it was on ${when(here.from, t)}. Look at the list of phones below: remove any phone that should not be there, and check what each helper may do.`, hi: `आपकी दुकान अब इस फ़ोन पर है, जैसी ${when(here.from, t)} को थी। नीचे फ़ोन की सूची देखो: जो नहीं होना चाहिए उसे हटाओ, और देखो हर हेल्पर क्या कर सकता है।`, bn: `তোমার দোকান এখন এই ফোনে, যেমন ${when(here.from, t)}-এ ছিল। নিচে ফোনের তালিকা দেখো: যেটা থাকা উচিত নয় সরাও, আর দেখো কোন সহকারী কী করতে পারে।` });
      return <section className="card grid gap-3 border-2 border-gold p-4" data-testid="moved-here"><p className="font-semibold">{say}</p><Speak text={say} className="justify-self-start" /><button className="btn btn-yes" onClick={() => void movedHereSeen()}><CheckCircle2 size={20} />{t({ en: "I looked", hi: "देख लिया", bn: "দেখে নিয়েছি" })}</button></section>; })()}
    {held.count > 0 && <section className="card grid gap-3 border-2 border-gold p-4" data-testid="held-entries">
      <ReadBack busy={busy} error={err} yesLabel={{ en: "Yes, add", hi: "हाँ, जोड़ो", bn: "হ্যাঁ, যোগ করো" }} noLabel={{ en: "No, leave out", hi: "नहीं, छोड़ दो", bn: "না, বাদ দাও" }}
        onNo={() => { setBusy(true); void answerHeld(false).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false)); }} onYes={() => { setBusy(true); void answerHeld(true).catch((e) => setErr((e as Error).message)).finally(() => setBusy(false)); }}
        say={t({ en: held.count === 1 ? "1 entry came from another phone and is not in your book yet. It may be from your old phone. If you wrote it, add it." : `${nd(String(held.count))} entries came from another phone and are not in your book yet. They may be from your old phone. If you wrote them, add them.`, hi: `${nd(String(held.count))} एंट्री दूसरे फ़ोन से आई हैं और अभी बही में नहीं हैं। शायद आपके पुराने फ़ोन की हैं। आपने लिखी थीं तो जोड़ो।`, bn: `${nd(String(held.count))}টি এন্ট্রি অন্য ফোন থেকে এসেছে, এখনও খাতায় নেই। হয়তো তোমার পুরনো ফোনের। তুমি লিখে থাকলে যোগ করো।` })}>
        <ul className="max-h-72 overflow-y-auto rounded-xl border border-line bg-white p-3">{list.slice(0, 100).map((e, i) => <li key={e?.id ?? i} className="border-b border-line py-2 last:border-0"><b>{names(e)}</b><span className="block text-sm text-ink-3">{e?.at ? when(e.at, t) : ""} · {e?.deviceName}</span></li>)}</ul>
      </ReadBack></section>}
    {held.hidden > 0 && <p className="rounded-xl bg-gold-2/25 p-3 font-semibold" data-testid="held-hidden">{t({ en: `${nd(String(held.hidden))} supplier payments were written after the last backup, but only the old phone has them in full. If you do not find that phone, write them again.`, hi: `${nd(String(held.hidden))} सप्लायर पेमेंट आख़िरी बैकअप के बाद लिखे गए थे, पर पूरे सिर्फ़ पुराने फ़ोन में हैं। वह फ़ोन न मिले तो फिर से लिखो।`, bn: `${nd(String(held.hidden))}টি সাপ্লায়ার পেমেন্ট শেষ ব্যাকআপের পরে লেখা, কিন্তু পুরোটা শুধু পুরনো ফোনে আছে। সেই ফোন না পেলে আবার লেখো।` })}</p>}
  </>;
}

/** New phone, first screen: get the shop back with the recovery code. */
export function RestoreShop({ deviceName }: { deviceName: string }) {
  const t = useT(), { nd } = useFmt(), [url, setUrl] = useState(DEFAULT_RELAY), [code, setCode] = useState(""), [file, setFile] = useState<{ name: string; text: string } | null>(null), [found, setFound] = useState<Found | null>(null), [o, setO] = useState<Opened | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<{ x: string; code: string } | null>(null), [step, setStep] = useState("");
  const fail = (e: unknown) => setErr({ x: problem(t, codeOf(e)), code: codeOf(e) });
  const open = async (f: Found, v?: number) => { setFound(f); setO(await restoreOpen(f, v)); };
  const look = async () => { setBusy(true); setErr(null); setO(null); setFound(null); try { await open(await restoreFind({ code, url, file: file?.text })); } catch (e) { fail(e); } setBusy(false); };
  const go = async () => { if (!o) return; setBusy(true); setErr(null); try { await restoreHere(o, deviceName, (n, all) => setStep(`${n} / ${all}`)); useStore.getState().initPrefs(); } catch (e) { fail(e); if (["damaged", "newer_backup"].includes(codeOf(e))) setO(null); } setBusy(false); setStep(""); };
  const earlier = err?.code === "damaged" && found && !found.file ? found.versions.filter((v) => v.version < (o?.version ?? found.seen)) : [];
  if (o) { const m = o.manifest;
    return <ReadBack busy={busy} error={err?.x} onNo={() => { setO(null); setErr(null); }} onYes={go} yesLabel={{ en: "Yes, bring it here", hi: "हाँ, यहाँ लाओ", bn: "হ্যাঁ, এখানে আনো" }} noLabel={{ en: "No", hi: "नहीं", bn: "না" }}
      say={t({ en: `${m.shopName}: ${nd(String(m.count))} entries, as of ${when(m.at, t)}. Bring the shop to this phone? The old phone will stop being the main phone.`, hi: `${m.shopName}: ${nd(String(m.count))} एंट्री, ${when(m.at, t)} तक। दुकान इस फ़ोन पर लाएँ? पुराना फ़ोन मुख्य फ़ोन नहीं रहेगा।`, bn: `${m.shopName}: ${nd(String(m.count))}টি এন্ট্রি, ${when(m.at, t)} পর্যন্ত। দোকান এই ফোনে আনবে? পুরনো ফোন আর প্রধান ফোন থাকবে না।` })}>
      {busy && <p role="status" className="flex items-center gap-2 font-semibold"><Loader2 size={20} className="animate-spin" />{t({ en: "Bringing the shop here. Keep the app open.", hi: "दुकान यहाँ आ रही है। ऐप खुला रखो।", bn: "দোকান এখানে আসছে। অ্যাপ খোলা রাখো।" })} <span className="num">{step}</span></p>}
    </ReadBack>; }
  return (
    <div className="grid gap-3" data-testid="restore-shop">
      <Field label={t({ en: "Recovery code from your paper", hi: "आपके काग़ज़ वाला कोड", bn: "তোমার কাগজের কোড" })}><textarea id="rs-code" data-testid="restore-code" rows={3} className={`${inputCls} num py-2 tracking-wider`} value={code} onChange={(e) => { setCode(e.target.value); setErr(null); }} autoCapitalize="characters" autoComplete="off" spellCheck={false} /></Field>
      {err && <p role="alert" className="font-semibold text-terracotta">{err.x}</p>}
      {earlier.slice(0, 5).map((v) => <button key={v.version} type="button" className="btn btn-ghost" disabled={busy} onClick={async () => { setBusy(true); setErr(null); try { await open(found!, v.version); } catch (e) { fail(e); } setBusy(false); }}><Clock size={20} />{t({ en: `Use the earlier one from ${when(v.at, t)}`, hi: `${when(v.at, t)} वाला इस्तेमाल करो`, bn: `${when(v.at, t)}-এর আগেরটা ব্যবহার করো` })}</button>)}
      <button type="button" className="btn btn-gold" data-testid="restore-find" disabled={busy || !code.trim()} onClick={look}>{busy ? <Loader2 size={20} className="animate-spin" /> : <KeyRound size={20} />}{t({ en: "Find my shop", hi: "मेरी दुकान ढूँढो", bn: "আমার দোকান খোঁজো" })}</button>
      <label className="btn btn-ghost cursor-pointer"><Upload size={20} />{file ? file.name.slice(0, 30) : t({ en: "I have a backup file", hi: "मेरे पास बैकअप फ़ाइल है", bn: "আমার কাছে ব্যাকআপ ফাইল আছে" })}<input type="file" tabIndex={-1} accept="application/json,.json" className="sr-only" data-testid="restore-file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setFile({ name: f.name, text: await f.text() }); setErr(null); }} /></label>
      <details className="rounded-xl border border-line px-3"><summary className="flex min-h-12 cursor-pointer items-center font-bold">{t({ en: "Use another address", hi: "दूसरा पता इस्तेमाल करो", bn: "অন্য ঠিকানা ব্যবহার করো" })}</summary>
        <Field label={t({ en: "Address (only if you were given one)", hi: "पता (सिर्फ़ अगर आपको दिया गया हो)", bn: "ঠিকানা (শুধু যদি তোমাকে দেওয়া হয়ে থাকে)" })}><input data-testid="restore-url" className={`${inputCls} mb-3`} value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoCapitalize="none" spellCheck={false} /></Field></details>
      <p className="text-sm">{t({ en: "Internet is needed once. Nothing changes until you say yes.", hi: "एक बार इंटरनेट चाहिए। आपके हाँ कहने तक कुछ नहीं बदलता।", bn: "একবার ইন্টারনেট লাগবে। তুমি হ্যাঁ না বলা পর্যন্ত কিছু বদলায় না।" })}</p>
    </div>
  );
}
