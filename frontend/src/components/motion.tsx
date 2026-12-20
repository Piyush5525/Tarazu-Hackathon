"use client";
import dynamic from "next/dynamic";
import { motion } from "framer-motion";
import type { ReactNode } from "react";
import type { SceneKind } from "./three/scenes";

/** three.js never runs on the server; the 3D chunk loads after the page is usable. */
export const Scene3D = dynamic(() => import("./three/Scene3D"), { ssr: false, loading: () => null });

/** Rises into place the first time it scrolls into view. Framer's MotionConfig (in Shell) turns this off for reduced motion. */
export function Reveal({ children, className = "", delay = 0, as = "div" }: { children: ReactNode; className?: string; delay?: number; as?: "div" | "section" | "li" }) {
  const C = as === "section" ? motion.section : as === "li" ? motion.li : motion.div;
  return (
    <C className={className} initial={{ opacity: 0, y: 28, rotateX: 10, scale: 0.97 }} whileInView={{ opacity: 1, y: 0, rotateX: 0, scale: 1 }}
      viewport={{ once: true, amount: 0.15 }} transition={{ type: "spring", stiffness: 220, damping: 26, delay }} style={{ transformPerspective: 800 }}>
      {children}
    </C>
  );
}

/** Page title with its 3D scene underneath (never on top of the words). */
export function PageHero({ title, sub, kind, right, dark = false, height = 190, children }: { title: ReactNode; sub?: ReactNode; kind: SceneKind; right?: ReactNode; dark?: boolean; height?: number; children?: ReactNode }) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      <motion.div className="flex flex-wrap items-center gap-2" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ type: "spring", stiffness: 260, damping: 28 }}>
        <div className="mr-auto min-w-0">
          <h1 className="text-3xl font-semibold leading-tight">{title}</h1>
          {sub && <p className="mt-0.5 text-base font-semibold text-gold-deep">{sub}</p>}
        </div>
        {right}
      </motion.div>
      <motion.div className={dark ? "stage-ink" : "stage"} initial={{ opacity: 0, y: 18, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 200, damping: 26, delay: 0.05 }}>
        <Scene3D kind={kind} height={height} />
      </motion.div>
      {children && <div className="-mt-1 flex flex-wrap gap-2">{children}</div>}
    </div>
  );
}

/** A small label shown just under a 3D stage (never on top of the picture). */
export function StageChip({ children, tone = "gold" }: { children: ReactNode; tone?: "gold" | "ok" | "warn" | "dark" }) {
  const cls = { gold: "text-gold-deep bg-[#fff8e4]/85 border-gold/45", ok: "text-verdigris bg-[#f0faf6]/85 border-verdigris/30", warn: "text-terracotta bg-[#fff0eb]/85 border-terracotta/35", dark: "text-gold-deep bg-[#fff8e4]/85 border-gold/45" }[tone];
  return <span className={`rounded-full border px-2.5 py-1 text-xs font-extrabold ${cls}`}>{children}</span>;
}
