"use client";
import { Volume2, Square } from "lucide-react";
import { useEffect, useState } from "react";
import { useStore } from "@/lib/store";
import { speak, stopSpeaking } from "@/ai/voice/voice";
import { useT } from "@/lib/i18n";

/** "Listen" button: reads the given text aloud in the chosen language. On every card a karigar must understand. */
export function Speak({ text, className = "", label = true }: { text: string; className?: string; label?: boolean }) {
  const lang = useStore((s) => s.lang);
  const t = useT();
  const [on, setOn] = useState(false);
  useEffect(() => () => stopSpeaking(), []);
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); if (on) { stopSpeaking(); setOn(false); } else { setOn(true); speak(text, lang, () => setOn(false)); } }}
      className={`inline-flex min-h-12 items-center gap-2 rounded-full border border-gold/50 bg-gold-2/25 px-4 text-sm font-bold text-gold-deep active:scale-95 ${className}`}
      aria-label={t({ en: "Listen", hi: "सुनो", bn: "শোনো" })}
    >
      {on ? <Square size={18} fill="currentColor" /> : <Volume2 size={20} />}
      {label && <span>{on ? t({ en: "Stop", hi: "रोको", bn: "থামো" }) : t({ en: "Listen", hi: "सुनो", bn: "শোনো" })}</span>}
    </button>
  );
}
