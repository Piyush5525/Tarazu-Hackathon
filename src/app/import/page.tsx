"use client";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Boxes, CheckCircle2, ClipboardCheck, FileSpreadsheet, PackagePlus, TriangleAlert, Users, X } from "lucide-react";
import { Speak } from "@/components/ui";
import { ReadBack } from "@/components/retail/primitives";
import { useT, type LT } from "@/lib/i18n";
import { command } from "@/core/ledger/client";
import { useFmt } from "@/core/ledger/fmt";
import { useBook, useRole } from "@/core/ledger/hooks";
import { FIELDS, autoMap, type Field, type Mapping } from "@/core/import/map";
import { fileId, stageRows, summarize, type Kind, type StagedRow, type Why } from "@/core/import/stage";
import { ImportError, readTabular, type Grid } from "@/core/import/tabular";

const KINDS: { id: Kind; icon: typeof Boxes; label: LT; help: LT }[] = [
  { id: "stock_opening", icon: Boxes, label: { en: "My stock today (first time)", hi: "आज का मेरा माल (पहली बार)", bn: "আজকের আমার মাল (প্রথমবার)" }, help: { en: "These items are new to the book. Counts become the starting stock. Not a sale.", hi: "ये सामान बही में नए हैं। गिनती शुरुआती माल बनेगी। बिक्री नहीं।", bn: "এই জিনিস খাতায় নতুন। গোনা সংখ্যা শুরুর মাল হবে। বিক্রি নয়।" } },
  { id: "stock_count", icon: ClipboardCheck, label: { en: "I counted the shelf", hi: "मैंने गिनकर देखा", bn: "আমি গুনে দেখেছি" }, help: { en: "“I counted 25”: the shelf has 25 now.", hi: "“मैंने 25 गिने”: अभी शेल्फ पर 25 हैं।", bn: "“আমি 25 গুনেছি”: এখন তাকে 25 আছে।" } },
  { id: "stock_incoming", icon: PackagePlus, label: { en: "New stock arrived", hi: "नया माल आया", bn: "নতুন মাল এসেছে" }, help: { en: "“25 arrived”: add 25 to what I have.", hi: "“25 आए”: जो है उसमें 25 जोड़ो।", bn: "“25 এলো”: যা আছে তাতে 25 যোগ করো।" } },
  { id: "dues_opening", icon: Users, label: { en: "Old udhaar balances", hi: "पुराना उधार", bn: "পুরনো বাকি" }, help: { en: "Money customers already owe me. Not a new sale.", hi: "ग्राहकों का जो पैसा पहले से बाकी है। नई बिक्री नहीं।", bn: "গ্রাহকের যা আগে থেকেই বাকি। নতুন বিক্রি নয়।" } },
];

const WHY: Record<Why, LT> = {
  no_name: { en: "No name", hi: "नाम नहीं", bn: "নাম নেই" }, no_qty: { en: "No quantity", hi: "मात्रा नहीं", bn: "পরিমাণ নেই" }, bad_qty: { en: "Quantity is not clear", hi: "मात्रा साफ़ नहीं", bn: "পরিমাণ স্পষ্ট নয়" },
  no_unit: { en: "Kilo or gram? Unit missing", hi: "किलो या ग्राम? इकाई नहीं", bn: "কেজি না গ্রাম? একক নেই" }, bad_unit: { en: "Unit does not fit this item", hi: "इकाई इस सामान से नहीं मिलती", bn: "একক এই জিনিসের সঙ্গে মেলে না" },
  bad_amount: { en: "Amount is not a number", hi: "रकम संख्या नहीं है", bn: "টাকা সংখ্যা নয়" }, no_price: { en: "No price. It will be ₹0 until you set it", hi: "रेट नहीं। रेट डालने तक ₹0 रहेगा", bn: "দাম নেই। দাম না দেওয়া পর্যন্ত ₹0" },
  negative_due: { en: "Negative: does the shop owe him?", hi: "माइनस: क्या दुकान को उसे देना है?", bn: "মাইনাস: দোকান কি তাকে দেবে?" }, zero_due: { en: "Zero balance", hi: "बाकी शून्य", bn: "বাকি শূন্য" },
  exists_opening: { en: "Already in the book. Use “I counted” instead", hi: "बही में पहले से है। “मैंने गिना” चुनो", bn: "খাতায় আছে। “আমি গুনেছি” বেছে নাও" }, exists_customer: { en: "Already in the udhaar book", hi: "उधार बही में पहले से है", bn: "বাকির খাতায় আছে" },
  similar_name: { en: "Looks like an item you already have", hi: "पहले से मौजूद सामान जैसा लगता है", bn: "আগে থেকে থাকা জিনিসের মতো" }, dup_in_file: { en: "Same item twice in this file", hi: "इस फ़ाइल में दो बार", bn: "এই ফাইলে দুইবার" },
  same_name_customer: { en: "Two customers with this name. Check", hi: "इस नाम के दो ग्राहक। जाँचो", bn: "এই নামে দুইজন। দেখে নাও" },
};
const IMPORT_ERR: Record<string, LT> = {
  too_big: { en: "This file is too big. Split it into smaller files.", hi: "यह फ़ाइल बहुत बड़ी है। छोटी फ़ाइलों में बाँटो।", bn: "ফাইল খুব বড়। ছোট ফাইলে ভাগ করো।" },
  too_many_rows: { en: "Too many rows. Please split the file.", hi: "बहुत ज़्यादा पंक्तियाँ। फ़ाइल बाँटो।", bn: "অনেক বেশি সারি। ফাইল ভাগ করো।" },
  empty: { en: "I found nothing to read in this file.", hi: "इस फ़ाइल में पढ़ने लायक कुछ नहीं मिला।", bn: "ফাইলে পড়ার মতো কিছু পাইনি।" },
  unsupported_xls: { en: "Old .xls file. Open it in Excel, choose Save as .xlsx or .csv, then try again.", hi: "पुरानी .xls फ़ाइल। Excel में खोलकर .xlsx या .csv में सेव करो, फिर कोशिश करो।", bn: "পুরনো .xls ফাইল। Excel-এ খুলে .xlsx বা .csv হিসেবে সেভ করে আবার চেষ্টা করো।" },
  corrupt: { en: "This file looks damaged. Nothing was changed.", hi: "फ़ाइल ख़राब लगती है। कुछ नहीं बदला।", bn: "ফাইল নষ্ট মনে হচ্ছে। কিছু বদলায়নি।" },
  unsupported: { en: "I can read Excel (.xlsx), .csv and .tsv files.", hi: "मैं Excel (.xlsx), .csv और .tsv पढ़ सकती हूँ।", bn: "আমি Excel (.xlsx), .csv ও .tsv পড়তে পারি।" },
};
const FIELD_LABEL: Record<Field, LT> = {
  name: { en: "Item name", hi: "सामान का नाम", bn: "জিনিসের নাম" }, sku: { en: "Code", hi: "कोड", bn: "কোড" }, qty: { en: "Quantity", hi: "मात्रा", bn: "পরিমাণ" }, unit: { en: "Unit", hi: "इकाई", bn: "একক" },
  price: { en: "Selling price", hi: "बेचने का रेट", bn: "বিক্রির দাম" }, cost: { en: "Buying price", hi: "खरीद रेट", bn: "কেনা দাম" }, customer: { en: "Customer name", hi: "ग्राहक का नाम", bn: "গ্রাহকের নাম" },
  due: { en: "Balance owed", hi: "बाकी रकम", bn: "বাকি টাকা" }, phone: { en: "Phone", hi: "फ़ोन", bn: "ফোন" }, date: { en: "Date", hi: "तारीख", bn: "তারিখ" },
};
const needs = (k: Kind): Field[] => (k === "dues_opening" ? ["customer", "due"] : ["name", "qty"]);

export default function ImportPage() {
  const t = useT(), book = useBook(), role = useRole(), router = useRouter(), { money, nd } = useFmt();
  const [grids, setGrids] = useState<Grid[] | null>(null), [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [sheet, setSheet] = useState(0), [kind, setKind] = useState<Kind | null>(null), [map, setMap] = useState<Mapping | null>(null);
  const [err, setErr] = useState<string | null>(null), [pick, setPick] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState(false), [prog, setProg] = useState<{ done: number; total: number } | null>(null), [done, setDone] = useState<{ n: number; stopped: boolean } | null>(null);
  const cancel = useRef(false), fileRef = useRef<HTMLInputElement>(null);

  const grid = grids?.[sheet];
  const rows: StagedRow[] = useMemo(() => (book && bytes && grid && map && kind && needs(kind).every((f) => map.columns.includes(f)) ? stageRows(book, kind, grid, map, fileId(bytes)) : []), [book, bytes, grid, map, kind]);
  const sum = summarize(rows);
  const chosen = rows.filter((r) => r.status === "valid" || (r.status === "uncertain" && pick.has(r.rowId)));
  const missing = kind && map ? needs(kind).filter((f) => !map.columns.includes(f)) : [];

  async function onFile(f: File | undefined) {
    if (!f) return;
    setErr(null); setDone(null); setPick(new Set()); setConfirm(false);
    try {
      const b = new Uint8Array(await f.arrayBuffer());
      const g = await readTabular(f.name, b);
      setBytes(b); setGrids(g); setSheet(0); setMap(autoMap(g[0].rows));
    } catch (e) { setGrids(null); setErr(t(IMPORT_ERR[e instanceof ImportError ? e.code : "corrupt"] ?? IMPORT_ERR.corrupt)); }
  }
  async function apply() {
    cancel.current = false; setErr(null);
    const items = chosen.flatMap((r) => r.plan);
    setProg({ done: 0, total: items.length });
    let n = 0;
    try {
      for (const p of items) {
        if (cancel.current) break;
        await command(p.data, { opId: p.opId, reason: "import" }); // same opId twice is a no-op, so resuming is safe
        n++; if (n % 5 === 0) setProg({ done: n, total: items.length });
      }
      setDone({ n, stopped: cancel.current });
    } catch { setErr(t({ en: "Saving stopped (phone storage?). What was saved is safe. Open the file again to continue.", hi: "सेव रुक गया (फ़ोन की जगह?)। जो सेव हुआ वह सुरक्षित है। फ़ाइल फिर खोलो, वहीं से आगे बढ़ेगा।", bn: "সেভ থেমে গেছে (ফোনে জায়গা?)। যা সেভ হয়েছে নিরাপদ। ফাইল আবার খোলো, বাকিটা চলবে।" })); }
    setProg(null); setConfirm(false);
  }
  const say = kind === "dues_opening"
    ? t({ en: `Add ${chosen.length} customers with old udhaar of ${money(chosen.reduce((a, r) => a + (r.label.amountPaise ?? 0), 0))} in total? This is not a sale.`, hi: `${nd(String(chosen.length))} ग्राहक जोड़ूँ, कुल पुराना उधार ${money(chosen.reduce((a, r) => a + (r.label.amountPaise ?? 0), 0))}? यह बिक्री नहीं है।`, bn: `${nd(String(chosen.length))} জন গ্রাহক যোগ করব, মোট পুরনো বাকি ${money(chosen.reduce((a, r) => a + (r.label.amountPaise ?? 0), 0))}? এটা বিক্রি নয়।` })
    : t({ en: `${chosen.length} items will be ${kind === "stock_incoming" ? "added to your stock as arrived" : kind === "stock_count" ? "set to the counts you wrote" : "added as your starting stock"}. ${rows.length - chosen.length} rows are left out. This is not a sale. Save?`, hi: `${nd(String(chosen.length))} सामान ${kind === "stock_incoming" ? "माल में आया हुआ जुड़ेगा" : kind === "stock_count" ? "आपकी लिखी गिनती पर तय होगा" : "शुरुआती माल बनेगा"}। ${nd(String(rows.length - chosen.length))} पंक्तियाँ छोड़ी गईं। यह बिक्री नहीं है। सेव करूँ?`, bn: `${nd(String(chosen.length))}টি জিনিস ${kind === "stock_incoming" ? "মালে যোগ হবে" : kind === "stock_count" ? "আপনার লেখা গোনায় ঠিক হবে" : "শুরুর মাল হবে"}। ${nd(String(rows.length - chosen.length))}টি সারি বাদ। এটা বিক্রি নয়। সেভ করব?` });

  if (!book) return null;
  if (role !== "owner") return <p className="mx-auto max-w-xl rounded-2xl bg-ivory-2 p-4 text-lg">{t({ en: "Only the owner can bring in a file. Ask the owner.", hi: "फ़ाइल सिर्फ़ मालिक डाल सकते हैं। मालिक से कहो।", bn: "ফাইল শুধু মালিক ঢোকাতে পারেন। মালিককে বলো।" })}</p>;

  if (done) return (
    <div className="mx-auto grid max-w-xl gap-4">
      <div className="rounded-2xl border-2 border-verdigris bg-verdigris/10 p-5"><CheckCircle2 size={36} className="text-verdigris" />
        <p className="mt-2 text-2xl font-bold">{done.stopped ? t({ en: `Stopped after ${done.n} entries. They are saved.`, hi: `${nd(String(done.n))} एंट्री के बाद रुका। वे सेव हैं।`, bn: `${nd(String(done.n))}টি এন্ট্রির পর থেমেছে। সেভ আছে।` }) : t({ en: `Done. ${done.n} entries saved.`, hi: `हो गया। ${nd(String(done.n))} एंट्री सेव हुईं।`, bn: `হয়ে গেছে। ${nd(String(done.n))}টি এন্ট্রি সেভ।` })}</p>
        <p className="mt-1 text-ink-3">{t({ en: "Opening it again will not add anything twice.", hi: "दोबारा खोलने पर कुछ दो बार नहीं जुड़ेगा।", bn: "আবার খুললে কিছু দুইবার যোগ হবে না।" })}</p></div>
      <button className="btn btn-yes btn-xl" onClick={() => router.push(kind === "dues_opening" ? "/customers" : "/stock")}>{t({ en: "See it", hi: "देखो", bn: "দেখো" })}</button>
    </div>
  );

  return (
    <div className="mx-auto grid max-w-3xl gap-4">
      <div className="card grid gap-3 p-4">
        <h2 className="flex items-center gap-2 text-xl font-bold"><FileSpreadsheet size={26} />{t({ en: "1. Choose your Excel or CSV file", hi: "1. अपनी Excel या CSV फ़ाइल चुनो", bn: "1. তোমার Excel বা CSV ফাইল বাছো" })}</h2>
        <input ref={fileRef} type="file" className="hidden" accept=".xlsx,.csv,.tsv,.txt,text/csv,text/tab-separated-values,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = ""; }} />
        <button className="btn btn-gold btn-xl" onClick={() => fileRef.current?.click()}><FileSpreadsheet size={26} />{grids ? t({ en: "Choose another file", hi: "दूसरी फ़ाइल चुनो", bn: "অন্য ফাইল বাছো" }) : t({ en: "Choose file", hi: "फ़ाइल चुनो", bn: "ফাইল বাছো" })}</button>
        <p className="flex flex-wrap gap-x-4 text-sm font-bold"><a className="min-h-12 py-3 underline" href="/templates/stock-template.csv" download>{t({ en: "Download stock sheet", hi: "माल की शीट डाउनलोड", bn: "মালের শিট ডাউনলোড" })}</a><a className="min-h-12 py-3 underline" href="/templates/udhaar-template.csv" download>{t({ en: "Download udhaar sheet", hi: "उधार की शीट डाउनलोड", bn: "বাকির শিট ডাউনলোড" })}</a></p>
        <p className="text-sm text-ink-3">{t({ en: "The file stays on this phone. Nothing is saved until you say yes.", hi: "फ़ाइल इसी फ़ोन में रहती है। जब तक आप हाँ नहीं कहते, कुछ सेव नहीं होता।", bn: "ফাইল এই ফোনেই থাকে। আপনি হ্যাঁ না বলা পর্যন্ত কিছু সেভ হয় না।" })}</p>
        {err && <p role="alert" className="rounded-xl bg-terracotta/10 p-3 font-semibold text-terracotta">{err}</p>}
      </div>

      {grids && (
        <div className="card grid gap-3 p-4">
          <h2 className="text-xl font-bold">{t({ en: "2. What are these rows?", hi: "2. ये पंक्तियाँ क्या हैं?", bn: "2. এই সারিগুলো কী?" })}</h2>
          {KINDS.map((k) => (
            <button key={k.id} onClick={() => { setKind(k.id); setPick(new Set()); setConfirm(false); }} aria-pressed={kind === k.id}
              className={`flex min-h-[64px] items-start gap-3 rounded-2xl border-2 p-3 text-left ${kind === k.id ? "border-verdigris bg-verdigris/10" : "border-line bg-white"}`}>
              <k.icon size={28} className="mt-0.5 shrink-0" /><span><span className="block text-lg font-bold">{t(k.label)}</span><span className="block text-sm text-ink-3">{t(k.help)}</span></span>
              {kind === k.id && <CheckCircle2 className="ml-auto shrink-0 text-verdigris" />}
            </button>
          ))}
        </div>
      )}

      {grids && kind && grid && map && (
        <div className="card grid gap-3 p-4">
          <h2 className="text-xl font-bold">{t({ en: "3. Check the columns", hi: "3. कॉलम जाँचो", bn: "3. কলাম দেখো" })}</h2>
          {grids.length > 1 && <select className="min-h-12 rounded-2xl border border-line bg-white px-3 text-lg" value={sheet} onChange={(e) => { const i = +e.target.value; setSheet(i); setMap(autoMap(grids[i].rows)); setPick(new Set()); }}>{grids.map((g, i) => <option key={i} value={i}>{g.name} ({nd(String(g.rows.length))})</option>)}</select>}
          {!map.confident && <p className="rounded-xl bg-gold-2/20 p-3 font-semibold">{t({ en: "I could not tell the columns. Please pick them.", hi: "मैं कॉलम नहीं पहचान पाई। कृपया चुनो।", bn: "আমি কলাম চিনতে পারিনি। বেছে দাও।" })}</p>}
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr>{(grid.rows[map.headerRow] ?? []).map((h, i) => (
            <th key={i} className="min-w-[110px] p-1 align-top"><span className="block truncate font-bold">{h || "·"}</span>
              <select aria-label={h} className="mt-1 min-h-12 w-full rounded-xl border border-line bg-white px-2" value={map.columns[i] ?? ""} onChange={(e) => { const v = (e.target.value || null) as Field | null; const columns = map.columns.map((c, j) => (j === i ? v : c === v ? null : c)); while (columns.length <= i) columns.push(null); columns[i] = v; setMap({ ...map, columns, confident: true }); }}>
                <option value="">{t({ en: "Skip", hi: "छोड़ो", bn: "বাদ" })}</option>{FIELDS.map((f) => <option key={f} value={f}>{t(FIELD_LABEL[f])}</option>)}</select></th>))}</tr></thead></table></div>
          {missing.length > 0 && <p role="alert" className="font-semibold text-terracotta">{t({ en: "Still needed: ", hi: "अभी चाहिए: ", bn: "এখনও দরকার: " })}{missing.map((f) => t(FIELD_LABEL[f])).join(", ")}</p>}
        </div>
      )}

      {rows.length > 0 && !done && (
        <div className="card grid gap-3 p-4">
          <h2 className="text-xl font-bold">{t({ en: "4. Look at the rows", hi: "4. पंक्तियाँ देखो", bn: "4. সারি দেখো" })}</h2>
          <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
            {([["valid", "chip-ok", { en: "Ready", hi: "ठीक", bn: "ঠিক" }], ["uncertain", "chip-warn", { en: "Check", hi: "जाँचो", bn: "দেখো" }], ["duplicate", "", { en: "Already there", hi: "पहले से", bn: "আগে থেকেই" }], ["rejected", "chip-warn", { en: "Cannot read", hi: "पढ़ नहीं पाई", bn: "পড়তে পারিনি" }]] as const).map(([s, c, l]) => (
              <div key={s} className={`rounded-2xl border border-line p-2 ${c}`}><div className="num text-2xl font-bold">{nd(String(sum[s]))}</div><div className="text-sm">{t(l as LT)}</div></div>))}
          </div>
          <ul className="grid max-h-[50vh] gap-2 overflow-y-auto">
            {rows.slice(0, 300).map((r) => (
              <li key={r.rowId} className={`rounded-2xl border p-3 ${r.status === "valid" ? "border-verdigris/50" : r.status === "uncertain" ? "border-gold" : "border-line opacity-80"}`}>
                <div className="flex items-start gap-2"><span className="min-w-0 flex-1"><span className="block truncate text-lg font-bold">{r.label.name || "·"}</span>
                  <span className="block text-sm text-ink-3">{r.label.qty ?? ""}{r.label.amountPaise !== undefined ? money(r.label.amountPaise) : ""}{r.label.matched && r.label.matched !== r.label.name ? ` ≈ ${r.label.matched}` : ""} · {t({ en: "row", hi: "पंक्ति", bn: "সারি" })} {nd(String(r.rowNo))}</span></span>
                  {r.status === "uncertain" && <label className="flex min-h-12 shrink-0 items-center gap-2 font-bold"><input type="checkbox" className="h-6 w-6" checked={pick.has(r.rowId)} onChange={(e) => { const n = new Set(pick); if (e.target.checked) n.add(r.rowId); else n.delete(r.rowId); setPick(n); setConfirm(false); }} />{t({ en: "Add", hi: "जोड़ो", bn: "যোগ" })}</label>}
                  {r.status === "valid" && <CheckCircle2 className="shrink-0 text-verdigris" aria-label="ok" />}</div>
                {r.why.map((w) => <p key={w} className="mt-1 flex items-center gap-1 text-sm font-semibold text-terracotta"><TriangleAlert size={16} />{t(WHY[w])}</p>)}
              </li>))}
          </ul>
          {rows.length > 300 && <p className="text-sm text-ink-3">{t({ en: "Showing the first 300 rows. All rows are counted above.", hi: "पहली 300 पंक्तियाँ दिख रही हैं। ऊपर गिनती में सब हैं।", bn: "প্রথম 300 সারি দেখাচ্ছে। উপরের গোনায় সব আছে।" })}</p>}
          {!confirm && <button className="btn btn-yes btn-xl" disabled={chosen.length === 0} onClick={() => setConfirm(true)}>{t({ en: `Continue with ${chosen.length} rows`, hi: `${nd(String(chosen.length))} पंक्तियों के साथ आगे`, bn: `${nd(String(chosen.length))}টি সারি নিয়ে এগোও` })}</button>}
          {confirm && !prog && <ReadBack say={say} onYes={apply} onNo={() => setConfirm(false)} error={err} yesLabel={{ en: "Yes, save", hi: "हाँ, सेव करो", bn: "হ্যাঁ, সেভ" }} />}
          {prog && <div className="grid gap-2"><div className="h-4 overflow-hidden rounded-full bg-ivory-2"><div className="h-full bg-verdigris" style={{ width: `${Math.round((100 * prog.done) / Math.max(1, prog.total))}%` }} /></div>
            <p className="font-bold">{nd(String(prog.done))} / {nd(String(prog.total))}</p><button className="btn btn-no" onClick={() => { cancel.current = true; }}><X size={22} />{t({ en: "Stop", hi: "रोको", bn: "থামাও" })}</button></div>}
          <Speak text={`${t({ en: "Ready", hi: "ठीक", bn: "ঠিক" })} ${sum.valid}. ${t({ en: "Check", hi: "जाँचो", bn: "দেখো" })} ${sum.uncertain}. ${t({ en: "Already there", hi: "पहले से", bn: "আগে থেকেই" })} ${sum.duplicate}. ${t({ en: "Cannot read", hi: "पढ़ नहीं पाई", bn: "পড়তে পারিনি" })} ${sum.rejected}.`} />
        </div>
      )}
    </div>
  );
}
