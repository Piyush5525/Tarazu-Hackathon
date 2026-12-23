"use client";
import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import type { SceneKind } from "./three/scenes";
import { BookBand } from "./tarazu/Hero";

/** three.js never runs on the server; the 3D chunk loads after the page is usable. */
export const Scene3D = dynamic(() => import("./three/Scene3D"), { ssr: false, loading: () => null });

/** Swings up flat as it scrolls into view. CSS only (theme.css), so the content is always there even if an animation cannot run. */
export function Reveal({ children, className = "", as: C = "div" }: { children: ReactNode; className?: string; delay?: number; as?: "div" | "section" | "li" }) {
  return <C className={`tz-row ${className}`}>{children}</C>;
}

/** Page title. Stock, Udhaar and Report get the coloured band with the turning 3D picture; other pages get a plain, quick title. */
export function PageHero({ title, sub, kind, right, children }: { title: ReactNode; sub?: ReactNode; kind: SceneKind; right?: ReactNode; dark?: boolean; height?: number; children?: ReactNode }) {
  const band = kind === "boxes" || kind === "book" || kind === "bars";
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3">
      {band ? <BookBand kind={kind} title={title} /> : (
        <div className="flex flex-wrap items-center gap-2 px-1">
          <div className="mr-auto min-w-0">
            <h1 className="text-[28px]">{title}</h1>
            {sub && <p className="mt-1 text-base text-ink-3">{sub}</p>}
          </div>
          {right}
        </div>
      )}
      {(children || (band && right)) && <div className="flex flex-wrap items-center gap-2">{band && right}{children}</div>}
    </div>
  );
}

/** A small label shown just under a page title. */
export function StageChip(_: { children: ReactNode; tone?: "gold" | "ok" | "warn" | "dark" }) { return null; } // decorative labels are not shown
