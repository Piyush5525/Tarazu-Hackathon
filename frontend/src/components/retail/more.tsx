"use client";
// A long list, a screenful at a time: a shop with thousands of items would otherwise draw thousands of rows before anything can be tapped.
// The next rows come by themselves near the end of the list; the button does the same for anyone who does not scroll. Searching looks at everything.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { useT } from "@/lib/i18n";
import { useFmt } from "@/core/ledger/fmt";

const STEP = 60;
/** `about`: what the list shows (search words, filters). When that changes the list starts at the top again. */
export function useMore<T>(all: T[], about: string): { shown: T[]; more: ReactNode } {
  const [n, setN] = useState({ about, n: STEP }), t = useT(), { nd } = useFmt(), end = useRef<HTMLButtonElement>(null), count = n.about === about ? n.n : STEP, left = all.length - count;
  useEffect(() => {
    const e = end.current; if (!e || typeof IntersectionObserver === "undefined") return;
    const o = new IntersectionObserver((x) => { if (x.some((y) => y.isIntersecting)) setN({ about, n: count + STEP }); }, { rootMargin: "600px" }); o.observe(e); return () => o.disconnect();
  }, [about, count, left > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const l = nd(String(Math.max(0, left)));
  return { shown: left > 0 ? all.slice(0, count) : all, more: left > 0 && <button ref={end} type="button" className="btn btn-ghost w-full" onClick={() => setN({ about, n: count + STEP })}><ChevronDown size={22} />{t({ en: `Show more (${l} left)`, hi: `और दिखाओ (${l} बाकी)`, bn: `আরও দেখাও (${l}টি বাকি)` })}</button> };
}
