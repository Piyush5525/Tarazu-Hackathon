"use client";
// The live camera with a frame. Calls onCode once for each barcode held inside the frame; take it away and show it again to count one more.
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CameraOff, Zap, ZoomIn } from "lucide-react";
import { useT } from "@/lib/i18n";
import { PHONE_ONLY } from "@/lib/host";
import { ScanGate, type ScanRead } from "@/core/shop/scan-read";
import { getReader } from "./reader";

type State = "starting" | "on" | "blocked" | "none" | "insecure" | "busy" | "reader";
type Caps = MediaTrackCapabilities & { torch?: boolean; focusMode?: string[]; pointsOfInterest?: unknown; zoom?: { min: number; max: number } };

export default function Camera({ onCode, paused, look, note, children }: { onCode: (read: ScanRead) => void; paused: boolean; look: "" | "hit" | "new"; note: ReactNode; children?: ReactNode }) {
  const t = useT(), video = useRef<HTMLVideoElement>(null), frame = useRef<HTMLDivElement>(null), box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>("starting"), [torch, setTorch] = useState<boolean | null>(null), [again, setAgain] = useState(0), [help, setHelp] = useState<"" | "steadying" | "several">(""), [zoom, setZoom] = useState<{ on: boolean; by: number } | null>(null);
  const track = useRef<MediaStreamTrack | null>(null), live = useRef({ onCode, paused }); live.current = { onCode, paused };

  useEffect(() => {
    let off = false, stream: MediaStream | null = null, timer: ReturnType<typeof setTimeout> | undefined, starting = false;
    const gate = new ScanGate(), canvas = document.createElement("canvas");
    let turn = 0, square = false, told = "", quiet = 0;
    const say = (h: "" | "steadying" | "several") => { quiet = h ? 0 : quiet + 1; if (h !== told && (h || quiet > 5)) { told = h; setHelp(h); } }; // the hint does not flicker
    const stop = () => { clearTimeout(timer); timer = undefined; stream?.getTracks().forEach((x) => x.stop()); stream = null; track.current = null; setTorch(null); setZoom(null); };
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
        const caps = (tr.getCapabilities?.() ?? {}) as Caps; setTorch(caps.torch ? false : null); setZoom(caps.zoom && caps.zoom.max >= 2 ? { on: false, by: 2 } : null);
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
        square = turn++ % 6 === 5 || told === "steadying"; // square codes now and then, and while a line code is being checked
        const raw = await read(canvas, square).catch(() => []);
        if (off) return;
        if (live.current.paused) gate.hold(performance.now()); // a question opened while this picture was being read
        else { const g = gate.push(raw, performance.now()); say(g.seen === "nothing" ? "" : g.seen); if (g.read) live.current.onCode(g.read); }
      } else if (live.current.paused) gate.hold(performance.now());
      timer = setTimeout(() => void watch(read), Math.max(30, 110 - (performance.now() - t0)));
    };
    const vis = () => { if (document.hidden) stop(); else void start(); };
    void start(); document.addEventListener("visibilitychange", vis);
    return () => { off = true; document.removeEventListener("visibilitychange", vis); stop(); };
  }, [again]);

  const light = useCallback(async () => {
    const on = !torch; try { await track.current?.applyConstraints({ advanced: [{ torch: on } as MediaTrackConstraintSet] }); setTorch(on); } catch { setTorch(null); }
  }, [torch]);
  const closer = async () => {
    if (!zoom) return; const caps = (track.current?.getCapabilities?.() ?? {}) as Caps, min = caps.zoom?.min ?? 1;
    try { await track.current?.applyConstraints({ advanced: [{ zoom: zoom.on ? min : Math.min(caps.zoom?.max ?? 1, Math.max(min, 1) * zoom.by) } as MediaTrackConstraintSet] }); setZoom({ ...zoom, on: !zoom.on }); } catch { setZoom(null); }
  };
  /** Tap the picture to focus there, on phones that can; elsewhere the camera keeps focusing by itself. */
  const focus = (e: { clientX: number; clientY: number }) => {
    const tr = track.current, v = video.current, caps = (tr?.getCapabilities?.() ?? {}) as Caps; if (!tr || !v || !caps.focusMode?.includes("single-shot")) return;
    const B = v.getBoundingClientRect(), at = { x: (e.clientX - B.left) / B.width, y: (e.clientY - B.top) / B.height };
    void tr.applyConstraints({ advanced: [{ focusMode: "single-shot", ...(caps.pointsOfInterest !== undefined ? { pointsOfInterest: [at] } : {}) } as MediaTrackConstraintSet] })
      .then(() => new Promise((ok) => setTimeout(ok, 1500))).then(() => (caps.focusMode?.includes("continuous") ? tr.applyConstraints({ advanced: [{ focusMode: "continuous" } as MediaTrackConstraintSet] }) : undefined)).catch(() => {});
  };
  const hint = !paused && !look && help === "several" ? t({ en: "Two barcodes here. Show only one.", hi: "यहाँ दो बारकोड हैं। सिर्फ़ एक दिखाओ।", bn: "এখানে দুটো বারকোড। শুধু একটা দেখাও।" }) : !paused && !look && help === "steadying" ? t({ en: "Hold it still…", hi: "ऐसे ही पकड़े रहो…", bn: "এভাবেই ধরে রাখো…" }) : null;
  const msg = { starting: t({ en: "Opening the camera…", hi: "कैमरा खुल रहा है…", bn: "ক্যামেরা খুলছে…" }), on: "",
    blocked: t({ en: "The camera is not allowed. Tap the lock beside the address, allow Camera, then try again.", hi: "कैमरे की इजाज़त नहीं है। पते के पास ताले पर दबाओ, Camera चालू करो, फिर कोशिश करो।", bn: "ক্যামেরার অনুমতি নেই। ঠিকানার পাশের তালায় চাপো, Camera চালু করো, আবার চেষ্টা করো।" }),
    none: t({ en: "No camera found here. Tap “No barcode” and type the number under the lines.", hi: "यहाँ कैमरा नहीं मिला। “बारकोड नहीं” दबाकर लाइनों के नीचे का नंबर लिखो।", bn: "এখানে ক্যামেরা নেই। “বারকোড নেই” চেপে দাগের নিচের নম্বর লেখো।" }),
    insecure: t({ en: "The camera works only when the address starts with https.", hi: "कैमरा तभी चलेगा जब पता https से शुरू हो।", bn: "ঠিকানা https দিয়ে শুরু হলেই ক্যামেরা চলবে।" }),
    busy: t({ en: "Another app is using the camera. Close it and try again.", hi: "कोई और ऐप कैमरा चला रहा है। उसे बंद करके फिर कोशिश करो।", bn: "অন্য অ্যাপ ক্যামেরা চালাচ্ছে। সেটা বন্ধ করে আবার চেষ্টা করো।" }),
    reader: PHONE_ONLY ? t({ en: "The barcode reader did not load. Connect to the internet once and try again.", hi: "बारकोड पढ़ने वाला नहीं खुला। एक बार इंटरनेट से जुड़कर फिर कोशिश करो।", bn: "বারকোড রিডার খোলেনি। একবার ইন্টারনেটে যুক্ত হয়ে আবার চেষ্টা করো।" }) : t({ en: "The barcode reader did not load. Connect to the shop computer once and try again.", hi: "बारकोड पढ़ने वाला नहीं खुला। एक बार दुकान के कंप्यूटर से जुड़कर फिर कोशिश करो।", bn: "বারকোড রিডার খোলেনি। একবার দোকানের কম্পিউটারে যুক্ত হয়ে আবার চেষ্টা করো।" }) }[state];
  return (
    <div ref={box} className="tz-cam" data-look={look || undefined} data-state={state}>
      <video ref={video} onClick={focus} playsInline muted autoPlay aria-label={t({ en: "Camera", hi: "कैमरा", bn: "ক্যামেরা" })} />
      <div className="tz-cam-top">{children}
        <span className="flex gap-2">{zoom && <button type="button" onClick={() => void closer()} aria-pressed={zoom.on} aria-label={t({ en: "Bring closer", hi: "पास लाओ", bn: "কাছে আনো" })} className="tz-torch"><ZoomIn size={24} strokeWidth={1.9} /></button>}
        {torch !== null && <button type="button" onClick={light} aria-pressed={torch} aria-label={t({ en: "Torch", hi: "टॉर्च", bn: "টর্চ" })} className="tz-torch"><Zap size={24} strokeWidth={1.9} /></button>}</span>
      </div>
      {state === "on" || state === "starting" ? <>
        <div ref={frame} className="tz-frame" aria-hidden="true"><svg viewBox="0 0 292 172" fill="none" stroke="currentColor" strokeWidth="5" strokeLinecap="round"><path d="M3 56V38A35 35 0 0 1 38 3H62M230 3H254A35 35 0 0 1 289 38V56M289 116V134A35 35 0 0 1 254 169H230M62 169H38A35 35 0 0 1 3 134V116" /></svg>{state === "on" && !paused && <i />}</div>
        <p className="tz-cam-note" aria-live="polite"><span>{state === "on" ? hint ?? note : msg}</span></p>
      </> : <div className="tz-cam-off" role="alert"><CameraOff size={34} strokeWidth={1.7} /><p>{msg}</p>
        {state !== "insecure" && <button type="button" onClick={() => setAgain((n) => n + 1)}>{t({ en: "Try again", hi: "फिर कोशिश करो", bn: "আবার চেষ্টা করো" })}</button>}</div>}
    </div>
  );
}
