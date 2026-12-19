"use client";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { AnimatePresence, motion } from "framer-motion";
import { Store, Users, ClipboardCheck, Smartphone, MoreHorizontal, Volume2, CloudOff, CloudCheck, RefreshCw, TriangleAlert, ShoppingBasket, Boxes, History, LineChart, WifiOff, TrendingUp, ScanLine } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useStore } from "@/lib/store";
import { LANGS, useT, type LT } from "@/lib/i18n";
import { speak, stopSpeaking } from "@/lib/voice";
import { boot, getCore, syncSoon, useShop } from "@/lib/retail/client";
import TaraLocal from "./TaraLocal";

const NAV: { href: string; icon: typeof Store; label: LT; owner?: boolean }[] = [
  { href: "/counter", icon: ShoppingBasket, label: { en: "Counter", hi: "काउंटर", bn: "কাউন্টার" } },
  { href: "/stock", icon: Boxes, label: { en: "Stock", hi: "माल", bn: "মাল" } },
  { href: "/customers", icon: Users, label: { en: "Udhaar", hi: "उधार", bn: "বাকি" } },
  { href: "/insights", icon: TrendingUp, label: { en: "Report", hi: "रिपोर्ट", bn: "রিপোর্ট" } },
  { href: "/scan", icon: ScanLine, label: { en: "Scan page", hi: "पन्ना स्कैन", bn: "পাতা স্ক্যান" } },
  { href: "/history", icon: History, label: { en: "History", hi: "हिसाब", bn: "হিসাব" } },
  { href: "/review", icon: ClipboardCheck, label: { en: "Review", hi: "जाँच", bn: "যাচাই" } },
  { href: "/owner", icon: LineChart, label: { en: "Owner", hi: "मालिक", bn: "মালিক" }, owner: true },
  { href: "/devices", icon: Smartphone, label: { en: "Phones & backup", hi: "फ़ोन और बैकअप", bn: "ফোন ও ব্যাকআপ" } },
];

const HELP: Record<string, LT> = {
  "/counter": { en: "This is the counter. Four big buttons: sell, stock arrived, give credit, payment received.", hi: "यह काउंटर है। चार बड़े बटन: बेचा, माल आया, उधार दिया, पैसे मिले।", bn: "এটা কাউন্টার। চারটে বড় বোতাম: বিক্রি, মাল এলো, বাকি দেওয়া, টাকা পাওয়া।" },
  "/stock": { en: "Your goods and how many are left.", hi: "आपका माल और कितना बचा है।" },
  "/customers": { en: "Customers and who owes how much.", hi: "ग्राहक और किसका कितना उधार बाकी है।" },
  "/insights": { en: "How the shop is doing: what sells well, what may run out, who owes you.", hi: "दुकान कैसी चल रही है: क्या ख़ूब बिकता है, क्या ख़त्म हो सकता है, किससे पैसे लेने हैं।", bn: "দোকান কেমন চলছে: কী ভালো বিক্রি হয়, কী শেষ হতে পারে, কার কাছে পাওনা।" },
  "/scan": { en: "Take a photo of a paper list. I read it, you check it, then it goes in the book.", hi: "कागज़ की सूची की फ़ोटो लो। मैं पढ़ूँगी, आप जाँचो, फिर बही में चढ़ेगा।", bn: "কাগজের তালিকার ছবি তোলো। আমি পড়ব, তুমি দেখে নাও, তারপর খাতায় উঠবে।" },
  "/history": { en: "Every entry: who wrote it, on which phone, and whether it reached the shop computer.", hi: "हर एंट्री: किसने लिखी, किस फ़ोन से, और दुकान के कंप्यूटर तक पहुँची या नहीं।" },
  "/review": { en: "Entries that need the owner to decide.", hi: "वो एंट्री जिन पर मालिक को फ़ैसला करना है।" },
};

export function SyncChip() {
  const t = useT();
  const s = useShop((x) => x.sync), phase = useShop((x) => x.phase);
  if (phase !== "ready") return null;
  const tm = s.lastOkAt ? new Date(s.lastOkAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : null;
  let Icon = CloudCheck, cls = "chip-ok", text: string, suffix = "";
  if (s.state === "revoked") { Icon = TriangleAlert; cls = "chip-warn"; text = t({ en: "This phone was removed by the owner", hi: "मालिक ने इस फ़ोन को हटा दिया", bn: "মালিক এই ফোন সরিয়েছে" }); }
  else if (s.state === "syncing") { Icon = RefreshCw; cls = "chip-gold"; text = t({ en: "Syncing…", hi: "भेज रहे हैं…", bn: "পাঠানো হচ্ছে…" }); }
  else if (s.pending > 0) { Icon = CloudOff; cls = "chip-gold"; text = t({ en: `Saved on this phone · ${s.pending} waiting`, hi: `फ़ोन में सेव · ${s.pending} भेजना बाकी`, bn: `ফোনে সেভ · ${s.pending} পাঠানো বাকি` }); }
  else if (s.rejected > 0) { Icon = TriangleAlert; cls = "chip-warn"; text = t({ en: `${s.rejected} entries need a look`, hi: `${s.rejected} एंट्री देखनी हैं`, bn: `${s.rejected}টি এন্ট্রি দেখুন` }); }
  else if (s.serverReachable === false) { Icon = s.online ? CloudOff : WifiOff; cls = "chip-gold"; text = s.online ? t({ en: "Shop computer not reachable · all saved here", hi: "दुकान का कंप्यूटर नहीं मिला · सब यहाँ सेव है", bn: "দোকানের কম্পিউটার পাওয়া যাচ্ছে না · সব এখানে সেভ" }) : t({ en: "No network · all saved here", hi: "नेटवर्क नहीं · सब यहाँ सेव है", bn: "নেটওয়ার্ক নেই · সব এখানে সেভ" }); }
  else { text = t({ en: "All saved", hi: "सब सेव है", bn: "সব সেভ" }); if (tm) suffix = ` · ${tm}`; }
  return (
    <Link href="/devices" className={`chip ${cls} min-h-11 max-w-[56vw] truncate sm:max-w-none`} aria-live="polite" onClick={() => syncSoon()}>
      <Icon size={15} className={s.state === "syncing" ? "animate-spin" : ""} /><span className="truncate">{text}{suffix && <span className="hidden min-[460px]:inline">{suffix}</span>}</span>
    </Link>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  const t = useT();
  const { lang, setLang, autoRead, setAutoRead, initPrefs } = useStore();
  const role = useShop((s) => s.creds?.role), phase = useShop((s) => s.phase), rev = useShop((s) => s.rev);
  const [more, setMore] = useState(false);

  useEffect(() => { initPrefs(); void boot(); }, [initPrefs]);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  }, []);
  useEffect(() => setMore(false), [path]);
  useEffect(() => {
    const h = HELP[path];
    if (!autoRead || !h) return;
    const id = setTimeout(() => speak(h[lang] ?? h.en, lang), 700);
    return () => { clearTimeout(id); stopSpeaking(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, autoRead]);

  const open = useReviewCount(rev);
  const items = NAV.filter((n) => !n.owner || role === "owner");
  const tabs = items.slice(0, 4), rest = items.slice(4);
  const active = (href: string) => path.startsWith(href);
  const readLabel = t({ en: "Read every screen to me", hi: "हर पन्ना पढ़कर सुनाओ", bn: "প্রতিটা পাতা পড়ে শোনাও" });
  const showNav = phase === "ready";

  return (
    <>
      <header className="sticky top-0 z-40 border-b border-line/70 bg-ivory/85 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-[1560px] items-center gap-2 px-3 sm:h-16 sm:gap-3 sm:px-6">
          <Link href="/" className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2" aria-label="Tarazu">
            <Image src="/assets/logo-tarazu.svg" alt="" width={36} height={36} priority />
            <span className="hidden font-display text-2xl font-semibold tracking-tight min-[420px]:inline">Tarazu</span>
          </Link>
          {showNav && (
            <nav className="ml-4 hidden min-w-0 items-center gap-1 xl:flex" aria-label="Main">
              {items.map((n) => (
                <Link key={n.href} href={n.href} className={`relative flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[14px] font-bold transition ${active(n.href) ? "bg-ink text-ivory" : "text-ink-2 hover:bg-ink/5"}`}>
                  <n.icon size={16} />{t(n.label)}
                  {n.href === "/review" && open > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-terracotta px-1 text-[11px] text-white">{open}</span>}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <SyncChip />
            <button onClick={() => setAutoRead(!autoRead)} aria-pressed={autoRead} title={readLabel} aria-label={readLabel}
              className={`hidden h-11 w-11 shrink-0 place-items-center rounded-full border sm:grid ${autoRead ? "border-verdigris bg-verdigris text-white" : "border-line bg-white/70 text-ink-2"}`}><Volume2 size={18} /></button>
            <div className="flex shrink-0 items-center rounded-full border border-line bg-white/70 p-0.5" role="group" aria-label="Language">
              {LANGS.map((l) => (
                <button key={l.id} onClick={() => setLang(l.id)} aria-pressed={lang === l.id} className={`min-h-10 min-w-10 rounded-full px-2 text-[13px] font-bold transition sm:px-3 sm:text-sm ${lang === l.id ? "gold-fill text-ink shadow" : "text-ink-2"}`}>{l.id === "en" ? "EN" : l.label}</button>
              ))}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto min-h-[70vh] max-w-[1560px] px-3 pb-36 pt-4 sm:px-6 sm:pt-6 xl:pb-24">{children}</main>

      {showNav && (
        <nav className={`safe-b fixed inset-x-0 bottom-0 border-t ${more ? "z-[55]" : "z-40"} border-line bg-paper/95 backdrop-blur xl:hidden`} aria-label="Main">
          <div className="mx-auto grid max-w-lg grid-cols-5">
            {tabs.map((n) => (
              <Link key={n.href} href={n.href} className={`flex min-h-[64px] flex-col items-center justify-center gap-0.5 text-[12px] font-bold ${active(n.href) ? "text-bahi" : "text-ink-3"}`}>
                <span className={`grid h-8 w-14 place-items-center rounded-full ${active(n.href) ? "bg-gold-2/50" : ""}`}><n.icon size={22} /></span>{t(n.label)}
              </Link>
            ))}
            <button onClick={() => setMore((m) => !m)} className={`relative flex min-h-[64px] flex-col items-center justify-center gap-0.5 text-[12px] font-bold ${rest.some((r) => active(r.href)) || more ? "text-bahi" : "text-ink-3"}`} aria-expanded={more}>
              <span className="grid h-8 w-14 place-items-center rounded-full"><MoreHorizontal size={22} /></span>{t({ en: "More", hi: "और", bn: "আরও" })}
              {open > 0 && <span className="absolute right-3 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-terracotta px-1 text-[11px] text-white" aria-label={`${open} to review`}>{open}</span>}
            </button>
          </div>
          <AnimatePresence>
            {more && (
              <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: 16 }} className="card absolute inset-x-3 bottom-[76px] grid grid-cols-1 gap-2 !bg-[#fbf8f1] p-3 shadow-2xl">
                {rest.map((n) => (
                  <Link key={n.href} href={n.href} className={`flex min-h-14 items-center gap-3 rounded-2xl px-4 font-bold ${active(n.href) ? "bg-ink text-ivory" : "bg-ivory-2/70"}`}><n.icon size={22} />{t(n.label)}
                    {n.href === "/review" && open > 0 && <span className="ml-auto rounded-full bg-terracotta px-2 text-xs text-white">{open}</span>}</Link>
                ))}
                <button onClick={() => setAutoRead(!autoRead)} aria-pressed={autoRead} className={`flex min-h-14 items-center gap-3 rounded-2xl px-4 text-left font-bold ${autoRead ? "bg-verdigris text-white" : "border border-line bg-white"}`}>
                  <Volume2 size={22} /><span className="flex-1">{readLabel}</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </nav>
      )}
      {phase === "ready" && <TaraLocal />}
    </>
  );
}

function useReviewCount(rev: number) {
  return useMemo(() => getCore()?.book.conflicts.filter((c) => c.open).length ?? 0, [rev]); // eslint-disable-line react-hooks/exhaustive-deps
}
