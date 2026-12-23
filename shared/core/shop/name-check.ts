// Does the shop's name for an item look like the public list's name for the same barcode? Used only to ASK the person, never to change anything.
import type { ProductData } from "../ledger/types";
import type { PublicProduct } from "./catalogue";

const COMMON = new Set("the and with for new pack packet pouch bottle box piece pcs flavour flavor masala classic original gm gms gram grams kg ml ltr litre rs mrp food foods india limited ltd".split(" "));
/** spelling as it sounds: "Tede Mede" and "Tedhe Medhe" come out the same */
const sound = (w: string) => w.replace(/ph/g, "f").replace(/h/g, "").replace(/ee|ea/g, "i").replace(/oo/g, "u").replace(/w/g, "v").replace(/z/g, "s").replace(/ck/g, "k").replace(/(.)\1+/g, "$1");
const words = (s: string) => s.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]+/g, " ").split(" ").filter((w) => w.length >= 3 && !/\d/.test(w) && !COMMON.has(w)).map(sound);
function near(a: string, b: string): boolean {
  if (a === b || (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a)))) return true;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > 1) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length] <= 1;
}
/** "unknown" when the two cannot be compared (a name only in Hindi or Bengali letters, or only common words). */
export function namesAgree(p: Pick<ProductData, "name" | "nameHi" | "aliases">, pub: Pick<PublicProduct, "name" | "brand">): "yes" | "no" | "unknown" {
  const mine = [p.name, p.nameHi ?? "", ...p.aliases].flatMap(words), theirs = words(`${pub.brand} ${pub.name}`);
  if (!mine.length || !theirs.length) return "unknown";
  return mine.some((a) => theirs.some((b) => near(a, b))) || theirs.join("").includes(mine.join("")) || mine.join("").includes(theirs.join("")) ? "yes" : "no";
}
