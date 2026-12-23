"use client";
// The barcodes that open one item, shown on the item's page in Stock. A code linked by mistake can be taken off here.
import { useState } from "react";
import { Barcode, X } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { barcodesOf } from "@/core/ledger/barcode";
import { useBook } from "@/core/ledger/hooks";
import { saveMessage } from "@/components/retail/forms";

export default function ItemBarcodes({ id }: { id: string }) {
  const t = useT(), book = useBook(), [err, setErr] = useState<string | null>(null);
  const codes = book ? barcodesOf(book, id) : [];
  if (!codes.length) return null;
  const off = async (code: string) => { setErr(null); try { await command({ k: "BARCODE_SET", productId: id, code, off: true }); } catch (e) { setErr(saveMessage(e, t)); } };
  return (
    <div className="grid gap-2">
      <h3 className="text-lg font-semibold">{t({ en: "Barcodes", hi: "बारकोड", bn: "বারকোড" })}</h3>
      {codes.map((c) => <div key={c} className="flex min-h-12 items-center gap-3 rounded-2xl border border-line bg-white pl-4"><Barcode size={22} className="shrink-0" /><span className="num min-w-0 flex-1 truncate font-bold">{c}</span>
        <button type="button" onClick={() => void off(c)} aria-label={t({ en: `Take barcode ${c} off`, hi: `बारकोड ${c} हटाओ`, bn: `বারকোড ${c} সরাও` })} className="grid h-12 w-12 shrink-0 place-items-center text-terracotta"><X size={22} /></button></div>)}
      {err && <p role="alert" className="font-semibold text-terracotta">{err}</p>}
    </div>
  );
}
