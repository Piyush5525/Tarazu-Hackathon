"use client";
import { useEffect } from "react";

const LIT = ".card, .dk-card, .tz-band, .tz-tile, .dk-lit";
/** Light follows the pointer across a card; cards marked .dk-tilt lean toward it. One listener for the whole page, one update per frame. */
export function useDepth(on: boolean) {
  useEffect(() => {
    if (!on || !matchMedia("(pointer: fine)").matches) return;
    const calm = matchMedia("(prefers-reduced-motion: reduce)");
    let el: HTMLElement | null = null, raf = 0, x = 0, y = 0;
    const clear = (e: HTMLElement | null) => { for (const p of ["--mx", "--my", "--rx", "--ry"]) e?.style.removeProperty(p); };
    const paint = () => {
      raf = 0; if (!el?.isConnected) return;
      const r = el.getBoundingClientRect(), px = x - r.left, py = y - r.top;
      el.style.setProperty("--mx", `${px}px`); el.style.setProperty("--my", `${py}px`);
      if (el.classList.contains("dk-tilt") && !calm.matches) {
        const k = Math.min(5, 1500 / r.width); // wide cards lean less
        el.style.setProperty("--ry", `${((px / r.width - 0.5) * 2 * k).toFixed(2)}deg`); el.style.setProperty("--rx", `${((0.5 - py / r.height) * 2 * k).toFixed(2)}deg`);
      }
    };
    const move = (e: PointerEvent) => {
      const n = (e.target as Element | null)?.closest?.<HTMLElement>(LIT) ?? null;
      if (n !== el) { clear(el); el = n; }
      x = e.clientX; y = e.clientY; if (el && !raf) raf = requestAnimationFrame(paint);
    };
    const out = () => { clear(el); el = null; };
    document.addEventListener("pointermove", move, { passive: true }); document.documentElement.addEventListener("pointerleave", out);
    return () => { cancelAnimationFrame(raf); clear(el); document.removeEventListener("pointermove", move); document.documentElement.removeEventListener("pointerleave", out); };
  }, [on]);
}
