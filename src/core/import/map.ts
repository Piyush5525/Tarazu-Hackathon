// Recognises spreadsheet column headings in English, Hindi, Bengali and Roman Hindi. Pure; the person confirms (or changes) the result.
import { asciiDigits } from "@/core/ledger/money";

export type Field = "name" | "sku" | "qty" | "unit" | "price" | "cost" | "customer" | "due" | "phone" | "date";
export const FIELDS: Field[] = ["name", "sku", "qty", "unit", "price", "cost", "customer", "due", "phone", "date"];

const SYN: Record<Field, string[]> = {
  name: ["name", "item", "items", "product", "products", "item name", "product name", "description", "maal", "samaan", "saman", "सामान", "माल", "आइटम", "प्रोडक्ट", "वस्तु", "জিনিস", "মাল", "পণ্য"],
  sku: ["sku", "code", "item code", "barcode", "कोड", "बारकोड"],
  qty: ["qty", "quantity", "closing stock", "stock", "on hand", "count", "counted", "nag", "nos", "no of pcs", "pieces", "मात्रा", "नग", "स्टॉक", "गिनती", "পরিমাণ", "স্টক"],
  unit: ["unit", "uom", "units", "इकाई", "यूनिट", "ইউনিট"],
  price: ["rate", "price", "mrp", "sale price", "selling price", "sp", "रेट", "भाव", "दाम", "कीमत", "দর", "দাম"],
  cost: ["cost", "cost price", "purchase price", "buy price", "cp", "खरीद", "लागत", "খরচ"],
  customer: ["customer", "customer name", "party", "party name", "naam", "grahak", "ग्राहक", "नाम", "पार्टी", "গ্রাহক", "নাম"],
  due: ["due", "balance", "udhaar", "udhar", "baaki", "baki", "outstanding", "dues", "opening balance", "pending", "amount due", "उधार", "बाकी", "बकाया", "ঊধার", "বাকি", "উধার"],
  phone: ["phone", "mobile", "mobile no", "contact", "फोन", "मोबाइल", "ফোন", "মোবাইল"],
  date: ["date", "tarikh", "दिनांक", "तारीख", "তারিখ"],
};

/** lower-case, no punctuation, single spaces */
export const normHeader = (s: string) => asciiDigits(s).toLowerCase().replace(/[₹().:/\\_\-*]+/g, " ").replace(/\s+/g, " ").trim();

const LOOKUP = new Map<string, Field>();
for (const f of FIELDS) for (const s of SYN[f]) LOOKUP.set(normHeader(s), f);

export function fieldOf(header: string): Field | null {
  const h = normHeader(header);
  if (!h) return null;
  const hit = LOOKUP.get(h);
  if (hit) return hit;
  // "Opening balance (₹)", "Qty in kg": match on a leading known phrase
  for (const [k, f] of LOOKUP) if (k.length >= 3 && (h.startsWith(k + " ") || h.endsWith(" " + k))) return f;
  return null;
}

export type Mapping = { headerRow: number; columns: (Field | null)[]; confident: boolean };

/** Find the heading row among the first 15 rows and map each column. A field is claimed by its first column only. */
export function autoMap(rows: string[][]): Mapping | null {
  let best: Mapping | null = null, bestN = 0;
  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const seen = new Set<Field>();
    const columns = rows[r].map((c) => { const f = fieldOf(c); if (!f || seen.has(f)) return null; seen.add(f); return f; });
    const n = columns.filter(Boolean).length;
    if (n > bestN) { bestN = n; best = { headerRow: r, columns, confident: n >= 2 }; }
  }
  return best;
}
