"use client";
// Everything about one batch: writing it when stock arrives, and looking at it, correcting it, counting it or taking it out later.
// A batch is only ever changed by the shop commands, so stock, batches and history always move together.
import { useMemo, useState } from "react";
import { ArrowRight, CalendarDays, ClipboardList, PackageMinus, PauseCircle, PlayCircle } from "lucide-react";
import { useT, type LT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { describe } from "@/core/ledger/describe";
import { uid } from "@/core/ledger/device";
import { productName, unitWord, useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { asciiDigits, toBase } from "@/core/ledger/money";
import type { DateRec, ProductData } from "@/core/ledger/types";
import type { ScanRead } from "@/core/shop/scan-read";
import type { BatchView, ShopConflict } from "@/core/shop/batches";
import { freshness, packDate, plainDay, problemText, shopCommands, shopDay, useBatches } from "@/lib/shop";
import type { BatchDate } from "../../../../Tarazu_ML/System_A/A3_Expiry_Risk/src/contract";
import { parseBatchDate } from "../../../../Tarazu_ML/System_A/A3_Expiry_Risk/src/dates";
import { Field, inputCls, ReadBack } from "./primitives";
import { saveMessage } from "./forms";

// ---------- a date exactly as the pack shows it ----------
export type Parts = { d: string; m: string; y: string };
export const NO_PARTS: Parts = { d: "", m: "", y: "" };
/** null = nothing written yet; otherwise what the shop commands read (year, month-year or full date) */
export const rawOf = (p: Parts) => (!p.y ? null : !p.m ? p.y : !p.d ? `${p.y}-${p.m}` : `${p.y}-${p.m}-${p.d}`);
/** the same parts back from a date already in the book */
export const partsFrom = (d?: BatchDate): Parts => (!d?.earliest || d.verification === "conflict" ? NO_PARTS : { y: d.earliest.slice(0, 4), m: d.precision === "year" ? "" : d.earliest.slice(5, 7), d: d.precision === "day" ? d.earliest.slice(8, 10) : "" });
const two = (n: number) => String(n).padStart(2, "0");

export function DateParts({ value, onChange, past = false, label }: { value: Parts; onChange: (p: Parts) => void; past?: boolean; label: string }) {
  const t = useT(), { nd, lang } = useFmt(), now = new Date().getFullYear(), loc = lang === "hi" ? "hi-IN" : lang === "bn" ? "bn-IN" : "en-IN";
  const years = Array.from({ length: past ? 8 : 14 }, (_, i) => (past ? now - i : now - 3 + i));
  const sel = `${inputCls} !px-3`;
  return (
    <div className="grid gap-1.5" role="group" aria-label={label}>
      <div className="grid grid-cols-[0.9fr_1.25fr_1.1fr] gap-2">
        <select className={sel} value={value.d} disabled={!value.m} onChange={(e) => onChange({ ...value, d: e.target.value })} aria-label={`${label}: ${t({ en: "day", hi: "दिन", bn: "দিন" })}`}>
          <option value="">{t({ en: "Day", hi: "दिन", bn: "দিন" })}</option>{Array.from({ length: 31 }, (_, i) => <option key={i} value={two(i + 1)}>{nd(String(i + 1))}</option>)}</select>
        <select className={sel} value={value.m} onChange={(e) => onChange({ ...value, m: e.target.value, d: e.target.value ? value.d : "" })} aria-label={`${label}: ${t({ en: "month", hi: "महीना", bn: "মাস" })}`}>
          <option value="">{t({ en: "Month", hi: "महीना", bn: "মাস" })}</option>{Array.from({ length: 12 }, (_, i) => <option key={i} value={two(i + 1)}>{new Date(Date.UTC(2024, i, 1)).toLocaleDateString(loc, { month: "short", timeZone: "UTC" })}</option>)}</select>
        <select className={sel} value={value.y} onChange={(e) => onChange({ ...value, y: e.target.value })} aria-label={`${label}: ${t({ en: "year", hi: "साल", bn: "বছর" })}`}>
          <option value="">{t({ en: "Year", hi: "साल", bn: "বছর" })}</option>{years.map((y) => <option key={y} value={String(y)}>{nd(String(y))}</option>)}</select>
      </div>
      <p className="text-sm text-ink-3">{t({ en: "Only month and year on the pack? Leave Day empty.", hi: "पैकेट पर सिर्फ़ महीना-साल है? दिन ख़ाली छोड़ो।", bn: "প্যাকেটে শুধু মাস-বছর? দিন ফাঁকা রাখো।" })}</p>
    </div>
  );
}

/** A quantity typed in the item's own unit (packets, kg, litres). */
export function QtyInput({ product, value, onChange, label }: { product: ProductData; value: string; onChange: (v: string) => void; label: string }) {
  const { lang } = useFmt();
  return <Field label={label}><span className="flex items-center gap-3"><input className={`${inputCls} num`} value={value} onChange={(e) => onChange(asciiDigits(e.target.value).replace(/[^\d.]/g, ""))} inputMode="decimal" /><span className="shrink-0 font-bold text-ink-2">{unitWord(product.baseUnit === "pc" ? product.unitLabel : product.baseUnit === "g" ? "kg" : "L", lang)}</span></span></Field>;
}
export const baseOf = (p: ProductData, txt: string) => (txt ? toBase(p.baseUnit, txt, p.baseUnit === "g" ? "kg" : p.baseUnit === "ml" ? "l" : "pc") : null);

// ---------- writing a batch when stock arrives ----------
export type BatchDraft = { mode: "none" } | { mode: "existing"; batchId: string } | { mode: "new"; lot: string; kind: "expiry" | "best" | "nodate"; date: Parts; made: Parts };
type ReceiveBatch = NonNullable<Parameters<ReturnType<typeof shopCommands>["receive"]>[0]["batch"]>;
/** The person has read the date off the pack and says yes to it in the read-back, so it goes in as checked. */
export function batchInput(b: BatchDraft): ReceiveBatch {
  if (b.mode !== "new") return b;
  const raw = b.kind === "nodate" ? null : rawOf(b.date), made = rawOf(b.made), date = raw ? { raw, verified: true } : undefined;
  return { mode: "new", lot: b.lot.trim() || undefined, receivedOn: shopDay(), manufactured: made ? { raw: made, verified: true } : undefined, ...(b.kind === "nodate" ? { noDate: true } : b.kind === "best" ? { bestBefore: date } : { expiry: date }) };
}
/** The batch number and dates that a scanned code carries, as a first draft. The person compares it with the pack before it is used. */
export function draftFromScan(r?: Pick<ScanRead, "lot" | "expiry" | "bestBefore" | "manufactured">): BatchDraft | undefined {
  const e = r?.expiry, b = r?.bestBefore, parts = (d: DateRec | undefined, k: "expiry" | "best_before" | "manufacture") => (d ? partsFrom(parseBatchDate(d.raw, k, "barcode", false)) : NO_PARTS);
  if (!r || (!r.lot && !e && !b)) return undefined;
  return { mode: "new", lot: r.lot ?? "", kind: !e && b ? "best" : "expiry", date: e ? parts(e, "expiry") : parts(b, "best_before"), made: parts(r.manufactured, "manufacture") };
}
type T = ReturnType<typeof useT>;
export function batchWords(b: BatchDraft, all: Map<string, BatchView> | undefined, t: T, f: { lang: ReturnType<typeof useFmt>["lang"]; nd: (s: string) => string }): string {
  if (b.mode === "none") return t({ en: "No batch written", hi: "बैच नहीं लिखा", bn: "ব্যাচ লেখা হয়নি" });
  if (b.mode === "existing") { const v = all?.get(b.batchId); return v ? batchName(v, t, f) : "?"; }
  const raw = rawOf(b.date), d = raw ? packDate(parseBatchDate(raw, b.kind === "best" ? "best_before" : "expiry", "manual", true), f.lang, f.nd) : null;
  return [b.lot.trim() ? t({ en: `Batch ${b.lot.trim()}`, hi: `बैच ${b.lot.trim()}`, bn: `ব্যাচ ${b.lot.trim()}` }) : t({ en: "New batch", hi: "नया बैच", bn: "নতুন ব্যাচ" }), b.kind === "nodate" || !d ? t({ en: "no date on the pack", hi: "पैकेट पर तारीख़ नहीं", bn: "প্যাকেটে তারিখ নেই" }) : b.kind === "best" ? t({ en: `best before ${d}`, hi: `${d} तक सबसे अच्छा`, bn: `${d}-এর আগে সেরা` }) : t({ en: `expires ${d}`, hi: `${d} तक चलेगा`, bn: `মেয়াদ ${d}` })].join(", ");
}
/** One batch in words: its number and its date. */
export function batchName(b: BatchView, t: T, f: { lang: ReturnType<typeof useFmt>["lang"]; nd: (s: string) => string }): string {
  if (b.unbatched) return t({ en: "Stock with no batch written", hi: "बिना बैच लिखा माल", bn: "ব্যাচ না লেখা মাল" });
  const x = freshness(b, shopDay()), d = packDate(x.date, f.lang, f.nd);
  const lot = b.lot ? t({ en: `Batch ${b.lot}`, hi: `बैच ${b.lot}`, bn: `ব্যাচ ${b.lot}` }) : b.fromOpeningLot ? t({ en: "Opening stock", hi: "शुरुआती माल", bn: "শুরুর মাল" }) : t({ en: `Came ${plainDay(b.receivedOn, f.lang, f.nd)}`, hi: `${plainDay(b.receivedOn, f.lang, f.nd)} को आया`, bn: `${plainDay(b.receivedOn, f.lang, f.nd)} এসেছে` });
  return `${lot}, ${!d ? t({ en: "no date", hi: "तारीख़ नहीं", bn: "তারিখ নেই" }) : x.best ? t({ en: `best before ${d}`, hi: `${d} तक सबसे अच्छा`, bn: `${d}-এর আগে সেরা` }) : t({ en: `expires ${d}`, hi: `${d} तक चलेगा`, bn: `মেয়াদ ${d}` })}`;
}
/** How the batch stands today, as coloured words (never a figure the pack does not support). */
export function BatchState({ b }: { b: BatchView }) {
  const t = useT(), { nd } = useFmt(), x = freshness(b, shopDay()), n = nd(String(Math.abs(x.daysLeft ?? 0)));
  if (b.status === "quarantined") return <span className="font-bold text-terracotta">{t({ en: "On hold", hi: "रोका हुआ", bn: "আটকানো" })}</span>;
  if (b.status === "damaged" || b.status === "written_off") return <span className="font-bold text-terracotta">{t({ en: "Not for sale", hi: "बिकने लायक नहीं", bn: "বিক্রির নয়" })}</span>;
  if (x.state === "disputed") return <span className="font-bold text-terracotta">{t({ en: "Date not settled", hi: "तारीख़ तय नहीं", bn: "তারিখ ঠিক হয়নি" })}</span>;
  if (b.qtyRemainingRaw <= 0) return <span className="font-bold text-ink-3">{t({ en: "Finished", hi: "ख़त्म", bn: "শেষ" })}</span>;
  if (x.state === "nodate") return <span className="font-bold text-gold-deep">{t({ en: "Date not known", hi: "तारीख़ पता नहीं", bn: "তারিখ জানা নেই" })}</span>;
  if (x.state === "expired" && x.best) return <span className="font-bold text-terracotta">{t({ en: "Best-before date passed", hi: "अच्छा रहने की तारीख़ निकली", bn: "সেরা থাকার তারিখ পেরিয়েছে" })}</span>;
  if (x.state === "expired") return <span className="font-bold text-terracotta">{t({ en: "Date passed", hi: "तारीख़ निकल गई", bn: "তারিখ পেরিয়েছে" })}</span>;
  if (x.daysLeft === 0) return <span className="font-bold text-terracotta">{t({ en: "Last day today", hi: "आज आख़िरी दिन", bn: "আজ শেষ দিন" })}</span>;
  if (x.state === "soon") return <span className="font-bold text-terracotta">{t({ en: `${n} days left`, hi: `${n} दिन बचे`, bn: `${n} দিন বাকি` })}</span>;
  return <span className="font-bold text-verdigris">{t({ en: `${n} days left`, hi: `${n} दिन बचे`, bn: `${n} দিন বাকি` })}</span>;
}

const pickCls = (on: boolean) => `min-h-14 rounded-2xl border-2 px-3 text-left font-bold ${on ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`;

export function BatchForm({ product, value, onDone, onSkip }: { product: ProductData; value?: BatchDraft; onDone: (b: BatchDraft) => void; onSkip?: () => void }) {
  const t = useT(), f = useFmt(), bb = useBatches();
  const old = (bb?.byProduct.get(product.productId) ?? []).filter((b) => !b.unbatched && b.status === "available" && b.qtyRemainingRaw > 0 && freshness(b, shopDay()).state !== "expired");
  const v = value?.mode === "new" ? value : undefined;
  const [lot, setLot] = useState(v?.lot ?? ""), [kind, setKind] = useState<"expiry" | "best" | "nodate">(v?.kind ?? "expiry"), [date, setDate] = useState<Parts>(v?.date ?? NO_PARTS), [made, setMade] = useState<Parts>(v?.made ?? NO_PARTS), [more, setMore] = useState(!!v && !!rawOf(v.made));
  const raw = rawOf(date), rawMade = rawOf(made), d = raw ? parseBatchDate(raw, "expiry", "manual", true) : null, m = rawMade ? parseBatchDate(rawMade, "manufacture", "manual", true) : null;
  const bad = kind !== "nodate" && d?.verification === "invalid" || m?.verification === "invalid" ? t({ en: "This is not a real date. Look at the pack again.", hi: "यह सही तारीख़ नहीं है। पैकेट फिर देखो।", bn: "এটা আসল তারিখ নয়। প্যাকেট আবার দেখো।" })
    : kind !== "nodate" && d?.latest && m?.earliest && d.latest < m.earliest ? t({ en: "The pack cannot expire before it was made. Check both dates.", hi: "बनने से पहले तारीख़ नहीं निकल सकती। दोनों तारीख़ देखो।", bn: "তৈরির আগে মেয়াদ শেষ হতে পারে না। দুটো তারিখ দেখো।" })
    : m?.earliest && m.earliest > shopDay() ? t({ en: "The making date is in the future. Check it.", hi: "बनने की तारीख़ आगे की है। देखो।", bn: "তৈরির তারিখ ভবিষ্যতের। দেখো।" }) : null;
  const passed = kind !== "nodate" && !bad && !!d?.latest && d.latest < shopDay();
  const K: { id: typeof kind; l: LT }[] = [{ id: "expiry", l: { en: "Expiry date", hi: "ख़राब होने की तारीख़", bn: "মেয়াদ শেষ" } }, { id: "best", l: { en: "Best before", hi: "इससे पहले अच्छा", bn: "এর আগে সেরা" } }, { id: "nodate", l: { en: "No date", hi: "तारीख़ नहीं", bn: "তারিখ নেই" } }];
  return (
    <div className="grid gap-3">
      {old.length > 0 && <div className="grid gap-2"><p className="text-sm font-bold text-ink-2">{t({ en: "Same batch as before?", hi: "पहले वाला ही बैच है?", bn: "আগের ব্যাচই?" })}</p>
        {old.slice(0, 6).map((b) => <button key={b.batchId} type="button" className={pickCls(value?.mode === "existing" && value.batchId === b.batchId)} onClick={() => onDone({ mode: "existing", batchId: b.batchId })}>{batchName(b, t, f)}<span className="num block text-sm font-normal text-ink-3">{t({ en: `${f.qty(b.qtyRemainingRaw, product)} left`, hi: `${f.qty(b.qtyRemainingRaw, product)} बचा`, bn: `${f.qty(b.qtyRemainingRaw, product)} আছে` })}</span></button>)}
        <p className="mt-1 text-sm font-bold text-ink-2">{t({ en: "Or a new batch:", hi: "या नया बैच:", bn: "বা নতুন ব্যাচ:" })}</p></div>}
      <Field label={t({ en: "Batch number on the pack (optional)", hi: "पैकेट का बैच नंबर (ज़रूरी नहीं)", bn: "প্যাকেটের ব্যাচ নম্বর (না দিলেও চলবে)" })}><input className={inputCls} value={lot} maxLength={40} onChange={(e) => setLot(e.target.value)} autoComplete="off" /></Field>
      <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t({ en: "Which date is on the pack?", hi: "पैकेट पर कौन सी तारीख़ है?", bn: "প্যাকেটে কোন তারিখ আছে?" })}>{K.map((k) => <button key={k.id} type="button" role="radio" aria-checked={kind === k.id} onClick={() => setKind(k.id)} className={`${pickCls(kind === k.id)} !px-2 !text-center text-sm leading-tight`}>{t(k.l)}</button>)}</div>
      {kind !== "nodate" && <DateParts value={date} onChange={setDate} label={t(K.find((k) => k.id === kind)!.l)} />}
      {more ? <div className="grid gap-1.5"><p className="text-sm font-bold text-ink-2">{t({ en: "Made on (optional)", hi: "कब बना (ज़रूरी नहीं)", bn: "কবে তৈরি (না দিলেও চলবে)" })}</p><DateParts value={made} onChange={setMade} past label={t({ en: "Made on", hi: "कब बना", bn: "কবে তৈরি" })} /></div>
        : <button type="button" className="btn btn-ghost" onClick={() => setMore(true)}><CalendarDays size={20} />{t({ en: "Add the making date", hi: "बनने की तारीख़ जोड़ो", bn: "তৈরির তারিখ যোগ করো" })}</button>}
      {bad && <p role="alert" className="font-semibold text-terracotta">{bad}</p>}
      {passed && <p role="alert" className="rounded-xl bg-terracotta/10 p-3 font-semibold text-terracotta">{kind === "best" ? t({ en: "This best-before date has already passed. Check the packs before selling.", hi: "अच्छा रहने की यह तारीख़ निकल चुकी है। बेचने से पहले पैकेट देखो।", bn: "সেরা থাকার এই তারিখ পেরিয়ে গেছে। বিক্রির আগে প্যাকেট দেখো।" }) : t({ en: "This date has already passed. The packs will be in stock but cannot be sold.", hi: "यह तारीख़ निकल चुकी है। माल जुड़ेगा, पर बिक नहीं सकेगा।", bn: "এই তারিখ পেরিয়ে গেছে। মাল যোগ হবে, কিন্তু বিক্রি করা যাবে না।" })}</p>}
      <button type="button" className="btn btn-gold btn-xl" disabled={!!bad || (kind !== "nodate" && !raw)} onClick={() => onDone({ mode: "new", lot, kind, date: kind === "nodate" ? NO_PARTS : date, made })}>{t({ en: "Use this batch", hi: "यह बैच लगाओ", bn: "এই ব্যাচ দাও" })}<ArrowRight size={24} /></button>
      {onSkip && <button type="button" className="btn btn-ghost" onClick={onSkip}>{t({ en: "Do not write a batch", hi: "बैच मत लिखो", bn: "ব্যাচ লিখো না" })}</button>}
    </div>
  );
}

// ---------- one batch, in full ----------
type Mode = "view" | "date" | "count" | "out" | "hold" | "settle";
export function BatchDetail({ batchId, onBack }: { batchId: string; onBack?: () => void }) {
  const t = useT(), f = useFmt(), { qty, money, nd, lang } = f, book = useBook(), bb = useBatches(), role = useRole();
  const [mode, setMode] = useState<Mode>("view"), [ask, setAsk] = useState(false), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false), [op, setOp] = useState(uid);
  const [txt, setTxt] = useState(""), [why, setWhy] = useState<"expired" | "damaged" | "write_off">("damaged"), [reason, setReason] = useState("");
  const [which, setWhich] = useState<"expiry" | "best_before" | "manufacture">("expiry"), [parts, setParts] = useState<Parts>(NO_PARTS), [clear, setClear] = useState(false), [pick, setPick] = useState<{ c: ShopConflict; raw: string | null } | null>(null);
  const b = bb?.batches.get(batchId), p = b ? book?.products.get(b.productId) : undefined;
  const mine = useMemo(() => (bb?.conflicts ?? []).filter((c) => c.open && (c.entity === `batch:${batchId}` || c.entity.startsWith(`batch:${batchId}:`))), [bb, batchId]);
  if (!book || !bb || !b || !p) return <p className="text-lg">{t({ en: "This batch is not in the book.", hi: "यह बैच बही में नहीं है।", bn: "এই ব্যাচ খাতায় নেই।" })}</p>;
  const left = Math.max(0, b.qtyRemainingRaw), name = productName(p, lang), base = baseOf(p, txt), x = freshness(b, shopDay());
  const go = (m: Mode) => { setMode(m); setAsk(false); setErr(null); setTxt(""); setReason(""); setClear(false); };
  const run = async (f: () => Promise<{ ok: true } | { ok: false; problem: Parameters<typeof problemText>[0] }>) => {
    setBusy(true); setErr(null);
    try { const r = await f(); if (r.ok) { setOp(uid()); setPick(null); go("view"); } else setErr(problemText(r.problem, t)); } catch (e) { setErr(saveMessage(e, t)); }
    setBusy(false);
  };
  const ref = { opId: op, productId: p.productId, batchId }, back = () => (ask ? setAsk(false) : go("view"));
  const why3: Record<typeof why, LT> = { expired: { en: "Date passed", hi: "तारीख़ निकली", bn: "তারিখ পেরিয়েছে" }, damaged: { en: "Damaged", hi: "ख़राब", bn: "নষ্ট" }, write_off: { en: "Lost", hi: "खोया", bn: "হারানো" } };
  const w3: Record<typeof which, LT> = { expiry: { en: "Expiry date", hi: "ख़राब होने की तारीख़", bn: "মেয়াদ শেষ" }, best_before: { en: "Best before", hi: "इससे पहले अच्छा", bn: "এর আগে সেরা" }, manufacture: { en: "Made on", hi: "कब बना", bn: "কবে তৈরি" } };
  const Cancel = () => <button type="button" className="btn btn-ghost" onClick={() => go("view")}>{t({ en: "Cancel", hi: "रद्द", bn: "বাতিল" })}</button>;
  const reasonBox = <Field label={t({ en: "Reason (optional)", hi: "वजह (ज़रूरी नहीं)", bn: "কারণ (না দিলেও চলবে)" })}><input className={inputCls} value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} /></Field>;

  if (mode === "out") {
    const ok = base !== null && base > 0 && base <= left;
    if (!ask) return <div className="grid gap-3"><p className="text-lg font-semibold">{t({ en: "How many to take out of stock?", hi: "माल से कितना हटाना है?", bn: "মাল থেকে কতটা সরাতে হবে?" })}</p>
      <div className="grid grid-cols-3 gap-2" role="radiogroup">{(["expired", "damaged", "write_off"] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={why === k} className={`${pickCls(why === k)} !text-center`} onClick={() => setWhy(k)}>{t(why3[k])}</button>)}</div>
      <QtyInput product={p} value={txt} onChange={setTxt} label={t({ en: `Up to ${qty(left, p)}`, hi: `ज़्यादा से ज़्यादा ${qty(left, p)}`, bn: `সর্বোচ্চ ${qty(left, p)}` })} />
      <button type="button" className="btn btn-ghost" onClick={() => setTxt(String(p.baseUnit === "pc" ? left : left / 1000))}>{t({ en: `All of it: ${qty(left, p)}`, hi: `पूरा: ${qty(left, p)}`, bn: `পুরোটা: ${qty(left, p)}` })}</button>
      {base !== null && base > left && <p role="alert" className="font-semibold text-terracotta">{t({ en: "There is not that much left in this batch.", hi: "इस बैच में इतना नहीं बचा।", bn: "এই ব্যাচে এত নেই।" })}</p>}
      <button type="button" className="btn btn-gold btn-xl" disabled={!ok} onClick={() => setAsk(true)}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button><Cancel /></div>;
    return <ReadBack busy={busy} error={err} onNo={back} onYes={() => run(() => shopCommands().writeOff({ ...ref, qtyBase: base!, why, reason: reason.trim() || undefined }))}
      say={t({ en: `Take out ${qty(base!, p)} of ${name} (${t(why3[why]).toLowerCase()}). ${qty(left - base!, p)} stays in this batch. Is this right?`, hi: `${name} ${qty(base!, p)} माल से हटाना है (${t(why3[why])})। इस बैच में ${qty(left - base!, p)} बचेगा। सही है?`, bn: `${name} ${qty(base!, p)} মাল থেকে সরাতে হবে (${t(why3[why])})। এই ব্যাচে ${qty(left - base!, p)} থাকবে। ঠিক আছে?` })}>{reasonBox}</ReadBack>;
  }
  if (mode === "count") {
    if (!ask) return <div className="grid gap-3"><p className="text-lg font-semibold">{t({ en: "Count only this batch. How many are there?", hi: "सिर्फ़ यही बैच गिनो। कितना है?", bn: "শুধু এই ব্যাচ গোনো। কতটা আছে?" })}</p><p>{batchName(b, t, f)}</p>
      <QtyInput product={p} value={txt} onChange={setTxt} label={t({ en: "Counted now", hi: "अभी गिना", bn: "এখন গোনা" })} />
      <button type="button" className="btn btn-gold btn-xl" disabled={base === null} onClick={() => setAsk(true)}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button><Cancel /></div>;
    return <ReadBack busy={busy} error={err} onNo={back} onYes={() => run(() => shopCommands().recountBatches({ countId: op, productId: p.productId, counts: [{ batchId, counted: base! }] }))}
      say={t({ en: `You counted ${qty(base!, p)} of ${name} in this batch. The book says ${qty(b.qtyRemainingRaw, p)}. Save your count?`, hi: `आपने इस बैच में ${name} ${qty(base!, p)} गिना। बही में ${qty(b.qtyRemainingRaw, p)} है। गिनती सेव करें?`, bn: `আপনি এই ব্যাচে ${name} ${qty(base!, p)} গুনেছেন। খাতায় ${qty(b.qtyRemainingRaw, p)}। সেভ করবেন?` })} />;
  }
  if (mode === "date") {
    const raw = rawOf(parts), kind = which === "manufacture" ? "manufacture" as const : which === "best_before" ? "best_before" as const : "expiry" as const, d = raw ? parseBatchDate(raw, kind, "manual", true) : null, now = which === "expiry" ? b.expiry : which === "best_before" ? b.bestBefore : b.manufacturedOn;
    const bad = d?.verification === "invalid" || (which === "manufacture" ? !!d?.earliest && !!x.date?.latest && d.earliest > x.date.latest : !!d?.latest && !!b.manufacturedOn?.earliest && d.latest < b.manufacturedOn.earliest), was = packDate(now, lang, nd) ?? t({ en: "nothing", hi: "कुछ नहीं", bn: "কিছু না" });
    if (!ask) return <div className="grid gap-3"><p className="text-lg font-semibold">{t({ en: "Read the date from the pack", hi: "पैकेट से तारीख़ पढ़ो", bn: "প্যাকেট থেকে তারিখ পড়ো" })}</p>
      <div className="grid grid-cols-3 gap-2" role="radiogroup">{(["expiry", "best_before", "manufacture"] as const).map((k) => <button key={k} type="button" role="radio" aria-checked={which === k} className={`${pickCls(which === k)} !px-2 !text-center text-sm leading-tight`} onClick={() => { setWhich(k); setParts(partsFrom(k === "expiry" ? b.expiry : k === "best_before" ? b.bestBefore : b.manufacturedOn)); }}>{t(w3[k])}</button>)}</div>
      <DateParts value={parts} onChange={setParts} past={which === "manufacture"} label={t(w3[which])} />
      {bad && <p role="alert" className="font-semibold text-terracotta">{t({ en: "This date cannot be right. Look at the pack again.", hi: "यह तारीख़ सही नहीं हो सकती। पैकेट फिर देखो।", bn: "এই তারিখ ঠিক হতে পারে না। প্যাকেট আবার দেখো।" })}</p>}
      <button type="button" className="btn btn-gold btn-xl" disabled={!raw || bad} onClick={() => { setClear(false); setAsk(true); }}>{t({ en: "Next", hi: "आगे", bn: "পরে" })}</button>
      {now && <button type="button" className="btn btn-ghost" onClick={() => { setClear(true); setAsk(true); }}>{t({ en: "The pack has no such date", hi: "पैकेट पर यह तारीख़ नहीं है", bn: "প্যাকেটে এই তারিখ নেই" })}</button>}<Cancel /></div>;
    const to = clear ? t({ en: "nothing", hi: "कुछ नहीं", bn: "কিছু না" }) : packDate(d!, lang, nd);
    return <ReadBack busy={busy} error={err} onNo={back} onYes={() => run(() => shopCommands().correctDate({ ...ref, which, date: clear ? null : { raw: raw!, verified: true }, reason: reason.trim() || undefined }))}
      say={t({ en: `${name}: ${t(w3[which]).toLowerCase()} changes from ${was} to ${to}. The old date stays in history. Is this right?`, hi: `${name}: ${t(w3[which])} ${was} से ${to} होगी। पुरानी तारीख़ हिसाब में रहेगी। सही है?`, bn: `${name}: ${t(w3[which])} ${was} থেকে ${to} হবে। পুরনো তারিখ হিসাবে থাকবে। ঠিক আছে?` })}>{reasonBox}</ReadBack>;
  }
  if (mode === "hold") {
    const on = b.status === "available";
    return <ReadBack busy={busy} error={err} onNo={() => go("view")} onYes={() => run(() => shopCommands().setBatchStatus({ ...ref, status: on ? "quarantined" : "available" }))}
      say={on ? t({ en: `Stop selling this batch of ${name}? It stays in stock until you put it back on sale.`, hi: `${name} का यह बैच बेचना रोकें? माल में रहेगा, जब तक आप फिर बिक्री पर न लगाओ।`, bn: `${name}-এর এই ব্যাচ বিক্রি বন্ধ? আবার বিক্রিতে না দেওয়া পর্যন্ত মালে থাকবে।` }) : t({ en: `Put this batch of ${name} back on sale?`, hi: `${name} का यह बैच फिर बिक्री पर लगाएँ?`, bn: `${name}-এর এই ব্যাচ আবার বিক্রিতে দেব?` })} />;
  }
  if (mode === "settle" && pick) {
    const w = pick.c.entity.split(":").pop() as typeof which;
    return <ReadBack busy={busy} error={err} onNo={() => { setPick(null); go("view"); }} onYes={() => run(async () => {
      if (pick.c.kind === "batch_date") return shopCommands().correctDate({ ...ref, which: w, date: pick.raw === null ? null : { raw: pick.raw, verified: true }, reason: reason.trim() || "owner decision" });
      await command({ k: "RESOLUTION", entity: pick.c.entity, decision: "ack", resolves: pick.c.memberIds.slice(0, 40) }, { opId: op, reason: reason.trim() || undefined }); return { ok: true };
    })} say={pick.c.kind === "batch_date" ? t({ en: `You decide: ${name}, ${t(w3[w]).toLowerCase()} is ${pick.raw ?? "not on the pack"}. All phones will show this.`, hi: `आप तय कर रहे हैं: ${name}, ${t(w3[w])} ${pick.raw ?? "पैकेट पर नहीं है"}। सब फ़ोन यही दिखाएँगे।`, bn: `আপনি ঠিক করছেন: ${name}, ${t(w3[w])} ${pick.raw ?? "প্যাকেটে নেই"}। সব ফোনে এটাই দেখাবে।` }) : t({ en: "You have seen this and keep the entries as they are. No stock is changed.", hi: "आपने देख लिया और एंट्री वैसी ही रखी। माल नहीं बदलता।", bn: "আপনি দেখেছেন, এন্ট্রি যেমন আছে তেমনই থাকবে। মাল বদলাবে না।" })}>{reasonBox}</ReadBack>;
  }
  const Row = ({ l, v }: { l: string; v: React.ReactNode }) => <div className="flex justify-between gap-3 py-1.5"><dt className="text-ink-3">{l}</dt><dd className="num text-right font-bold">{v}</dd></div>;
  const seen = [...new Set(b.eventIds)].reverse().map((id) => book.byId.get(id)).filter((e) => !!e).slice(0, 30);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end justify-between gap-2 rounded-2xl bg-ink p-4 text-ivory [&_span]:!text-ivory"><span className="num text-4xl font-bold">{qty(b.qtyRemainingRaw, p)}</span><BatchState b={b} /></div>
      <dl className="card divide-y divide-[#102c23]/10 px-4 py-1">
        <Row l={t({ en: "Batch number", hi: "बैच नंबर", bn: "ব্যাচ নম্বর" })} v={b.lot ?? "—"} />
        {(b.expiry || !b.bestBefore) && <Row l={t(w3.expiry)} v={packDate(b.expiry, lang, nd) ?? t({ en: "not written", hi: "नहीं लिखी", bn: "লেখা নেই" })} />}
        {b.bestBefore && <Row l={t(w3.best_before)} v={packDate(b.bestBefore, lang, nd)} />}
        {b.manufacturedOn && <Row l={t(w3.manufacture)} v={packDate(b.manufacturedOn, lang, nd)} />}
        <Row l={t({ en: "Came on", hi: "कब आया", bn: "কবে এলো" })} v={plainDay(b.receivedOn, lang, nd)} />
        <Row l={t({ en: "Came in", hi: "आया", bn: "এসেছে" })} v={qty(b.qtyReceived, p)} />
        <Row l={t({ en: "Sold", hi: "बिका", bn: "বিক্রি" })} v={qty(b.qtyAllocated, p)} />
        {b.qtyAdjusted !== 0 && <Row l={t({ en: "Counted, returned or taken out", hi: "गिनती, वापसी या हटाया", bn: "গোনা, ফেরত বা সরানো" })} v={`${b.qtyAdjusted > 0 ? "+" : ""}${qty(b.qtyAdjusted, p)}`} />}
        {b.qtyReserved > 0 && <Row l={t({ en: "Kept aside", hi: "अलग रखा", bn: "আলাদা রাখা" })} v={qty(b.qtyReserved, p)} />}
        {role === "owner" && <Row l={t({ en: "You paid", hi: "आपने दिया", bn: "আপনি দিয়েছেন" })} v={b.costPaise ? money(b.costPaise) : t({ en: "not written", hi: "नहीं लिखा", bn: "লেখা নেই" })} />}
      </dl>
      {b.expiry && b.expiry.precision !== "day" && x.state === "soon" && <p className="rounded-xl bg-gold-2/30 p-3 text-sm font-semibold">{t({ en: "The pack shows no day, so it can be sold until the end of that time. Check the packs.", hi: "पैकेट पर दिन नहीं लिखा, इसलिए उस समय के आख़िर तक बिक सकता है। पैकेट देखते रहो।", bn: "প্যাকেটে দিন নেই, তাই ওই সময়ের শেষ পর্যন্ত বিক্রি করা যাবে। প্যাকেট দেখো।" })}</p>}
      {mine.map((c) => (
        <div key={c.id} className="grid gap-2 rounded-2xl border-2 border-terracotta/40 bg-terracotta/5 p-3">
          <p className="font-bold text-terracotta">{c.kind === "batch_date" ? t({ en: "Two phones wrote different dates", hi: "दो फ़ोन ने अलग तारीख़ लिखी", bn: "দুটো ফোন আলাদা তারিখ লিখেছে" }) : t({ en: "More was sold from this batch than it had", hi: "इस बैच में जितना था उससे ज़्यादा बिका", bn: "এই ব্যাচে যা ছিল তার বেশি বিক্রি হয়েছে" })}</p>
          {c.kind === "batch_date" && c.proposals.map((pr) => <div key={pr.evId} className="flex items-center gap-3 rounded-xl border border-line bg-white p-2"><span className="min-w-0 flex-1"><b className="num">{pr.value === "(cleared)" ? t({ en: "no date", hi: "तारीख़ नहीं", bn: "তারিখ নেই" }) : pr.value}</b><span className="block text-sm text-ink-3">{pr.by} · {pr.device}</span></span>
            {role === "owner" && <button type="button" className="btn btn-yes !min-h-12" onClick={() => { setPick({ c, raw: pr.value === "(cleared)" ? null : pr.value }); setErr(null); setReason(""); setMode("settle"); }}>{t({ en: "This is right", hi: "यह सही है", bn: "এটা ঠিক" })}</button>}</div>)}
          {c.kind !== "batch_date" && <p className="text-sm">{t({ en: "Nothing was moved from another batch. Count this batch to correct it.", hi: "दूसरे बैच से कुछ नहीं लिया गया। सुधारने के लिए यह बैच गिनो।", bn: "অন্য ব্যাচ থেকে কিছু নেওয়া হয়নি। ঠিক করতে এই ব্যাচ গোনো।" })}</p>}
          {c.kind !== "batch_date" && role === "owner" && <button type="button" className="btn btn-ghost" onClick={() => { setPick({ c, raw: null }); setErr(null); setReason(""); setMode("settle"); }}>{t({ en: "I have seen it, keep as it is", hi: "देख लिया, जैसा है वैसा रखो", bn: "দেখেছি, এভাবেই থাক" })}</button>}
          {role !== "owner" && <p className="text-sm font-semibold">{t({ en: "Only the owner can decide this.", hi: "इस पर सिर्फ़ मालिक फ़ैसला करेगा।", bn: "এটা শুধু মালিক ঠিক করবেন।" })}</p>}
        </div>))}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn btn-gold" onClick={() => { go("date"); setWhich(b.bestBefore && !b.expiry ? "best_before" : "expiry"); setParts(partsFrom(b.expiry ?? b.bestBefore)); }}><CalendarDays size={20} />{x.date ? t({ en: "Correct the date", hi: "तारीख़ सुधारो", bn: "তারিখ ঠিক করো" }) : t({ en: "Write the date", hi: "तारीख़ लिखो", bn: "তারিখ লেখো" })}</button>
        <button type="button" className="btn btn-ghost" onClick={() => go("count")}><ClipboardList size={20} />{t({ en: "Count this batch", hi: "यह बैच गिनो", bn: "এই ব্যাচ গোনো" })}</button>
        <button type="button" className="btn btn-ghost" disabled={left <= 0} onClick={() => { go("out"); setWhy(x.state === "expired" ? "expired" : "damaged"); }}><PackageMinus size={20} />{t({ en: "Take out of stock", hi: "माल से हटाओ", bn: "মাল থেকে সরাও" })}</button>
        <button type="button" className="btn btn-ghost" onClick={() => go("hold")}>{b.status === "available" ? <PauseCircle size={20} /> : <PlayCircle size={20} />}{b.status === "available" ? t({ en: "Stop selling it", hi: "बेचना रोको", bn: "বিক্রি বন্ধ" }) : t({ en: "Sell it again", hi: "फिर बेचो", bn: "আবার বিক্রি" })}</button>
      </div>
      <h3 className="text-lg font-semibold">{t({ en: "History of this batch", hi: "इस बैच का हिसाब", bn: "এই ব্যাচের হিসাব" })}</h3>
      {seen.map((e) => <div key={e!.id} className="rounded-xl border border-line bg-white p-2 text-sm"><p className="font-semibold">{describe(e!, book, lang, nd).title}</p><p className="text-ink-3">{nd(new Date(e!.at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" }))} · {e!.deviceName}{e!.reason ? ` · ${e!.reason}` : ""}</p></div>)}
      {onBack && <button type="button" className="btn btn-ghost" onClick={onBack}>{t({ en: "Back", hi: "पीछे", bn: "পেছনে" })}</button>}
    </div>
  );
}
