"use client";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { Mic, Store, Users, ClipboardCheck, Smartphone, MoreHorizontal, Volume2, CloudOff, CloudCheck, RefreshCw, TriangleAlert, ShoppingBasket, Boxes, History, LineChart, WifiOff, TrendingUp, ScanLine } from "lucide-react";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, MotionGlobalConfig, motion, useScroll, useTransform } from "framer-motion";

// Content must never depend on an animation finishing. If this browser's clock is frozen (some test harnesses, a stalled
// device clock), animations could never advance and faded-in screens would stay invisible: so jump every animation to its end.
if (typeof window !== "undefined" && typeof performance !== "undefined") {
  const a = performance.now(); let b = a;
  for (let i = 0; i < 200000 && b === a; i++) b = performance.now();
  if (b === a) MotionGlobalConfig.skipAnimations = true;
}
import { useStore } from "@/lib/store";
import { LANGS, useT, type LT } from "@/lib/i18n";
import { speak, stopSpeaking } from "@/ai/voice/voice";
import { boot, getCore, syncSoon, useShop } from "@/core/ledger/client";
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
  const showNav = phase === "ready" && path !== "/";

  return (
    <MotionConfig reducedMotion="user">
      {path !== "/" && <ShellHeader>
          <Link href="/" className="flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2" aria-label="Tarazu">
            <Image src="/assets/logo-tarazu.svg" alt="" width={36} height={36} priority />
            <span className="hidden font-display text-2xl font-semibold tracking-tight min-[420px]:inline">Tarazu</span>
          </Link>
          {showNav && (
            <nav className="ml-4 hidden min-w-0 items-center gap-1 xl:flex" aria-label="Main">
              {items.map((n) => (
                <Link key={n.href} href={n.href} className={`relative flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-[14px] font-bold transition ${active(n.href) ? "text-ivory" : "text-ink-2 hover:bg-ink/5"}`}>
                  {active(n.href) && <motion.span layoutId="topnav-pill" className="absolute inset-0 -z-10 rounded-full bg-ink" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                  <n.icon size={16} />{t(n.label)}
                  {n.href === "/review" && open > 0 && <span className="grid h-5 min-w-5 place-items-center rounded-full bg-terracotta px-1 text-[11px] text-white">{open}</span>}
                </Link>
              ))}
            </nav>
          )}
          <div className="ml-auto flex min-w-0 items-center gap-2">
            <SyncChip />
            <button onClick={() => setAutoRead(!autoRead)} aria-pressed={autoRead} title={readLabel} aria-label={readLabel}
              className={`hidden h-11 w-11 shrink-0 place-items-center rounded-full border sm:grid ${autoRead ? "border-verdigris bg-verdigris text-white" : "glass text-ink-2"}`}><Volume2 size={18} /></button>
            <div className="glass flex shrink-0 items-center !rounded-full p-0.5" role="group" aria-label="Language">
              {LANGS.map((l) => (
                <button key={l.id} onClick={() => setLang(l.id)} aria-pressed={lang === l.id} className={`relative min-h-10 min-w-10 rounded-full px-2 text-[13px] font-bold sm:px-3 sm:text-sm ${lang === l.id ? "text-ink" : "text-ink-2"}`}>
                  {lang === l.id && <motion.span layoutId="lang-pill" className="gold-fill absolute inset-0 -z-10 rounded-full shadow" transition={{ type: "spring", stiffness: 420, damping: 34 }} />}
                  {l.id === "en" ? "EN" : l.label}
                </button>
              ))}
            </div>
          </div>
      </ShellHeader>}

      <main className={path === "/" ? "" : "mx-auto min-h-[70vh] max-w-[1560px] px-3 pb-40 pt-4 sm:px-6 sm:pt-6 xl:pb-24"}>
        <motion.div key={path} initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 30 }}>
          {children}
        </motion.div>
      </main>

      {showNav && (
        <nav className={`safe-b fixed inset-x-3 bottom-3 ${more ? "z-[55]" : "z-40"} xl:hidden`} aria-label="Main">
          <div className="glass mx-auto grid max-w-lg grid-cols-6 !rounded-[26px] px-1">
            {tabs.map((n) => (
              <Link key={n.href} href={n.href} className={`flex min-h-[66px] flex-col items-center justify-center gap-0.5 text-[12px] font-bold ${active(n.href) ? "text-ink" : "text-ink-3"}`}>
                <span className="relative grid h-8 w-12 place-items-center">
                  {active(n.href) && <motion.span layoutId="tab-pill" className="gold-fill absolute inset-0 rounded-full shadow-[inset_0_1px_0_rgba(255,255,255,.7),0_6px_14px_-8px_rgba(138,100,24,.8)]" transition={{ type: "spring", stiffness: 420, damping: 32 }} />}
                  <n.icon size={22} className="relative" />
                </span>{t(n.label)}
              </Link>
            ))}
            <button onClick={() => { setMore(false); window.dispatchEvent(new Event("tarazu:tara")); }} className="flex min-h-[66px] flex-col items-center justify-center gap-0.5 text-[12px] font-bold text-verdigris" aria-label="Tara">
              <span className="pulse-ring relative grid h-8 w-8 place-items-center rounded-full bg-verdigris text-white shadow-[0_6px_14px_-6px_rgba(31,111,92,.8)]"><Mic size={18} /></span>Tara
            </button>
            <button onClick={() => setMore((m) => !m)} className={`relative flex min-h-[66px] flex-col items-center justify-center gap-0.5 text-[12px] font-bold ${rest.some((r) => active(r.href)) || more ? "text-ink" : "text-ink-3"}`} aria-expanded={more}>
              <span className="relative grid h-8 w-12 place-items-center">
                {(rest.some((r) => active(r.href)) || more) && <motion.span layoutId="tab-pill" className="gold-fill absolute inset-0 rounded-full" transition={{ type: "spring", stiffness: 420, damping: 32 }} />}
                <MoreHorizontal size={22} className="relative" />
              </span>{t({ en: "More", hi: "और", bn: "আরও" })}
              {open > 0 && <span className="absolute right-3 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-terracotta px-1 text-[11px] text-white" aria-label={`${open} to review`}>{open}</span>}
            </button>
          </div>
          <AnimatePresence>
            {more && (
              <motion.div key="more" initial={{ opacity: 0, y: 16, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 12, scale: 0.98 }} transition={{ type: "spring", stiffness: 380, damping: 30 }}
                className="glass absolute inset-x-0 bottom-[78px] mx-auto grid max-w-lg grid-cols-1 gap-2 p-3 shadow-2xl">
                {rest.map((n) => (
                  <Link key={n.href} href={n.href} className={`flex min-h-14 items-center gap-3 rounded-2xl px-4 font-bold ${active(n.href) ? "bg-ink text-ivory" : "bg-white/60"}`}><n.icon size={22} />{t(n.label)}
                    {n.href === "/review" && open > 0 && <span className="ml-auto rounded-full bg-terracotta px-2 text-xs text-white">{open}</span>}</Link>
                ))}
                <button onClick={() => setAutoRead(!autoRead)} aria-pressed={autoRead} className={`flex min-h-14 items-center gap-3 rounded-2xl px-4 text-left font-bold ${autoRead ? "bg-verdigris text-white" : "bg-white/60"}`}>
                  <Volume2 size={22} /><span className="flex-1">{readLabel}</span>
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </nav>
      )}
      {phase === "ready" && <TaraLocal />}
    </MotionConfig>
  );
}

/** Glass header that gains a shadow once the page scrolls. */
function ShellHeader({ children }: { children: ReactNode }) {
  const { scrollY } = useScroll();
  const shadow = useTransform(scrollY, [0, 80], ["0 0 0 rgba(0,0,0,0)", "0 12px 30px -18px rgba(70,48,12,.55)"]);
  return (
    <motion.header style={{ boxShadow: shadow }} className="sticky top-0 z-40 border-b border-white/60 bg-paper/60 backdrop-blur-xl backdrop-saturate-150">
      <div className="mx-auto flex h-14 max-w-[1560px] items-center gap-2 px-3 sm:h-16 sm:gap-3 sm:px-6">{children}</div>
    </motion.header>
  );
}

function useReviewCount(rev: number) {
  return useMemo(() => getCore()?.book.conflicts.filter((c) => c.open).length ?? 0, [rev]); // eslint-disable-line react-hooks/exhaustive-deps
}
