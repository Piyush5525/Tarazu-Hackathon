"use client";
// The public product list (Open Food Facts via PackSense India, ODbL) on this phone. Fetched from the app's own origin and kept by the
// service worker, so it works offline after the first visit. Read-only reference data: a NAME SUGGESTION for an unknown barcode. It never
// supplies a price, stock or a date, and nothing from it is saved until the person checks it and saves the item themselves.
import { MemoryCatalogue, type PublicProduct } from "@/core/shop/catalogue";
import { normaliseGtin } from "@/core/shop/gtin";
export { namesAgree } from "@/core/shop/name-check";

let cat: Promise<MemoryCatalogue | null> | null = null;
function load(): Promise<MemoryCatalogue | null> {
  return (cat ??= fetch("/data/india_catalogue.json.gz")
    .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
    .then((b) => MemoryCatalogue.from(new Uint8Array(b)))
    .catch(() => { cat = null; return null; })); // not installed or offline before the first visit: no suggestion, never a guess
}

/** The public entry for a scanned code, or null (not a GTIN, not in the list, or the list is not available on this phone). */
export async function publicMatch(code: string): Promise<PublicProduct | null> {
  const g = normaliseGtin(code);
  if (!g.ok || g.restricted || /^000000[02]/.test(g.gtin14)) return null; // in-store numbers mean something else in every shop, so the list may not name them
  const c = await load();
  return c ? c.get(g.gtin14) : null;
}
