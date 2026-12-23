// What the public list may fill in for a barcode this shop has never seen. Only words printed on the packet: name, brand, pack size and a
// kind-of-goods hint. NEVER a price, MRP, buying cost, stock or date: the list does not hold them and none may be guessed from it.
import type { ProductData } from "../ledger/types";
import type { PublicProduct } from "./catalogue";
import { namesAgree } from "./name-check";

export type ListedDraft = { name: string; brand?: string; pack?: string; categoryHint?: string; /** printed facts the list did not have: the person reads them off the packet */ missing: ("brand" | "pack")[]; source: "public_list" };
const UNIT: Record<string, string> = { g: "g", kg: "kg", ml: "ml", l: "L", cl: "cl" }; // other units in the list are not used on Indian packets: left out, not converted
const tidy = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

export function draftFromList(p: PublicProduct): ListedDraft {
  const brand = tidy(p.brand.split(",")[0] ?? "") || undefined, base = tidy(p.name), amount = Number(p.packAmountHint), unit = UNIT[p.packUnitHint];
  const pack = unit && Number.isFinite(amount) && amount > 0 && amount < 100_000 ? `${amount} ${unit}` : undefined;
  let name = brand && !base.toLowerCase().includes(brand.toLowerCase()) ? `${brand} ${base}` : base;
  if (pack && !/\d\s*(g|gm|gms|gram|grams|kg|ml|l|ltr|litre|cl)\b/i.test(name)) name += ` ${pack}`; // 40 g and 90 g are different items: the size belongs in the name
  const categoryHint = p.categoryHint && p.categoryHint !== "unknown" ? p.categoryHint : undefined;
  return { name: name.slice(0, 80).trim(), brand, pack, categoryHint, missing: [...(brand ? [] : ["brand" as const]), ...(pack ? [] : ["pack" as const])], source: "public_list" };
}

/** Items the shop already has that this packet may be, so a scan does not make the same item twice. The person still chooses and confirms. */
export function alreadyHere(p: PublicProduct, mine: Iterable<ProductData>, max = 3): ProductData[] {
  const own = { ...p, brand: "" }; // the brand alone is not enough: "Bingo Mad Angles" is not "Bingo Tedhe Medhe"
  return [...mine].filter((x) => namesAgree(x, own) === "yes").slice(0, max);
}
