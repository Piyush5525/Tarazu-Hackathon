"use client";
import { useEffect } from "react";

/** Marks the cards that are on the screen or close to it (data-near). theme.css and desk.css run the scroll effect on marked cards,
    so every card of a list of any length moves, while only the few near the screen cost any work. */
export function useNear(path: string) {
  useEffect(() => {
    const page = document.querySelector("main"); if (!page || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver((all) => { for (const e of all) e.target.toggleAttribute("data-near", e.isIntersecting); }, { rootMargin: "300px 0px 600px" }), seen = new Set<Element>();
    const look = () => { for (const e of seen) if (!e.isConnected) { io.unobserve(e); seen.delete(e); } page.querySelectorAll(".tz-page :is(.card, .tz-row)").forEach((e) => { if (!seen.has(e)) { seen.add(e); io.observe(e); } }); };
    let raf = 0; const mo = new MutationObserver(() => { raf ||= requestAnimationFrame(() => { raf = 0; look(); }); });
    look(); mo.observe(page, { childList: true, subtree: true });
    return () => { io.disconnect(); mo.disconnect(); cancelAnimationFrame(raf); };
  }, [path]);
}
