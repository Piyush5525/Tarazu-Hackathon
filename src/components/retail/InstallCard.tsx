"use client";
import { useEffect, useState } from "react";
import { CheckCircle2, Download, Share } from "lucide-react";
import { useT } from "@/lib/i18n";

type BIP = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

/** Install-to-home-screen: native prompt on Android/desktop Chrome, step-by-step help where the browser has none. */
export default function InstallCard() {
  const t = useT();
  const [ev, setEv] = useState<BIP | null>(null);
  const [installed, setInstalled] = useState(false);
  const [ios, setIos] = useState(false);
  const [secure, setSecure] = useState(true);
  useEffect(() => {
    setInstalled(matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true);
    setIos(/iphone|ipad|ipod/i.test(navigator.userAgent));
    setSecure(window.isSecureContext);
    const onP = (e: Event) => { e.preventDefault(); setEv(e as BIP); };
    const onI = () => { setInstalled(true); setEv(null); };
    addEventListener("beforeinstallprompt", onP); addEventListener("appinstalled", onI);
    return () => { removeEventListener("beforeinstallprompt", onP); removeEventListener("appinstalled", onI); };
  }, []);
  const go = async () => { if (!ev) return; await ev.prompt(); await ev.userChoice; setEv(null); };
  return (
    <section className="card grid gap-2 p-4" aria-label="install">
      <h2 className="text-xl font-semibold">{t({ en: "Put the app on this phone", hi: "ऐप इस फ़ोन में रखो", bn: "অ্যাপ এই ফোনে রাখো" })}</h2>
      {installed ? (
        <p className="flex items-center gap-2 font-bold text-verdigris"><CheckCircle2 size={22} />{t({ en: "Installed. It opens like any app, even with no internet.", hi: "लग गया। बिना इंटरनेट भी आम ऐप की तरह खुलेगा।", bn: "ইনস্টল হয়েছে। ইন্টারনেট ছাড়াও খুলবে।" })}</p>
      ) : ev ? (
        <button className="btn btn-gold btn-xl" onClick={go}><Download size={22} />{t({ en: "Install app", hi: "ऐप इंस्टॉल करो", bn: "অ্যাপ ইনস্টল করো" })}</button>
      ) : !secure ? (
        <p className="text-ink-2">{t({ en: "This address is not secure, so the phone will not offer install. Open the https:// address of the shop computer (see setup guide).", hi: "यह पता सुरक्षित नहीं है, इसलिए फ़ोन इंस्टॉल नहीं दिखाएगा। दुकान के कंप्यूटर का https:// पता खोलो।", bn: "এই ঠিকানা নিরাপদ নয়, তাই ফোন ইনস্টল দেখাবে না। দোকানের কম্পিউটারের https:// ঠিকানা খোলো।" })}</p>
      ) : ios ? (
        <p className="flex items-start gap-2 text-ink-2"><Share size={22} className="mt-0.5 shrink-0" />{t({ en: "Tap the Share button in Safari, then “Add to Home Screen”.", hi: "Safari में Share दबाओ, फिर “Add to Home Screen”।", bn: "Safari-তে Share চাপো, তারপর “Add to Home Screen”।" })}</p>
      ) : (
        <p className="text-ink-2">{t({ en: "In Chrome tap ⋮ (menu), then “Install app” or “Add to Home screen”.", hi: "Chrome में ⋮ (मेन्यू) दबाओ, फिर “Install app” या “Add to Home screen”।", bn: "Chrome-এ ⋮ (মেনু) চাপো, তারপর “Install app” বা “Add to Home screen”।" })}</p>
      )}
    </section>
  );
}
