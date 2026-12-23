import type React from "react";
const SETS = ["0123456789", "০১২৩৪৫৬৭৮৯", "०१२३४५६७८९"];
/** A figure whose digits roll into place like an odometer. The plain figure is what screen readers and copying get. */
export default function Roll({ v, className = "" }: { v: string; className?: string }) {
  let k = 0;
  return (
    <span className={`dk-roll ${className}`}><span className="sr-only">{v}</span><span aria-hidden="true">
      {[...v].map((c, i, all) => { const set = SETS.findIndex((s) => s.includes(c)); if (set < 0) return <span key={all.length - i} data-c={c} className={c === "₹" ? "dk-rs" : undefined} />;
        const n = [...SETS[set]].indexOf(c); return <i key={all.length - i} data-set={set} style={{ "--n": n, "--k": k++ } as React.CSSProperties}><u /></i>; })}
    </span></span>
  );
}
