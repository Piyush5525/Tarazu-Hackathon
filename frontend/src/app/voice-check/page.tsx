"use client";
// Voice check: what THIS phone can do with offline voice, for testing on real Android phones (docs/ANDROID_VOICE_TESTING.md).
// It reports the browser, storage, installed voice packs and their files, the engine, the microphone (permission only, nothing is recorded)
// and, when the person presses the button, how fast the model loads and works on a generated test sound. "Save report" downloads a small
// JSON file with only these technical facts: no shop name, no customers, no sales, no audio and no words heard.
import { useEffect, useState } from "react";
import { Activity, CheckCircle2, Download, HardDrive, Mic, RefreshCw, XCircle } from "lucide-react";
import { useT } from "@/lib/i18n";
import { refreshPacks, stopVoiceEngine, useVoice, verifyPack, voiceSelfTest, voiceSupported, type SelfTest } from "@/lib/speech";
import { PageHero } from "@/components/motion";
import { Speak } from "@/components/ui";
import type { SpeechLang } from "@/ai/speech/contract";

type Facts = Record<string, string | number | boolean | null>;
const MB = (b: number | null | undefined) => (typeof b === "number" ? Math.round(b / 2 ** 20) : null);
// smallest valid wasm module that uses a SIMD instruction: validates only where WebAssembly SIMD exists
const SIMD = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

async function gather(): Promise<Facts> {
  const n = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string; mobile?: boolean; brands?: { brand: string; version: string }[] } };
  const est = await navigator.storage?.estimate?.().catch(() => null);
  let mic: string = "unknown"; try { mic = (await navigator.permissions.query({ name: "microphone" as PermissionName })).state; } catch { /* not supported */ }
  let micDevices: number | null = null; try { micDevices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "audioinput").length; } catch { /* not allowed */ }
  let ortLoaderCached = false; try { for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (/ort\.wasm\.bundle/.test(r.url)) ortLoaderCached = true; } catch { /* no caches */ }
  return {
    userAgent: navigator.userAgent, platform: n.userAgentData?.platform ?? null, mobile: n.userAgentData?.mobile ?? null,
    browser: n.userAgentData?.brands?.filter((b) => !/Not.?A.?Brand/i.test(b.brand)).map((b) => `${b.brand} ${b.version}`).join(", ") ?? null,
    cpuCores: navigator.hardwareConcurrency ?? null, deviceMemoryGB: n.deviceMemory ?? null,
    storageQuotaMB: MB(est?.quota), storageUsedMB: MB(est?.usage), storagePersisted: (await navigator.storage?.persisted?.().catch(() => null)) ?? null,
    webAssembly: typeof WebAssembly === "object", wasmSimd: typeof WebAssembly === "object" && WebAssembly.validate(SIMD),
    crossOriginIsolated: self.crossOriginIsolated === true, threadsPossible: self.crossOriginIsolated === true && typeof SharedArrayBuffer === "function",
    privateStorage: !!navigator.storage?.getDirectory, worker: typeof Worker !== "undefined", audioWorklet: typeof AudioWorkletNode !== "undefined",
    voiceSupported: voiceSupported(), microphonePermission: mic, microphones: micDevices,
    serviceWorkerControls: !!navigator.serviceWorker?.controller, runtimeLoaderSavedOffline: ortLoaderCached, online: navigator.onLine,
  };
}
async function memory(): Promise<Facts> {
  const p = performance as Performance & { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number; breakdown: { bytes: number; types: string[]; attribution: { scope?: string }[] }[] }>; memory?: { usedJSHeapSize: number } };
  const out: Facts = { pageHeapMB: MB(p.memory?.usedJSHeapSize ?? null) };
  if (p.measureUserAgentSpecificMemory && self.crossOriginIsolated) {
    try { const m = await Promise.race([p.measureUserAgentSpecificMemory(), new Promise<never>((_, no) => setTimeout(() => no(new Error("timeout")), 30_000))]);
      out.totalMB = MB(m.bytes); out.workersMB = MB(m.breakdown.filter((b) => b.types.some((x) => /Worker/.test(x)) || b.attribution.some((a) => /WorkerGlobalScope/.test(a.scope ?? ""))).reduce((s, b) => s + b.bytes, 0)); }
    catch { out.totalMB = null; }
  }
  return out;
}

export default function VoiceCheck() {
  const t = useT(), v = useVoice(), [facts, setFacts] = useState<Facts | null>(null), [checks, setChecks] = useState<Record<string, string>>({});
  const [tests, setTests] = useState<(SelfTest | { lang: SpeechLang; error: string })[]>([]), [mem, setMem] = useState<Facts | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { void gather().then(setFacts); if (voiceSupported()) void refreshPacks(); }, []);
  const installed = v.packs.filter((p) => p.status === "installed" || p.status === "corrupt");
  const run = async () => {
    setBusy(true); setTests([]); setMem(null); setChecks({}); const out: typeof tests = [];
    try {
      const c: Record<string, string> = {}; for (const p of installed) { const t0 = performance.now(); c[`${p.id}@${p.packVersion}`] = `${await verifyPack(p)} (${Math.round(performance.now() - t0)} ms)`; } setChecks(c);
      for (const lang of v.ready) { try { out.push(await voiceSelfTest(lang)); setMem(await memory()); } catch (e) { out.push({ lang, error: String((e as { code?: string }).code ?? e) }); } setTests([...out]); }
    } finally { stopVoiceEngine(); setBusy(false); setFacts(await gather()); }
  };
  const report = () => ({
    schema: "tarazu.voice-check/1", at: new Date().toISOString(), note: "technical facts only: no shop, customer, sales, audio or transcript data",
    device: facts, packs: v.packs.map((p) => ({ id: p.id, version: p.packVersion, lang: p.lang, status: p.status, sizeMB: MB(p.totalBytes), fileCheck: checks[`${p.id}@${p.packVersion}`] ?? null, licenceReviewed: !!p.license.reviewed })),
    speed: tests, memoryAfterTest: mem,
  });
  const save = () => { const b = new Blob([JSON.stringify(report(), null, 1)], { type: "application/json" }), a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `tarazu-voice-check-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-")}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  const intro = t({ en: "This page checks whether offline voice can work on this phone, and how fast. The speed test uses a made-up test sound, not your microphone. Save the report to share it: it has no shop, customer or sales details, and no recordings.", hi: "यह पेज जाँचता है कि इस फ़ोन पर ऑफ़लाइन आवाज़ चल सकती है या नहीं, और कितनी तेज़। स्पीड जाँच एक बनाई हुई आवाज़ से होती है, आपके माइक से नहीं। रिपोर्ट सेव करके भेज सकते हो: उसमें दुकान, ग्राहक या बिक्री की कोई बात नहीं, और कोई रिकॉर्डिंग नहीं।", bn: "এই পাতা দেখে এই ফোনে অফলাইন কণ্ঠ চলবে কি না, আর কত দ্রুত। গতির পরীক্ষা একটা বানানো শব্দ দিয়ে হয়, তোমার মাইক দিয়ে নয়। রিপোর্ট সেভ করে পাঠাতে পারো: তাতে দোকান, খদ্দের বা বিক্রির কোনো তথ্য নেই, কোনো রেকর্ডিংও নেই।" });
  const yes = t({ en: "Yes", hi: "हाँ", bn: "হ্যাঁ" }), no = t({ en: "No", hi: "नहीं", bn: "না" });
  const Row = ({ label, ok, value }: { label: string; ok?: boolean | null; value?: string | number | null }) => (
    <li className="flex items-start justify-between gap-3 border-b border-ink/10 py-2 last:border-0">
      <span className="flex items-center gap-2">{ok === true ? <CheckCircle2 size={20} className="shrink-0 text-verdigris" /> : ok === false ? <XCircle size={20} className="shrink-0 text-terracotta" /> : <Activity size={20} className="shrink-0 text-ink-3" />}{label}</span>
      <span className="text-right font-semibold [overflow-wrap:anywhere]">{value ?? (ok === true ? yes : ok === false ? no : "—")}</span>
    </li>
  );
  const f = facts ?? {};
  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHero kind="phones" title={t({ en: "Voice check", hi: "आवाज़ जाँच", bn: "কণ্ঠ পরীক্ষা" })} />
      <section className="card grid gap-2 p-4"><p className="text-ink-2">{intro}</p><Speak text={intro} className="justify-self-start" /></section>
      <section className="card p-4" aria-label={t({ en: "This phone", hi: "यह फ़ोन", bn: "এই ফোন" })}>
        <h2 className="flex items-center gap-2 text-xl font-semibold"><HardDrive size={22} />{t({ en: "This phone", hi: "यह फ़ोन", bn: "এই ফোন" })}</h2>
        <ul className="mt-2">
          <Row label={t({ en: "Browser", hi: "ब्राउज़र", bn: "ব্রাউজার" })} value={(f.browser as string) || (f.userAgent as string) || null} />
          <Row label={t({ en: "System", hi: "सिस्टम", bn: "সিস্টেম" })} value={(f.platform as string) ?? null} />
          <Row label={t({ en: "Memory (GB, approx.)", hi: "मेमोरी (GB, लगभग)", bn: "মেমরি (GB, আনুমানিক)" })} value={(f.deviceMemoryGB as number) ?? null} />
          <Row label={t({ en: "Space for the app (MB)", hi: "ऐप के लिए जगह (MB)", bn: "অ্যাপের জায়গা (MB)" })} value={f.storageQuotaMB != null ? `${f.storageUsedMB} / ${f.storageQuotaMB}` : null} />
          <Row label={t({ en: "Browser keeps the data", hi: "ब्राउज़र डेटा रखेगा", bn: "ব্রাউজার ডেটা রাখবে" })} ok={(f.storagePersisted as boolean) ?? null} />
          <Row label={t({ en: "Voice engine can run", hi: "आवाज़ इंजन चल सकता है", bn: "কণ্ঠ ইঞ্জিন চলতে পারে" })} ok={facts ? !!f.voiceSupported && !!f.wasmSimd : null} />
          <Row label={t({ en: "Several processor cores used", hi: "कई प्रोसेसर कोर इस्तेमाल", bn: "একাধিক প্রসেসর কোর ব্যবহার" })} ok={(f.threadsPossible as boolean) ?? null} value={f.cpuCores != null ? `${f.threadsPossible ? yes : no} (${f.cpuCores})` : null} />
          <Row label={t({ en: "Microphone allowed", hi: "माइक की अनुमति", bn: "মাইকের অনুমতি" })} ok={f.microphonePermission === "granted" ? true : f.microphonePermission === "denied" ? false : null} value={f.microphonePermission != null ? String(f.microphonePermission) : null} />
          <Row label={t({ en: "App saved for offline use", hi: "ऐप ऑफ़लाइन के लिए सेव", bn: "অ্যাপ অফলাইনের জন্য সেভ" })} ok={facts ? !!f.serviceWorkerControls && !!f.runtimeLoaderSavedOffline : null} />
        </ul>
      </section>
      <section className="card p-4" aria-label={t({ en: "Voice packs", hi: "वॉइस पैक", bn: "ভয়েস প্যাক" })}>
        <h2 className="flex items-center gap-2 text-xl font-semibold"><Mic size={22} />{t({ en: "Voice packs on this phone", hi: "इस फ़ोन के वॉइस पैक", bn: "এই ফোনের ভয়েস প্যাক" })}</h2>
        <ul className="mt-2">
          {!installed.length && <Row label={t({ en: "None installed (More, Phones, Voice)", hi: "कोई नहीं (और, फ़ोन, आवाज़)", bn: "কোনোটা নেই (আরও, ফোন, কণ্ঠ)" })} ok={false} />}
          {installed.map((p) => { const c = checks[`${p.id}@${p.packVersion}`]; return <Row key={p.id + p.packVersion} label={`${p.lang} · ${p.id}@${p.packVersion} · ${MB(p.totalBytes)} MB`} ok={c ? c.startsWith("installed") : p.status === "installed" ? null : false} value={c ?? p.status} />; })}
        </ul>
      </section>
      <section className="card grid gap-3 p-4" aria-label={t({ en: "Speed test", hi: "स्पीड जाँच", bn: "গতির পরীক্ষা" })}>
        <h2 className="flex items-center gap-2 text-xl font-semibold"><Activity size={22} />{t({ en: "Speed test", hi: "स्पीड जाँच", bn: "গতির পরীক্ষা" })}</h2>
        <button type="button" className="btn btn-yes justify-self-start" disabled={busy || !v.ready.length} onClick={() => void run()}><RefreshCw size={20} className={busy ? "animate-spin" : ""} />{busy ? t({ en: "Checking… (up to a minute)", hi: "जाँच रहे हैं… (एक मिनट तक)", bn: "দেখা হচ্ছে… (এক মিনিট পর্যন্ত)" }) : t({ en: "Check files and speed", hi: "फ़ाइलें और स्पीड जाँचो", bn: "ফাইল আর গতি দেখো" })}</button>
        <ul>
          {tests.map((x) => "error" in x ? <Row key={x.lang} label={x.lang} ok={false} value={x.error} /> : (
            <li key={x.lang} className="grid gap-1 border-b border-ink/10 py-2 last:border-0" data-voice-speed={x.lang}>
              <strong>{x.lang}</strong>
              <span>{t({ en: `Load: ${x.load.totalMs} ms (engine ${x.load.loadMs ?? "—"} ms, ${x.load.threads ?? 1} threads)`, hi: `लोड: ${x.load.totalMs} ms (इंजन ${x.load.loadMs ?? "—"} ms, ${x.load.threads ?? 1} थ्रेड)`, bn: `লোড: ${x.load.totalMs} ms (ইঞ্জিন ${x.load.loadMs ?? "—"} ms, ${x.load.threads ?? 1} থ্রেড)` })}</span>
              <span>{t({ en: `${x.audioMs / 1000} s of sound took ${x.runsMs.join(", ")} ms (speed factor ${x.realtimeFactor}; below 1 is faster than speaking)`, hi: `${x.audioMs / 1000} सेकंड की आवाज़ में ${x.runsMs.join(", ")} ms लगे (गति ${x.realtimeFactor}; 1 से कम = बोलने से तेज़)`, bn: `${x.audioMs / 1000} সেকেন্ডের শব্দে ${x.runsMs.join(", ")} ms লাগল (গতি ${x.realtimeFactor}; 1-এর কম = বলার চেয়ে দ্রুত)` })}</span>
            </li>))}
          {mem && <Row label={t({ en: "Memory with the model loaded (MB)", hi: "मॉडल के साथ मेमोरी (MB)", bn: "মডেল সহ মেমরি (MB)" })} value={mem.totalMB != null ? `${mem.totalMB} (${t({ en: "voice", hi: "आवाज़", bn: "কণ্ঠ" })} ${mem.workersMB})` : (mem.pageHeapMB as number) ?? null} />}
        </ul>
        <button type="button" className="btn btn-ghost justify-self-start" disabled={!facts} onClick={save}><Download size={20} />{t({ en: "Save report", hi: "रिपोर्ट सेव करो", bn: "রিপোর্ট সেভ করো" })}</button>
      </section>
    </div>
  );
}
