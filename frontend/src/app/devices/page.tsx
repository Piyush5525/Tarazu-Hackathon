"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, Database, Download, Hourglass, KeyRound, RefreshCw, ShieldCheck, ShieldOff, Upload, XCircle } from "lucide-react";
import { useT } from "@/lib/i18n";
import InstallCard from "@/components/retail/InstallCard";
import { HelperConnect, OwnerConnect } from "@/components/retail/PeerConnect";
import RemotePanel from "@/components/retail/RemoteConnect";
import BackupPanel, { MovedNotes } from "@/components/retail/BackupPanel";
import { PHONE_ONLY } from "@/lib/host";
import { exportBackup, listDevices, modeOf, readiness, restoreBackup, restoreDevice, revokeDevice, syncNow, useShop } from "@/core/ledger/client";
import { useBook, useRole } from "@/core/ledger/hooks";
import Link from "next/link";
import { useStore } from "@/lib/store";
import { AddHelper, MyLogin } from "@/components/auth/LoginCards";
import { PageHero, Reveal, StageChip } from "@/components/motion";
import VoicePacks from "@/components/tarazu/VoicePacks";
import HelperPermissions from "@/components/retail/HelperPermissions";

type Dev = Awaited<ReturnType<typeof listDevices>>[number];
export default function Devices() {
  const t = useT(), role = useRole(), creds = useShop((s) => s.creds), sync = useShop((s) => s.sync), rev = useShop((s) => s.rev), peers = useShop((s) => s.peers), remoteOn = useShop((s) => !!s.remote && s.remote.status !== "off"), joins = useShop((s) => s.remote?.joins.length ?? 0), { digits, setDigits } = useStore(), locked = useShop((s) => !!s.backup?.on), away = useShop((s) => !!s.movedAway);
  const [devs, setDevs] = useState<Dev[] | null>(null), [derr, setDerr] = useState(false);
  const [ready, setReady] = useState<Awaited<ReturnType<typeof readiness>>>([]), [msg, setMsg] = useState<string | null>(null);
  const load = () => { if (role === "owner") listDevices().then((d) => { setDevs(d); setDerr(false); }).catch(() => setDerr(true)); };
  useEffect(load, [role, sync.lastOkAt, peers, joins]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void readiness().then(setReady); }, [rev, sync.state]);
  const book = useBook(), waiting = book ? book.events.filter((e) => e.data.k === "CUSTOMER_EDIT" && book.status.get(e.id) === "waiting").length : 0;
  if (!creds) return null;
  const detail = (c: { id: string; ok: boolean; detail: string }) => {
    const n = c.detail.match(/\d+/)?.[0] ?? "";
    switch (c.id) {
      case "sw": return c.ok ? t({ en: "App files are saved on this phone", hi: "ऐप की फ़ाइलें इस फ़ोन में सेव हैं", bn: "অ্যাপের ফাইল এই ফোনে সেভ আছে" }) : t({ en: "Not saved yet. Open once while connected to the shop computer.", hi: "अभी सेव नहीं। एक बार दुकान के कंप्यूटर से जुड़कर खोलो।", bn: "এখনও সেভ হয়নি। একবার দোকানের কম্পিউটারের সঙ্গে যুক্ত হয়ে খোলো।", ...(PHONE_ONLY ? { en: "Not saved yet. Keep this page open with internet for a minute.", hi: "अभी सेव नहीं। इंटरनेट के साथ यह पन्ना एक मिनट खुला रखो।", bn: "এখনও সেভ হয়নি। ইন্টারনেট চালু রেখে এই পাতা এক মিনিট খোলা রাখো।" } : {}) });
      case "cache": return t({ en: `${n} files saved`, hi: `${n} फ़ाइलें सेव`, bn: `${n}টি ফাইল সেভ` });
      case "data": return t({ en: `${n} entries on this phone`, hi: `इस फ़ोन में ${n} एंट्री`, bn: `এই ফোনে ${n}টি এন্ট্রি` });
      case "persist": return c.ok ? t({ en: "The browser promised not to clear this data", hi: "ब्राउज़र ने यह डेटा न मिटाने का वादा किया है", bn: "ব্রাউজার এই ডেটা না মোছার প্রতিশ্রুতি দিয়েছে" }) : t({ en: "The browser may clear data when space is low. Install the app to prevent this.", hi: "जगह कम होने पर ब्राउज़र डेटा मिटा सकता है। ऐप इंस्टॉल करने से बचाव होता है।", bn: "জায়গা কম হলে ব্রাউজার ডেটা মুছতে পারে। অ্যাপ ইনস্টল করলে বাঁচবে।" });
      case "space": return /unknown/.test(c.detail) ? t({ en: "Unknown", hi: "पता नहीं", bn: "জানা নেই" }) : t({ en: `${n} MB free`, hi: `${n} MB खाली`, bn: `${n} MB খালি` });
      case "shop": return c.detail.replace(/\((owner|helper)\)$/, (_m, r) => `(${r === "owner" ? t({ en: "owner", hi: "मालिक", bn: "মালিক" }) : t({ en: "helper", hi: "हेल्पर", bn: "সহকারী" })})`).replace(/^not paired$/, t({ en: "Not joined to a shop", hi: "दुकान से जुड़ा नहीं", bn: "দোকানের সঙ্গে যুক্ত নয়" }));
      default: return c.detail;
    }
  };
  const backup = async () => { const b = new Blob([await exportBackup()], { type: "application/json" }), a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `tarazu-backup-${new Date().toISOString().slice(0, 10)}.json`; a.click(); setMsg(t({ en: "Backup saved to Downloads. Keep it somewhere safe; it holds your shop's records.", hi: "बैकअप डाउनलोड में सेव हुआ। सुरक्षित रखो; इसमें दुकान का हिसाब है।", bn: "ব্যাকআপ ডাউনলোডে সেভ হয়েছে। নিরাপদ জায়গায় রাখো; এতে দোকানের হিসাব আছে।" })); };
  const restore = async (f: File | undefined) => { if (!f) return; try { const r = await restoreBackup(await f.text()); setMsg(t({ en: `Restored ${r.added}. Skipped ${r.duplicates} already here, ${r.foreign} from other phones, ${r.invalid} invalid.`, hi: `${r.added} वापस आए। ${r.duplicates} पहले से थे, ${r.foreign} दूसरे फ़ोन के, ${r.invalid} ख़राब।`, bn: `${r.added}টি ফেরানো হলো। ${r.duplicates}টি আগে থেকেই ছিল, ${r.foreign}টি অন্য ফোনের, ${r.invalid}টি খারাপ।` })); } catch (e) { setMsg((e as Error).message); } };
  const ago = (ts: number | null) => (ts ? new Date(ts).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }) : t({ en: "never", hi: "कभी नहीं", bn: "কখনো না" }));
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHero kind="phones" title={t({ en: "Phones & backup", hi: "फ़ोन और बैकअप", bn: "ফোন ও ব্যাকআপ" })} sub={creds.shopName}>
        <StageChip tone="ok">{remoteOn ? t({ en: "Works without internet", hi: "बिना इंटरनेट चलता है", bn: "ইন্টারনেট ছাড়াও চলে" }) : t({ en: "No internet used", hi: "इंटरनेट नहीं लगता", bn: "ইন্টারনেট লাগে না" })}</StageChip>
      </PageHero>
      <section className="card grid gap-2 p-4"><h2 className="text-2xl font-semibold">{creds.shopName}</h2>
        <p className="text-ink-2">{creds.memberName} · {creds.role === "owner" ? t({ en: "owner", hi: "मालिक", bn: "মালিক" }) : t({ en: "helper", hi: "हेल्पर", bn: "সহকারী" })} · {creds.deviceName}</p>
        <p className="text-ink-2">{t({ en: "Last synced", hi: "आख़िरी बार भेजा", bn: "শেষ পাঠানো" })}: <b>{ago(sync.lastOkAt)}</b> · {t({ en: "waiting to send", hi: "भेजना बाकी", bn: "পাঠানো বাকি" })}: <b>{sync.pending}</b></p>
        {waiting > 0 && <Link href="/history?show=waiting" data-waiting-edits className="btn btn-ghost"><Hourglass size={20} />{t({ en: `${waiting} customer change waiting for the customer to arrive. See it`, hi: `${waiting} ग्राहक बदलाव, ग्राहक के आने का इंतज़ार। देखो`, bn: `${waiting}টি গ্রাহক বদল, গ্রাহক আসার অপেক্ষায়। দেখো` })}</Link>}
        <p className="text-sm text-ink-3">{away ? "" : creds.mode === "hub" ? t({ en: "This phone keeps the shop's book. Helpers connect to it directly.", hi: "यह फ़ोन दुकान का खाता रखता है। हेल्पर सीधे इससे जुड़ते हैं।", bn: "এই ফোন দোকানের খাতা রাখে। সহকারীরা সরাসরি এর সঙ্গে জোড়ে।" }) : creds.mode === "peer" ? (sync.serverReachable ? t({ en: "Connected to the owner's phone.", hi: "मालिक के फ़ोन से जुड़ा है।", bn: "মালিকের ফোনের সঙ্গে যুক্ত।" }) : t({ en: "Not connected to the owner's phone. Everything is saved here and will go across when you connect.", hi: "मालिक के फ़ोन से जुड़ा नहीं। सब यहीं सेव है, जुड़ते ही चला जाएगा।", bn: "মালিকের ফোনের সঙ্গে যুক্ত নয়। সব এখানে সেভ আছে, জোড়া লাগলেই চলে যাবে।" })) : sync.serverReachable === false ? (sync.online ? t({ en: "Internet may be on, but the shop computer cannot be reached.", hi: "इंटरनेट चालू हो सकता है, पर दुकान का कंप्यूटर नहीं मिल रहा।", bn: "ইন্টারনেট চালু থাকতে পারে, কিন্তু দোকানের কম্পিউটার পাওয়া যাচ্ছে না।" }) : t({ en: "This phone has no network. Everything is saved here.", hi: "इस फ़ोन में नेटवर्क नहीं। सब यहीं सेव है।", bn: "এই ফোনে নেটওয়ার্ক নেই। সব এখানে সেভ আছে।" })) : t({ en: "Shop computer reachable.", hi: "दुकान का कंप्यूटर मिल रहा है।", bn: "দোকানের কম্পিউটার পাওয়া যাচ্ছে।" })}</p>
        {creds.mode !== "hub" && <button className="btn btn-gold" onClick={() => syncNow()} disabled={sync.state === "syncing"}><RefreshCw size={20} className={sync.state === "syncing" ? "animate-spin" : ""} />{t({ en: "Sync now", hi: "अभी भेजो", bn: "এখনই পাঠাও" })}</button>}</section>
      {role === "owner" && <MovedNotes />}
      <RemotePanel />
      {role === "owner" && <BackupPanel />}
      {creds.mode === "peer" && <section className="card grid gap-3 p-4"><h2 className="text-xl font-semibold">{t({ en: "Connect to the owner's phone", hi: "मालिक के फ़ोन से जुड़ो", bn: "মালিকের ফোনের সঙ্গে জোড়ো" })}</h2><HelperConnect join={false} /></section>}
      <section className="card p-4"><h2 className="text-xl font-semibold">{t({ en: "Ready to work offline?", hi: "बिना इंटरनेट चलने को तैयार?", bn: "অফলাইনে চলতে তৈরি?" })}</h2>
        <ul className="mt-2 grid gap-2">{ready.map((c) => <li key={c.id} className="flex items-start gap-2">{c.ok ? <CheckCircle2 className="mt-0.5 shrink-0 text-verdigris" size={22} /> : <XCircle className="mt-0.5 shrink-0 text-terracotta" size={22} />}<span><b>{{ sw: t({ en: "App saved on phone", hi: "ऐप फ़ोन में सेव", bn: "অ্যাপ ফোনে সেভ" }), cache: t({ en: "Files cached", hi: "फ़ाइलें सेव", bn: "ফাইল সেভ" }), shop: t({ en: "Shop paired", hi: "दुकान जुड़ी", bn: "দোকান যুক্ত" }), data: t({ en: "Shop data here", hi: "दुकान का डेटा यहाँ", bn: "ডেটা এখানে" }), persist: t({ en: "Protected from clearing", hi: "मिटने से सुरक्षित", bn: "মুছে যাওয়া থেকে সুরক্ষিত" }), space: t({ en: "Free space", hi: "खाली जगह", bn: "খালি জায়গা" }) }[c.id]}</b><span className="block text-sm text-ink-3">{detail(c)}</span></span></li>)}</ul>
        <p className="mt-3 rounded-xl bg-gold-2/25 p-3 text-sm font-semibold">{t({ en: "Warning: clearing browser data, or losing this phone before it syncs, destroys entries that only exist here.", hi: "ध्यान: ब्राउज़र का डेटा मिटाने या भेजने से पहले फ़ोन खोने पर सिर्फ़ यहाँ की एंट्री ख़त्म हो जाती हैं।", bn: "সাবধান: ব্রাউজারের ডেটা মুছলে বা সিঙ্কের আগে ফোন হারালে শুধু এখানে থাকা এন্ট্রি নষ্ট হবে।" })}</p></section>
      {role === "owner" && !away && (
        <section className="card grid grid-cols-[minmax(0,1fr)] gap-3 p-4"><h2 className="text-xl font-semibold">{t({ en: "Phones in this shop", hi: "इस दुकान के फ़ोन", bn: "এই দোকানের ফোন" })}</h2>
          {derr && <p className="text-ink-3">{t({ en: "The device list needs the shop computer.", hi: "फ़ोन की सूची के लिए दुकान का कंप्यूटर चाहिए।", bn: "ফোনের তালিকার জন্য দোকানের কম্পিউটার লাগবে।" })}</p>}
          {devs?.map((d) => <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-line bg-white p-3"><div className="min-w-0 flex-1"><p className="truncate font-bold">{d.name} <span className="font-normal text-ink-3">· {d.member} ({d.role === "owner" ? t({ en: "owner", hi: "मालिक", bn: "মালিক" }) : t({ en: "helper", hi: "हेल्पर", bn: "সহকারী" })})</span></p><p className="text-sm text-ink-3">{t({ en: "last sync", hi: "आख़िरी भेजा", bn: "শেষ পাঠানো" })}: {ago(d.lastSyncAt)}</p></div>
            {d.revoked ? <><span className="chip chip-warn">{(d as { replaced?: boolean }).replaced ? t({ en: "old phone", hi: "पुराना फ़ोन", bn: "পুরনো ফোন" }) : t({ en: "removed", hi: "हटाया", bn: "সরানো" })}</span>{creds.mode === "hub" && d.remote && !(d as { replaced?: boolean }).replaced && <button className="btn btn-ghost !min-h-12" data-testid="allow-again" onClick={async () => { if (confirm(t({ en: `Allow ${d.name} again? It can sync again, and entries it could not send will come in.`, hi: `${d.name} को फिर अनुमति दें? यह फिर सिंक करेगा और जो एंट्री नहीं भेज पाया वे आ जाएँगी।`, bn: `${d.name}-কে আবার অনুমতি দেবে? এটি আবার সিঙ্ক করবে, আর যা পাঠাতে পারেনি তা আসবে।` }))) { await restoreDevice(d.id); load(); } }}><ShieldCheck size={18} />{t({ en: "Allow again", hi: "फिर अनुमति दो", bn: "আবার অনুমতি দাও" })}</button>}</> : d.id !== creds.deviceId && <button className="btn btn-no !min-h-12" onClick={async () => { if (confirm(t({ en: `Remove ${d.name}? It will stop syncing the next time it connects. Entries it already sent stay.`, hi: `${d.name} हटाएँ? अगली बार जुड़ने पर वो भेजना बंद कर देगा। जो भेज चुका वो रहेगा।`, bn: `${d.name} সরাবেন? পরের বার যুক্ত হলে আর সিঙ্ক করবে না। যা আগে পাঠিয়েছে তা থাকবে।` }))) { await revokeDevice(d.id); load(); } }}><ShieldOff size={18} />{t({ en: "Remove", hi: "हटाओ", bn: "সরাও" })}</button>}</div>)}
          {creds.mode === "hub" && <><OwnerConnect newHelper={false} /><OwnerConnect newHelper /></>}
          {creds.mode !== "hub" && <AddHelper />}
          <p className="text-sm text-ink-3">{creds.mode === "hub" ? t({ en: "A removed phone gets nothing new and its entries are no longer taken. What it already has stays on it: it can still open its own saved data.", hi: "हटाए गए फ़ोन को कुछ नया नहीं मिलता और उसकी एंट्री नहीं ली जातीं। जो उसमें पहले से है वह उसी में रहता है और खुल सकता है।", bn: "সরানো ফোন নতুন কিছু পায় না, তার এন্ট্রিও আর নেওয়া হয় না। যা আগে থেকে আছে তা সেই ফোনেই থাকে, খোলা যায়।" }) : t({ en: "A removed phone is blocked when it next reaches the shop computer. While it is offline it can still open its own saved data.", hi: "हटाया गया फ़ोन दुकान के कंप्यूटर से जुड़ते ही रुक जाता है। ऑफ़लाइन रहते वो अपना सेव डेटा खोल सकता है।", bn: "সরানো ফোন দোকানের কম্পিউটারে যুক্ত হলেই বন্ধ হয়ে যাবে। অফলাইনে থাকলে সে শুধু নিজের সেভ করা তথ্য খুলতে পারবে।" })}</p></section>)}
      {role === "owner" && creds.mode !== "peer" && !away && <HelperPermissions />}
      {creds.mode !== "hub" && creds.mode !== "peer" && <Reveal><MyLogin /></Reveal>}{/* no shop computer in these modes: there is no account to show */}
      <InstallCard />
      {role === "owner" && !locked && <section className="card grid gap-2 p-4"><h2 className="text-xl font-semibold">{t({ en: "Backup file", hi: "बैकअप फ़ाइल", bn: "ব্যাকআপ ফাইল" })}</h2>
        <p className="text-ink-2">{t({ en: "This file is not locked: anyone who gets it can read it. It fills this same phone again, but it cannot move the shop to a new phone.", hi: "इस फ़ाइल पर ताला नहीं है: जिसे मिले वह पढ़ सकता है। यह इसी फ़ोन को फिर भर सकती है, पर दुकान नए फ़ोन पर नहीं ले जा सकती।", bn: "এই ফাইলে তালা নেই: যার হাতে পড়বে সে পড়তে পারবে। এটা এই ফোনকেই আবার ভরতে পারে, কিন্তু দোকান নতুন ফোনে নিতে পারে না।" })}</p>
        <button className="btn btn-ink" onClick={backup}><Download size={20} />{t({ en: "Save a backup file", hi: "बैकअप फ़ाइल सेव करो", bn: "ব্যাকআপ ফাইল সেভ" })}</button>
        <label className="btn btn-ghost cursor-pointer"><Upload size={20} />{t({ en: "Restore from a backup file", hi: "बैकअप फ़ाइल से वापस लाओ", bn: "ব্যাকআপ থেকে ফেরাও" })}<input type="file" tabIndex={-1} accept="application/json" className="sr-only" onChange={(e) => restore(e.target.files?.[0])} /></label></section>}
      <section className="card p-4"><h2 className="text-xl font-semibold">{t({ en: "Numbers", hi: "अंक", bn: "সংখ্যা" })}</h2>
        <div className="mt-2 grid grid-cols-2 gap-2">{(["latin", "native"] as const).map((d) => <button key={d} onClick={() => setDigits(d)} aria-pressed={digits === d} className={`min-h-14 rounded-2xl border-2 font-bold ${digits === d ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{d === "latin" ? "1 2 3" : "१ २ ३"}</button>)}</div></section>
      <VoicePacks />
      <section className="card grid gap-2 p-4"><h2 className="flex items-center gap-2 text-xl font-semibold"><Database size={22} className="text-ink-3" />{t({ en: "About the product list", hi: "सामान की सूची के बारे में", bn: "জিনিসের তালিকা সম্পর্কে" })}</h2>
        <p className="text-ink-2">{t({ en: "When you scan a packet that is not in your shop yet, Tarazu may suggest its name from a product list stored on this phone. You always check it before it is saved. Prices, stock and dates never come from this list.", hi: "जब आप ऐसा पैकेट स्कैन करते हो जो अभी दुकान में नहीं है, तराज़ू फ़ोन में रखी सूची से उसका नाम सुझा सकता है। सेव होने से पहले आप हमेशा जाँचते हो। भाव, माल और तारीख़ इस सूची से कभी नहीं आते।", bn: "দোকানে নেই এমন প্যাকেট স্ক্যান করলে তারাজু ফোনে রাখা তালিকা থেকে নাম সাজেস্ট করতে পারে। সেভের আগে তুমি সবসময় দেখে নাও। দাম, মাল আর তারিখ এই তালিকা থেকে আসে না।" })}</p>
        <p className="text-sm text-ink-3">Contains data from Open Food Facts (openfoodfacts.org), available under the Open Database License (ODbL 1.0). Individual contents: Database Contents License (DbCL 1.0). Snapshot via PackSense India, 2026-12-03, filtered and reduced to lookup fields.</p></section>
      {msg && <p role="status" className="rounded-2xl bg-ink p-3 text-center font-semibold text-ivory">{msg}</p>}
    </div>
  );
}
