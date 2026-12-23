// B2.2: deterministic numbers, money and quantities in English, Hindi (Devanagari) and Hinglish (Roman Hindi).
// Integers only: a quantity is carried in thousandths ("milli"), money in paise. If a phrase cannot be read one way only, it is returned
// with a `problem` and never as a value. The original text and the normalised value are always kept side by side.
import { asciiDigits } from "@/core/ledger/money";
import type { AmountRole, Dimension, MoneyEntity, NumberEntity, NumericProblem, QuantityEntity, Span, UnitCanon } from "./contract";

export type Tok = { t: string; s: number; e: number };
const MAX_CHARS = 2000;
/** Tokens with Unicode code-point offsets. Digits (Arabic, Devanagari, Bengali) are normalised to ASCII; case is folded. */
export function lex(text: string): { toks: Tok[]; src: string[] } {
  const src = [...text.slice(0, MAX_CHARS).normalize("NFC")];
  const toks: Tok[] = [], s = src.join("");
  const idx = new Int32Array(s.length + 1); let u = 0, n = 0;
  for (const ch of src) { idx[u] = n; if (ch.length === 2) idx[u + 1] = n; u += ch.length; n++; } idx[u] = n;
  const D = "[0-9\u0966-\u096F\u09E6-\u09EF]", re = new RegExp(`${D}+(?:[.,]${D}+)*|[\\p{L}\\p{M}]+|[₹½¼¾⅓⅔⅛\\/\\-+]`, "gu"); let m: RegExpExecArray | null;
  while ((m = re.exec(s))) toks.push({ t: asciiDigits(m[0]).toLowerCase(), s: idx[m.index], e: idx[m.index + m[0].length] });
  return { toks, src };
}
const span = (src: string[], a: number, b: number): Span => ({ start: a, end: b, text: src.slice(a, b).join("") });

// ------------------------------------------------------------------ number words
const HI_DEV = ("एक|दो|तीन|चार|पाँच/पांच|छह/छः/छे|सात|आठ|नौ|दस|ग्यारह|बारह|तेरह|चौदह|पंद्रह/पन्द्रह|सोलह|सत्रह|अठारह|उन्नीस|बीस|इक्कीस|बाईस|तेईस|चौबीस|पच्चीस|छब्बीस|सत्ताईस|अट्ठाईस/अठाईस|उनतीस|तीस|" +
  "इकतीस|बत्तीस|तैंतीस|चौंतीस|पैंतीस|छत्तीस|सैंतीस|अड़तीस|उनतालीस|चालीस|इकतालीस|बयालीस|तैंतालीस|चौवालीस|पैंतालीस|छियालीस|सैंतालीस|अड़तालीस|उनचास|पचास|इक्यावन|बावन|तिरपन|चौवन|पचपन|छप्पन|सत्तावन|अट्ठावन|उनसठ|साठ|" +
  "इकसठ|बासठ|तिरसठ|चौंसठ|पैंसठ|छियासठ|सड़सठ|अड़सठ|उनहत्तर|सत्तर|इकहत्तर|बहत्तर|तिहत्तर|चौहत्तर|पचहत्तर|छिहत्तर|सतहत्तर|अठहत्तर|उन्यासी|अस्सी|इक्यासी|बयासी|तिरासी|चौरासी|पचासी|छियासी|सत्तासी|अट्ठासी|नवासी|नब्बे|" +
  "इक्यानवे|बानवे|तिरानवे|चौरानवे|पंचानवे|छियानवे|सत्तानवे|अट्ठानवे|निन्यानवे|सौ").split("|");
const HI_ROM = ("ek|do|teen/tin|char/chaar|paanch/panch/paach|chhe/chhah/chheh/che/chhai|saat/sat|aath/ath|nau|das/dus|gyarah/gyaarah/giyarah/igarah|barah/baarah|terah/tehrah|chaudah|pandrah|solah|satrah|atharah/athaarah|unnis/unnees/unis|bees/bis|" +
  "ikkis/ikkees/ikis|baais/baees/bais|teis/tayis/taeis|chaubis/chaubees|pachchis/pachis/pachees/pacchis|chhabbis/chhabis/chhabbees|sattais/satais|atthais/athais|unatis/untis|tees|" +
  "ikattis/ikatis|battis|taintis/tentis|chauntis|paintis|chhattis/chhatis|saintis|adtis/artis|untalis|chalis/chaalis/chalees|iktalis|bayalis|taintalis/tentalis|chawalis/chauvalis|paintalis|chhiyalis|saintalis|adtalis/artalis|unchas|pachas/pachaas|" +
  "ikyavan|bavan/baavan|tirpan|chauvan/chauwan|pachpan|chhappan/chhapan|sattavan/satavan|atthavan/athavan|unsath|saath|iksath|basath|tirsath|chausath|painsath|chhiyasath|sarsath|arsath|unhattar|sattar|ikhattar|bahattar|tihattar|chauhattar|pachhattar|chhihattar|satahattar|athhattar|unyasi|assi|" +
  "ikyasi|bayasi|tirasi|chaurasi|pachasi|chhiyasi|sattasi|atthasi|navasi|nabbe|ikyanave|banave/baanave|tiranave|chauranave|panchanave|chhiyanave|sattanave|atthanave|ninyanave|sau").split("|");
const EN: Record<string, number> = { zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const SMALL = new Map<string, number>(); // word -> 0..99
HI_DEV.forEach((w, i) => { if (i < 99) for (const v of w.split("/")) SMALL.set(v.normalize("NFC"), i + 1); });
HI_ROM.forEach((w, i) => { if (i < 99) for (const v of w.split("/")) SMALL.set(v, i + 1); });
for (const [k, v] of Object.entries(EN)) SMALL.set(k, v);
// B1.3 Bengali: 0-20, the tens and multipliers. Other Bengali number words (21-99 are irregular: একুশ, বাইশ ...) are NOT supported: write digits (Bengali digits are converted).
for (const [w, v] of [["শূন্য", 0], ["এক", 1], ["একটা", 1], ["একটি", 1], ["দুই", 2], ["দুটো", 2], ["দুটি", 2], ["তিন", 3], ["তিনটে", 3], ["তিনটি", 3], ["চার", 4], ["চারটে", 4], ["পাঁচ", 5], ["পাঁচটা", 5], ["ছয়", 6], ["ছয়", 6], ["সাত", 7], ["আট", 8], ["দশ", 10], ["এগারো", 11], ["বারো", 12], ["তেরো", 13], ["চৌদ্দ", 14], ["পনেরো", 15], ["পনের", 15], ["ষোলো", 16], ["ষোল", 16], ["সতেরো", 17], ["আঠারো", 18], ["উনিশ", 19], ["বিশ", 20], ["কুড়ি", 20], ["ত্রিশ", 30], ["তিরিশ", 30], ["চল্লিশ", 40], ["পঞ্চাশ", 50], ["ষাট", 60], ["সত্তর", 70], ["আশি", 80], ["নব্বই", 90]] as [string, number][]) SMALL.set(w.normalize("NFC"), v);
SMALL.set("shunya", 0); SMALL.set("zero", 0); SMALL.set("शून्य", 0);
const MULT = new Map<string, number>([["শো", 100], ["শ", 100], ["একশো", 100], ["একশ", 100], ["হাজার", 1000], ["লাখ", 100000], ["কোটি", 10000000], ["sau", 100], ["सौ", 100], ["hundred", 100], ["hazaar", 1000], ["hazar", 1000], ["hajar", 1000], ["हज़ार", 1000], ["हजार", 1000], ["thousand", 1000], ["lakh", 100000], ["lakhs", 100000], ["lac", 100000], ["lacs", 100000], ["लाख", 100000], ["crore", 10000000], ["crores", 10000000], ["karod", 10000000], ["करोड़", 10000000], ["करोड", 10000000]]);
for (const k of [...MULT.keys()]) MULT.set(k.normalize("NFC"), MULT.get(k)!);
/** words that are also ordinary words ("do" = give, "saath" = with). They are numbers only when a unit, a currency or a multiplier follows directly. */
const AMBIG = new Set(["do", "दो", "saath", "साठ", "নয়", "নয়"]); // Bengali "নয়" is nine AND "is not"
const VERBS_BEFORE_DO = new Set(["de", "dena", "kar", "karo", "le", "lo", "ke", "dijiye", "दे", "कर", "ले", "लो", "के", "दीजिए", "लिख", "likh", "likho", "dal", "dalo", "daal"]);
// fractional words, in milli
const FRACW = new Map<string, number>([["aadha", 500], ["adha", 500], ["aadhe", 500], ["half", 500], ["आधा", 500], ["आधे", 500], ["pauna", 750], ["paun", 750], ["पौन", 750], ["पौना", 750], ["quarter", 250], ["dedh", 1500], ["डेढ़", 1500], ["dhai", 2500], ["dhaai", 2500], ["adhai", 2500], ["adhaai", 2500], ["ढाई", 2500]]);
const SAWA = new Set(["sawa", "sava", "सवा"]), PAUNE = new Set(["paune", "poune", "पौने"]), SADE = new Set(["sade", "saade", "साढ़े", "साढे"]);
const UNICODE_FRAC: Record<string, [number, number]> = { "½": [1, 2], "¼": [1, 4], "¾": [3, 4], "⅓": [1, 3], "⅔": [2, 3], "⅛": [1, 8] };
const isDigits = (t: string) => /^\d+(?:[.,]\d+)*$/.test(t);
export const isMultWord = (t: string) => MULT.has(t);

/** "1,25,000" / "1,000,000" / "20.50" / "500" -> thousandths, or a problem. A comma that is neither Indian nor Western grouping is refused, never reinterpreted. */
export function parseDigits(t: string): { milli: number } | { problem: NumericProblem } {
  let s = t;
  if (s.includes(",")) {
    const ok = /^\d{1,2}(,\d{2})*,\d{3}(\.\d+)?$/.test(s) || /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s);
    if (!ok) return { problem: "bad_grouping" };
    s = s.replace(/,/g, "");
  }
  const [a, b = ""] = s.split(".");
  if (a.length > 11) return { problem: "too_large" };
  if (b.length > 3) return { problem: "too_precise" };
  return { milli: Number(a) * 1000 + Number((b + "000").slice(0, 3)) };
}

type Raw = { a: number; b: number; milli: number; form: NumberEntity["form"]; problem?: NumericProblem; endsMult?: number };
/** Every number in the sentence, left to right. Pure; no business meaning yet. */
export function scanNumbers(toks: Tok[], src: string[]): NumberEntity[] {
  const out: Raw[] = [];
  const unitNext = (i: number) => i < toks.length && (UNIT_WORDS.has(toks[i].t) || CUR_AFTER.has(toks[i].t) || MULT.has(toks[i].t));
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].t;
    // digits, optionally followed by a unicode fraction (1½) or a slash fraction (1 1/2) or a multiplier word (5 lakh)
    if (isDigits(t)) {
      const d = parseDigits(t); let a = i, b = i, milli = 0, form: NumberEntity["form"] = t.includes(".") ? "decimal" : "digits", problem: NumericProblem | undefined;
      if ("problem" in d) { out.push({ a: i, b: i, milli: 0, form: "digits", problem: d.problem }); continue; }
      milli = d.milli;
      if (toks[i + 1]?.t === "/" && isDigits(toks[i + 2]?.t ?? "") && toks[i].e === toks[i + 1].s && toks[i + 1].e === toks[i + 2].s && !t.includes(".")) { // a/b fraction
        const den = Number(toks[i + 2].t); if (den > 0 && (milli * 1) % den === 0) { milli = milli / den; form = "fraction"; b = i + 2; } else { problem = "inexact_fraction"; b = i + 2; }
      } else if (UNICODE_FRAC[toks[i + 1]?.t] && toks[i].e === toks[i + 1].s) { const [n, dd] = UNICODE_FRAC[toks[i + 1].t]; if ((n * 1000) % dd === 0) { milli += (n * 1000) / dd; form = "mixed"; b = i + 1; } else { problem = "inexact_fraction"; b = i + 1; } }
      else if (isDigits(toks[i + 1]?.t ?? "") && toks[i + 2]?.t === "/" && isDigits(toks[i + 3]?.t ?? "")) { // 1 1/2
        const n = Number(toks[i + 1].t), dd = Number(toks[i + 3].t); if (dd > 0 && (n * 1000) % dd === 0 && n < dd) { milli += (n * 1000) / dd; form = "mixed"; b = i + 3; } else if (dd > 0) { problem = "inexact_fraction"; b = i + 3; }
      }
      let mult = 0;
      if (!problem && MULT.has(toks[b + 1]?.t ?? "")) { mult = MULT.get(toks[b + 1].t)!; milli = milli * mult; b++; form = "mixed"; }
      out.push({ a, b, milli, form, problem, endsMult: mult || undefined }); i = b; continue;
    }
    const f = UNICODE_FRAC[t];
    if (f) { if ((f[0] * 1000) % f[1] === 0) out.push({ a: i, b: i, milli: (f[0] * 1000) / f[1], form: "fraction" }); else out.push({ a: i, b: i, milli: 0, form: "fraction", problem: "inexact_fraction" }); continue; }
    // slash fraction without a whole part is left alone ("1/2" is also a date); only "<digits>/<digits>" followed by a unit is a quantity, handled above via digits
    const w = readWords(toks, i);
    if (w) {
      const first = toks[i].t;
      if (AMBIG.has(first) && w.b === i) { // a lone "do" / "saath"
        const prev = toks[i - 1]?.t ?? "";
        if (!unitNext(i + 1)) continue;
        if (VERBS_BEFORE_DO.has(prev)) { out.push({ a: i, b: i, milli: w.milli, form: "words", problem: "ambiguous_word" }); i = w.b; continue; }
      }
      out.push({ a: i, b: w.b, milli: w.milli, form: "words", problem: w.problem }); i = w.b; continue;
    }
  }
  // "2 hazaar 5 sau" / "2 lakh 50 hazaar": adjacent numbers where the second is smaller than the multiplier the first ended with are one number
  const merged: Raw[] = [];
  for (const r of out) {
    const p = merged[merged.length - 1];
    if (p && p.endsMult && !p.problem && !r.problem && r.a === p.b + 1 && r.milli < p.endsMult * 1000 && (r.endsMult || !unitNext(r.b + 1) || MULT.has(toks[r.b + 1]?.t ?? ""))) { p.milli += r.milli; p.b = r.b; p.endsMult = r.endsMult; p.form = "mixed"; }
    else merged.push({ ...r });
  }
  return merged.map((r) => ({ type: "NUMBER" as const, span: span(src, toks[r.a].s, toks[r.b].e), milli: r.problem ? 0 : r.milli, form: r.form, resolution: r.problem ? "unresolved" as const : "deterministic" as const, ...(r.problem ? { problem: r.problem } : {}) }));
}

/** Reads a run of number words starting at i. Returns null if toks[i] is not a number word. All arithmetic is in milli. */
function readWords(toks: Tok[], i: number): { b: number; milli: number; problem?: NumericProblem } | null {
  let j = i, total = 0, chunk = 0, g = 0, sawAny = false, lastMult = 0;
  const t0 = toks[i].t;
  // fractional openers: dedh/dhai/aadha/pauna ... optionally followed by a multiplier
  if (FRACW.has(t0)) { const v = FRACW.get(t0)!; const m = MULT.get(toks[i + 1]?.t ?? ""); return m ? { b: i + 1, milli: v * m } : { b: i, milli: v }; }
  if (SAWA.has(t0) || PAUNE.has(t0) || SADE.has(t0)) {
    const frac = SAWA.has(t0) ? 250 : SADE.has(t0) ? 500 : -250;
    const n = toks[i + 1] ? SMALL.get(toks[i + 1].t) : undefined, m1 = MULT.get(toks[i + 1]?.t ?? "");
    if (m1) return SAWA.has(t0) ? { b: i + 1, milli: 1250 * m1 } : PAUNE.has(t0) ? { b: i + 1, milli: 750 * m1 } : null;
    if (n !== undefined && n >= 1 && n < 100 && !(toks[i + 1] && AMBIG.has(toks[i + 1].t) && !(MULT.has(toks[i + 2]?.t ?? "") || UNIT_WORDS.has(toks[i + 2]?.t ?? "") || CUR_AFTER.has(toks[i + 2]?.t ?? "")))) { const m2 = MULT.get(toks[i + 2]?.t ?? ""); const base = n * 1000 + frac; return m2 ? { b: i + 2, milli: base * m2 } : { b: i + 1, milli: base }; }
    return SAWA.has(t0) ? { b: i, milli: 1250 } : PAUNE.has(t0) ? { b: i, milli: 750 } : null;
  }
  for (; j < toks.length; j++) {
    const t = toks[j].t, sv = SMALL.get(t), mv = MULT.get(t);
    if (sv !== undefined && !(t === "sau" || t === "सौ") ) {
      if (j > i && sawAny && g > 0 && !(g >= 20 && g % 10 === 0 && sv < 10)) break; // two small groups in a row ("five three") are two numbers
      g += sv; sawAny = true; lastMult = 0; continue;
    }
    if (t === "sau" || t === "सौ" || t === "hundred") { chunk += (g || 1) * 100; g = 0; sawAny = true; lastMult = 100; continue; }
    if (mv !== undefined) { chunk += g; total += (chunk || 1) * mv; chunk = 0; g = 0; sawAny = true; lastMult = mv; continue; }
    if (t === "and" && sawAny && lastMult >= 100 && SMALL.has(toks[j + 1]?.t ?? "")) continue; // "one hundred and fifty"
    break;
  }
  if (!sawAny) return null;
  let end = j - 1; while (end > i && toks[end].t === "and") end--;
  let milli = (total + chunk + g) * 1000;
  // "one and a half"
  if (toks[end + 1]?.t === "and" && ((toks[end + 2]?.t === "a" && toks[end + 3]?.t === "half") || toks[end + 2]?.t === "half")) { milli += 500; end += toks[end + 2].t === "a" ? 3 : 2; }
  if (total + chunk + g > 99_999_999_999) return { b: end, milli: 0, problem: "too_large" };
  return { b: end, milli };
}

// ------------------------------------------------------------------ units
type UnitDef = { canon: UnitCanon; dim: Dimension; /** in base units per 1 of this unit (g, ml) or in count of the label */ mult: number };
const UNIT_TABLE: [string, UnitDef][] = [
  ["g gm gms gram grams ग्राम গ্রাম", { canon: "g", dim: "mass", mult: 1 }], ["kg kgs kilo kilos kilogram kilograms किलो केजी kilogm কেজি কিলো", { canon: "kg", dim: "mass", mult: 1000 }], ["quintal क्विंटल", { canon: "quintal", dim: "mass", mult: 100000 }],
  ["ml millilitre milliliter मिली", { canon: "ml", dim: "volume", mult: 1 }], ["l ltr litre liter litres liters लीटर लिटर লিটার", { canon: "l", dim: "volume", mult: 1000 }],
  ["piece pieces pc pcs nag नग पीस পিস টা", { canon: "piece", dim: "count", mult: 1 }], ["packet packets pkt pkts pack packs पैकेट पैक প্যাকেট", { canon: "packet", dim: "count", mult: 1 }], ["box boxes dabba dabbe carton cartons डिब्बा डिब्बे कार्टन", { canon: "box", dim: "count", mult: 1 }],
  ["dozen dzn darjan darzan दर्जन", { canon: "dozen", dim: "count", mult: 12 }], ["bottle bottles botal बोतल", { canon: "bottle", dim: "count", mult: 1 }], ["bag bags bori बोरी बैग sack", { canon: "bag", dim: "count", mult: 1 }],
  ["sachet sachets", { canon: "sachet", dim: "count", mult: 1 }], ["can cans", { canon: "can", dim: "count", mult: 1 }], ["jar jars", { canon: "jar", dim: "count", mult: 1 }], ["strip strips", { canon: "strip", dim: "count", mult: 1 }],
];
const UNITS = new Map<string, UnitDef>(); for (const [ws, d] of UNIT_TABLE) for (const w of ws.split(" ")) UNITS.set(w.normalize("NFC"), d);
const UNIT_WORDS = new Set(UNITS.keys());
export const unitOf = (word: string): UnitDef | undefined => UNITS.get(word.normalize("NFC").toLowerCase());
/** how a product's own label ("packet", "pkt", "piece") maps to a canonical count unit */
export const canonLabel = (label: string): UnitCanon | null => { const d = UNITS.get(label.normalize("NFC").toLowerCase().trim()); return d && d.dim === "count" && d.canon !== "dozen" ? d.canon : null; };

const CUR_BEFORE = new Set(["টাকা", "₹", "rs", "inr", "रु", "रू", "rupees", "rupee", "rupaye", "rupaya", "rupiya", "रुपये", "रुपए", "रुपया"]);
const CUR_AFTER = new Set(["টাকা", "টাকার", "টাকায়", "rs", "inr", "rupees", "rupee", "rupaye", "rupaya", "rupiya", "rupaiye", "रुपये", "रुपए", "रुपया", "रुपयों", "रु", "रू"]);
const PAISE = new Set(["পয়সা", "paise", "paisa", "पैसे", "पैसा", "paisay"]);

// ------------------------------------------------------------------ roles
const CUES: [AmountRole, string[]][] = [
  ["unit_price", ["hisaab", "hisab", "हिसाब", "a piece", "apiece", "per", "each", "prati", "प्रति", "har", "हर", "bhav", "भाव", "rate", "रेट", "दर", "dar", "ka ek", "ek ka"]],
  ["total", ["total", "kul", "कुल", "टोटल", "poora", "पूरा", "altogether", "sabka", "सबका", "bill", "बिल"]],
  ["received", ["payment", "received", "paid", "pay", "gave", "bheje", "bheja", "bheji", "भेजे", "भेजा", "given", "collected", "mile", "mila", "mili", "diye", "diya", "दिए", "दिया", "मिले", "मिला", "जमा", "jama", "chukaye", "चुकाए"]],
  ["outstanding", ["baaki", "baki", "bakaya", "due", "owe", "owes", "owed", "pending", "outstanding", "बाकी", "बकाया"]],
  ["refund", ["refund", "wapas", "वापस", "lauta", "लौटा"]],
  ["discount", ["discount", "chhoot", "chhut", "छूट", "डिस्काउंट", "off"]],
];
const FOR_WORDS = new Set(["টাকায়", "দামে", "mein", "me", "में", "for", "at", "ka", "ke", "ki", "का", "के", "की", "mai"]);
function roleOf(toks: Tok[], a: number, b: number): { role: AmountRole; cue?: number } {
  const lo = Math.max(0, a - 4), hi = Math.min(toks.length - 1, b + 4), hit = new Map<AmountRole, number>();
  for (let k = lo; k <= hi; k++) { if (k >= a && k <= b) continue; for (const [r, ws] of CUES) if (ws.includes(toks[k].t) && !hit.has(r)) hit.set(r, k); }
  if (hit.size > 1) {
    // "5 packet ₹100 total": the nearest cue wins only if the others are not close to this amount
    const near = [...hit].filter(([, k]) => Math.min(Math.abs(k - a), Math.abs(k - b)) <= 2);
    if (near.length === 1) return { role: near[0][0], cue: near[0][1] };
    return { role: "conflicting" };
  }
  if (hit.size === 1) { const [r, k] = [...hit][0]; return { role: r, cue: k }; }
  const after = toks[b + 1]?.t, before = toks[a - 1]?.t;
  if ((after && FOR_WORDS.has(after)) || (before && FOR_WORDS.has(before))) return { role: "price_or_total" };
  return { role: "unspecified" };
}

export type Numeric = { numbers: NumberEntity[]; amounts: MoneyEntity[]; quantities: QuantityEntity[]; bare: NumberEntity[]; toks: Tok[]; src: string[] };
/** The whole numeric reading of a sentence: money (paise), quantities (milli + unit), and numbers left over. */
export function analyseNumeric(text: string): Numeric {
  const { toks, src } = lex(text), nums = scanNumbers(toks, src);
  const byStart = new Map<number, number>(); // token index -> number index
  const tokIdx = (cp: number, end: boolean) => toks.findIndex((t) => (end ? t.e : t.s) === cp);
  const amounts: MoneyEntity[] = [], quantities: QuantityEntity[] = [], used = new Set<number>(), neg = (a: number) => ["-", "minus", "negative", "ऋण"].includes(toks[a - 1]?.t ?? "") && toks[a - 1].e === toks[a].s || ["minus", "negative"].includes(toks[a - 1]?.t ?? "");
  void byStart;
  nums.forEach((n, ni) => {
    if (used.has(ni)) return;
    const a = tokIdx(n.span.start, false), b = tokIdx(n.span.end, true);
    if (a < 0 || b < 0) return;
    const prev = toks[a - 1]?.t, next = toks[b + 1]?.t;
    const curBefore = prev !== undefined && CUR_BEFORE.has(prev) && !(prev === "rs" && false), curAfter = next !== undefined && CUR_AFTER.has(next), pAfter = next !== undefined && PAISE.has(next);
    // money: a currency marker on either side
    if (curBefore || curAfter || pAfter) {
      const sp = span(src, toks[curBefore ? a - 1 : a].s, toks[curAfter || pAfter ? b + 1 : b].e);
      const me: MoneyEntity = { type: "MONEY", span: sp, paise: 0, role: "unspecified", resolution: "deterministic" };
      if (n.problem) { me.problem = n.problem; me.resolution = "unresolved"; }
      else if (neg(a)) { me.problem = "negative_not_allowed"; me.resolution = "unresolved"; }
      else {
        let paise: number | null = null;
        if (pAfter && !curBefore) paise = n.milli % 1000 === 0 ? n.milli / 1000 : null; else paise = n.milli % 10 === 0 ? n.milli / 10 : null;
        let endTok = pAfter || curAfter ? b + 1 : b;
        // "20 rupaye 50 paise"
        if (paise !== null && (curAfter || curBefore) && !pAfter) { const n2 = nums.find((x) => tokIdx(x.span.start, false) === endTok + 1); const t2 = n2 ? toks[tokIdx(n2.span.end, true) + 1]?.t : undefined; if (n2 && t2 && PAISE.has(t2) && !n2.problem && n2.milli % 1000 === 0 && n2.milli < 100000) { paise += n2.milli / 1000; endTok = tokIdx(n2.span.end, true) + 1; me.span = span(src, sp.start === toks[a].s ? toks[a].s : sp.start, toks[endTok].e); used.add(nums.indexOf(n2)); } }
        if (paise === null) { me.problem = "too_precise"; me.resolution = "unresolved"; }
        else if (paise < 1 || paise > 10_000_000_000) { me.problem = "amount_out_of_range"; me.resolution = "unresolved"; }
        else me.paise = paise;
      }
      const r = roleOf(toks, a, tokIdx(me.span.end, true)); me.role = r.role; if (r.cue !== undefined) me.cue = span(src, toks[r.cue].s, toks[r.cue].e);
      if (me.role === "conflicting" || me.role === "price_or_total") me.resolution = me.problem ? "unresolved" : "ambiguous";
      amounts.push(me); used.add(ni); return;
    }
    // quantity: a unit word right after
    const u = next !== undefined ? UNITS.get(next) : undefined;
    if (u) {
      const q: QuantityEntity = { type: "QUANTITY", span: span(src, toks[a].s, toks[b + 1].e), milli: n.milli, unit: u.canon, unitRaw: toks[b + 1].t, dimension: u.dim, resolution: "deterministic" };
      if (n.problem) { q.problem = n.problem; q.resolution = "unresolved"; q.milli = 0; } else if (neg(a)) { q.problem = "negative_not_allowed"; q.resolution = "unresolved"; q.milli = 0; }
      quantities.push(q); used.add(ni);
    }
  });
  // "aadha kilo": the fraction word carries its own unit
  const bare = nums.filter((_, i) => !used.has(i) && !quantities.some((q) => q.span.start <= nums[i].span.start && q.span.end >= nums[i].span.end) && !amounts.some((m) => m.span.start <= nums[i].span.start && m.span.end >= nums[i].span.end));
  return { numbers: nums, amounts, quantities, bare, toks, src };
}

// ------------------------------------------------------------------ product-specific quantity
export type ProductUnits = { baseUnit: "pc" | "g" | "ml"; unitLabel: string };
/** a conversion a shop has VERIFIED, e.g. 1 box of this product = 24 packets. None exist in the ledger today; callers may pass them. */
export type VerifiedPack = { unit: UnitCanon; baseUnitsPer: number };
export type BaseQty = { ok: true; baseQty: number; display: string } | { ok: false; problem: NumericProblem; detail?: string };
/** Quantity -> the product's base units (g, ml or pieces), or a reason it cannot be. Only dimension-compatible units convert; packets never become kilograms. */
export function toBaseQty(q: Pick<QuantityEntity, "milli" | "unit" | "dimension" | "problem">, p: ProductUnits, packs: VerifiedPack[] = []): BaseQty {
  if (q.problem) return { ok: false, problem: q.problem };
  if (!q.unit || !q.dimension) return { ok: false, problem: "unit_missing" };
  const d = [...UNITS.values()].find((x) => x.canon === q.unit)!; let num = q.milli * d.mult, den = 1000, labelOk = true;
  if (q.dimension === "mass" && p.baseUnit !== "g") return { ok: false, problem: "dimension_mismatch", detail: `${q.unit} is a weight; this item is counted in ${p.baseUnit === "ml" ? "ml" : p.unitLabel}` };
  if (q.dimension === "volume" && p.baseUnit !== "ml") return { ok: false, problem: "dimension_mismatch", detail: `${q.unit} is a volume; this item is counted in ${p.baseUnit === "g" ? "grams" : p.unitLabel}` };
  if (q.dimension === "count") {
    if (p.baseUnit !== "pc") return { ok: false, problem: "dimension_mismatch", detail: `${q.unit} is a count; this item is sold by ${p.baseUnit === "g" ? "weight" : "volume"}` };
    const label = canonLabel(p.unitLabel);
    if (q.unit === "dozen") { /* 12 of the product's own unit, whatever it is called */ }
    else if (label !== q.unit) {
      const v = packs.find((x) => x.unit === q.unit);
      if (!v) return { ok: false, problem: label ? "unit_label_mismatch" : "unverified_pack_conversion", detail: `this item is sold by ${p.unitLabel}, not ${q.unit}` };
      num = q.milli * v.baseUnitsPer; labelOk = true;
    }
    void labelOk;
  }
  if (num % den !== 0) return { ok: false, problem: "fraction_not_allowed", detail: p.baseUnit === "pc" ? `a ${p.unitLabel} cannot be split` : "less than one gram/ml" };
  const base = num / den;
  if (base < 1 || base > 1_000_000_000) return { ok: false, problem: "quantity_out_of_range" };
  return { ok: true, baseQty: base, display: `${q.milli / 1000} ${q.unit}` };
}
