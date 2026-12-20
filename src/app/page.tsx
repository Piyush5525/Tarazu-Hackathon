"use client";
import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { QrCode, Store, UserPlus } from "lucide-react";
import { useT } from "@/lib/i18n";
import { pairCreate, pairJoin, useShop } from "@/core/ledger/client";
import { Field, inputCls } from "@/components/retail/primitives";

export default function Home() {
  const phase = useShop((s) => s.phase), router = useRouter(), t = useT();
  const [mode, setMode] = useState<"pick" | "create" | "join">("pick");
  const [shop, setShop] = useState(""), [name, setName] = useState(""), [dev, setDev] = useState(""), [code, setCode] = useState("");
  const [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  useEffect(() => { if (phase === "ready") router.replace("/counter"); }, [phase, router]);
  useEffect(() => { const c = new URLSearchParams(location.search).get("code"); if (c) { setCode(c); setMode("join"); } }, []);
  if (phase === "boot" || phase === "ready") return <div className="grid min-h-[50vh] place-items-center"><Image src="/assets/logo-tarazu.svg" alt="" width={72} height={72} /></div>;
  const go = async () => {
    setBusy(true); setErr(null);
    try { mode === "create" ? await pairCreate({ shopName: shop, ownerName: name, deviceName: dev || "Owner phone" }) : await pairJoin({ code, name, deviceName: dev || "Helper phone" }); }
    catch (e) {
      const c = (e as { code?: string }).code;
      setErr(c === "code_used" ? t({ en: "This code was already used. Ask the owner for a new one.", hi: "यह कोड पहले इस्तेमाल हो चुका है। मालिक से नया माँगो।" })
        : c === "code_expired" ? t({ en: "This code has expired. Ask the owner for a new one.", hi: "यह कोड पुराना हो गया। मालिक से नया माँगो।" })
        : (e as Error).message === "unreachable" ? t({ en: "Cannot reach the shop computer. Connect to the shop Wi-Fi and try again. First-time setup needs it once.", hi: "दुकान का कंप्यूटर नहीं मिला। दुकान के वाई-फ़ाई से जुड़ो और फिर कोशिश करो। पहली बार एक बार ज़रूरी है।" })
        : t({ en: "That did not work. Check the details.", hi: "नहीं हुआ। जानकारी जाँचो।" }));
      setBusy(false);
    }
  };
  return (
    <div className="mx-auto grid max-w-xl gap-4 pt-4">
      <div className="text-center"><Image src="/assets/logo-tarazu.svg" alt="" width={72} height={72} className="mx-auto" priority />
        <h1 className="mt-2 text-4xl font-semibold">Tarazu <span className="gold-text">तराज़ू</span></h1>
        <p className="mt-1 text-lg text-ink-2">{t({ en: "The shop book that works without internet.", hi: "दुकान का वो खाता जो बिना इंटरनेट चलता है।", bn: "ইন্টারনেট ছাড়াই চলা দোকানের খাতা।" })}</p></div>
      {mode === "pick" ? (
        <div className="grid gap-3">
          <button className="btn btn-gold btn-xl" onClick={() => setMode("create")}><Store size={26} />{t({ en: "I am the owner: start my shop", hi: "मैं मालिक हूँ: दुकान शुरू करो", bn: "আমি মালিক: দোকান শুরু করো" })}</button>
          <button className="btn btn-ghost btn-xl" onClick={() => setMode("join")}><UserPlus size={26} />{t({ en: "I am the helper: I have a code", hi: "मैं हेल्पर हूँ: मेरे पास कोड है", bn: "আমি সহকারী: আমার কাছে কোড আছে" })}</button>
          <p className="flex items-start gap-2 rounded-2xl bg-ivory-2 p-3 text-sm text-ink-2"><QrCode size={20} className="mt-0.5 shrink-0" />{t({ en: "First setup needs the shop computer once (same Wi-Fi). After that this phone works with no internet at all.", hi: "पहली बार दुकान के कंप्यूटर से एक बार जुड़ना है (एक ही वाई-फ़ाई)। उसके बाद यह फ़ोन बिना इंटरनेट के चलेगा।" })}</p>
        </div>
      ) : (
        <div className="card grid gap-3 p-4">
          {mode === "create" && <Field label={t({ en: "Shop name", hi: "दुकान का नाम", bn: "দোকানের নাম" })}><input className={inputCls} value={shop} onChange={(e) => setShop(e.target.value)} /></Field>}
          {mode === "join" && <Field label={t({ en: "Code from the owner", hi: "मालिक से मिला कोड", bn: "মালিকের কোড" })}><input className={`${inputCls} num uppercase tracking-widest`} value={code} onChange={(e) => setCode(e.target.value)} autoCapitalize="characters" /></Field>}
          <Field label={t({ en: "Your name", hi: "आपका नाम", bn: "আপনার নাম" })}><input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t({ en: "Name of this phone", hi: "इस फ़ोन का नाम", bn: "এই ফোনের নাম" })}><input className={inputCls} value={dev} onChange={(e) => setDev(e.target.value)} placeholder={mode === "create" ? "Owner phone" : "Helper phone"} /></Field>
          {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
          <button className="btn btn-yes btn-xl" disabled={busy || !name.trim() || (mode === "create" ? !shop.trim() : code.trim().length < 6)} onClick={go}>{t({ en: "Continue", hi: "आगे बढ़ो", bn: "এগোও" })}</button>
          <button className="btn btn-ghost" onClick={() => setMode("pick")}>{t({ en: "Back", hi: "पीछे", bn: "পেছনে" })}</button>
        </div>
      )}
    </div>
  );
}
