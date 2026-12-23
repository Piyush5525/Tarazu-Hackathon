// Barcodes. A code belongs to one item: linking is its own small entry (BARCODE_SET), so two phones working offline can each link
// codes without touching an item's price or name. If both link the same code to different items, the later entry wins on every phone.
import type { Projection } from "./project";
import { barcodeIndex } from "../shop/batches";
import { normaliseGtin } from "../shop/gtin";

/** What may be stored: the digits printed on a packet, or a shop's own letters-and-digits label. */
export const BARCODE_RE = /^[0-9A-Za-z][0-9A-Za-z._/+$%-]{3,47}$/;

/** One spelling for one code: no spaces, and a 12-digit UPC is written as the 13-digit EAN it stands for. null = not a barcode. */
export function cleanBarcode(raw: string): string | null {
  const s = raw.replace(/\s+/g, "").trim();
  const c = /^\d{12}$/.test(s) ? "0" + s : s;
  return BARCODE_RE.test(c) ? c : null;
}

/** The same number as other readers and older entries may have written it: a 14-digit carton form with a leading 0 is the 13-digit code, and so on. */
function sameCode(c: string): string[] {
  const g = normaliseGtin(c); if (!g.ok) return [c];
  const x = g.gtin14, all = [x, x.slice(1), ...(x.startsWith("000000") ? [x.slice(6)] : [])];
  return [c, ...all.filter((y) => y !== c)];
}

/** The item a scanned code stands for. Linked codes come first; then the "Code" of an item that came in from Excel, if only one item has it. */
export function findByBarcode(book: Projection, raw: string): string | undefined {
  const c = cleanBarcode(raw);
  if (!c) return undefined;
  const hit = book.barcodes.get(c);
  if (hit && book.products.has(hit)) return hit;
  if (hit === null) return undefined; // taken off on purpose: do not fall back to the Excel code
  const forms = sameCode(c), other = new Set(forms.slice(1).map((f) => book.barcodes.get(f)).filter((id): id is string => !!id && book.products.has(id)));
  if (other.size) return other.size === 1 ? [...other][0] : undefined; // two spellings on two items: ask, never pick
  // a GS1 link made through System C (BARCODE_LINKED, e.g. from Tara or a catalogue match). Two phones linking one code to different
  // items is an open conflict: nothing is guessed, the owner decides.
  if (book.events.some((e) => e.data.k === "BARCODE_LINKED")) {
    const g = normaliseGtin(c);
    const link = g.ok ? barcodeIndex(book).byGtin.get(g.gtin14) : undefined;
    if (link) return link.conflict || !book.products.has(link.productId) ? undefined : link.productId;
  }
  const same = [...book.products.values()].filter((p) => { const k = p.sku && cleanBarcode(p.sku)?.toLowerCase(); return !!k && forms.some((f) => f.toLowerCase() === k); });
  return same.length === 1 ? same[0].productId : undefined;
}

/** Every code that opens this item. */
export function barcodesOf(book: Projection, productId: string): string[] {
  const out = [...book.barcodes].filter(([, id]) => id === productId).map(([c]) => c);
  const own = book.products.get(productId)?.sku, c = own ? cleanBarcode(own) : null;
  if (c && /^\d{8,14}$/.test(c) && !out.includes(c) && findByBarcode(book, c) === productId) out.push(c);
  return out;
}
