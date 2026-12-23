"use client";
import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Tara, the golden robot. Always in the same corner: she floats, blinks and waves. A tap makes her jump, with rings and sparks. */
export function TaraButton({ open, busy, hello, onTap }: { open: boolean; busy: boolean; hello: boolean; onTap: () => void }) {
  const t = useT(), ref = useRef<HTMLButtonElement>(null), [hi, setHi] = useState(false);
  useEffect(() => { if (!hi) return; const id = setTimeout(() => setHi(false), 1200); return () => clearTimeout(id); }, [hi]);
  const cheer = () => {
    const root = ref.current; setHi(true);
    if (!root || calm()) return;
    const ease = "cubic-bezier(0.2,0.8,0.3,1)";
    root.querySelector("[data-pop]")?.animate([{ transform: "none" }, { transform: "translateY(6px) scale(1.16,0.78)", offset: 0.18 }, { transform: "translateY(-14px) scale(0.92,1.12)", offset: 0.45 }, { transform: "translateY(2px) scale(1.06,0.94)", offset: 0.72 }, { transform: "none" }], { duration: 640, easing: ease });
    root.querySelectorAll(".tz-ring").forEach((e, i) => e.animate([{ transform: "scale(0.8)", opacity: 0.9 }, { transform: "scale(1.42)", opacity: 0 }], { duration: 620, delay: i * 130, easing: ease }));
    root.querySelectorAll(".tz-spark").forEach((e, i) => { const g = (i / 8) * Math.PI * 2 + 0.3, r = i % 2 ? 40 : 34, x = Math.cos(g) * r, y = Math.sin(g) * r; e.animate([{ transform: "scale(0.4)", opacity: 1 }, { transform: `translate(${x}px,${y}px)`, opacity: 1, offset: 0.6 }, { transform: `translate(${x * 1.2}px,${y * 1.2}px) scale(0)`, opacity: 0 }], { duration: 640, easing: ease }); });
  };
  return (
    <>
      {hello && !open && <span className="tz-hello" aria-hidden="true">{t({ en: "Hello!", hi: "नमस्ते!", bn: "নমস্কার!" })}</span>}
      <button ref={ref} type="button" className="tz-tara" aria-label="Tara" aria-expanded={open} data-open={open || undefined} data-wave={busy || hi || undefined} onClick={() => { cheer(); onTap(); }}>
        <i className="tz-ring" /><i className="tz-ring" />{Array.from({ length: 8 }, (_, i) => <i key={i} className="tz-spark" />)}
        <i className="tz-glow" /><i data-pop style={{ inset: 0 }}><i className="tz-float"><i className="tz-bot" /></i></i>
      </button>
    </>
  );
}

/** Three waves that keep flowing; taller while Tara is listening or thinking. */
export const Ribbon = ({ width, height }: { width: number | string; height: number }) => <span className="tz-ribbon" style={{ width, height }} aria-hidden="true"><i /></span>;
