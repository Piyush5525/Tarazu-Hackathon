// Turns mapped spreadsheet rows into STAGED rows outside the ledger, then into ledger events only for rows the person confirmed.
// Pure: no I/O. The caller commits `plan` events through the one `command` path, so nothing here can write by itself.
// Each event gets a deterministic opId (file hash + row number), so retrying or resuming an interrupted import can never double-post.
import { findByBarcode } from "@/core/ledger/barcode";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
import { asciiDigits, parseRupees, toBase } from "@/core/ledger/money";
import type { Projection } from "@/core/ledger/project";
import type { BaseUnit, EventData } from "@/core/ledger/types";
import { skeleton, similar, UNIT_ALIASES } from "@/ai/tara/normalize";
import type { Mapping } from "./map";

/** What the person says these rows ARE. Never guessed: "I counted 25" and "25 arrived" are different entries. */
export type Kind = "stock_opening" | "stock_count" | "stock_incoming" | "dues_opening";
export const STOCK_KINDS: Kind[] = ["stock_opening", "stock_count", "stock_incoming"];

export type Why =
  | "no_name" | "no_qty" | "bad_qty" | "no_unit" | "bad_unit" | "bad_amount" | "no_price" | "negative_due" | "zero_due"
  | "exists_opening" | "exists_customer" | "similar_name" | "dup_in_file" | "same_name_customer";
export type Status = "valid" | "uncertain" | "duplicate" | "rejected";
export type Planned = { opId: string; data: EventData };
export type StagedRow = {
  rowId: string; sheet: string; rowNo: number; cells: string[];
  status: Status; why: Why[];
  /** shown back to the person before confirming */
  label: { name: string; qty?: string; amountPaise?: number; matched?: string };
  plan: Planned[];
};

const h16 = (s: string) => bytesToHex(sha256(utf8ToBytes(s))).slice(0, 16);
export const fileId = (bytes: Uint8Array) => bytesToHex(sha256(bytes)).slice(0, 12);

const unitKey = (u: string): string | null => { const k = UNIT_ALIASES[u.trim().toLowerCase()]; return k ?? null; };
const UNIT_TO_BASE: Record<string, BaseUnit> = { kg: "g", g: "g", l: "ml", ml: "ml", packet: "pc", pc: "pc", dozen: "pc" };

/** "12.5 kg" | "12.5" + unit column | "24 pkt" -> amount text + unit key */
function splitQty(qty: string, unitCell: string): { amount: string; unit: string | null } | "empty" | "bad" {
  const q = asciiDigits(qty).replace(/,/g, ".").trim();
  if (!q) return "empty";
  const m = /^(\d+(?:\.\d+)?)\s*([^\d\s].*)?$/.exec(q);
  if (!m) return "bad";
  const raw = (m[2] ?? unitCell).trim();
  return { amount: m[1], unit: raw ? unitKey(raw) ?? "?" : null };
}

type Ctx = { book: Projection; kind: Kind; batch: string; sheet: string };

function findExistingProduct(book: Projection, name: string, sku: string) {
  const coded = sku ? findByBarcode(book, sku) : undefined; // the sheet's code is a barcode this shop already scans
  if (coded) return { exact: { id: coded, p: book.products.get(coded)! } as const, similar: null };
  const sk = skeleton(name);
  let similarHit: { id: string; name: string } | null = null;
  for (const p of book.products.values()) {
    const names = [p.name, p.nameHi ?? "", ...p.aliases];
    if ((sku && p.sku && p.sku.toLowerCase() === sku.toLowerCase()) || names.some((n) => n && skeleton(n) === sk)) return { exact: { id: p.productId, p } as const, similar: null };
    if (!similarHit && names.some((n) => n && similar(name, n) >= 0.85)) similarHit = { id: p.productId, name: p.name };
  }
  return { exact: null, similar: similarHit };
}

export function stageRows(book: Projection, kind: Kind, grid: { name: string; rows: string[][] }, map: Mapping, batch: string): StagedRow[] {
  const col = (f: string) => map.columns.indexOf(f as never);
  const c = { name: col("name"), sku: col("sku"), qty: col("qty"), unit: col("unit"), price: col("price"), cost: col("cost"), cust: col("customer"), due: col("due"), phone: col("phone") };
  const ctx: Ctx = { book, kind, batch, sheet: grid.name };
  const seen = new Map<string, number>();
  const out: StagedRow[] = [];
  for (let i = map.headerRow + 1; i < grid.rows.length; i++) {
    const cells = grid.rows[i];
    const get = (ix: number) => (ix >= 0 ? (cells[ix] ?? "").trim() : "");
    const rowNo = i + 1;
    const rowId = `${batch}:${grid.name}:${rowNo}`;
    const base = { rowId, sheet: grid.name, rowNo, cells };
    const r = kind === "dues_opening" ? stageDues(ctx, get, c, rowId) : stageStock(ctx, get, c, rowId);
    // duplicates inside the file: same normalised name (stock) or same name+phone (dues)
    const key = kind === "dues_opening" ? `${skeleton(get(c.cust))}|${get(c.phone)}` : skeleton(get(c.name));
    if (key && key !== "|" && r.status !== "rejected") {
      const first = seen.get(key);
      if (first !== undefined) {
        const sameCustomerNoPhone = kind === "dues_opening" && !get(c.phone);
        r.why.push(sameCustomerNoPhone ? "same_name_customer" : "dup_in_file");
        r.status = sameCustomerNoPhone ? "uncertain" : "duplicate";
        if (r.status === "duplicate") r.plan = [];
      } else seen.set(key, rowNo);
    }
    out.push({ ...base, ...r });
  }
  return out;
}

type Part = Pick<StagedRow, "status" | "why" | "label" | "plan">;
type Cols = { name: number; sku: number; qty: number; unit: number; price: number; cost: number; cust: number; due: number; phone: number };

function stageStock(ctx: Ctx, get: (i: number) => string, c: Cols, rowId: string): Part {
  const name = get(c.name), sku = get(c.sku);
  const label: Part["label"] = { name };
  const reject = (why: Why): Part => ({ status: "rejected", why: [why], label, plan: [] });
  if (!name) return reject("no_name");
  const q = splitQty(get(c.qty), get(c.unit));
  if (q === "empty") return reject("no_qty");
  if (q === "bad") return reject("bad_qty");
  const found = findExistingProduct(ctx.book, name, sku);
  const why: Why[] = [];
  const opId = (n: number) => `imp:${ctx.batch}:${ctx.sheet}:${rowId.split(":").pop()}:${n}`;

  if (found.exact) {
    const p = found.exact.p;
    label.matched = p.name;
    if (ctx.kind === "stock_opening") return { status: "duplicate", why: ["exists_opening"], label, plan: [] };
    let unit = q.unit;
    if (unit === "?") return { status: "uncertain", why: ["bad_unit"], label, plan: [] };
    if (!unit) { if (p.baseUnit === "pc") unit = "pc"; else return { status: "uncertain", why: ["no_unit"], label, plan: [] }; }
    const base = toBase(p.baseUnit, q.amount, p.baseUnit === "pc" && unit !== "dozen" ? "pc" : unit);
    if (base === null || base <= 0) return { status: "uncertain", why: [UNIT_TO_BASE[unit] && UNIT_TO_BASE[unit] !== p.baseUnit ? "bad_unit" : "bad_qty"], label, plan: [] };
    label.qty = `${q.amount} ${unit === "pc" ? p.unitLabel : unit}`;
    const data: EventData = ctx.kind === "stock_count" ? { k: "STOCK_COUNT", productId: p.productId, countedBase: base } : { k: "STOCK_IN", productId: p.productId, qtyBase: base };
    return { status: "valid", why, label, plan: [{ opId: opId(0), data }] };
  }

  // a new product: needs a unit family we can trust
  let unit = q.unit;
  if (unit === "?") return { status: "uncertain", why: ["bad_unit"], label, plan: [] };
  if (!unit) unit = "pc";
  const baseUnit = UNIT_TO_BASE[unit] ?? "pc";
  const base = toBase(baseUnit, q.amount, baseUnit === "pc" && unit !== "dozen" ? "pc" : unit);
  if (base === null || base < 0) return { status: "uncertain", why: ["bad_qty"], label, plan: [] };
  const rate = get(c.price) ? parseRupees(get(c.price)) : null;
  const cost = get(c.cost) ? parseRupees(get(c.cost)) : null;
  if (get(c.price) && rate === null) return { status: "uncertain", why: ["bad_amount"], label, plan: [] };
  if (rate === null) why.push("no_price");
  if (found.similar) { why.push("similar_name"); label.matched = found.similar.name; }
  const productId = "p_" + h16(`${ctx.batch}|${skeleton(name)}`);
  const unitLabel = baseUnit === "pc" ? (unit === "packet" ? "packet" : "piece") : baseUnit;
  const prod = {
    productId, name, sku: sku || undefined, aliases: [] as string[], baseUnit, unitLabel,
    ratePaise: rate ?? 0, rateBase: baseUnit === "pc" ? 1 : 1000, lowStockBase: 0, costPaise: cost ?? undefined, isNew: true,
  };
  label.qty = `${q.amount} ${unit}`;
  const plan: Planned[] = [];
  if (ctx.kind === "stock_incoming") {
    plan.push({ opId: opId(0), data: { k: "PRODUCT_SAVED", ...prod, openingBase: 0 } });
    if (base > 0) plan.push({ opId: opId(1), data: { k: "STOCK_IN", productId, qtyBase: base, costPaise: cost ?? undefined } });
  } else plan.push({ opId: opId(0), data: { k: "PRODUCT_SAVED", ...prod, openingBase: base } });
  // a similar existing name or a missing price needs a person's eye, not a silent guess
  return { status: why.length ? "uncertain" : "valid", why, label, plan };
}

function stageDues(ctx: Ctx, get: (i: number) => string, c: Cols, rowId: string): Part {
  const name = get(c.cust) || get(c.name);
  const label: Part["label"] = { name };
  const reject = (why: Why): Part => ({ status: "rejected", why: [why], label, plan: [] });
  if (!name) return reject("no_name");
  const raw = asciiDigits(get(c.due));
  if (!raw) return reject("bad_amount");
  const neg = /^-|^\(.*\)$/.test(raw.trim());
  const paise = parseRupees(raw.replace(/^[-(]|\)$/g, ""));
  if (paise === null) return reject("bad_amount");
  label.amountPaise = neg ? -paise : paise;
  const sk = skeleton(name);
  for (const cu of ctx.book.customers.values()) {
    if (skeleton(cu.name) === sk) { label.matched = cu.name; return { status: "duplicate", why: ["exists_customer"], label, plan: [] }; }
  }
  const why: Why[] = [];
  if (paise === 0) why.push("zero_due");
  if (neg) why.push("negative_due");
  const phone = get(c.phone);
  const n = rowId.split(":").pop();
  // one customer per row: two rows with the same name and no phone may be two different people, and two customers are never merged
  const customerId = "c_" + h16(`${ctx.batch}|${sk}|${phone}|${n}`);
  return {
    status: why.length ? "uncertain" : "valid", why, label,
    plan: [{ opId: `imp:${ctx.batch}:${ctx.sheet}:${n}:0`, data: { k: "CUSTOMER_SAVED", customerId, name, phone: phone || undefined, isNew: true, openingDuePaise: label.amountPaise || undefined } }],
  };
}

export const summarize = (rows: StagedRow[]) => {
  const n = { valid: 0, uncertain: 0, duplicate: 0, rejected: 0 } as Record<Status, number>;
  let paise = 0;
  for (const r of rows) { n[r.status]++; if (r.status === "valid" && r.label.amountPaise) paise += r.label.amountPaise; }
  return { ...n, totalDuePaise: paise };
};
