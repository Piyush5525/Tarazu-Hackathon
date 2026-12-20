"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, CheckCircle2, Download, ImagePlus, Minus, PackagePlus, Plus, ScanLine, ShoppingBag, Trash2, TriangleAlert, UserRound } from "lucide-react";
import { Sheet, SearchBox, ReadBack } from "@/components/retail/primitives";
import { saveMessage } from "@/components/retail/forms";
import { useTxn } from "@/components/retail/Txn";
import { useT } from "@/lib/i18n";
import { command, useShop } from "@/core/ledger/client";
import { buildStockIn } from "@/core/ledger/commands";
import { uid } from "@/core/ledger/device";
import { productName, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { getScanner, readText, scannerStatus, type ScanLang } from "@/ai/scan/ocr";
import { parseSheet, type ScanProblem } from "@/ai/scan/parse";
import { useStore } from "@/lib/store";
import { PageHero, StageChip } from "@/components/motion";

type Row = { key: string; raw: string; productId?: string; qtyBase?: number; problem?: ScanProblem };
type Kind = "sale" | "stockin";

export default function Scan() {
  const t = useT(), book = useBook(), role = useRole(), router = useRouter(), { qty, nd, lang } = useFmt();
  const phase = useShop((s) => s.phase), appLang = useStore((s) => s.lang), open = useTxn((s) => s.open), flash = useTxn((s) => s.flash);
  const [kind, setKind] = useState<Kind>("sale");
  const [sl, setSl] = useState<ScanLang>(appLang === "hi" ? "hin+eng" : appLang === "bn" ? "ben+eng" : "eng");
  const [ready, setReady] = useState<boolean | null>(null);
  const [dl, setDl] = useState<[number, number] | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [prog, setProg] = useState<{ p: number; stage: string } | null>(null);
  const [text, setText] = useState<string | null>(null), [conf, setConf] = useState(0);
  const [rows, setRows] = useState<Row[]>([]), [customerId, setCustomerId] = useState<string | undefined>();
  const [pick, setPick] = useState<{ row: string } | "customer" | "add" | null>(null), [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null), [confirm, setConfirm] = useState(false), [busy, setBusy] = useState(false);
  const resRef = useRef<HTMLElement>(null), progRef = useRef<HTMLDivElement>(null);
  const opId = useRef(uid()).current, fileRef = useRef<HTMLInputElement>(null), camRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (phase === "unpaired") router.replace("/"); }, [phase, router]);
  useEffect(() => { setSl(appLang === "hi" ? "hin+eng" : appLang === "bn" ? "ben+eng" : "eng"); }, [appLang]); // follow the language chosen in the header
  useEffect(() => { let on = true; setReady(null); void scannerStatus(sl).then((s) => on && setReady(s.ready)); return () => { on = false; }; }, [sl, dl]);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);
  useEffect(() => { if (prog) progRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }); }, [prog !== null]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (text !== null && !prog) resRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, [text !== null, prog === null]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!book) return null;

  const reparse = (txt: string) => {
    const r = parseSheet(book, txt);
    setRows(r.lines.map((l) => ({ key: l.key, raw: l.raw, productId: l.productId, qtyBase: l.qtyBase, problem: l.problem })));
    if (r.customerId) setCustomerId(r.customerId);
  };
  const download = async () => {
    setErr(null); setDl([0, 1]);
    try { await getScanner(sl, (d, n) => setDl([d, n])); } catch { setErr(t({ en: "Could not download the scanner. Connect to the shop computer and try again.", hi: "स्कैनर डाउनलोड नहीं हुआ। दुकान के कंप्यूटर से जुड़कर फिर कोशिश करो।", bn: "স্ক্যানার ডাউনলোড হয়নি। দোকানের কম্পিউটারের সঙ্গে যুক্ত হয়ে আবার চেষ্টা করো।" })); }
    setDl(null);
  };
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setErr(null); setText(null); setRows([]); setConfirm(false);
    if (photo) URL.revokeObjectURL(photo);
    setPhoto(URL.createObjectURL(f)); setProg({ p: 0.01, stage: "load" });
    try {
      const r = await readText(f, sl, (p, stage) => setProg({ p, stage }));
      setText(r.text); setConf(r.confidence); reparse(r.text);
    } catch {
      setErr(t({ en: "Could not read this photo. If the scanner is not on this phone yet, tap “Get scanner” while connected to the shop computer.", hi: "यह फ़ोटो पढ़ी नहीं गई। अगर स्कैनर अभी फ़ोन में नहीं है तो दुकान के कंप्यूटर से जुड़कर “स्कैनर लो” दबाओ।", bn: "এই ছবি পড়া যায়নি। স্ক্যানার ফোনে না থাকলে দোকানের কম্পিউটারের সঙ্গে যুক্ত হয়ে “স্ক্যানার নাও” চাপো।" }));
    }
    setProg(null);
  };
  const upd = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const step = (p: { baseUnit: string }) => (p.baseUnit === "pc" ? 1 : 100);
  const good = rows.filter((r) => r.productId && r.qtyBase && r.qtyBase > 0);
  const bad = rows.filter((r) => !(r.productId && r.qtyBase && r.qtyBase > 0));
  const custName = customerId ? book.customers.get(customerId)?.name : undefined;
  const products = [...book.products.values()].filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()) || (p.nameHi ?? "").includes(q));
  const customers = [...book.customers.values()].filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()));

  const next = () => {
    if (kind === "sale") { open("sale", { lines: good.map((r) => ({ productId: r.productId!, qtyBase: r.qtyBase! })), customerId }); return; }
    setConfirm(true);
  };
  const saveStock = async () => {
    setBusy(true); setErr(null);
    try {
      for (let i = 0; i < good.length; i++) {
        const d = buildStockIn(book, good[i].productId!, good[i].qtyBase!);
        if (typeof d === "string") throw new Error(d);
        await command(d, { opId: `${opId}-${i}` });
      }
      flash(t({ en: "Stock added from the photo.", hi: "फ़ोटो से माल जुड़ गया।", bn: "ছবি থেকে মাল যোগ হয়েছে।" }));
      setText(null); setRows([]); setPhoto(null); setConfirm(false);
    } catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  const sayStock = t({
    en: `Add to stock: ${good.map((r) => `${qty(r.qtyBase!, book.products.get(r.productId!))} ${productName(book.products.get(r.productId!), lang)}`).join(", ")}. Is this right?`,
    hi: `माल में जोड़ना है: ${good.map((r) => `${qty(r.qtyBase!, book.products.get(r.productId!))} ${productName(book.products.get(r.productId!), lang)}`).join(", ")}। सही है?`,
    bn: `মালে যোগ হবে: ${good.map((r) => `${qty(r.qtyBase!, book.products.get(r.productId!))} ${productName(book.products.get(r.productId!), lang)}`).join(", ")}। ঠিক আছে?`,
  });
  const why = (p?: ScanProblem) => p && ({
    no_match: t({ en: "Item not found. Choose it.", hi: "सामान नहीं मिला। चुनो।", bn: "জিনিস পাওয়া যায়নি। বেছে নাও।" }),
    ambiguous: t({ en: "More than one item looks like this. Choose.", hi: "कई सामान मिलते-जुलते हैं। चुनो।", bn: "একাধিক জিনিস মিলছে। বেছে নাও।" }),
    no_qty: t({ en: "How many? Use + .", hi: "कितना? + दबाओ।", bn: "কত? + চাপো।" }),
    no_unit: t({ en: "How much? Use + .", hi: "कितना? + दबाओ।", bn: "কত? + চাপো।" }),
    fraction: t({ en: "Only whole pieces. Fix the number.", hi: "सिर्फ़ पूरे पीस। गिनती ठीक करो।", bn: "শুধু গোটা পিস। সংখ্যা ঠিক করো।" }),
    wrong_unit: t({ en: "Unit does not fit this item.", hi: "यह इकाई इस सामान से नहीं मिलती।", bn: "এই একক জিনিসটির সঙ্গে মেলে না।" }),
  }[p]);
  const stageText = prog && ({ prepare: t({ en: "Preparing photo…", hi: "फ़ोटो तैयार हो रही है…", bn: "ছবি তৈরি হচ্ছে…" }), load: t({ en: "Starting the reader…", hi: "पढ़ने वाला चालू हो रहा है…", bn: "পাঠক চালু হচ্ছে…" }), read: t({ en: "Reading the page…", hi: "पन्ना पढ़ रही हूँ…", bn: "পাতা পড়ছি…" }) } as Record<string, string>)[prog.stage];

  return (
    <div className="mx-auto grid max-w-3xl grid-cols-[minmax(0,1fr)] gap-4">
      <PageHero kind="paper" dark height={200} title={t({ en: "Scan a paper page", hi: "कागज़ का पन्ना स्कैन करो", bn: "কাগজের পাতা স্ক্যান করো" })}>
        <StageChip tone="dark">{t({ en: "Read on this phone · the photo stays here", hi: "इसी फ़ोन पर पढ़ा जाता है · फ़ोटो यहीं रहती है", bn: "এই ফোনেই পড়া হয় · ছবি এখানেই থাকে" })}</StageChip>
      </PageHero>
      <div>
        <p className="text-lg text-ink-2">{t({ en: "Take a photo of your handwritten or printed list. I read it, you check it, then it goes in the book.", hi: "अपनी लिखी या छपी सूची की फ़ोटो लो। मैं पढ़ूँगी, आप जाँचो, फिर बही में चढ़ेगा।", bn: "হাতে লেখা বা ছাপা তালিকার ছবি তোলো। আমি পড়ব, তুমি দেখে নাও, তারপর খাতায় উঠবে।" })}</p></div>

      <section className="card grid gap-3 p-4">
        <p className="text-lg font-bold">{t({ en: "What is on this page?", hi: "इस पन्ने पर क्या है?", bn: "এই পাতায় কী আছে?" })}</p>
        <div className="grid grid-cols-2 gap-3">
          {([["sale", ShoppingBag, { en: "Things I sold", hi: "जो बेचा", bn: "যা বেচেছি" }], ["stockin", PackagePlus, { en: "Stock that came", hi: "जो माल आया", bn: "যে মাল এলো" }]] as const).map(([k, I, l]) => (
            <button key={k} type="button" onClick={() => { setKind(k); setConfirm(false); }} aria-pressed={kind === k} className={`flex min-h-16 items-center justify-center gap-2 rounded-2xl border-2 px-3 text-lg font-bold ${kind === k ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}><I size={24} />{t(l)}</button>))}
        </div>
        <div className="flex flex-wrap gap-2" role="group" aria-label="language of writing">
          {([["eng", "English"], ["hin+eng", "हिंदी + English"], ["ben+eng", "বাংলা + English"]] as const).map(([k, l]) => (
            <button key={k} type="button" onClick={() => setSl(k)} aria-pressed={sl === k} className={`min-h-12 rounded-full border-2 px-4 font-bold ${sl === k ? "border-gold bg-gold-2/40" : "border-line bg-white"}`}>{l}</button>))}
        </div>
        {ready === false && (
          <div className="rounded-2xl bg-gold-2/25 p-3"><p className="font-semibold">{t({ en: "The reader (about 7 MB) is not on this phone yet. Get it once; after that scanning works with no internet.", hi: "पढ़ने वाला (करीब 7 MB) अभी इस फ़ोन में नहीं है। एक बार ले लो; फिर बिना इंटरनेट स्कैन चलेगा।", bn: "পাঠক (প্রায় ৭ MB) এখনো ফোনে নেই। একবার নাও; তারপর ইন্টারনেট ছাড়াই স্ক্যান চলবে।" })}</p>
            <button type="button" className="btn btn-gold mt-2 w-full" disabled={!!dl} onClick={download}><Download size={22} />{dl ? `${nd(String(dl[0]))}/${nd(String(dl[1]))}…` : t({ en: "Get scanner", hi: "स्कैनर लो", bn: "স্ক্যানার নাও" })}</button></div>)}
        {ready && <p className="flex items-center gap-2 font-bold text-verdigris"><CheckCircle2 size={20} />{t({ en: "Scanner is on this phone. Works offline.", hi: "स्कैनर फ़ोन में है। बिना इंटरनेट चलेगा।", bn: "স্ক্যানার ফোনে আছে। ইন্টারনেট ছাড়া চলবে।" })}</p>}
        <div className="grid grid-cols-2 gap-3">
          <button type="button" className="btn btn-yes btn-xl" onClick={() => camRef.current?.click()} disabled={!!prog}><Camera size={26} />{t({ en: "Take photo", hi: "फ़ोटो लो", bn: "ছবি তোলো" })}</button>
          <button type="button" className="btn btn-ghost btn-xl" onClick={() => fileRef.current?.click()} disabled={!!prog}><ImagePlus size={26} />{t({ en: "From gallery", hi: "गैलरी से", bn: "গ্যালারি থেকে" })}</button>
        </div>
        <input ref={camRef} type="file" accept="image/*" capture="environment" tabIndex={-1} className="sr-only" aria-label="camera" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
        <input ref={fileRef} type="file" accept="image/*" tabIndex={-1} className="sr-only" aria-label="gallery" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
        <p className="text-sm text-ink-3">{t({ en: "Tip: good light, page flat, one item per line, name first then number (Maggi 3). Neat letters read best.", hi: "सुझाव: अच्छी रोशनी, पन्ना सीधा, हर लाइन में एक सामान, पहले नाम फिर गिनती (Maggi 3)। साफ़ अक्षर सबसे अच्छे पढ़े जाते हैं।", bn: "টিপ: ভালো আলো, পাতা সোজা, প্রতি লাইনে একটি জিনিস, আগে নাম পরে সংখ্যা (Maggi 3)। পরিষ্কার অক্ষর ভালো পড়া যায়।" })}</p>
      </section>

      {err && <p role="alert" className="flex items-start gap-2 rounded-2xl bg-terracotta/10 p-4 font-semibold text-terracotta"><TriangleAlert size={22} className="mt-0.5 shrink-0" />{err}</p>}
      {prog && <div ref={progRef} className="card grid gap-2 p-4" role="status"><p className="flex items-center gap-2 text-lg font-bold"><ScanLine size={22} className="animate-pulse" />{stageText}</p><div className="h-3 rounded-full bg-ivory-2"><div className="h-3 rounded-full bg-verdigris transition-all" style={{ width: `${Math.round(prog.p * 100)}%` }} /></div></div>}

      {text !== null && !prog && (
        <section ref={resRef} className="card grid scroll-mt-20 gap-3 p-4" aria-label="result">
          <div className="flex items-start gap-3">{photo && <img src={photo} alt="" className="h-24 w-20 shrink-0 rounded-xl border border-line object-cover" />}
            <div className="min-w-0"><h2 className="text-xl font-semibold">{t({ en: "Check what I read", hi: "जो पढ़ा उसे जाँचो", bn: "যা পড়েছি দেখে নাও" })}</h2>
              <p className="text-sm text-ink-3">{t({ en: `${good.length} ready · ${bad.length} need a look`, hi: `${nd(String(good.length))} तैयार · ${nd(String(bad.length))} देखने हैं`, bn: `${nd(String(good.length))}টি তৈরি · ${nd(String(bad.length))}টি দেখতে হবে` })}{conf > 0 && conf < 60 && <span className="font-bold text-terracotta"> · {t({ en: "the photo is hard to read", hi: "फ़ोटो पढ़ने में मुश्किल है", bn: "ছবি পড়া কঠিন" })}</span>}</p></div></div>

          {kind === "sale" && <button type="button" onClick={() => { setQ(""); setPick("customer"); }} className="flex min-h-14 items-center gap-3 rounded-2xl border-2 border-line bg-white px-4 text-left"><UserRound size={22} /><span className="flex-1 text-lg font-bold">{custName ?? t({ en: "No name (cash customer)", hi: "बिना नाम (नकद ग्राहक)", bn: "নাম ছাড়া (নগদ)" })}</span><span className="text-sm font-bold text-gold-deep">{t({ en: "Change", hi: "बदलो", bn: "বদলাও" })}</span></button>}

          {rows.length === 0 && <p className="rounded-2xl bg-ivory-2 p-3 text-lg">{t({ en: "No items found. Fix the text below, or add items by hand.", hi: "कोई सामान नहीं मिला। नीचे का लिखा ठीक करो, या हाथ से जोड़ो।", bn: "কোনো জিনিস পাওয়া যায়নি। নিচের লেখা ঠিক করো, বা হাতে যোগ করো।" })}</p>}
          {rows.map((r) => { const p = r.productId ? book.products.get(r.productId) : undefined; const ok = !!(p && r.qtyBase && r.qtyBase > 0); return (
            <div key={r.key} className={`grid gap-2 rounded-2xl border-2 p-3 ${ok ? "border-verdigris/40 bg-white" : "border-terracotta/40 bg-terracotta/5"}`}>
              <div className="flex items-center gap-2"><button type="button" onClick={() => { setQ(""); setPick({ row: r.key }); }} className="min-h-12 min-w-0 flex-1 rounded-xl bg-ivory-2 px-3 text-left text-lg font-bold">{p ? productName(p, lang) : t({ en: "Choose item…", hi: "सामान चुनो…", bn: "জিনিস বেছে নাও…" })}</button>
                <button type="button" aria-label={t({ en: "Remove", hi: "हटाओ", bn: "সরাও" })} onClick={() => setRows((rs) => rs.filter((x) => x.key !== r.key))} className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-terracotta/10 text-terracotta"><Trash2 size={22} /></button></div>
              {p && <div className="flex items-center justify-between gap-2"><div className="flex items-center gap-2">
                <button type="button" aria-label="less" onClick={() => upd(r.key, { qtyBase: Math.max(0, (r.qtyBase ?? 0) - step(p)), problem: undefined })} className="grid h-12 w-12 place-items-center rounded-full border-2 border-line bg-white"><Minus size={22} /></button>
                <span className="num min-w-24 text-center text-2xl font-bold">{r.qtyBase ? qty(r.qtyBase, p) : "—"}</span>
                <button type="button" aria-label="more" onClick={() => upd(r.key, { qtyBase: (r.qtyBase ?? 0) + step(p), problem: undefined })} className="grid h-12 w-12 place-items-center rounded-full border-2 border-line bg-white"><Plus size={22} /></button></div></div>}
              <p className="truncate text-xs text-ink-3">“{r.raw}”</p>
              {!ok && <p className="text-sm font-bold text-terracotta">{why(r.problem) ?? t({ en: "How many? Use + .", hi: "कितना? + दबाओ।", bn: "কত? + চাপো।" })}</p>}
            </div>); })}
          <button type="button" className="btn btn-ghost" onClick={() => { setQ(""); setPick("add"); }}><Plus size={22} />{t({ en: "Add an item by hand", hi: "हाथ से सामान जोड़ो", bn: "হাতে জিনিস যোগ করো" })}</button>

          <details className="rounded-2xl border border-line p-3"><summary className="min-h-12 cursor-pointer text-lg font-bold leading-[3rem]">{t({ en: "Text I read (you can fix it)", hi: "जो पढ़ा (ठीक कर सकते हो)", bn: "যা পড়েছি (ঠিক করতে পারো)" })}</summary>
            <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} className="mt-2 w-full rounded-xl border border-line bg-white p-3 text-lg" aria-label="text read" />
            <button type="button" className="btn btn-ghost mt-2 w-full" onClick={() => reparse(text)}>{t({ en: "Use this text", hi: "यह लिखा इस्तेमाल करो", bn: "এই লেখা নাও" })}</button></details>

          {bad.length > 0 && <p className="text-sm font-semibold text-terracotta">{t({ en: "Fix or remove the red lines to continue.", hi: "आगे बढ़ने के लिए लाल लाइनें ठीक करो या हटाओ।", bn: "এগোতে লাল লাইনগুলো ঠিক করো বা সরাও।" })}</p>}
          <button type="button" className="btn btn-gold btn-xl" disabled={good.length === 0 || bad.length > 0} onClick={next}>{kind === "sale" ? t({ en: "Next: payment", hi: "आगे: पैसे", bn: "পরে: টাকা" }) : t({ en: "Next: check", hi: "आगे: जाँचो", bn: "পরে: দেখো" })}</button>
        </section>
      )}

      <Sheet open={confirm && role !== null} onClose={() => setConfirm(false)} title={t({ en: "Stock that came", hi: "जो माल आया", bn: "যে মাল এলো" })}>
        <ReadBack say={sayStock} onYes={saveStock} onNo={() => setConfirm(false)} busy={busy} error={err} />
      </Sheet>

      <Sheet open={pick !== null} onClose={() => setPick(null)} title={pick === "customer" ? t({ en: "Customer", hi: "ग्राहक", bn: "গ্রাহক" }) : t({ en: "Item", hi: "सामान", bn: "জিনিস" })}>
        <div className="grid gap-2"><SearchBox value={q} onChange={setQ} placeholder={t({ en: "Search", hi: "खोजो", bn: "খোঁজো" })} />
          {pick === "customer" ? <>
            <button type="button" onClick={() => { setCustomerId(undefined); setPick(null); }} className="min-h-14 rounded-2xl border-2 border-line bg-white px-4 text-left text-lg font-bold">{t({ en: "No name (cash customer)", hi: "बिना नाम (नकद ग्राहक)", bn: "নাম ছাড়া (নগদ)" })}</button>
            {customers.map((c) => <button key={c.customerId} type="button" onClick={() => { setCustomerId(c.customerId); setPick(null); }} className="min-h-14 rounded-2xl border-2 border-line bg-white px-4 text-left text-lg font-bold">{c.name}</button>)}</> :
            products.map((p) => <button key={p.productId} type="button" onClick={() => {
              if (pick === "add") setRows((rs) => [...rs, { key: "M" + Date.now(), raw: "", productId: p.productId, qtyBase: step(p) }]);
              else if (pick && typeof pick === "object") upd(pick.row, { productId: p.productId, problem: undefined, qtyBase: rows.find((r) => r.key === pick.row)?.qtyBase });
              setPick(null);
            }} className="min-h-14 rounded-2xl border-2 border-line bg-white px-4 text-left text-lg font-bold">{productName(p, lang)}</button>)}
        </div>
      </Sheet>
    </div>
  );
}
