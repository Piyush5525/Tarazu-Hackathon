"use client";
// Connect two phones directly, no computer and no internet: the owner's phone shows a code (QR), the helper's phone scans it and shows
// a code back, the owner's phone scans that. After this the two phones talk to each other while they are near and on the same Wi-Fi/hotspot.
import { useEffect, useRef, useState } from "react";
import { Camera, CheckCircle2, ClipboardPaste, Link2, Loader2, Smartphone } from "lucide-react";
import { useT } from "@/lib/i18n";
import { PeerLink, p2pSupported } from "@/lib/p2p";
import { attachOwnerLink, createInvite, pairJoinPeer, remoteJoin, serveHelper, useShop } from "@/core/ledger/client";
import { decodeSignal } from "@/core/ledger/frames";
import { isInvitation, readInvitation } from "@/core/sync/letters";
import { DEFAULT_RELAY } from "@/lib/relay";
import { CodeBox } from "./CodeBox";
import { Field, inputCls } from "./primitives";
import { remoteProblem, RemoteWaiting } from "./RemoteConnect";

const useScanSupported = () => { const [ok, set] = useState(false); useEffect(() => set(typeof window !== "undefined" && "BarcodeDetector" in window && !!navigator.mediaDevices?.getUserMedia), []); return ok; };

function Scanner({ onCode, onClose }: { onCode: (c: string) => void; onClose: () => void }) {
  const t = useT(), v = useRef<HTMLVideoElement>(null), [err, setErr] = useState("");
  useEffect(() => {
    let stop = false, stream: MediaStream | null = null, timer: ReturnType<typeof setInterval> | null = null;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" }, audio: false });
        if (stop) { stream.getTracks().forEach((x) => x.stop()); return; }
        v.current!.srcObject = stream; await v.current!.play();
        const Det = (window as unknown as { BarcodeDetector: new (o: { formats: string[] }) => { detect(i: HTMLVideoElement): Promise<{ rawValue: string }[]> } }).BarcodeDetector;
        const det = new Det({ formats: ["qr_code"] });
        timer = setInterval(async () => { try { const r = await det.detect(v.current!); const hit = r.find((x) => /^TZR?1\./.test(x.rawValue)); if (hit) { onCode(hit.rawValue); } } catch { /* frame not ready */ } }, 300);
      } catch { setErr(t({ en: "The camera did not open. Paste the code instead.", hi: "कैमरा नहीं खुला। कोड पेस्ट करो।", bn: "ক্যামেরা খোলেনি। কোড পেস্ট করো।" })); }
    })();
    return () => { stop = true; if (timer) clearInterval(timer); stream?.getTracks().forEach((x) => x.stop()); };
  }, [onCode, t]);
  return (
    <div className="grid gap-2">
      <video ref={v} playsInline muted className="w-full rounded-2xl bg-black" />
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
      <button className="btn btn-ghost" onClick={onClose}>{t({ en: "Close camera", hi: "कैमरा बंद करो", bn: "ক্যামেরা বন্ধ করো" })}</button>
    </div>
  );
}

function CodeInput({ onCode, label, id, invitations = false }: { onCode: (c: string) => void; label: string; id: string; /** also take an invitation for the internet connection */ invitations?: boolean }) {
  const t = useT(), canScan = useScanSupported(), [text, setText] = useState(""), [cam, setCam] = useState(false), [err, setErr] = useState("");
  const use = (c: string) => { try { if (!(invitations && isInvitation(c))) decodeSignal(c); setErr(""); setCam(false); onCode(c); } catch (e) { setErr((e as Error).message); } };
  return (
    <div className="grid gap-2 rounded-2xl border-2 border-line p-3">
      <p className="font-bold">{label}</p>
      {cam ? <Scanner onClose={() => setCam(false)} onCode={use} /> : (
        <>
          {canScan && <button className="btn btn-gold" onClick={() => setCam(true)}><Camera size={22} />{t({ en: "Scan with camera", hi: "कैमरे से स्कैन करो", bn: "ক্যামেরা দিয়ে স্ক্যান করো" })}</button>}
          <Field label={canScan ? t({ en: "Or paste the code", hi: "या कोड पेस्ट करो", bn: "অথবা কোড পেস্ট করো" }) : t({ en: "Paste the code", hi: "कोड पेस्ट करो", bn: "কোড পেস্ট করো" })}>
            <textarea data-testid={`input-${id}`} className={`${inputCls} font-mono text-xs`} rows={3} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
          <button className="btn btn-ghost" disabled={!text.trim()} data-testid={`use-${id}`} onClick={() => use(text)}><ClipboardPaste size={20} />{t({ en: "Use this code", hi: "यह कोड इस्तेमाल करो", bn: "এই কোড ব্যবহার করো" })}</button>
        </>
      )}
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
    </div>
  );
}

const noWebrtc = (t: ReturnType<typeof useT>) => <p role="alert" className="font-semibold text-terracotta">{t({ en: "This browser cannot connect two phones directly. Use Chrome on Android.", hi: "यह ब्राउज़र दो फ़ोन को सीधे नहीं जोड़ सकता। Android पर Chrome इस्तेमाल करो।", bn: "এই ব্রাউজার দুটি ফোন সরাসরি জুড়তে পারে না। Android-এ Chrome ব্যবহার করো।" })}</p>;

/** Owner's phone: show a code, take the helper's code back. `newHelper` adds a single-use invite so a first-time helper can join. */
export function OwnerConnect({ newHelper }: { newHelper: boolean }) {
  const t = useT(), creds = useShop((s) => s.creds), peers = useShop((s) => s.peers);
  const [offer, setOffer] = useState<string | null>(null), [accept, setAccept] = useState<((a: string) => Promise<void>) | null>(null), [link, setLink] = useState<PeerLink | null>(null);
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false), [done, setDone] = useState(false);
  const begin = async () => {
    setBusy(true); setErr(""); setDone(false);
    try {
      const invite = newHelper ? (await createInvite("helper")).code : undefined;
      const h = await PeerLink.host({ invite, shop: creds?.shopId, shopName: creds?.shopName });
      setOffer(h.offer); setAccept(() => h.accept); setLink(h.link);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  const got = async (answer: string) => {
    if (!accept || !link) return;
    setBusy(true); setErr("");
    try { await accept(answer); await link.whenOpen(45_000); serveHelper(link); setDone(true); setOffer(null); }
    catch (e) { setErr(t({ en: "Could not connect. Both phones must be on the same Wi-Fi or hotspot, with the app open. Start again.", hi: "जुड़ नहीं पाया। दोनों फ़ोन एक ही वाई-फ़ाई या हॉटस्पॉट पर हों और ऐप खुला हो। फिर से शुरू करो।", bn: "জোড়া লাগেনি। দুটি ফোন একই ওয়াই-ফাই বা হটস্পটে থাকতে হবে, অ্যাপ খোলা রেখে। আবার শুরু করো।" }) + ((e as Error).message ? ` (${(e as Error).message})` : "")); link.close(); setOffer(null); }
    setBusy(false);
  };
  if (!p2pSupported()) return noWebrtc(t);
  return (
    <div className="grid gap-3" data-testid="owner-connect">
      {done && <p role="status" className="flex items-center gap-2 rounded-2xl bg-verdigris/15 p-3 font-bold"><CheckCircle2 className="text-verdigris" size={24} />{t({ en: "Connected. The other phone is syncing now.", hi: "जुड़ गया। दूसरा फ़ोन अभी सिंक हो रहा है।", bn: "জোড়া লেগেছে। অন্য ফোন এখন সিঙ্ক করছে।" })}</p>}
      {peers > 0 && !done && <p className="flex items-center gap-2 font-semibold"><Link2 size={20} />{t({ en: `${peers} phone connected now`, hi: `अभी ${peers} फ़ोन जुड़ा है`, bn: `এখন ${peers}টি ফোন যুক্ত` })}</p>}
      {!offer && <button className="btn btn-gold" data-testid="owner-begin" disabled={busy} onClick={begin}>{busy ? <Loader2 className="animate-spin" size={20} /> : <Smartphone size={20} />}{newHelper ? t({ en: "Add a helper's phone", hi: "हेल्पर का फ़ोन जोड़ो", bn: "সহকারীর ফোন যোগ করো" }) : t({ en: "Connect the helper's phone now", hi: "हेल्पर का फ़ोन अभी जोड़ो", bn: "সহকারীর ফোন এখনই জোড়ো" })}</button>}
      {offer && (
        <>
          <p className="text-sm text-ink-2">{t({ en: "Step 1. On the helper's phone, open the app and scan this. Step 2. Scan the code the helper's phone shows back.", hi: "कदम 1. हेल्पर के फ़ोन पर ऐप खोलकर इसे स्कैन कराओ। कदम 2. हेल्पर का फ़ोन जो कोड दिखाए उसे स्कैन करो।", bn: "ধাপ ১. সহকারীর ফোনে অ্যাপ খুলে এটা স্ক্যান করাও। ধাপ ২. সহকারীর ফোন যে কোড দেখাবে সেটা স্ক্যান করো।" })}</p>
          <CodeBox id="offer" code={offer} label={t({ en: "My code (show this to the helper)", hi: "मेरा कोड (हेल्पर को दिखाओ)", bn: "আমার কোড (সহকারীকে দেখাও)" })} />
          <CodeInput id="answer" onCode={got} label={t({ en: "The helper's code (scan or paste)", hi: "हेल्पर का कोड (स्कैन या पेस्ट)", bn: "সহকারীর কোড (স্ক্যান বা পেস্ট)" })} />
        </>
      )}
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
      <p className="text-sm text-ink-3">{t({ en: "No internet and no computer needed. Both phones just need the same Wi-Fi, or one phone's hotspot.", hi: "इंटरनेट या कंप्यूटर नहीं चाहिए। दोनों फ़ोन एक ही वाई-फ़ाई पर हों, या एक फ़ोन का हॉटस्पॉट।", bn: "ইন্টারনেট বা কম্পিউটার লাগবে না। দুটি ফোন একই ওয়াই-ফাইয়ে থাকলেই হবে, বা একটির হটস্পট।" })}</p>
    </div>
  );
}

/** Helper's phone: scan the owner's code, show the answer. `join` = first time (needs your name); otherwise re-connect an already-joined phone. */
export function HelperConnect({ join, name, deviceName }: { join: boolean; name?: string; deviceName?: string }) {
  const t = useT(), asking = useShop((s) => s.remote?.status === "pending" || s.remote?.status === "refused");
  const [answer, setAnswer] = useState<string | null>(null), [err, setErr] = useState(""), [busy, setBusy] = useState(false), [ok, setOk] = useState(false);
  const got = async (offerCode: string) => {
    setBusy(true); setErr("");
    if (join && isInvitation(offerCode)) { // the owner is far away: ask over the internet
      try { await remoteJoin({ code: offerCode, name: name || "Helper", deviceName: deviceName || "Helper phone", url: readInvitation(offerCode).url ?? DEFAULT_RELAY }); }
      catch (e) { setErr(remoteProblem(t, (e as { code?: string }).code || (e as Error).message)); }
      setBusy(false); return;
    }
    if (!p2pSupported()) { setErr(t({ en: "This browser cannot connect two phones directly. Use Chrome on Android.", hi: "यह ब्राउज़र दो फ़ोन को सीधे नहीं जोड़ सकता। Android पर Chrome इस्तेमाल करो।", bn: "এই ব্রাউজার দুটি ফোন সরাসরি জুড়তে পারে না। Android-এ Chrome ব্যবহার করো।" })); setBusy(false); return; }
    try {
      const g = await PeerLink.guest(offerCode);
      setAnswer(g.answer);
      await g.link.whenOpen(120_000);
      if (join) {
        if (!g.offer.invite) throw Object.assign(new Error("this code has no invite; ask the owner to choose Add a helper's phone"), { code: "no_invite" });
        await pairJoinPeer(g.link, { code: g.offer.invite, name: name || "Helper", deviceName: deviceName || "Helper phone" });
      } else attachOwnerLink(g.link);
      setOk(true); setAnswer(null);
    } catch (e) {
      const c = (e as { code?: string }).code;
      setErr(c === "code_used" ? t({ en: "This code was already used. Ask the owner for a new one.", hi: "यह कोड पहले इस्तेमाल हो चुका है। मालिक से नया माँगो।", bn: "এই কোড আগেই ব্যবহার হয়েছে। মালিকের কাছে নতুন চাও।" })
        : c === "code_expired" ? t({ en: "This code has expired. Ask the owner for a new one.", hi: "यह कोड पुराना हो गया। मालिक से नया माँगो।", bn: "এই কোডের সময় শেষ। মালিকের কাছে নতুন চাও।" })
        : t({ en: "Could not connect. Both phones must be on the same Wi-Fi or hotspot, with the app open. Try again.", hi: "जुड़ नहीं पाया। दोनों फ़ोन एक ही वाई-फ़ाई या हॉटस्पॉट पर हों और ऐप खुला हो। फिर कोशिश करो।", bn: "জোড়া লাগেনি। দুটি ফোন একই ওয়াই-ফাই বা হটস্পটে থাকতে হবে, অ্যাপ খোলা রেখে। আবার চেষ্টা করো।" }));
      setAnswer(null);
    }
    setBusy(false);
  };
  if (join && asking) return <RemoteWaiting />;
  if (!join && !p2pSupported()) return noWebrtc(t);
  return (
    <div className="grid gap-3" data-testid="helper-connect">
      {ok && <p role="status" className="flex items-center gap-2 rounded-2xl bg-verdigris/15 p-3 font-bold"><CheckCircle2 className="text-verdigris" size={24} />{t({ en: "Connected to the owner's phone.", hi: "मालिक के फ़ोन से जुड़ गया।", bn: "মালিকের ফোনের সঙ্গে জোড়া লেগেছে।" })}</p>}
      {!ok && !answer && <CodeInput id="offer" invitations={join} onCode={got} label={t({ en: "The owner's code (scan or paste)", hi: "मालिक का कोड (स्कैन या पेस्ट)", bn: "মালিকের কোড (স্ক্যান বা পেস্ট)" })} />}
      {answer && <>
        <p className="text-sm text-ink-2">{t({ en: "Now show this to the owner's phone and wait.", hi: "अब इसे मालिक के फ़ोन को दिखाओ और रुको।", bn: "এখন এটা মালিকের ফোনকে দেখাও আর অপেক্ষা করো।" })}</p>
        <CodeBox id="answer" code={answer} label={t({ en: "My code (show this to the owner)", hi: "मेरा कोड (मालिक को दिखाओ)", bn: "আমার কোড (মালিককে দেখাও)" })} />
        {busy && <p className="flex items-center gap-2 font-semibold"><Loader2 className="animate-spin" size={20} />{t({ en: "Waiting for the owner's phone…", hi: "मालिक के फ़ोन का इंतज़ार…", bn: "মালিকের ফোনের অপেক্ষা…" })}</p>}
      </>}
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
    </div>
  );
}
