"use client";
// The internet connection, for phones that are far apart. The owner switches it on, makes an invitation and says yes to a new phone.
// Plain words here; the technical facts are behind "Details for support".
import { useEffect, useState } from "react";
import { AlertTriangle, CheckCircle2, Clock, CloudOff, Globe, Loader2, RefreshCw, Send, ShieldOff, UserPlus, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { DEFAULT_RELAY } from "@/lib/relay";
import { remoteAnswer, remoteForgetJoin, remoteInvite, remoteTurnOff, remoteTurnOn, syncAll, useShop } from "@/core/ledger/client";
import { useBook } from "@/core/ledger/hooks";
import type { HubJoin } from "@/core/ledger/hub";
import { Speak } from "@/components/ui";
import { CodeBox } from "./CodeBox";
import { Field, inputCls, ReadBack } from "./primitives";

type T = ReturnType<typeof useT>;
/** Every reason a person can meet, in words they can act on. */
export const remoteProblem = (t: T, code: string | undefined) => {
  switch (code) {
    case "code_used": return t({ en: "This code was already used. Ask the owner for a new one.", hi: "यह कोड पहले इस्तेमाल हो चुका है। मालिक से नया माँगो।", bn: "এই কোড আগেই ব্যবহার হয়েছে। মালিকের কাছে নতুন চাও।" });
    case "code_expired": return t({ en: "This code has expired. Ask the owner for a new one.", hi: "यह कोड पुराना हो गया। मालिक से नया माँगो।", bn: "এই কোডের সময় শেষ। মালিকের কাছে নতুন চাও।" });
    case "bad_code": return t({ en: "This code is not right. Check it, or ask the owner for a new one.", hi: "यह कोड सही नहीं है। फिर देखो, या मालिक से नया माँगो।", bn: "এই কোড ঠিক নয়। আবার দেখো, বা মালিকের কাছে নতুন চাও।" });
    case "owner_said_no": return t({ en: "The owner did not allow this phone.", hi: "मालिक ने इस फ़ोन को अनुमति नहीं दी।", bn: "মালিক এই ফোনকে অনুমতি দেননি।" });
    case "bad_address": return t({ en: "This address is not right. It must start with https://", hi: "यह पता सही नहीं है। यह https:// से शुरू होना चाहिए।", bn: "এই ঠিকানা ঠিক নয়। এটি https:// দিয়ে শুরু হতে হবে।" });
    case "slow_down": case "try_later": case "relay_full": case "box_full": return t({ en: "The internet connection is busy. Everything is saved on this phone and will be sent later by itself.", hi: "इंटरनेट कनेक्शन अभी व्यस्त है। सब इस फ़ोन में सेव है और बाद में अपने आप जाएगा।", bn: "ইন্টারনেট সংযোগ এখন ব্যস্ত। সব এই ফোনে সেভ আছে, পরে নিজে থেকেই যাবে।" });
    default: return t({ en: "Could not connect. Check the internet and try again. Nothing is lost.", hi: "जुड़ नहीं पाया। इंटरनेट देखो और फिर कोशिश करो। कुछ नहीं खोया।", bn: "জোড়া লাগেনি। ইন্টারনেট দেখো, আবার চেষ্টা করো। কিছু হারায়নি।" });
  }
};
const codeOf = (e: unknown) => (e as { code?: string }).code || (e as Error).message;
const when = (ts: number | null | undefined, t: T) => (ts ? new Date(ts).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : t({ en: "never", hi: "कभी नहीं", bn: "কখনো না" }));

function JoinRequest({ j }: { j: HubJoin }) {
  const t = useT(), known = !!j.known, [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const say = known ? t({ en: `${j.name} ("${j.deviceName}") joined the shop after your last backup. Is this your helper? Allow the phone again?`, hi: `${j.name} ("${j.deviceName}") आपके आख़िरी बैकअप के बाद जुड़ा था। क्या यह आपका हेल्पर है? फ़ोन को फिर अनुमति दें?`, bn: `${j.name} ("${j.deviceName}") তোমার শেষ ব্যাকআপের পরে যোগ দিয়েছিল। এ কি তোমার সহকারী? ফোনকে আবার অনুমতি দেবে?` })
    : t({ en: `${j.name} wants to join from "${j.deviceName}". The number ${j.check.split("").join(" ")} must be on that phone too. Allow it?`, hi: `${j.name} "${j.deviceName}" से जुड़ना चाहता है। उस फ़ोन पर भी नंबर ${j.check.split("").join(" ")} होना चाहिए। अनुमति दें?`, bn: `${j.name} "${j.deviceName}" থেকে যোগ দিতে চায়। ওই ফোনেও ${j.check.split("").join(" ")} নম্বর থাকতে হবে। অনুমতি দেবে?` });
  const answer = async (yes: boolean) => { setBusy(true); setErr(null); try { await remoteAnswer(j.pub, yes); } catch (e) { setErr(remoteProblem(t, codeOf(e))); } setBusy(false); };
  return (
    <div data-testid="join-request" className="rounded-2xl border-2 border-gold p-3">
      <ReadBack say={say} busy={busy} error={err} onNo={() => void answer(false)} onYes={() => void answer(true)} yesLabel={{ en: "Yes, allow", hi: "हाँ, जोड़ो", bn: "হ্যাঁ, যোগ করো" }} noLabel={{ en: "No, refuse", hi: "नहीं, मना करो", bn: "না, মানা করো" }}>
        {!known && <><p className="num text-center text-4xl font-bold tracking-[0.2em]" data-testid="owner-check">{j.check}</p>
        <p className="text-sm text-ink-2">{t({ en: "Call the helper and compare. If the number is different, say no.", hi: "हेल्पर को फ़ोन करके मिलाओ। नंबर अलग हो तो मना करो।", bn: "সহকারীকে ফোন করে মিলিয়ে নাও। নম্বর আলাদা হলে না বলো।" })}</p></>}
      </ReadBack>
    </div>
  );
}

function Invite() {
  const t = useT(), joins = useShop((s) => s.remote?.joins.length ?? 0);
  const [customers, setCustomers] = useState(true), [open, setOpen] = useState(false), [inv, setInv] = useState<Awaited<ReturnType<typeof remoteInvite>> | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null), [left, setLeft] = useState(0);
  useEffect(() => { if (!inv) return; const f = () => { const ms = inv.expiresAt - Date.now(); if (ms <= 0) setInv(null); else setLeft(Math.ceil(ms / 60_000)); }; f(); const id = setInterval(f, 5000); return () => clearInterval(id); }, [inv]);
  useEffect(() => { if (joins) { setInv(null); setOpen(false); } }, [joins]);
  // while an invitation is open the owner is waiting: look for the new phone often
  useEffect(() => { if (!inv) return; const id = setInterval(() => { if (document.visibilityState === "visible") void syncAll(); }, 6000); return () => clearInterval(id); }, [inv]);
  const make = async () => { setBusy(true); setErr(null); try { setInv(await remoteInvite(customers ? [] : ["edit_customer"])); } catch (e) { setErr(remoteProblem(t, codeOf(e))); } setBusy(false); };
  if (!open) return <button className="btn btn-gold" data-testid="remote-add" onClick={() => setOpen(true)}><UserPlus size={20} />{t({ en: "Add a helper far away", hi: "दूर का हेल्पर जोड़ो", bn: "দূরের সহকারী যোগ করো" })}</button>;
  return (
    <div className="grid gap-3 rounded-2xl border border-line p-3">
      {!inv && <>
        <button type="button" role="switch" aria-checked={customers} onClick={() => setCustomers(!customers)} className={`flex min-h-14 items-center gap-3 rounded-2xl border-2 px-4 py-2 text-left font-bold ${customers ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>
          {customers ? <CheckCircle2 size={24} className="shrink-0 text-verdigris" /> : <X size={24} className="shrink-0 text-terracotta" />}<span>{customers ? t({ en: "This helper may add and change customers", hi: "यह हेल्पर ग्राहक जोड़ और बदल सकता है", bn: "এই সহকারী গ্রাহক যোগ ও বদল করতে পারবে" }) : t({ en: "This helper may not add or change customers", hi: "यह हेल्पर ग्राहक नहीं जोड़ या बदल सकता", bn: "এই সহকারী গ্রাহক যোগ বা বদল করতে পারবে না" })}</span></button>
        <button className="btn btn-gold" data-testid="remote-invite" disabled={busy} onClick={make}>{busy ? <Loader2 size={20} className="animate-spin" /> : <Send size={20} />}{t({ en: "Make the code", hi: "कोड बनाओ", bn: "কোড বানাও" })}</button></>}
      {inv && <>
        <p className="font-semibold">{t({ en: `Show or send this code to your helper only. It works once, for ${left} minutes. Keep this page open.`, hi: `यह कोड सिर्फ़ अपने हेल्पर को दिखाओ या भेजो। यह एक बार चलेगा, ${left} मिनट तक। यह पन्ना खुला रखो।`, bn: `এই কোড শুধু তোমার সহকারীকে দেখাও বা পাঠাও। একবারই চলবে, ${left} মিনিট। এই পাতা খোলা রাখো।` })}</p>
        <CodeBox id="invite" code={inv.qr} label={t({ en: "Scan this on the helper's phone", hi: "हेल्पर के फ़ोन पर इसे स्कैन करो", bn: "সহকারীর ফোনে এটা স্ক্যান করো" })} />
        <p className="text-sm text-ink-2">{t({ en: "Or read this out, to be typed on the other phone:", hi: "या यह पढ़कर बताओ, दूसरे फ़ोन पर लिखना है:", bn: "অথবা এটা পড়ে শোনাও, অন্য ফোনে লিখতে হবে:" })}</p>
        <p className="num rounded-xl bg-white p-3 text-center text-xl font-bold [overflow-wrap:anywhere]" data-testid="invite-text">{inv.text}</p></>}
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
      <button className="btn btn-ghost" onClick={() => { setInv(null); setOpen(false); }}><X size={20} />{t({ en: "Close", hi: "बंद करो", bn: "বন্ধ করো" })}</button>
    </div>
  );
}

function TurnOn() {
  const t = useT(), [ask, setAsk] = useState(false), [url, setUrl] = useState(DEFAULT_RELAY), [busy, setBusy] = useState(false), [err, setErr] = useState<string | null>(null);
  const go = async () => { setBusy(true); setErr(null); try { await remoteTurnOn(url); } catch (e) { setErr(remoteProblem(t, codeOf(e))); } setBusy(false); };
  if (!ask) return <button className="btn btn-gold" data-testid="remote-on" onClick={() => setAsk(true)}><Globe size={20} />{t({ en: "Use the internet when phones are apart", hi: "फ़ोन दूर हों तो इंटरनेट से जोड़ो", bn: "ফোন দূরে থাকলে ইন্টারনেট দিয়ে জোড়ো" })}</button>;
  return (
    <ReadBack busy={busy} error={err} onNo={() => setAsk(false)} onYes={go} yesLabel={{ en: "Yes, switch on", hi: "हाँ, चालू करो", bn: "হ্যাঁ, চালু করো" }} noLabel={{ en: "Not now", hi: "अभी नहीं", bn: "এখন না" }}
      say={t({ en: "Changes will travel between your phones over the internet, locked so that only your own phones can read them. Selling still works without internet. This phone stays the main phone: helpers' entries count when this phone has received them.", hi: "आपके फ़ोन के बीच बदलाव इंटरनेट से जाएँगे, ताला लगाकर, ताकि सिर्फ़ आपके अपने फ़ोन पढ़ सकें। बिना इंटरनेट भी बिक्री चलेगी। यह फ़ोन मुख्य फ़ोन रहेगा: हेल्पर की एंट्री तब पक्की होगी जब इस फ़ोन तक पहुँचेगी।", bn: "তোমার ফোনগুলোর মধ্যে বদল ইন্টারনেটে যাবে, তালা দেওয়া, যাতে শুধু তোমার নিজের ফোনই পড়তে পারে। ইন্টারনেট ছাড়াও বিক্রি চলবে। এই ফোনই প্রধান ফোন থাকবে: সহকারীর এন্ট্রি তখনই পাকা হবে যখন এই ফোনে পৌঁছাবে।" })}>
      <details className="rounded-xl border border-line p-3"><summary className="flex min-h-12 cursor-pointer items-center font-bold text-ink-2">{t({ en: "Use another address", hi: "दूसरा पता इस्तेमाल करो", bn: "অন্য ঠিকানা ব্যবহার করো" })}</summary>
        <Field label={t({ en: "Address (only if you were given one)", hi: "पता (सिर्फ़ अगर आपको दिया गया हो)", bn: "ঠিকানা (শুধু যদি তোমাকে দেওয়া হয়ে থাকে)" })}><input data-testid="remote-url" className={inputCls} value={url} onChange={(e) => setUrl(e.target.value)} inputMode="url" autoCapitalize="none" spellCheck={false} /></Field></details>
    </ReadBack>
  );
}

/** Phones & backup: the state of the internet connection, in words, and what can be done about it. */
export default function RemotePanel() {
  const t = useT(), mode = useShop((s) => s.creds?.mode), r = useShop((s) => s.remote), s = useShop((x) => x.sync), book = useBook(), [off, setOff] = useState(false), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const owner = mode === "hub"; if (mode !== "hub" && mode !== "peer") return null;
  if ((!owner && !r) || r?.status === "moved") return null;
  const on = !!r && r.status !== "off", trouble = on && (r.reachable === false || !!r.detail), conflicts = book?.conflicts.filter((c) => c.open).length ?? 0, unsent = s.pending - s.atRelay;
  const line = !on ? null : r.status === "revoked" ? { I: ShieldOff, c: "text-terracotta", x: t({ en: "This phone's access was removed by the owner. Your own entries are still here. Ask the owner to allow it again.", hi: "मालिक ने इस फ़ोन की अनुमति हटा दी। आपकी एंट्री यहीं हैं। मालिक से फिर अनुमति माँगो।", bn: "মালিক এই ফোনের অনুমতি সরিয়েছেন। তোমার এন্ট্রি এখানেই আছে। মালিকের কাছে আবার অনুমতি চাও।" }) }
    : r.busy ? { I: RefreshCw, c: "animate-spin text-gold-deep", x: t({ en: "Syncing changes…", hi: "बदलाव भेज रहे हैं…", bn: "বদল পাঠানো হচ্ছে…" }) }
    : r.reachable === false || !s.online ? { I: CloudOff, c: "text-gold-deep", x: t({ en: "Waiting for internet. Keep working: everything is saved on this phone.", hi: "इंटरनेट का इंतज़ार। काम चलाते रहो: सब इस फ़ोन में सेव है।", bn: "ইন্টারনেটের অপেক্ষা। কাজ চালিয়ে যাও: সব এই ফোনে সেভ আছে।" }) }
    : r.detail ? { I: Clock, c: "text-gold-deep", x: remoteProblem(t, r.detail === "unknown_phone" ? undefined : r.detail) }
    : !owner && s.atRelay > 0 ? { I: Clock, c: "text-gold-deep", x: t({ en: `${s.atRelay} entries are sent. They count for the shop when the owner's phone comes online.`, hi: `${s.atRelay} एंट्री भेज दी हैं। मालिक का फ़ोन ऑनलाइन आने पर दुकान में पक्की होंगी।`, bn: `${s.atRelay}টি এন্ট্রি পাঠানো হয়েছে। মালিকের ফোন অনলাইন হলে দোকানে পাকা হবে।` }) }
    // "synced" is said only when it is known: nothing waiting, nothing refused, and the relay answered since the app was opened
    : (owner ? r.toSend : unsent) > 0 ? { I: Clock, c: "text-gold-deep", x: t({ en: "Saved on this phone, not sent yet. It goes by itself.", hi: "इस फ़ोन में सेव है, अभी भेजा नहीं। अपने आप जाएगा।", bn: "এই ফোনে সেভ আছে, এখনও পাঠানো হয়নি। নিজে থেকেই যাবে।" }) }
    : !owner && s.rejected > 0 ? { I: AlertTriangle, c: "text-terracotta", x: t({ en: `${s.rejected} entries were not accepted by the owner's phone. See them in History.`, hi: `${s.rejected} एंट्री मालिक के फ़ोन ने नहीं मानी। हिसाब में देखो।`, bn: `${s.rejected}টি এন্ট্রি মালিকের ফোন নেয়নি। হিসাব-এ দেখো।` }) }
    : r.reachable === null ? { I: Clock, c: "text-gold-deep", x: t({ en: "Saved on this phone. Checking the connection…", hi: "इस फ़ोन में सेव है। कनेक्शन देख रहे हैं…", bn: "এই ফোনে সেভ আছে। সংযোগ দেখা হচ্ছে…" }) }
    : { I: CheckCircle2, c: "text-verdigris", x: t({ en: "Connected. Everything is saved and synced.", hi: "जुड़ा है। सब सेव और सिंक है।", bn: "যুক্ত আছে। সব সেভ ও সিঙ্ক হয়েছে।" }) };
  const row = (k: string, label: string, v: string | number, warn = false) => <li key={k} data-remote={k} className="flex items-center justify-between gap-3 border-b border-line py-2 last:border-0"><span className="text-ink-2">{label}</span><b className={`num text-right ${warn ? "text-terracotta" : ""}`}>{v}</b></li>;
  return (
    <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4" data-testid="remote-panel" aria-labelledby="rm-h">
      <h2 id="rm-h" className="flex items-center gap-2 text-xl font-semibold"><Globe size={22} className="text-ink-3" />{t({ en: "When phones are far apart", hi: "जब फ़ोन दूर हों", bn: "যখন ফোন দূরে" })}</h2>
      {!on && <><p className="text-ink-2">{t({ en: "You at home, helpers at the shop, each on their own internet. It is off now, and nothing is sent.", hi: "आप घर पर, हेल्पर दुकान पर, सबका अपना इंटरनेट। अभी बंद है और कुछ नहीं भेजा जाता।", bn: "তুমি বাড়িতে, সহকারীরা দোকানে, সবার আলাদা ইন্টারনেট। এখন বন্ধ আছে, কিছু পাঠানো হয় না।" })}</p>{owner && <TurnOn />}</>}
      {on && r.joins.map((j) => <JoinRequest key={j.pub} j={j} />)}
      {on && line && <><p role="status" data-testid="remote-line" className="flex items-start gap-2 text-lg font-semibold"><line.I size={24} className={`mt-0.5 shrink-0 ${line.c}`} /><span>{line.x}</span></p><Speak text={line.x} className="justify-self-start" />
        <ul>
          {row("last", t({ en: "Last synced", hi: "आख़िरी सिंक", bn: "শেষ সিঙ্ক" }), when(r.lastOkAt, t))}
          {!owner && row("unsent", t({ en: "Only on this phone", hi: "सिर्फ़ इस फ़ोन में", bn: "শুধু এই ফোনে" }), unsent)}
          {!owner && row("atrelay", t({ en: "Sent, waiting for the owner's phone", hi: "भेजा, मालिक के फ़ोन का इंतज़ार", bn: "পাঠানো, মালিকের ফোনের অপেক্ষা" }), s.atRelay)}
          {!owner && s.rejected > 0 && row("refused", t({ en: "Not accepted by the owner's phone", hi: "मालिक के फ़ोन ने नहीं माना", bn: "মালিকের ফোন নেয়নি" }), s.rejected, true)}
          {owner && row("tosend", t({ en: "Changes waiting to go out", hi: "भेजने बाकी बदलाव", bn: "পাঠানো বাকি বদল" }), r.toSend)}
          {row("conflicts", t({ en: "Need the owner's decision", hi: "मालिक का फ़ैसला चाहिए", bn: "মালিকের সিদ্ধান্ত দরকার" }), conflicts, conflicts > 0)}
        </ul>
        <button className="btn btn-gold" data-testid="remote-sync" disabled={r.busy} onClick={() => void syncAll()}><RefreshCw size={20} className={r.busy ? "animate-spin" : ""} />{trouble || r.status === "revoked" ? t({ en: "Try again", hi: "फिर कोशिश करो", bn: "আবার চেষ্টা করো" }) : t({ en: "Sync now", hi: "अभी भेजो", bn: "এখনই পাঠাও" })}</button></>}
      {on && owner && <Invite />}
      {on && <p className="flex items-start gap-2 text-sm text-ink-3"><AlertTriangle size={16} className="mt-0.5 shrink-0" />{t({ en: "This is not a backup; see “If this phone is lost”. When the app is closed, syncing may wait until you open it.", hi: "यह बैकअप नहीं है; “अगर यह फ़ोन खो जाए” देखो। ऐप बंद हो तो सिंक रुक सकता है; खोलते ही फिर चलता है।", bn: "এটা ব্যাকআপ নয়; “যদি এই ফোন হারায়” দেখো। অ্যাপ বন্ধ থাকলে সিঙ্ক থেমে থাকতে পারে; খুললেই আবার চলে।" })}</p>}
      {on && <details className="rounded-xl border border-line p-3"><summary className="flex min-h-12 cursor-pointer items-center font-bold text-ink-2">{t({ en: "Details for support", hi: "मदद के लिए जानकारी", bn: "সাহায্যের জন্য তথ্য" })}</summary>
        <p className="font-mono text-xs [overflow-wrap:anywhere]">{r.url} · {r.status} · {r.reachable === null ? "-" : r.reachable ? "reachable" : "unreachable"}{r.detail ? ` · ${r.detail}` : ""}</p>
        {owner && (off ? <div className="mt-3"><ReadBack busy={busy} error={err} onNo={() => setOff(false)} yesLabel={{ en: "Yes, switch off", hi: "हाँ, बंद करो", bn: "হ্যাঁ, বন্ধ করো" }} noLabel={{ en: "Not now", hi: "अभी नहीं", bn: "এখন না" }} say={t({ en: "Switch the internet connection off? Helpers far away will no longer sync. Their entries stay on their phones. What was waiting on the way is deleted.", hi: "इंटरनेट कनेक्शन बंद करें? दूर के हेल्पर सिंक नहीं कर पाएँगे। उनकी एंट्री उनके फ़ोन में रहेंगी। रास्ते में जो था वह मिट जाएगा।", bn: "ইন্টারনেট সংযোগ বন্ধ করবে? দূরের সহকারীরা আর সিঙ্ক করতে পারবে না। তাদের এন্ট্রি তাদের ফোনে থাকবে। পথে যা ছিল তা মুছে যাবে।" })}
          onYes={async () => { setBusy(true); setErr(null); try { await remoteTurnOff(); setOff(false); } catch (e) { setErr(remoteProblem(t, codeOf(e))); } setBusy(false); }} /></div>
          : <button className="btn btn-ghost mt-3" data-testid="remote-off" onClick={() => setOff(true)}><CloudOff size={20} />{t({ en: "Switch off", hi: "बंद करो", bn: "বন্ধ করো" })}</button>)}</details>}
    </section>
  );
}

/** New phone, after the code: the number to compare, and the wait for the owner's yes. */
export function RemoteWaiting() {
  const t = useT(), r = useShop((s) => s.remote); if (!r || (r.status !== "pending" && r.status !== "refused")) return null;
  const again = <button className="btn btn-ghost" data-testid="remote-again" onClick={() => void remoteForgetJoin()}><X size={20} />{t({ en: "Start again", hi: "फिर से शुरू करो", bn: "আবার শুরু করো" })}</button>;
  if (r.status === "refused") return <div className="grid gap-3"><p role="alert" className="font-semibold text-terracotta">{remoteProblem(t, r.why)}</p>{again}</div>;
  const say = t({ en: `Asking to join${r.asking?.shopName ? ` ${r.asking.shopName}` : ""}. Tell the owner this number. The owner must see the same number and say yes.`, hi: `${r.asking?.shopName ? `${r.asking.shopName} से ` : ""}जुड़ने के लिए पूछ रहे हैं। मालिक को यह नंबर बताओ। मालिक को यही नंबर दिखना चाहिए, फिर वह हाँ कहेगा।`, bn: `${r.asking?.shopName ? `${r.asking.shopName}-এ ` : ""}যোগ দিতে চাওয়া হচ্ছে। মালিককে এই নম্বর বলো। মালিক একই নম্বর দেখলে হ্যাঁ বলবেন।` });
  return (
    <div className="grid gap-3" data-testid="remote-waiting">
      <p className="flex items-start gap-2 font-semibold"><Loader2 size={22} className="mt-0.5 shrink-0 animate-spin" /><span>{say}</span></p>
      <p className="num text-center text-4xl font-bold tracking-[0.2em]" data-testid="helper-check">{r.asking?.check}</p>
      <Speak text={say + " " + (r.asking?.check.split("").join(" ") ?? "")} className="justify-self-center" />
      {r.reachable === false && <p role="status" className="font-semibold">{t({ en: "No internet right now. It goes on by itself.", hi: "अभी इंटरनेट नहीं है। अपने आप फिर चलेगा।", bn: "এখন ইন্টারনেট নেই। নিজে থেকেই আবার চলবে।" })}</p>}
      {again}
    </div>
  );
}
