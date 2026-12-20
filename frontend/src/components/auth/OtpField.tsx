"use client";
import { AnimatePresence, motion } from "framer-motion";
import { Check, Eye, EyeOff } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";

export type OtpPhase = "idle" | "break" | "checking" | "merge" | "done";
export const OTP_LEN = 6;

// One quadratic curve for every shape, so the edge can morph smoothly between them.
const EDGE = {
  straight: "M0 10 Q150 10 300 10",
  sag: (k: number) => `M0 10 Q150 ${10 + k} 300 10`,
  ramp: "M0 1 Q150 9 300 19",
};

/** The 6-digit login code field. Digits flash, then become dots; the bottom edge sags until all 6 are in and turns green;
 *  a wrong code tips the edge into a ramp and the dots roll off; the right one pulls the dots into a check. */
export default function OtpField({ value, phase, show, onToggleShow, onBreakDone, onMergeDone, label, inputProps }: {
  value: string; phase: OtpPhase; show: boolean; onToggleShow: () => void; onBreakDone: () => void; onMergeDone: () => void; label: string;
  inputProps: InputHTMLAttributes<HTMLInputElement> & { ref?: React.Ref<HTMLInputElement> };
}) {
  const [flash, setFlash] = useState<number | null>(null);
  const prev = useRef(value);
  const slots = useRef<HTMLDivElement>(null);
  const [slotW, setSlotW] = useState(40);
  useLayoutEffect(() => { const el = slots.current; if (!el) return; const ro = new ResizeObserver(() => setSlotW(el.clientWidth / OTP_LEN)); ro.observe(el); return () => ro.disconnect(); }, []);
  useEffect(() => {
    if (value.length === prev.current.length + 1) setFlash(value.length - 1); else setFlash(null);
    prev.current = value;
  }, [value]);
  useEffect(() => { if (flash === null) return; const id = setTimeout(() => setFlash(null), 650); return () => clearTimeout(id); }, [flash]);
  useEffect(() => {
    if (phase === "break") { const id = setTimeout(onBreakDone, 1150); return () => clearTimeout(id); }
    if (phase === "merge") { const id = setTimeout(onMergeDone, 700); return () => clearTimeout(id); }
  }, [phase, onBreakDone, onMergeDone]);

  const full = value.length === OTP_LEN;
  const edge = phase === "break" ? EDGE.ramp : full || phase === "merge" || phase === "done" ? EDGE.straight : EDGE.sag(2 + (OTP_LEN - value.length) * 1.3);
  const edgeColor = phase === "break" ? "#c4553b" : full || phase === "merge" || phase === "done" ? "#1f6f5c" : "#c9a24b";
  const merged = phase === "merge" || phase === "done";

  return (
    <div className="relative">
      <div className="glass relative h-[72px] !rounded-[22px] px-4">
        <div ref={slots} className="pointer-events-none absolute inset-y-0 left-4 right-14 grid grid-cols-6 items-center" aria-hidden="true">
          {Array.from({ length: OTP_LEN }, (_, i) => {
            const ch = value[i];
            const shown = ch !== undefined && (show || flash === i) && !merged;
            return (
              <div key={i} className="relative grid h-full place-items-center">
                {ch === undefined && phase !== "break" && <span className="h-[3px] w-4 rounded-full bg-ink/15" />}
                <AnimatePresence>
                  {ch !== undefined && (
                    <motion.span key={`d${i}`} className="absolute grid place-items-center"
                      initial={{ scale: 0.4, opacity: 0, y: 6 }}
                      animate={
                        phase === "break" ? { x: [0, 12, 150 + (OTP_LEN - i) * 18], y: [0, 6 + i * 1.5, 90], rotate: [0, 90, 400], opacity: [1, 1, 0], transition: { duration: 0.9, times: [0, 0.4, 1], delay: (OTP_LEN - 1 - i) * 0.05, ease: "easeIn" } }
                        : merged ? { x: (OTP_LEN / 2 - 0.5 - i) * slotW, scale: phase === "done" ? 0 : 1.15, opacity: phase === "done" ? 0 : 1, transition: { type: "spring", stiffness: 300, damping: 24 } }
                        : phase === "checking" ? { scale: [1, 1.25, 1], opacity: 1, x: 0, y: 0, transition: { repeat: Infinity, duration: 0.8, delay: i * 0.08 } }
                        : { scale: 1, opacity: 1, x: 0, y: 0, rotate: 0 }}
                      exit={{ scale: 0, opacity: 0, transition: { duration: 0.15 } }}>
                      {shown ? <span className="num text-[28px] font-bold leading-none text-ink">{ch}</span> : <span className="block h-3.5 w-3.5 rounded-full bg-ink" />}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
        <AnimatePresence>
          {phase === "done" && (
            <motion.span key="ok" className="pointer-events-none absolute inset-0 grid place-items-center" initial={{ scale: 0.2, opacity: 0, rotate: -40 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} transition={{ type: "spring", stiffness: 340, damping: 18 }}>
              <span className="grid h-12 w-12 place-items-center rounded-full bg-verdigris text-white shadow-[0_10px_24px_-8px_rgba(31,111,92,.8)]"><Check size={28} strokeWidth={3} /></span>
            </motion.span>
          )}
        </AnimatePresence>
        <input {...inputProps} aria-label={label} className="absolute inset-0 h-full w-full cursor-text rounded-[22px] bg-transparent text-transparent caret-transparent outline-none selection:bg-transparent focus-visible:ring-4 focus-visible:ring-verdigris/40" />
        <button type="button" onClick={onToggleShow} disabled={merged} aria-pressed={show} aria-label={show ? "Hide code" : "Show code"}
          className="absolute right-2 top-1/2 grid h-12 w-12 -translate-y-1/2 place-items-center rounded-full text-ink-2 hover:bg-ink/5">{show ? <EyeOff size={22} /> : <Eye size={22} />}</button>
        <svg className="pointer-events-none absolute inset-x-3 -bottom-[9px] h-5 w-[calc(100%-24px)] overflow-visible" viewBox="0 0 300 20" preserveAspectRatio="none" aria-hidden="true">
          <motion.path d={edge} animate={{ d: edge, stroke: edgeColor }} transition={{ type: "spring", stiffness: phase === "break" ? 500 : 220, damping: phase === "break" ? 14 : 20 }} fill="none" strokeWidth="3.5" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
        </svg>
      </div>
    </div>
  );
}
