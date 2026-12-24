"use client";
import dynamic from "next/dynamic";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ArrowLeft, Store, Users, ClipboardCheck, Smartphone, MoreHorizontal, Volume2, CloudOff, CloudCheck, RefreshCw, TriangleAlert, ShoppingBasket, Boxes, History, LineChart, WifiOff, TrendingUp, Camera, Clock, CloudUpload } from "lucide-react";
import { useSyncWord } from "@/components/sync-words";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { MotionConfig, MotionGlobalConfig, motion } from "framer-motion";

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
import { useBatchConflicts } from "@/lib/shop";
import TaraLocal from "./TaraLocal";
import Logo from "./tarazu/Logo";
import { useMini, useWide, type Tone } from "./tarazu/Hero";
import { isMac } from "./tarazu/isMac";
import { useNear } from "./tarazu/useNear";
import "./tarazu/theme.css";
import { PHONE_ONLY } from "@/lib/host";

/** The computer layouts are only loaded on wide windows: one for Mac, one for Windows. */
const DeskMac = dynamic(() => import("./desk/Desk"), { ssr: false, loading: () => null }), DeskWin = dynamic(() => import("./deskwin/Desk"), { ssr: false, loading: () => null });

/** The four main screens have a coloured top; every other screen has a back arrow and its name. */
const TONES: Record<string, { tone: Tone; bar: string }> = { "/counter": { tone: "counter", bar: "#12594a" }, "/stock": { tone: "stock", bar: "#f5e3b3" }, "/customers": { tone: "udhaar", bar: "#f7ddd3" }, "/insights": { tone: "report", bar: "#d9ebe4" } };

const NAV: { href: string; icon: typeof Store; label: LT; owner?: boolean }[] = [
  { href: "/counter", icon: ShoppingBasket, label: { en: "Counter", hi: "काउंटर", bn: "কাউন্টার" } },
  { href: "/stock", icon: Boxes, label: { en: "Stock", hi: "माल", bn: "মাল" } },
  { href: "/scan", icon: Camera, label: { en: "Scan", hi: "स्कैन", bn: "স্ক্যান" } },
  { href: "/insights", icon: TrendingUp, label: { en: "Report", hi: "रिपोर्ट", bn: "রিপোর্ট" } },
  { href: "/customers", icon: Users, label: { en: "Udhaar", hi: "उधार", bn: "বাকি" } },
  { href: "/history", icon: History, label: { en: "History", hi: "हिसाब", bn: "হিসাব" } },
  { href: "/review", icon: ClipboardCheck, label: { en: "Review", hi: "जाँच", bn: "যাচাই" } },
  { href: "/owner", icon: LineChart, label: { en: "Owner", hi: "मालिक", bn: "মালিক" }, owner: true },
  { href: "/devices", icon: Smartphone, label: { en: "Phones & backup", hi: "फ़ोन और बैकअप", bn: "ফোন ও ব্যাকআপ" } },
];

const HELP: Record<string, LT> = {
  "/counter": { en: "This is the counter. Four big buttons: sell, stock arrived, give credit, payment received.", hi: "यह काउंटर है। चार बड़े बटन: बेचा, माल आया, उधार दिया, पैसे मिले।", bn: "এটা কাউন্টার। চারটে বড় বোতাম: বিক্রি, মাল এলো, বাকি দেওয়া, টাকা পাওয়া।" },
  "/stock": { en: "Your goods and how many are left.", hi: "आपका माल और कितना बचा है।", bn: "আপনার মাল আর কতটা বাকি আছে।" },
  "/customers": { en: "Customers and who owes how much.", hi: "ग्राहक और किसका कितना उधार बाकी है।", bn: "গ্রাহক আর কার কত বাকি।" },
  "/insights": { en: "How the shop is doing: what sells well, what may run out, who owes you.", hi: "दुकान कैसी चल रही है: क्या ख़ूब बिकता है, क्या ख़त्म हो सकता है, किससे पैसे लेने हैं।", bn: "দোকান কেমন চলছে: কী ভালো বিক্রি হয়, কী শেষ হতে পারে, কার কাছে পাওনা।" },
  "/scan": { en: "Scan here. You check everything before it goes in the book.", hi: "यहाँ स्कैन करो। बही में चढ़ने से पहले आप सब जाँचोगे।", bn: "এখানে স্ক্যান করো। খাতায় ওঠার আগে তুমি সব দেখে নেবে।" },
  "/history": { en: "Every entry: who wrote it, on which phone, and whether it has been sent.", hi: "हर एंट्री: किसने लिखी, किस फ़ोन से, और भेजी गई या नहीं।", bn: "প্রতিটি এন্ট্রি: কে লিখেছে, কোন ফোন থেকে, আর পাঠানো হয়েছে কি না।" },
  "/stock/batches": { en: "Batches and their dates: what has passed, what is close, what has no date.", hi: "बैच और उनकी तारीख़: क्या निकल गई, क्या पास है, किसकी तारीख़ नहीं लिखी।", bn: "ব্যাচ ও তারিখ: কোনটা পেরিয়েছে, কোনটা কাছে, কোনটার তারিখ নেই।" },
  "/owner/upi": { en: "Look for each UPI payment in your own bank or UPI app, and say if it is there.", hi: "हर UPI पेमेंट अपने बैंक या UPI ऐप में देखो, और बताओ मिला या नहीं।", bn: "প্রতিটি UPI পেমেন্ট নিজের ব্যাংক বা UPI অ্যাপে দেখো, আর বলো আছে কি না।" },
  "/review": { en: "Entries that need the owner to decide.", hi: "वो एंट्री जिन पर मालिक को फ़ैसला करना है।", bn: "যে এন্ট্রিগুলোতে মালিককে সিদ্ধান্ত নিতে হবে।" },
};

export function SyncChip() {
  const t = useT();
  const s = useShop((x) => x.sync), phase = useShop((x) => x.phase), word = useSyncWord();
  if (phase !== "ready") return null;
  const tm = s.lastOkAt ? new Date(s.lastOkAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : null;
  let Icon = CloudCheck, cls = "chip-ok", text: string, suffix = "";
  if (s.state === "revoked") { Icon = TriangleAlert; cls = "chip-warn"; text = t({ en: "This phone was removed by the owner", hi: "मालिक ने इस फ़ोन को हटा दिया", bn: "মালিক এই ফোন সরিয়েছে" }); }
  else if (word) { Icon = { ok: CloudCheck, wait: Clock, offline: WifiOff, busy: CloudUpload, look: TriangleAlert }[word.kind]; cls = word.kind === "ok" ? "chip-ok" : word.kind === "look" ? "chip-warn" : "chip-gold"; text = word.text; if (word.kind === "ok" && tm) suffix = ` · ${tm}`; }
  else if (s.state === "syncing") { Icon = RefreshCw; cls = "chip-gold"; text = t({ en: "Syncing…", hi: "भेज रहे हैं…", bn: "পাঠানো হচ্ছে…" }); }
  else if (s.pending > 0) { Icon = CloudOff; cls = "chip-gold"; text = t({ en: `Saved on this phone · ${s.pending} waiting`, hi: `फ़ोन में सेव · ${s.pending} भेजना बाकी`, bn: `ফোনে সেভ · ${s.pending} পাঠানো বাকি` }); }
  else if (s.rejected > 0) { Icon = TriangleAlert; cls = "chip-warn"; text = t({ en: `${s.rejected} entries need a look`, hi: `${s.rejected} एंट्री देखनी हैं`, bn: `${s.rejected}টি এন্ট্রি দেখুন` }); }
  else if (s.serverReachable === false) { Icon = s.online ? CloudOff : WifiOff; cls = "chip-gold"; text = s.online ? t({ en: "Shop computer not reachable · all saved here", hi: "दुकान का कंप्यूटर नहीं मिला · सब यहाँ सेव है", bn: "দোকানের কম্পিউটার পাওয়া যাচ্ছে না · সব এখানে সেভ" }) : t({ en: "No network · all saved here", hi: "नेटवर्क नहीं · सब यहाँ सेव है", bn: "নেটওয়ার্ক নেই · সব এখানে সেভ" }); }
  else { text = t({ en: "All saved", hi: "सब सेव है", bn: "সব সেভ" }); if (tm) suffix = ` · ${tm}`; }
  return (
    <Link href="/devices" className={`chip ${cls} min-h-12 max-w-full px-4`} aria-live="polite" onClick={() => syncSoon()}>
      <Icon size={15} className={s.state === "syncing" ? "animate-spin" : ""} /><span className="truncate">{text}{suffix}</span>
    </Link>
  );
}

export default function Shell({ children }: { children: ReactNode }) {
  const path = usePathname(), router = useRouter();
  const t = useT();
  const { lang, setLang, autoRead, setAutoRead, initPrefs } = useStore();
  const role = useShop((s) => s.creds?.role), shopName = useShop((s) => s.creds?.shopName), phase = useShop((s) => s.phase), rev = useShop((s) => s.rev), sync = useShop((s) => s.sync);
  const [more, setMore] = useState(false), wide = useWide(), mini = useMini((s) => s.mini);

  useEffect(() => { initPrefs(); void boot(); }, [initPrefs]);
  useEffect(() => {
    if (process.env.NODE_ENV === "production" && "serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").then(async () => { if (PHONE_ONLY) (await navigator.serviceWorker.ready).active?.postMessage("sync-assets"); }).catch(() => {});
  }, []);
  useEffect(() => {
    // phones short of memory skip the live blur
    const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
    if ((n.deviceMemory !== undefined && n.deviceMemory <= 2) || (n.hardwareConcurrency !== undefined && n.hardwareConcurrency <= 2) || n.connection?.saveData) document.documentElement.classList.add("tz-lite");
  }, []);
  useEffect(() => setMore(false), [path]);
  useNear(path);
  useEffect(() => {
    const h = HELP[path];
    if (!autoRead || !h) return;
    const id = setTimeout(() => speak(h[lang] ?? h.en, lang), 700);
    return () => { clearTimeout(id); stopSpeaking(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, autoRead]);

  const top = TONES[path], tone = top?.tone, camera = path === "/scan";
  useEffect(() => { // soft colours behind the page, and the phone's status bar, follow the screen
    document.documentElement.dataset.tz = tone ?? (camera ? "scan" : "");
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", path === "/" ? "#120e1c" : camera && !wide ? "#08130f" : wide ? (isMac() ? "#0f4f40" : "#0a2a22") : top?.bar ?? "#eff3ef");
  }, [tone, top, wide, path, camera]);
  useEffect(() => { // on inner screens the name appears in the bar once the big title has scrolled away
    if (tone || camera) return;
    const el = () => document.querySelector<HTMLElement>("[data-tz-name]"), f = () => { const e = el(); if (e) e.style.opacity = window.scrollY > 56 ? "1" : "0"; };
    f(); window.addEventListener("scroll", f, { passive: true }); return () => window.removeEventListener("scroll", f);
  }, [tone, path, camera]);
  useEffect(() => {
    if (!more) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setMore(false); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [more]);

  const open = useReviewCount(rev), joins = useShop((s) => (s.remote?.joins.length ?? 0) + s.held.count + (s.movedAway ? 1 : 0) + (s.backup?.on && s.backup.problem ? 1 : 0));
  const items = NAV.filter((n) => !n.owner || role === "owner");
  const tabs = items.slice(0, 4), rest = items.slice(4);
  const active = (href: string) => path.startsWith(href);
  const readLabel = t({ en: "Read every screen to me", hi: "हर पन्ना पढ़कर सुनाओ", bn: "প্রতিটা পাতা পড়ে শোনাও" });
  const showNav = phase === "ready" && path !== "/";
  const here = items.find((n) => active(n.href)), restOn = rest.some((r) => active(r.href));
  const alarm = sync.state === "revoked" || joins > 0 || (sync.pending === 0 && sync.rejected > 0); // only real trouble takes space at the top
  const spring = { type: "spring", stiffness: 420, damping: 34 } as const;
  const langs = (
    <div className={`grid grid-cols-3 gap-2`} role="group" aria-label="Language">
      {LANGS.map((l) => <button key={l.id} type="button" onClick={() => setLang(l.id)} aria-pressed={lang === l.id} className={`min-h-12 rounded-2xl px-3 font-bold ${lang === l.id ? "bg-ink text-ivory" : "bg-white/70"}`}>{l.label}</button>)}
    </div>
  );

  return (
    <MotionConfig reducedMotion="user">
      {path !== "/" && (
        <header className="tz-top lg:hidden" data-tone={tone ?? (camera ? "scan" : undefined)}>
          <div className="mx-auto flex h-[78px] max-w-[1560px] items-center gap-2.5 px-5 sm:px-6">
            {tone ? <Link href="/" className="flex shrink-0" aria-label="Tarazu"><Logo /></Link>
              : <button type="button" onClick={() => (window.history.length > 1 ? router.back() : router.push("/counter"))} className="glass tz-back -ml-2 grid h-12 w-12 shrink-0 place-items-center !rounded-full" aria-label={t({ en: "Back", hi: "पीछे", bn: "পেছনে" })}><ArrowLeft size={24} /></button>}
            <span className="tz-names mr-auto">
              {tone ? <><span data-tz-shop>{shopName ?? "Tarazu"}</span><span data-tz-mini aria-hidden="true" style={{ opacity: 0 }}>{mini}</span></> : camera ? <h1 className="!m-0 truncate !text-[20px] font-bold">{t({ en: "Scan a barcode", hi: "बारकोड स्कैन करो", bn: "বারকোড স্ক্যান করো" })}</h1> : <span data-tz-name aria-hidden="true" style={{ opacity: 0 }}>{here ? t(here.label) : ""}</span>}
            </span>
            {alarm && <div className="min-w-0 shrink text-ink"><SyncChip /></div>}
          </div>
        </header>
      )}

      {showNav && wide && (isMac() ? <DeskMac items={items} path={path} open={open} /> : <DeskWin items={items} path={path} open={open} />)}

      <main className={path === "/" ? "" : "tz-main min-h-[70vh] px-3 pb-56 pt-4 sm:px-6"}>
        <div key={path} className={path === "/" ? "" : "tz-page"}>{children}</div>
      </main>

      {showNav && !wide && more && <button type="button" tabIndex={-1} aria-hidden="true" className="tz-page fixed inset-0 z-[54] bg-[#041813]/30 lg:hidden" onClick={() => setMore(false)} />}
      {showNav && !wide && (
        <nav className={`tz-dock fixed inset-x-3 ${more ? "z-[55]" : "z-40"} lg:hidden`} aria-label="Main">
          <div className="tz-menu mx-auto grid max-w-lg grid-cols-5">
            {tabs.map((n) => (
              <Link key={n.href} href={n.href} className="tz-tab" data-on={(active(n.href) && !more) || undefined} aria-current={active(n.href) ? "page" : undefined}>
                {active(n.href) && !more && <motion.span layoutId="tab-pill" className="tz-pill" transition={spring} />}
                <n.icon size={23} strokeWidth={1.9} /><span>{t(n.label)}</span>
              </Link>
            ))}
            <button type="button" onClick={() => setMore((m) => !m)} className="tz-tab" data-on={restOn || more || undefined} aria-expanded={more}>
              {(restOn || more) && <motion.span layoutId="tab-pill" className="tz-pill" transition={spring} />}
              <MoreHorizontal size={23} strokeWidth={1.9} /><span>{t({ en: "More", hi: "और", bn: "আরও" })}</span>
              {open > 0 && <span className="!absolute right-2 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-terracotta px-1 text-[11px] text-white" aria-label={`${open} to review`}>{open}</span>}
            </button>
          </div>
          {more && (
              <div className="tz-more absolute inset-x-0 bottom-[84px] mx-auto grid max-w-lg gap-2" onClick={(e) => { if ((e.target as HTMLElement).closest("a")) setMore(false); }}>
                {rest.map((n) => (
                  <Link key={n.href} href={n.href} className={`flex min-h-14 items-center gap-3 rounded-[22px] px-4 font-bold ${active(n.href) ? "bg-ink text-ivory" : "glass !rounded-[22px]"}`}><n.icon size={22} strokeWidth={1.9} />{t(n.label)}
                    {n.href === "/review" && open > 0 && <span className="ml-auto rounded-full bg-terracotta px-2.5 py-0.5 text-sm text-white">{open}</span>}</Link>
                ))}
                <button type="button" onClick={() => setAutoRead(!autoRead)} aria-pressed={autoRead} className={`flex min-h-14 items-center gap-3 !rounded-[22px] px-4 text-left font-bold ${autoRead ? "bg-ink text-ivory" : "glass"}`}>
                  <Volume2 size={22} strokeWidth={1.9} /><span className="flex-1">{readLabel}</span>
                </button>
                {langs}
                <div className="flex justify-center"><SyncChip /></div>
              </div>
          )}
        </nav>
      )}
      {phase === "ready" && path !== "/" && <TaraLocal />}
    </MotionConfig>
  );
}

function useReviewCount(rev: number) {
  const lots = useBatchConflicts();
  return useMemo(() => (getCore()?.book.conflicts.filter((c) => c.open).length ?? 0) + (getCore()?.book.customerConflicts.length ?? 0), [rev]) + lots; // eslint-disable-line react-hooks/exhaustive-deps
}
