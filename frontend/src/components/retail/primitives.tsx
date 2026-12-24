"use client";
import { Check, Delete, Search, X } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useT, type LT } from "@/lib/i18n";
import { useFmt } from "@/core/ledger/fmt";
import { Speak } from "@/components/ui";

/** Bottom sheet on phones, centred card on desktop. Esc / backdrop / X close it. */
export function Sheet({ open, onClose, title, children, wide = false }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; wide?: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    const prev = document.body.style.overflow; document.body.style.overflow = "hidden";
    ref.current?.focus();
    return () => { window.removeEventListener("keydown", k); document.body.style.overflow = prev; };
  }, [open, onClose]);
  return (
    <>
      <AnimatePresence>
      {open && (
        <motion.div key="sheet" className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/45 backdrop-blur-sm sm:items-center" onClick={onClose} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.18 }}>
          <motion.div ref={ref} tabIndex={-1} role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}
            initial={{ y: 80, opacity: 0.6 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ type: "spring", stiffness: 380, damping: 34 }}
            className={`safe-b flex max-h-[94dvh] w-full flex-col rounded-t-[28px] border border-white/70 bg-paper/95 shadow-2xl outline-none backdrop-blur-xl sm:rounded-[28px] ${wide ? "sm:max-w-3xl" : "sm:max-w-xl"}`}>
            <div className="flex items-center gap-3 border-b border-line px-4 py-3">
              <h2 className="flex-1 text-xl font-semibold">{title}</h2>
              <button onClick={onClose} className="grid h-12 w-12 place-items-center rounded-full bg-ivory-2" aria-label={t({ en: "Close", hi: "बंद करो", bn: "বন্ধ করো" })}><X size={22} /></button>
            </div>
            <div className="overflow-y-auto overscroll-contain p-4">{children}</div>
          </motion.div>
        </motion.div>
      )}
      </AnimatePresence>
    </>
  );
}

/** Big numeric pad. `decimal` allows one point. Value is a plain ASCII string; Hindi digits typed on a keyboard are handled by callers. */
export function Keypad({ value, onChange, decimal = false, big = false }: { value: string; onChange: (v: string) => void; decimal?: boolean; big?: boolean }) {
  const { nd } = useFmt();
  const press = (k: string) => {
    if (k === "<") return onChange(value.slice(0, -1));
    if (k === "." && (!decimal || value.includes("."))) return;
    if (value.length >= 9) return;
    if (k === "." && !value) return onChange("0.");
    if (value === "0" && k !== ".") return onChange(k);
    if (value.includes(".") && value.split(".")[1].length >= (big ? 3 : 2)) return;
    onChange(value + k);
  };
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", decimal ? "." : "00", "0", "<"];
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="keypad">
      {keys.map((k) => (
        <button key={k} type="button" onClick={() => (k === "00" ? (press("0"), press("0")) : press(k))}
          className="grid min-h-14 place-items-center rounded-2xl border border-line bg-white text-2xl font-bold active:scale-95 active:bg-gold-2/40" aria-label={k === "<" ? "backspace" : k}>
          {k === "<" ? <Delete size={24} /> : nd(k)}
        </button>
      ))}
    </div>
  );
}

export function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <label className="flex min-h-12 items-center gap-2 rounded-2xl border border-line bg-white px-3">
      <Search size={20} className="shrink-0 text-ink-3" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="min-w-0 flex-1 bg-transparent py-2 text-lg outline-none" inputMode="search" autoComplete="off" />
      {value && <button type="button" onClick={() => onChange("")} aria-label="clear" className="grid h-9 w-9 place-items-center"><X size={18} /></button>}
    </label>
  );
}

/** "Is this right?" read-back: sentence, Listen, big green yes / red no. Nothing is saved until Yes. */
export function ReadBack({ say, children, onYes, onNo, busy, yesLabel, noLabel, error }: { say: string; children?: ReactNode; onYes: () => void; onNo: () => void; busy?: boolean; yesLabel?: LT; noLabel?: LT; error?: string | null }) {
  const t = useT();
  return (
    <div className="grid gap-3">
      <motion.div className="rounded-2xl border-2 border-gold/60 bg-gold-2/15 p-4" initial={{ opacity: 0, y: 10, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} transition={{ type: "spring", stiffness: 300, damping: 26 }}>
        <p className="text-xl font-semibold leading-snug">{say}</p>
        <Speak text={say} className="mt-3" />
      </motion.div>
      {children}
      {error && <p role="alert" className="rounded-xl bg-terracotta/10 p-3 font-semibold text-terracotta">{error}</p>}
      <div className="grid grid-cols-2 gap-3">
        <motion.button whileTap={{ scale: 0.96, y: 3 }} type="button" onClick={onNo} disabled={busy} className="btn btn-no btn-xl"><X size={26} />{t(noLabel ?? { en: "No, change", hi: "नहीं, बदलो", bn: "না, বদলাও" })}</motion.button>
        <motion.button whileTap={{ scale: 0.96, y: 3 }} type="button" onClick={onYes} disabled={busy} className="btn btn-yes btn-xl sheen"><Check size={26} />{t(yesLabel ?? { en: "Yes, save", hi: "हाँ, सेव करो", bn: "হ্যাঁ, সেভ" })}</motion.button>
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="grid gap-1.5">
      <span className="text-sm font-bold text-ink-2">{label}</span>
      {children}
      {hint && <span className="text-sm text-ink-3">{hint}</span>}
    </label>
  );
}
export const inputCls = "min-h-12 w-full rounded-2xl border border-line bg-white px-4 text-lg outline-none focus:border-verdigris";

export function useToast() {
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { if (!msg) return; const id = setTimeout(() => setMsg(null), 3500); return () => clearTimeout(id); }, [msg]);
  const node = msg ? <div role="status" className="fixed inset-x-3 bottom-24 z-[90] mx-auto max-w-md rounded-2xl bg-ink px-4 py-3 text-center font-semibold text-ivory shadow-2xl">{msg}</div> : null;
  return { show: setMsg, node };
}
