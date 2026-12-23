"use client";
// What is printed on the pack: batch number and dates. Nothing is filled in for the person; month-only stays month-only.
import { useT } from "@/lib/i18n";
import type { DateIn } from "@/core/shop/commands";
import { Field, inputCls } from "./primitives";

export type BatchInput = { lot: string; made: string; kind: "expiry" | "bestBefore"; date: string; monthOnly: boolean; noDate: boolean; checked: boolean };
export const emptyBatch: BatchInput = { lot: "", made: "", kind: "expiry", date: "", monthOnly: false, noDate: false, checked: false };
export const batchReady = (b: BatchInput) => b.noDate || !!b.date;
export const toReceiveBatch = (b: BatchInput) => {
  const d: DateIn | undefined = b.noDate || !b.date ? undefined : { raw: b.date, verified: b.checked };
  return { mode: "new" as const, lot: b.lot.trim() || undefined, manufactured: b.made ? { raw: b.made, verified: b.checked } : undefined, noDate: b.noDate || undefined, ...(d ? { [b.kind]: d } : {}) };
};

export function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={`min-h-12 flex-1 rounded-2xl border-2 px-3 font-bold ${on ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>{children}</button>;
}

export default function BatchFields({ value: b, onChange }: { value: BatchInput; onChange: (v: BatchInput) => void }) {
  const t = useT(), set = (p: Partial<BatchInput>) => onChange({ ...b, ...p });
  return (
    <div className="grid gap-3">
      <Field label={t({ en: "Batch number on the pack (optional)", hi: "पैकेट का बैच नंबर (ज़रूरी नहीं)", bn: "প্যাকেটের ব্যাচ নম্বর (না দিলেও চলবে)" })}><input className={inputCls} value={b.lot} maxLength={40} onChange={(e) => set({ lot: e.target.value })} /></Field>
      <div className="flex gap-2">
        <Toggle on={!b.noDate && b.kind === "expiry"} onClick={() => set({ kind: "expiry", noDate: false })}>{t({ en: "Expiry", hi: "एक्सपायरी", bn: "মেয়াদ শেষ" })}</Toggle>
        <Toggle on={!b.noDate && b.kind === "bestBefore"} onClick={() => set({ kind: "bestBefore", noDate: false })}>{t({ en: "Best before", hi: "इससे पहले अच्छा", bn: "এর আগে ভালো" })}</Toggle>
        <Toggle on={b.noDate} onClick={() => set({ noDate: !b.noDate, date: "" })}>{t({ en: "No date on pack", hi: "तारीख़ नहीं है", bn: "তারিখ নেই" })}</Toggle>
      </div>
      {!b.noDate && <>
        <div className="flex gap-2">
          <Toggle on={!b.monthOnly} onClick={() => set({ monthOnly: false, date: "" })}>{t({ en: "Day, month, year", hi: "दिन, महीना, साल", bn: "দিন, মাস, বছর" })}</Toggle>
          <Toggle on={b.monthOnly} onClick={() => set({ monthOnly: true, date: "" })}>{t({ en: "Only month and year", hi: "सिर्फ़ महीना और साल", bn: "শুধু মাস ও বছর" })}</Toggle>
        </div>
        <Field label={t({ en: "Last date printed", hi: "छपी हुई आख़िरी तारीख़", bn: "ছাপা শেষ তারিখ" })}><input className={inputCls} type={b.monthOnly ? "month" : "date"} value={b.date} onChange={(e) => set({ date: e.target.value })} /></Field>
      </>}
      <Field label={t({ en: "Made on (optional)", hi: "बनने की तारीख़ (ज़रूरी नहीं)", bn: "তৈরির তারিখ (না দিলেও চলবে)" })}><input className={inputCls} type="date" value={b.made} onChange={(e) => set({ made: e.target.value })} /></Field>
      <label className="flex min-h-12 items-center gap-3 font-bold"><input type="checkbox" className="h-6 w-6" checked={b.checked} onChange={(e) => set({ checked: e.target.checked })} />{t({ en: "I checked these against the pack", hi: "मैंने पैकेट से मिलाकर देखा", bn: "আমি প্যাকেটের সাথে মিলিয়ে দেখেছি" })}</label>
    </div>
  );
}
