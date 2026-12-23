"use client";
// Shown instead of a blank "Application error" page. Entries live in this phone's own storage, so opening the page again loses none of them.
import { useEffect, useState } from "react";

const TEXT = {
  en: { h: "This screen did not open", p: "Your saved entries are safe on this phone. Press the button to open it again.", b: "Open again", home: "Go to the first screen" },
  hi: { h: "यह स्क्रीन नहीं खुली", p: "आपकी सेव की हुई एंट्री इस फ़ोन में सुरक्षित हैं। फिर से खोलने के लिए बटन दबाओ।", b: "फिर से खोलो", home: "पहली स्क्रीन पर जाओ" },
  bn: { h: "এই স্ক্রিন খোলেনি", p: "তোমার সেভ করা এন্ট্রি এই ফোনে নিরাপদ। আবার খুলতে বোতাম চাপো।", b: "আবার খোলো", home: "প্রথম স্ক্রিনে যাও" },
};
const KEY = "tarazu-reopened";
/** After an update the open page can ask for a file that no longer exists. Opening the page again fixes that; it is done by itself once, never in a loop. */
const oldFiles = (e: Error) => /chunk|dynamically imported|module script/i.test(e.name + " " + e.message);

export default function Broken({ error, reset }: { error: Error; reset: () => void }) {
  const [lang, setLang] = useState<keyof typeof TEXT>("en"), [quiet, setQuiet] = useState(() => oldFiles(error));
  useEffect(() => {
    try { const l = localStorage.getItem("tarazu-lang"); if (l === "hi" || l === "bn") setLang(l); } catch { /* storage blocked */ }
    if (!oldFiles(error)) return;
    try { if (Date.now() - Number(sessionStorage.getItem(KEY) ?? 0) > 60_000) { sessionStorage.setItem(KEY, String(Date.now())); location.reload(); return; } } catch { /* storage blocked: the button is there */ }
    setQuiet(false);
  }, [error]);
  if (quiet) return null;
  const x = TEXT[lang], btn = { minHeight: 56, borderRadius: 18, border: 0, padding: "0 22px", font: "700 18px system-ui, sans-serif", cursor: "pointer" } as const;
  return (
    <main role="alert" style={{ minHeight: "70dvh", display: "grid", placeContent: "center", gap: 16, padding: 24, maxWidth: 460, margin: "0 auto", fontFamily: "system-ui, sans-serif", color: "#14221d" }}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: 0 }}>{x.h}</h1><p style={{ fontSize: 18, lineHeight: 1.5, margin: 0 }}>{x.p}</p>
      <button type="button" style={{ ...btn, background: "#0f6e56", color: "#fff" }} onClick={() => { if (oldFiles(error)) location.reload(); else reset(); }}>{x.b}</button>
      <button type="button" style={{ ...btn, background: "#e9efe9", color: "#14221d" }} onClick={() => location.assign("/counter")}>{x.home}</button>
    </main>
  );
}
