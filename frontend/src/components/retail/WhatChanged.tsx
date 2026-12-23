"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Check, UsersRound } from "lucide-react";
import { useT } from "@/lib/i18n";
import { describe } from "@/core/ledger/describe";
import { useFmt } from "@/core/ledger/fmt";
import { useBook, useCreds } from "@/core/ledger/hooks";

/** "While you were away": entries other phones added that this person has not looked at yet, with who wrote each. Never changes the book. */
export default function WhatChanged() {
  const t = useT(), book = useBook(), creds = useCreds(), { lang, nd } = useFmt();
  const key = creds ? `tarazu-seen-${creds.shopId}-${creds.deviceId}` : null;
  const [seen, setSeen] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!key) return;
    try { const s = localStorage.getItem(key); setSeen(new Set(s ? (JSON.parse(s) as string[]) : [])); } catch { setSeen(new Set()); }
  }, [key]);
  const fresh = useMemo(() => (book && creds && seen ? book.events.filter((e) => e.deviceId !== creds.deviceId && Date.now() - e.at < 3 * 86_400_000 && !seen.has(e.id) && !["PRODUCT_SAVED", "CUSTOMER_SAVED", "BARCODE_SET"].includes(e.data.k)) : []), [book, creds, seen]);
  if (!book || !key || !seen) return null;
  // first run on this phone: everything already there counts as seen, so nobody is shown history as if it were news
  if (seen.size === 0 && localStorage.getItem(key) === null) { const all = new Set(book.events.map((e) => e.id)); localStorage.setItem(key, JSON.stringify([...all])); queueMicrotask(() => setSeen(all)); return null; }
  if (fresh.length === 0) return null;
  const ok = () => { const all = new Set([...seen, ...book.events.map((e) => e.id)]); try { localStorage.setItem(key, JSON.stringify([...all])); } catch { /* ignore */ } setSeen(all); };
  const names = [...new Set(fresh.map((e) => e.actorName))].join(", ");
  return (
    <section className="rounded-3xl border-2 border-verdigris/50 bg-verdigris/10 p-4" aria-label="what changed">
      <p className="flex items-center gap-2 text-lg font-bold"><UsersRound size={24} />{t({ en: `${names} added ${fresh.length} ${fresh.length === 1 ? "entry" : "entries"} while you were away`, hi: `आपके पीछे ${names} ने ${nd(String(fresh.length))} एंट्री जोड़ी`, bn: `আপনার অনুপস্থিতিতে ${names} ${nd(String(fresh.length))}টি এন্ট্রি যোগ করেছে` })}</p>
      <ul className="mt-2 grid gap-1">{fresh.slice(-4).reverse().map((e) => { const d = describe(e, book, lang, nd); return <li key={e.id} className="text-base"><b>{e.actorName}</b>: {d.title}</li>; })}</ul>
      <div className="mt-3 grid grid-cols-2 gap-3">
        <Link href="/history" className="btn btn-ghost">{t({ en: "See all", hi: "सब देखो", bn: "সব দেখো" })}</Link>
        <button type="button" className="btn btn-yes" onClick={ok}><Check size={22} />{t({ en: "Got it", hi: "समझ गया", bn: "বুঝেছি" })}</button>
      </div>
    </section>
  );
}
