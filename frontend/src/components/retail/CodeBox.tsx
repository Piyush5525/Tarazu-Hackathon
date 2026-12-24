"use client";
// A code one phone shows to another: as a QR to scan and as text to copy.
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy } from "lucide-react";
import { useT } from "@/lib/i18n";

export function CodeBox({ code, label, id }: { code: string; label: string; id: string }) {
  const t = useT(), [qr, setQr] = useState(""), [copied, setCopied] = useState(false);
  useEffect(() => { void QRCode.toDataURL(code, { margin: 2, width: 360, errorCorrectionLevel: "L" }).then(setQr); }, [code]);
  return (
    <div className="grid place-items-center gap-2 rounded-2xl border-2 border-gold p-3 text-center">
      <p className="font-bold">{label}</p>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {qr && <img src={qr} alt="QR" width={300} height={300} className="max-w-full" />}
      <textarea readOnly data-testid={`code-${id}`} value={code} rows={3} className="w-full rounded-xl border border-line bg-white p-2 font-mono text-xs" onFocus={(e) => e.currentTarget.select()} />
      <button className="btn btn-ghost" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { /* user can select the text */ } }}><Copy size={20} />{copied ? t({ en: "Copied", hi: "कॉपी हुआ", bn: "কপি হয়েছে" }) : t({ en: "Copy the code", hi: "कोड कॉपी करो", bn: "কোড কপি করো" })}</button>
    </div>
  );
}
