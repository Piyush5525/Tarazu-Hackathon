"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CircleAlert, CloudCheck, Hourglass, CloudUpload, PackageOpen, Undo2, Ban } from "lucide-react";
import { useT } from "@/lib/i18n";
import { command, deliveryOf, syncNow } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { uid } from "@/core/ledger/device";
import { useFmt, productName } from "@/core/ledger/fmt";
import { useBook, useCreds, useRole } from "@/core/ledger/hooks";
import { useShop } from "@/core/ledger/client";
import { ReadBack, Sheet, Field, inputCls } from "@/components/retail/primitives";
import { saveMessage } from "@/components/retail/forms";
import type { Ev } from "@/core/ledger/types";
import { refundBlockedLocally } from "@/core/shop/policy";
import { PageHero } from "@/components/motion";
import ReturnFlow from "@/components/retail/ReturnFlow";
import { useMore } from "@/components/retail/more";
import { useTxn } from "@/components/retail/Txn";
import { keptBill, returnedBefore, unfinishedReturns } from "@/core/shop/returns";
import { problemText, shopCommands } from "@/lib/shop";

const REVERSIBLE = new Set(["SALE", "STOCK_IN", "STOCK_ADJUST", "CREDIT_GIVEN", "PAYMENT"]);
export default function HistoryPage() {
  const t = useT(), book = useBook(), role = useRole(), { money, nd, qty, lang } = useFmt(), rev = useShop((s) => s.rev);
  const [who, setWho] = useState(""), [prod, setProd] = useState(""), [cust, setCust] = useState(""), [status, setStatus] = useState(""), [days, setDays] = useState(0), [kind, setKind] = useState("");
  const [ret, setRet] = useState<Ev | null>(null), flash = useTxn((s) => s.flash), creds = useCreds(), [fixing, setFixing] = useState(false), [fixErr, setFixErr] = useState<string | null>(null);
  useEffect(() => { const w = new URLSearchParams(location.search); if (w.get("show") === "bills") setKind("SALE"); if (w.get("show") === "waiting") setStatus("waiting"); }, []);
  const [rv, setRv] = useState<Ev | null>(null), [why, setWhy] = useState(""), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const opId = useState(uid)[0], nonce = useState(uid)[0];
  const actors = useMemo(() => [...new Set((book?.events ?? []).map((e) => e.actorName))], [book]);
  const rows = useMemo(() => {
    if (!book) return [];
    const from = days ? Date.now() - days * 86_400_000 : 0;
    return [...book.events].reverse().filter((e) => {
      const d = e.data;
      if (who && e.actorName !== who) return false;
      if (from && e.at < from) return false;
      if (kind && d.k !== kind && !(kind === "SALE" && d.k === "REVERSAL")) return false;
      if (prod && !((d.k === "SALE" && d.lines.some((l) => l.productId === prod)) || ("productId" in d && d.productId === prod))) return false;
      if (cust && !("customerId" in d && d.customerId === cust)) return false;
      const st = book.status.get(e.id), dl = deliveryOf(e.id).d;
      if (status === "review" && st !== "disputed" && st !== "duplicate_reversal") return false;
      if (status === "waiting" && st !== "waiting") return false;
      if (status === "unsynced" && dl !== "local") return false;
      if (status === "synced" && dl !== "synced") return false;
      if (status === "rejected" && dl !== "rejected" && dl !== "quarantined") return false;
      return true;
    }).slice(0, 300);
  }, [book, who, prod, cust, status, days, kind, rev]); // eslint-disable-line react-hooks/exhaustive-deps
  const { shown, more } = useMore(rows, [who, prod, cust, status, days, kind].join("|"));
  const closeRet = useCallback(() => setRet(null), []), closeRv = useCallback(() => setRv(null), []);
  if (!book) return null;
  const half = creds ? unfinishedReturns(book, creds.deviceId) : [];
  const finish = async () => { setFixing(true); setFixErr(null); try { for (const h of half) { const x = await shopCommands().refundSale(h); if (!x.ok) setFixErr(problemText(x.problem, t)); } } catch (e) { setFixErr(saveMessage(e, t)); } setFixing(false); };
  const sel = "min-h-12 rounded-2xl border border-line bg-white px-3 font-semibold";
  return (
    <div className="mx-auto grid max-w-4xl grid-cols-[minmax(0,1fr)] gap-3">
      <PageHero kind="coins" height={170} title={t({ en: "History", hi: "हिसाब", bn: "হিসাব" })} sub={t({ en: "Every entry, who wrote it, and whether it has been sent", hi: "हर एंट्री, किसने लिखी, और भेजी गई या नहीं", bn: "প্রতিটি এন্ট্রি, কে লিখেছে, আর পাঠানো হয়েছে কিনা" })} />
      {half.length > 0 && <div role="alert" className="grid gap-2 rounded-2xl border-2 border-terracotta/40 bg-terracotta/5 p-4"><p className="font-bold">{t({ en: "A return was cut short. The goods the customer kept are not on a bill yet.", hi: "एक वापसी अधूरी रह गई। ग्राहक ने जो माल रखा, वह अभी बिल में नहीं है।", bn: "একটা ফেরত অসম্পূর্ণ। গ্রাহক যে মাল রেখেছে তা এখনো বিলে নেই।" })}</p>{fixErr && <p className="font-semibold text-terracotta">{fixErr}</p>}<button type="button" className="btn btn-gold" disabled={fixing} onClick={() => void finish()}>{t({ en: "Finish the return", hi: "वापसी पूरी करो", bn: "ফেরত শেষ করো" })}</button></div>}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <select className={sel} value={kind} onChange={(e) => setKind(e.target.value)} aria-label="kind"><option value="">{t({ en: "All entries", hi: "सब एंट्री", bn: "সব এন্ট্রি" })}</option><option value="SALE">{t({ en: "Bills and returns", hi: "बिल और वापसी", bn: "বিল ও ফেরত" })}</option><option value="PAYMENT">{t({ en: "Payments received", hi: "मिले पैसे", bn: "পাওয়া টাকা" })}</option><option value="STOCK_IN">{t({ en: "Stock that came", hi: "आया माल", bn: "আসা মাল" })}</option><option value="STOCK_ADJUST">{t({ en: "Stock changes", hi: "माल में बदलाव", bn: "মালের বদল" })}</option></select>
        <select className={sel} value={who} onChange={(e) => setWho(e.target.value)} aria-label="person"><option value="">{t({ en: "Everyone", hi: "सब लोग", bn: "সবাই" })}</option>{actors.map((a) => <option key={a}>{a}</option>)}</select>
        <select className={sel} value={prod} onChange={(e) => setProd(e.target.value)} aria-label="item"><option value="">{t({ en: "All items", hi: "सब सामान", bn: "সব জিনিস" })}</option>{[...book.products.values()].map((p) => <option key={p.productId} value={p.productId}>{productName(p, lang)}</option>)}</select>
        <select className={sel} value={cust} onChange={(e) => setCust(e.target.value)} aria-label="customer"><option value="">{t({ en: "All customers", hi: "सब ग्राहक", bn: "সব গ্রাহক" })}</option>{[...book.customers.values()].map((c) => <option key={c.customerId} value={c.customerId}>{c.name}</option>)}</select>
        <select className={sel} value={days} onChange={(e) => setDays(+e.target.value)} aria-label="date"><option value={0}>{t({ en: "Any date", hi: "कोई भी दिन", bn: "যেকোনো দিন" })}</option><option value={1}>{t({ en: "Last 24 hours", hi: "पिछले 24 घंटे", bn: "গত ২৪ ঘণ্টা" })}</option><option value={7}>{t({ en: "Last 7 days", hi: "पिछले 7 दिन", bn: "গত ৭ দিন" })}</option><option value={30}>{t({ en: "Last 30 days", hi: "पिछले 30 दिन", bn: "গত ৩০ দিন" })}</option></select>
        <select className={sel} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="status"><option value="">{t({ en: "Any status", hi: "कोई भी स्थिति", bn: "যেকোনো অবস্থা" })}</option><option value="unsynced">{t({ en: "Only on this phone", hi: "सिर्फ़ इस फ़ोन में", bn: "শুধু এই ফোনে" })}</option><option value="synced">{t({ en: "Synced", hi: "भेजा जा चुका", bn: "পাঠানো হয়েছে" })}</option><option value="review">{t({ en: "Needs review", hi: "जाँच चाहिए", bn: "যাচাই দরকার" })}</option><option value="waiting">{t({ en: "Waiting for another entry", hi: "दूसरी एंट्री का इंतज़ार", bn: "অন্য এন্ট্রির অপেক্ষায়" })}</option><option value="rejected">{t({ en: "Rejected", hi: "नामंज़ूर", bn: "প্রত্যাখ্যাত" })}</option></select>
      </div>
      <p className="text-sm text-ink-3">{rows.length} {t({ en: "entries", hi: "एंट्री", bn: "এন্ট্রি" })}</p>
      {shown.map((e) => {
        const d = describe(e, book, lang, nd), st = book.status.get(e.id), dl = deliveryOf(e.id), eff = book.effects.get(e.id) ?? [];
        const stLabel = dl.d === "rejected" || dl.d === "quarantined" ? { i: Ban, c: "chip-warn", l: t({ en: "Rejected", hi: "नामंज़ूर", bn: "প্রত্যাখ্যাত" }) }
          : st === "disputed" || st === "duplicate_reversal" ? { i: CircleAlert, c: "chip-warn", l: t({ en: "Needs review", hi: "जाँच चाहिए", bn: "যাচাই দরকার" }) }
          : dl.d === "local" && dl.sent ? { i: Hourglass, c: "chip-gold", l: t({ en: "Sent, waiting for the owner's phone", hi: "भेजा, मालिक के फ़ोन का इंतज़ार", bn: "পাঠানো, মালিকের ফোনের অপেক্ষা" }) }
          : dl.d === "local" ? { i: CloudUpload, c: "chip-gold", l: t({ en: "Saved on this phone", hi: "सिर्फ़ इस फ़ोन में सेव", bn: "শুধু এই ফোনে সেভ" }) }
          : { i: CloudCheck, c: "chip-ok", l: t({ en: "Synced", hi: "भेजा जा चुका", bn: "পাঠানো হয়েছে" }) };
        const reversed = st === "reversed", part = reversed && e.data.k === "SALE" ? keptBill(book, e.id) : undefined, back = e.data.k === "SALE" && !reversed ? [...returnedBefore(book, e.id)] : [];
        return (
          <article key={e.id} className={`card p-3 ${reversed ? "opacity-60" : ""}`}>
            <div className="flex flex-wrap items-center gap-2"><span className={`chip ${stLabel.c}`}><stLabel.i size={14} />{stLabel.l}</span>{st === "waiting" && <span className="chip chip-gold" data-waiting><Hourglass size={14} />{e.data.k === "CUSTOMER_EDIT" ? t({ en: "Waiting for the customer", hi: "ग्राहक का इंतज़ार", bn: "গ্রাহকের অপেক্ষায়" }) : t({ en: "Waiting for another entry", hi: "दूसरी एंट्री का इंतज़ार", bn: "অন্য এন্ট্রির অপেক্ষায়" })}</span>}{reversed && <span className="chip chip-bahi">{part ? t({ en: "part returned", hi: "कुछ वापस आया", bn: "কিছু ফেরত" }) : t({ en: "cancelled", hi: "रद्द", bn: "বাতিল" })}</span>}
              <span className="ml-auto text-xs text-ink-3">{new Date(e.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</span></div>
            <p className={`mt-1 text-lg font-semibold ${reversed ? "line-through" : ""}`}>{d.title}</p>
            {d.detail && <p className="text-ink-2">{d.detail}</p>}
            {st === "waiting" && e.data.k === "CUSTOMER_EDIT" && <p className="text-sm font-semibold text-ink-2">{t({ en: "This customer has not reached this phone yet. The change is kept, and will apply when the phone that added the customer syncs.", hi: "यह ग्राहक अभी इस फ़ोन तक नहीं पहुँचा। बदलाव रखा है; जिस फ़ोन ने ग्राहक जोड़ा, उसके सिंक होने पर लागू होगा।", bn: "এই গ্রাহক এখনো এই ফোনে পৌঁছায়নি। বদলটা রাখা আছে; যে ফোনে গ্রাহক যোগ হয়েছে সেটা সিঙ্ক হলে লাগু হবে।" })}</p>}
            {part && <p className="text-sm font-semibold text-ink-2">{t({ en: "The goods he kept are on their own bill now.", hi: "जो माल रखा, उसका अलग बिल बन गया है।", bn: "যা রেখেছে তার আলাদা বিল হয়েছে।" })}</p>}
            {back.length > 0 && <p className="text-sm font-semibold text-ink-2">{t({ en: "Came back earlier: ", hi: "पहले वापस आया: ", bn: "আগে ফেরত: " })}{back.map(([id, n]) => `${qty(n, book.products.get(id))} ${productName(book.products.get(id), lang)}`).join(", ")}</p>}
            {e.reason && <p className="text-sm italic text-ink-2">“{e.reason.replace(/^return of sale \w+; refund \d+ paise(; )?/, "") || t({ en: "return", hi: "वापसी", bn: "ফেরত" })}”</p>}
            {eff.map((x, i) => { const isStock = x.entity.startsWith("stock:"), pr = isStock ? book.products.get(x.entity.slice(6)) : undefined; return <p key={i} className="num text-sm text-ink-3">{isStock ? productName(pr, lang) : book.customers.get(x.entity.slice(4))?.name}: {isStock ? qty(x.before, pr) : money(x.before)} → <b>{isStock ? qty(x.after, pr) : money(x.after)}</b></p>; })}
            <p className="mt-1 text-xs text-ink-3">{e.actorName} · {e.deviceName}{dl.why ? ` · ${dl.why}` : ""}</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {e.data.k === "SALE" && !reversed && <button className="btn btn-gold !min-h-12" onClick={() => setRet(e)}><PackageOpen size={18} />{t({ en: "Return items", hi: "सामान वापस", bn: "জিনিস ফেরত" })}</button>}
              {REVERSIBLE.has(e.data.k) && !reversed && <button className="btn btn-ghost !min-h-12" onClick={() => { setRv(e); setWhy(""); setErr(null); }}><Undo2 size={18} />{t({ en: "Cancel this entry", hi: "यह एंट्री रद्द करो", bn: "এই এন্ট্রি বাতিল" })}</button>}
              {(dl.d === "rejected" || dl.d === "quarantined") && <button className="btn btn-ghost !min-h-12" onClick={() => syncNow()}>{t({ en: "Retry", hi: "फिर भेजो", bn: "আবার পাঠাও" })}</button>}
            </div>
          </article>);
      })}
      {more}
      <Sheet open={!!ret} onClose={closeRet} title={t({ en: "Return items", hi: "सामान वापस", bn: "জিনিস ফেরত" })} wide>{ret && <ReturnFlow key={ret.id} sale={ret} onCancel={closeRet} onDone={(m) => { setRet(null); flash(m); }} />}</Sheet>
      <Sheet open={!!rv} onClose={closeRv} title={t({ en: "Cancel this entry?", hi: "यह एंट्री रद्द करें?", bn: "এই এন্ট্রি বাতিল?" })}>
        {rv && refundBlockedLocally(book, role === "owner" ? "owner" : "helper", { k: "REVERSAL", targetId: rv.id }) ? <div className="grid gap-3">
          <p role="alert" className="rounded-2xl bg-terracotta/10 p-4 text-lg font-semibold text-terracotta">{t({ en: "Cancelling a paid sale gives money back. Only the owner can do this. Please ask the owner.", hi: "पैसे मिली बिक्री रद्द करने से पैसे वापस जाते हैं। यह सिर्फ़ मालिक कर सकता है। मालिक से कहो।", bn: "টাকা পাওয়া বিক্রি বাতিল করলে টাকা ফেরত যায়। এটা শুধু মালিক করতে পারেন। মালিককে বলো।" })}</p>
          <button type="button" className="btn btn-ghost btn-xl" onClick={() => setRv(null)}>{t({ en: "OK", hi: "ठीक है", bn: "ঠিক আছে" })}</button></div>
        : rv && <ReadBack say={t({ en: `Cancel: ${describe(rv, book, lang, nd).title}. Everything it changed (stock, balance, cash) is undone once. The original stays in history.`, hi: `रद्द करना है: ${describe(rv, book, lang, nd).title}। इसने जो बदला था (माल, बाकी, नकद) वो एक बार वापस होगा। असली एंट्री हिसाब में बनी रहेगी।`, bn: `বাতিল: ${describe(rv, book, lang, nd).title}। এটা যা বদলেছিল (মাল, বাকি, নগদ) একবার ফেরত যাবে। আসল এন্ট্রি হিসাবে থেকে যাবে।` })} busy={busy} error={err} onNo={() => setRv(null)}
          onYes={async () => { setBusy(true); try { await command({ k: "REVERSAL", targetId: rv.id }, { opId: nonce + rv.id.slice(0, 8), reason: why || undefined }); setRv(null); } catch (x) { setErr(saveMessage(x, t)); } setBusy(false); }}>
          <Field label={t({ en: "Why? (helps the owner)", hi: "क्यों? (मालिक को समझने में मदद)", bn: "কেন?" })}><input className={inputCls} value={why} onChange={(e) => setWhy(e.target.value)} /></Field></ReadBack>}
      </Sheet>
      <span className="hidden">{role}{opId}</span>
    </div>
  );
}
