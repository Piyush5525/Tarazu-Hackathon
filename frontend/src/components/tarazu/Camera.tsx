"use client";
// The live camera with a frame. Calls onCode once for each barcode held inside the frame; take it away and show it again to count one more.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CameraOff, Zap } from "lucide-react";
import { useT } from "@/lib/i18n";
import { cleanBarcode } from "@/core/ledger/barcode";
import { getReader } from "./reader";

type State = "starting" | "on" | "blocked" | "none" | "insecure" | "busy" | "reader";
type Caps = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[] };
const AWAY = 1100; // ms a code must be out of the frame before the same code counts again

export default function Camera({ onCode, paused, look, note, children }: { onCode: (code: string) => void; paused: boolean; look: "" | "hit" | "new"; note: ReactNode; children?: ReactNode }) {
  const t = useT(), video = useRef<HTMLVideoElement>(null), frame = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>("starting"), [torch, setTorch] = useState<boolean | null>(null), [again, setAgain] = useState(0);
  const track = useRef<MediaStreamTrack | null>(null), live = useRef({ onCode, paused }); live.current = { onCode, paused };

  useEffect(() => {
    let off = false, stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined, starting = false;
    const seen = { code: "", at: 0, maybe: "", n: 0 }, canvas = document.createElement("canvas");
    const stop = () => { clearTimeout(timer); timer = undefined; stream?.getTracks().forEach((x) => x.stop()); stream = null; track.current = null; setTorch(null); };
    const start = async () => {
      if (stream || starting || off) return;
      if (!navigator.mediaDevices?.getUserMedia) { setState(window.isSecureContext ? "none" : "insecure"); return; }
      starting = true; setState("starting");
      try {
        const s = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } } });
        starting = false;
        if (off || document.hidden) { s.getTracks().forEach((x) => x.stop()); return; }
        stream = s; const tr = s.getVideoTracks()[0]; track.current = tr;
        tr.onended = () => { stop(); if (!off && !document.hidden) setState("busy"); };
        const caps = (tr.getCapabilities?.() ?? {}) as Caps; setTorch(caps.torch ? false : null);
        if (caps.focusMode?.includes("continuous")) void tr.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }).catch(() => {});
        const v = video.current!; v.srcObject = s; await v.play().catch(() => {}); if (off) return; setState("on");
      } catch (e) {
        starting = false; if (off) return;
        const n = (e as DOMException).name; setState(n === "NotAllowedError" || n === "SecurityError" ? "blocked" : n === "NotReadableError" || n === "AbortError" ? "busy" : "none"); return;
      }
      try { const read = await getReader(); if (!off && stream) void watch(read); } catch { if (!off) setState("reader"); }
    };
    const watch = async (read: Awaited<ReturnType<typeof getReader>>) => {
      if (off || !stream) return;
      const v = video.current, f = frame.current, b = box.current, t0 = performance.now();
      if (v && f && b && v.videoWidth && !live.current.paused) {
        // only the part of the picture inside the frame (and a little around it) is read
        const B = b.getBoundingClientRect(), F = f.getBoundingClientRect(), k = Math.max(B.width / v.videoWidth, B.height / v.videoHeight);
        const ox = (v.videoWidth * k - B.width) / 2, oy = (v.videoHeight * k - B.height) / 2, m = F.width * 0.08;
        const sx = Math.max(0, (F.left - B.left - m + ox) / k), sy = Math.max(0, (F.top - B.top - m + oy) / k), sw = Math.min(v.videoWidth - sx, (F.width + 2 * m) / k), sh = Math.min(v.videoHeight - sy, (F.height + 2 * m) / k), q = Math.min(1, 1000 / sw);
        canvas.width = Math.round(sw * q); canvas.height = Math.round(sh * q);
        canvas.getContext("2d", { willReadFrequently: true })!.drawImage(v, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
        const raw = await read(canvas).catch(() => null), code = raw && cleanBarcode(raw), now = performance.now();
        if (off) return;
        if (code) {
          if (code === seen.code && now - seen.at < AWAY) seen.at = now;
          else if (code === seen.maybe && ++seen.n >= 2) { seen.code = code; seen.at = now; seen.maybe = ""; seen.n = 0; if (!live.current.paused) live.current.onCode(code); } // read twice alike before it counts
          else if (code !== seen.maybe) { seen.maybe = code; seen.n = 1; }
        }
      } else if (live.current.paused && seen.code) seen.at = performance.now();
      timer = setTimeout(() => void watch(read), Math.max(30, 110 - (performance.now() - t0)));
    };
    const vis = () => { if (document.hidden) stop(); else void start(); };
    void start(); document.addEventListener("visibilitychange", vis);
    return () => { off = true; document.removeEventListener("visibilitychange", vis); stop(); };
  }, [again]);

  const light = useCallback(async () => {
    const on = !torch; try { await track.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }); setTorch(on); } catch { setTorch(null); }
  }, [torch]);
  const msg = { starting: t({ en: "Opening the camera…", hi: "कैमरा खुल रहा है…", bn: "ক্যামেরা খুলছে…" }), on: "",
    blocked: t({ en: "The camera is not allowed. Tap the lock beside the address, allow Camera, then try again.", hi: "कैमरे की इजाज़त नहीं है। पते के पास ताले पर दबाओ, Camera चालू करो, फिर कोशिश करो।", bn: "ক্যামেরার অনুমতি নেই। ঠিকানার পাশের তালায় চাপো, Camera চালু করো, আবার চেষ্টা করো।" }),
    none: t({ en: "No camera found here. Tap “No barcode” and type the number under the lines.", hi: "यहाँ कैमरा नहीं मिला। “बारकोड नहीं” दबाकर लाइनों के नीचे का नंबर लिखो।", bn: "এখানে ক্যামেরা নেই। “বারকোড নেই” চেপে দাগের নিচের নম্বর লেখো।" }),
    insecure: t({ en: "The camera works only when the address starts with https.", hi: "कैमरा तभी चलेगा जब पता https से शुरू हो।", bn: "ঠিকানা https দিয়ে শুরু হলেই ক্যামেরা চলবে।" }),
    busy: t({ en: "Another app is using the camera. Close it and try again.", hi: "कोई और ऐप कैमरा चला रहा है। उसे बंद करके फिर कोशिश करो।", bn: "অন্য অ্যাপ ক্যামেরা চালাচ্ছে। সেটা বন্ধ করে আবার চেষ্টা করো।" }),
    reader: t({ en: "The barcode reader did not load. Connect to the shop computer once and try again.", hi: "बारकोड पढ़ने वाला नहीं खुला। एक बार दुकान के कंप्यूटर से जुड़कर फिर कोशिश करो।", bn: "বারকোড রিডার খোলেনি। একবার দোকানের কম্পিউটারে যুক্ত হয়ে আবার চেষ্টা করো।" }) }[state];
  return (
    <div ref={box} className="tz-cam" data-look={look || undefined} data-state={state}>
      <video ref={video} playsInline muted autoPlay aria-label={t({ en: "Camera", hi: "कैमरा", bn: "ক্যামেরা" })} />
      <div className="tz-cam-top">{children}
        {torch !== null && <button type="button" onClick={light} aria-pressed={torch} aria-label={t({ en: "Torch", hi: "टॉर्च", bn: "টর্চ" })} className="tz-torch"><Zap size={24} strokeWidth={1.9} /></button>}
      </div>
      {state === "on" || state === "starting" ? <>
        <div ref={frame} className="tz-frame" aria-hidden="true"><svg viewBox="0 0 292 172" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round"><path d="M3 56V38A35 35 0 0 1 38 3H62M230 3H254A35 35 0 0 1 289 38V56M289 116V134A35 35 0 0 1 254 169H230M62 169H38A35 35 0 0 1 3 134V116" /></svg>{state === "on" && !paused && <i />}</div>
        <p className="tz-cam-note" aria-live="polite"><span>{state === "on" ? note : msg}</span></p>
      </> : <div className="tz-cam-off" role="alert"><CameraOff size={34} strokeWidth={1.7} /><p>{msg}</p>
        {state !== "insecure" && <button type="button" onClick={() => setAgain((n) => n + 1)}>{t({ en: "Try again", hi: "फिर कोशिश करो", bn: "আবার চেষ্টা করো" })}</button>}</div>}
    </div>
  );
}
