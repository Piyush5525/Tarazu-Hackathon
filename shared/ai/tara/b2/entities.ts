// B2.3: offline product and customer resolution against the shop's own book.
// Product priority: 1 local id, 2 barcode, 3 shop alias, 4 exact local name (+variant), 5 public catalogue SUGGESTION, 6 fuzzy candidates.
// Only tiers 1-4 can ever be "exact", and only when they point at ONE product. A suggestion or a fuzzy hit is a candidate for a person to pick, never a choice.
// Customers: exact full name or explicit id only. A first name, a prefix ("Ram" for Rama), a transliteration or two people with one name always ask.
import type { Projection } from "@/core/ledger/project";
import type { CatalogueStore, PublicProduct } from "@/core/shop/catalogue";
import { barcodeIndex } from "@/core/shop/batches";
import { normaliseGtin } from "@/core/shop/gtin";
import { skeleton } from "../normalize";
import type { BarcodeEntity, CustomerCandidate, CustomerMention, ProductCandidate, ProductMention } from "./contract";
import { lex, type Tok } from "./numbers";

/** words that are never names: particles, verbs, payment and unit words in English, Hindi and Hinglish */
export const FUNCTION_WORDS = new Set(("bheje bheja bheji gaye gaya gayi aa ko ne se ka ki ke mein me mai par pe aur hai hain ho hu tha thi the kar karo karna kiya diya diye de do dena dijiye lo lena le liye likh likho dal dalo daal add jod jodo becho beche bech bechna sell sold bill banao bana aaya aaye aayi udhaar udhar udhari cash nakad nagad upi paid pay paise paisa rupaye rupees rupee rs inr mila mile mili baaki baki abhi kal aaj tara please pls ji bhai sir yes no haan nahi nahin mat na kabhi total kul sab sabka har each per for to of the a an and with on in at is are was it this that these those from by my me i you we they he she him her them his their us our kitna kitne kya kaun kis kab batao bata dikhao show tell give take get put make need want customer grahak gahak khata khate account credit debit stock maal saman samaan item items product products packet packets piece pieces kilo kg gram gm litre ltr ml dozen box unit units new old only just also then again " +
  "को ने से का की के में मैं पर पे और है हैं था थी थे कर करो करना किया दिया दिए दे दो देना दीजिए लो लेना ले लिए लिख लिखो डाल डालो जोड़ बेचो बेचा बेच बनाओ आया आए उधार उधारी नकद यूपीआई पैसे रुपये मिला मिले बाकी अभी कल आज तारा कृपया जी भाई हाँ नहीं मत कुल सब हर कितना क्या कौन किस बताओ दिखाओ ग्राहक खाता माल सामान किलो ग्राम लीटर पैकेट").split(" "));

const norm = (t: string) => lex(t).toks.map((x) => x.t);
const DEV = /[\u0900-\u097F]/;
const isNum = (t: string) => /^\d/.test(t);
const sk = (t: string) => skeleton(t);
const cpSpan = (src: string[], a: Tok, b: Tok) => ({ start: a.s, end: b.e, text: src.slice(a.s, b.e).join("") });

// ------------------------------------------------------------------ products
export type ProductIndex = {
  /** normalised phrase -> hits, best tier first */
  phrase: Map<string, { id: string; via: "id" | "shop_alias" | "local_name" }[]>;
  tokenToProducts: Map<string, Set<string>>; skToProducts: Map<string, Set<string>>; vocab: Map<string, string[]>; maxLen: number;
  info: Map<string, { name: string; baseUnit: "pc" | "g" | "ml"; unitLabel: string; sku?: string }>;
};
const PCACHE = new WeakMap<object, ProductIndex>(), CCACHE = new WeakMap<object, CustomerIndex>();
const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
const add = (m: Map<string, Set<string>>, k: string, v: string) => { const s = m.get(k); if (s) s.add(v); else m.set(k, new Set([v])); };

type PData = Projection["products"] extends Map<string, infer V> ? V : never;
/** per-product registrations, so one product can be removed again without rebuilding the rest */
type Reg = { phrases: string[]; tokens: string[] };
const sigOf = (p: PData) => [p.productId, p.name, p.nameHi ?? "", p.sku ?? "", p.baseUnit, p.unitLabel, ...p.aliases].join("\u0001");
function addProduct(idx: ProductIndex, regs: Map<string, Reg>, p: PData) {
  idx.info.set(p.productId, { name: p.name, baseUnit: p.baseUnit, unitLabel: p.unitLabel, sku: p.sku });
  const r: Reg = { phrases: [], tokens: [] };
  const reg = (s: string | undefined, via: "id" | "shop_alias" | "local_name") => {
    if (!s) return; const t = norm(s); if (!t.length) return; const k = t.join(" "); idx.maxLen = Math.max(idx.maxLen, t.length);
    const l = idx.phrase.get(k) ?? []; if (!l.some((h) => h.id === p.productId && h.via === via)) { l.push({ id: p.productId, via }); idx.phrase.set(k, l); r.phrases.push(k); }
    if (via !== "id") for (const w of t) if (w.length >= 3 && !isNum(w)) { add(idx.tokenToProducts, w, p.productId); add(idx.skToProducts, sk(w), p.productId); r.tokens.push(w); }
  };
  reg(p.productId, "id"); reg(p.name, "local_name"); reg(p.nameHi, "local_name"); for (const a of p.aliases) reg(a, "shop_alias");
  regs.set(p.productId, r);
}
function removeProduct(idx: ProductIndex, regs: Map<string, Reg>, id: string) {
  const r = regs.get(id); if (!r) return; regs.delete(id); idx.info.delete(id);
  for (const k of r.phrases) { const l = (idx.phrase.get(k) ?? []).filter((h) => h.id !== id); if (l.length) idx.phrase.set(k, l); else idx.phrase.delete(k); }
  for (const w of r.tokens) for (const m of [idx.tokenToProducts, idx.skToProducts]) { const key = m === idx.tokenToProducts ? w : sk(w), st = m.get(key); if (st) { st.delete(id); if (!st.size) m.delete(key); } }
}
const revocab = (idx: ProductIndex) => { idx.vocab = new Map(); for (const w of idx.tokenToProducts.keys()) push(idx.vocab, w[0] + w.length, w); };
/** The index of the last book, kept so a NEW projection of the same shop (after a product edit, a sync or any non-fast event) is brought up to date by a diff instead of a rebuild. */
let LAST: { map: object; idx: ProductIndex; regs: Map<string, Reg>; sigs: Map<string, string> } | null = null;
export const indexStats = { full: 0, incremental: 0 };
/** tests and benchmarks only: forget the remembered index so the next build is a full one */
export const resetProductIndexCache = () => { LAST = null; indexStats.full = 0; indexStats.incremental = 0; };

export function productIndex(book: Projection): ProductIndex {
  const hit = PCACHE.get(book.products); if (hit) return hit;
  // incremental: compare a cheap signature per product with the previous book; apply only the differences when few changed
  if (LAST && LAST.map !== book.products) {
    const sigs = new Map<string, string>(); let changed = 0; const del: string[] = [], put: PData[] = [];
    for (const p of book.products.values()) { const sg = sigOf(p); sigs.set(p.productId, sg); if (LAST.sigs.get(p.productId) !== sg) { changed++; put.push(p); } }
    for (const id of LAST.sigs.keys()) if (!sigs.has(id)) { changed++; del.push(id); }
    if (changed <= Math.max(50, sigs.size / 4)) {
      const { idx, regs } = LAST; PCACHE.delete(LAST.map); // the older projection must not see the newer index
      for (const id of del) removeProduct(idx, regs, id);
      for (const p of put) { removeProduct(idx, regs, p.productId); addProduct(idx, regs, p); }
      if (changed) revocab(idx);
      PCACHE.set(book.products, idx); LAST = { map: book.products, idx, regs, sigs }; indexStats.incremental++; return idx;
    }
  }
  const idx: ProductIndex = { phrase: new Map(), tokenToProducts: new Map(), skToProducts: new Map(), vocab: new Map(), maxLen: 1, info: new Map() }, regs = new Map<string, Reg>(), sigs = new Map<string, string>();
  for (const p of book.products.values()) { addProduct(idx, regs, p); sigs.set(p.productId, sigOf(p)); }
  revocab(idx); PCACHE.set(book.products, idx); LAST = { map: book.products, idx, regs, sigs }; indexStats.full++; return idx;
}

export type CustomerIndex = { aliasKeys: Set<string>; full: Map<string, string[]>; tokenToCustomers: Map<string, Set<string>>; skToCustomers: Map<string, Set<string>>; names: Map<string, string>; vocab: string[] };
export function customerIndex(book: Projection): CustomerIndex {
  const hit = CCACHE.get(book.customers); if (hit) return hit;
  const idx: CustomerIndex = { aliasKeys: new Set(), full: new Map(), tokenToCustomers: new Map(), skToCustomers: new Map(), names: new Map(), vocab: [] };
  for (const c of book.customers.values()) {
    idx.names.set(c.customerId, c.name); const t = norm(c.name); if (t.length) push(idx.full, t.join(" "), c.customerId);
    push(idx.full, norm(c.customerId).join(" "), c.customerId);
    for (const a of c.aliases ?? []) { const k = norm(a).join(" "); if (k && k !== t.join(" ") && !(idx.full.get(k) ?? []).includes(c.customerId)) { push(idx.full, k, c.customerId); idx.aliasKeys.add(k); } } // owner-verified aliases: exact only, never fuzzy
    for (const w of t) { add(idx.tokenToCustomers, w, c.customerId); add(idx.skToCustomers, sk(w), c.customerId); }
  }
  idx.vocab = [...idx.tokenToCustomers.keys()];
  CCACHE.set(book.customers, idx); return idx;
}
export const authorizedCustomer = (book: Projection, id: string) => book.customers.has(id);

export type PublicSuggester = Pick<CatalogueStore, "suggest">;
const lev1 = (a: string, b: string) => { // true if edit distance <= 1
  if (a === b) return true; if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, d = 0; while (i < a.length && j < b.length) { if (a[i] === b[j]) { i++; j++; continue; } if (++d > 1) return false; if (a.length > b.length) i++; else if (a.length < b.length) j++; else { i++; j++; } }
  return d + (a.length - i) + (b.length - j) <= 1;
};
const FUZZ_LIMIT = 8;
const cand = (idx: ProductIndex, id: string, via: ProductCandidate["via"]): ProductCandidate => ({ productId: id, name: idx.info.get(id)!.name, via, local: true });

export type Found = { products: ProductMention[]; customers: CustomerMention[]; barcodes: BarcodeEntity[]; /** token index ranges [a,b] already used by a name, so numbers/units inside them are not read as quantities */ claimed: [number, number][] };
/** B3.4.4: two words of ONE product name ("Lux saabun", "Aashirvaad Atta") are found as two mentions. Neighbouring product mentions (only blanks between) are merged when they can refer to a common product:
 *  the merged mention keeps only the products both name. It is "exact" only if both were exact and one product remains; a fuzzy or ambiguous result stays a list for the person to pick from, never a choice.
 *  Mentions with nothing in common stay separate, so two different items ("rice sugar") are never fused. */
export function mergeAdjacentProducts(ms: ProductMention[], src: string[]): ProductMention[] {
  const out: ProductMention[] = [];
  for (const m of ms) {
    const prev = out[out.length - 1];
    if (prev && !prev.needsLocalProduct && !m.needsLocalProduct && prev.candidates.length && m.candidates.length && prev.candidates.every((c) => c.local) && m.candidates.every((c) => c.local) && /^[\s\-]*$/.test(src.slice(prev.span.end, m.span.start).join(""))) {
      const ids = new Set(m.candidates.map((c) => c.productId)), common = prev.candidates.filter((c) => ids.has(c.productId));
      if (common.length) {
        const exact = prev.resolution === "exact" && m.resolution === "exact" && common.length === 1;
        const merged: ProductMention = { type: "PRODUCT", span: { start: prev.span.start, end: m.span.end, text: src.slice(prev.span.start, m.span.end).join("") }, candidates: common, resolution: exact ? "exact" : "ambiguous", ...(exact ? { chosen: common[0] } : {}) };
        out[out.length - 1] = merged; continue;
      }
    }
    out.push(m);
  }
  return out;
}

/** Finds every product, customer and barcode mention in the sentence. Longest exact phrase first; nothing is guessed. */
export function findEntities(text: string, book: Projection, opts: { catalogue?: PublicSuggester; maxCustomerMentions?: number } = {}): Found {
  const { toks, src } = lex(text), pi = productIndex(book), ci = customerIndex(book), claimed: [number, number][] = [], isClaimed = (i: number) => claimed.some(([a, b]) => i >= a && i <= b);
  const out: Found = { products: [], customers: [], barcodes: [], claimed };
  // 2: barcodes (a run of 8, 12, 13 or 14 digits, nothing else)
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].t; if (!/^\d{8,14}$/.test(t)) continue;
    const g = normaliseGtin(t); const span = cpSpan(src, toks[i], toks[i]);
    if (!g.ok) { out.barcodes.push({ type: "BARCODE", span, digits: t, valid: false, problem: g.problem, resolution: "unresolved" }); claimed.push([i, i]); continue; }
    out.barcodes.push({ type: "BARCODE", span, digits: t, valid: true, gtin14: g.gtin14, resolution: "deterministic" }); claimed.push([i, i]);
    const bi = barcodeIndex(book).byGtin.get(g.gtin14);
    const sku = [...pi.info].filter(([, v]) => v.sku === t).map(([id]) => id);
    const ids = bi && !bi.conflict ? [bi.productId] : bi?.conflict ?? sku;
    if (ids.length === 1) out.products.push({ type: "PRODUCT", span, candidates: [{ ...cand(pi, ids[0], "barcode"), gtin14: g.gtin14 }], chosen: { ...cand(pi, ids[0], "barcode"), gtin14: g.gtin14 }, resolution: "exact" });
    else if (ids.length > 1) out.products.push({ type: "PRODUCT", span, candidates: ids.map((id) => ({ ...cand(pi, id, "barcode"), gtin14: g.gtin14 })), resolution: "ambiguous" });
    else { // not in this shop: the public snapshot may know the code; that is a suggestion for creating a product, never a sale line
      out.products.push({ type: "PRODUCT", span, candidates: [], resolution: "unresolved", needsLocalProduct: true });
    }
  }
  // 1, 3, 4: exact phrases, longest first
  for (let i = 0; i < toks.length; i++) {
    if (isClaimed(i)) continue;
    for (let n = Math.min(pi.maxLen, toks.length - i, 8); n >= 1; n--) {
      if (isClaimed(i + n - 1)) continue;
      const key = toks.slice(i, i + n).map((x) => x.t).join(" "), hits = pi.phrase.get(key);
      if (!hits) continue;
      if (n === 1 && (FUNCTION_WORDS.has(key) || isNum(key)) && !hits.some((h) => h.via === "id")) continue;
      const tier = (["id", "shop_alias", "local_name"] as const).find((v) => hits.some((h) => h.via === v))!, ids = [...new Set(hits.filter((h) => h.via === tier).map((h) => h.id))];
      const m: ProductMention = { type: "PRODUCT", span: cpSpan(src, toks[i], toks[i + n - 1]), candidates: ids.map((id) => cand(pi, id, tier)), resolution: ids.length === 1 ? "exact" : "ambiguous" };
      if (ids.length === 1) m.chosen = m.candidates[0];
      out.products.push(m); claimed.push([i, i + n - 1]); i += n - 1; break;
    }
  }
  // customers: exact full name (any length), longest first
  for (let i = 0; i < toks.length; i++) {
    if (isClaimed(i)) continue;
    for (let n = Math.min(4, toks.length - i); n >= 1; n--) {
      if (isClaimed(i + n - 1)) continue;
      const key = toks.slice(i, i + n).map((x) => x.t).join(" "), ids = ci.full.get(key);
      if (!ids) continue; if (n === 1 && FUNCTION_WORDS.has(key)) continue;
      const cands: CustomerCandidate[] = ids.map((id) => ({ customerId: id, name: ci.names.get(id)!, via: norm(id).join(" ") === key ? "id" : norm(ci.names.get(id)!).join(" ") === key ? "full_name" : "alias" }));
      out.customers.push({ type: "CUSTOMER", span: cpSpan(src, toks[i], toks[i + n - 1]), candidates: cands, resolution: cands.length === 1 ? "exact" : "ambiguous", ...(cands.length === 1 ? { chosen: cands[0] } : {}) });
      claimed.push([i, i + n - 1]); i += n - 1; break;
    }
  }
  // 6: whatever is left over. Partial names, prefixes, transliterations and typos are CANDIDATES, never choices.
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].t; if (isClaimed(i) || t.length < 2 || isNum(t) || FUNCTION_WORDS.has(t) || !/[\p{L}]/u.test(t)) continue;
    const cc = new Map<string, CustomerCandidate>();
    for (const id of ci.tokenToCustomers.get(t) ?? []) cc.set(id, { customerId: id, name: ci.names.get(id)!, via: "fuzzy" }); // first name of "Rahul Sharma"
    if (!cc.size && t.length >= 2) { // prefix ("Ram" -> Rama, Ramesh) and cross-script transliteration
      for (const w of ci.vocab) if (w.length > t.length && w.startsWith(t) && !DEV.test(t) && !DEV.test(w)) for (const id of ci.tokenToCustomers.get(w)!) cc.set(id, { customerId: id, name: ci.names.get(id)!, via: "fuzzy" });
      if (DEV.test(t) !== false || [...ci.vocab].some((w) => DEV.test(w))) for (const id of ci.skToCustomers.get(sk(t)) ?? []) if (DEV.test(t) !== DEV.test(ci.names.get(id)!.split(" ")[0] ?? "")) cc.set(id, { customerId: id, name: ci.names.get(id)!, via: "fuzzy" });
    }
    const pc = new Map<string, ProductCandidate>();
    if (t.length >= 3) {
      for (const id of pi.tokenToProducts.get(t) ?? []) pc.set(id, cand(pi, id, "fuzzy"));
      if (!pc.size) { let seen = 0; for (const w of [...(pi.vocab.get(t[0] + t.length) ?? []), ...(pi.vocab.get(t[0] + (t.length - 1)) ?? []), ...(pi.vocab.get(t[0] + (t.length + 1)) ?? [])]) { if (++seen > 500) break; if (t.length >= 5 && lev1(t, w)) for (const id of pi.tokenToProducts.get(w)!) pc.set(id, cand(pi, id, "fuzzy")); } }
      if (!pc.size) for (const id of pi.skToProducts.get(sk(t)) ?? []) if (sk(t).length >= 3) pc.set(id, cand(pi, id, "fuzzy"));
    }
    if (cc.size) { out.customers.push({ type: "CUSTOMER", span: cpSpan(src, toks[i], toks[i]), candidates: [...cc.values()].slice(0, FUZZ_LIMIT), resolution: "ambiguous" }); claimed.push([i, i]); continue; }
    if (pc.size) { out.products.push({ type: "PRODUCT", span: cpSpan(src, toks[i], toks[i]), candidates: [...pc.values()].slice(0, FUZZ_LIMIT), resolution: pc.size > FUZZ_LIMIT ? "unresolved" : "ambiguous" }); claimed.push([i, i]); continue; }
    // 5: nothing local at all. The public snapshot may suggest a product to ADD; it is never a stock line.
    if (opts.catalogue?.suggest && t.length >= 3) {
      const sug = opts.catalogue.suggest(t, 5); if (sug.length) { out.products.push({ type: "PRODUCT", span: cpSpan(src, toks[i], toks[i]), candidates: sug.map(pubCand), resolution: "unresolved", needsLocalProduct: true }); claimed.push([i, i]); }
    }
  }
  const byPos = (a: { span: { start: number } }, b: { span: { start: number } }) => a.span.start - b.span.start;
  out.products.sort(byPos); out.customers.sort(byPos);
  out.products = mergeAdjacentProducts(out.products, src); return out;
}
const pubCand = (p: PublicProduct): ProductCandidate => ({ productId: "public:" + p.gtin14, name: p.name + (p.brand ? ` (${p.brand})` : ""), via: "public_catalogue", gtin14: p.gtin14, local: false, packHint: [p.packAmountHint, p.packUnitHint].filter(Boolean).join(" ") || undefined });
