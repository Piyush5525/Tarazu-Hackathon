// What each batch is today: sellable, held, expired, uncertain. One place decides, everything else reads it.
import { diffDays } from "../../A2_Inventory_Optimization/src/calendar";
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";
import { BATCH_SCHEMA, type BatchDate, type BatchRecordV1, type Issue } from "./contract";
import { DEFAULT_A3, type A3Config } from "./config";
import { isDateKey } from "./dates";

export type BatchState = "available" | "expired" | "past_best_before" | "date_uncertain_window" | "quarantined" | "damaged" | "written_off" | "consumed" | "conflict";
export type CutoffBasis = "exact" | "earliest_possible" | "none";

export interface BatchView {
  batchId: string; productId: string; state: BatchState;
  /** physical units counted (negative or invalid quantities count as 0 and raise a conflict) */
  physical: number; reserved: number;
  /** units that may be sold today and are not promised to anyone */
  sellable: number;
  /** physical units that must not be sold today (expired, damaged, quarantined, held for review) */
  held: number;
  /** last day this batch may be sold, for planning: the EARLIEST date the label allows */
  cutoff?: DateKey; cutoffKind?: "expiry" | "best_before"; cutoffBasis: CutoffBasis;
  /** selling days left including today; 0 = already past */
  sellableDays?: number; daysToCutoff?: number;
  needsReview: boolean; reviewReasons: string[];
  receiptDate: DateKey; costPaise: number; qtyReceived: number;
  issues: Issue[];
}

const usable = (d?: BatchDate) => !!d && d.verification !== "invalid" && d.precision !== "unknown" && !!d.earliest && !!d.latest;

export function validateBatch(b: BatchRecordV1): Issue[] {
  const out: Issue[] = [], e = (code: string, message: string, severity: Issue["severity"] = "error") => out.push({ code, severity, message });
  if (b.schema !== BATCH_SCHEMA) e("SCHEMA_VERSION", `Unknown batch schema "${String(b.schema)}"; expected ${BATCH_SCHEMA}.`);
  if (!b.batchId) e("NO_BATCH_ID", "A batch needs an id.");
  if (!b.productId || !b.shopId) e("NO_PRODUCT", "A batch needs a shop and product.");
  for (const [k, v] of [["qtyReceived", b.qtyReceived], ["qtyRemaining", b.qtyRemaining], ["qtyReserved", b.qtyReserved], ["costPaise", b.costPaise]] as const)
    if (!Number.isSafeInteger(v)) e("NOT_INTEGER", `${k} must be a whole number.`);
  if (Number.isSafeInteger(b.qtyRemaining) && b.qtyRemaining < 0) e("NEGATIVE_REMAINING", "Remaining quantity is below zero: more was sold than was recorded for this batch.");
  if (Number.isSafeInteger(b.qtyReserved) && b.qtyReserved < 0) e("NEGATIVE_RESERVED", "Reserved quantity is below zero.");
  if (b.qtyReserved > b.qtyRemaining && b.qtyRemaining >= 0) e("RESERVED_EXCEEDS_REMAINING", "More is reserved than is on hand.");
  if (b.qtyRemaining > b.qtyReceived && b.qtyReceived >= 0) e("REMAINING_EXCEEDS_RECEIVED", "More is on hand than was received; record a stock gain as a correction.", "warn");
  if (b.costPaise < 0) e("NEGATIVE_COST", "Cost is below zero.");
  if (!isDateKey(b.receiptDate)) e("RECEIPT_DATE_INVALID", "Receipt date is not a real date.");
  if ((b.status === "consumed" || b.status === "written_off") && b.qtyRemaining > 0) e("STATUS_VS_QTY", `Status ${b.status} but ${b.qtyRemaining} units remain.`, "warn");
  for (const d of [b.manufacturedOn, b.expiry, b.bestBefore]) if (d?.verification === "invalid") e("DATE_INVALID", `${d.kind} date "${d.raw ?? ""}" is not valid (${d.problem ?? "unknown"}).`, "warn");
  if (b.expiry && !["expiry", "use_by"].includes(b.expiry.kind)) e("EXPIRY_KIND", "The expiry field must hold an expiry or use-by date.");
  if (b.bestBefore && b.bestBefore.kind !== "best_before") e("BEST_BEFORE_KIND", "The best-before field must hold a best-before date.");
  if (usable(b.manufacturedOn) && usable(b.expiry) && b.expiry!.latest! < b.manufacturedOn!.earliest!) e("EXPIRY_BEFORE_MANUFACTURE", "Expiry is before the manufacturing date.");
  if (usable(b.expiry) && isDateKey(b.receiptDate) && b.expiry!.latest! < b.receiptDate) e("EXPIRED_ON_RECEIPT", "Batch was already past its expiry when it was received.", "warn");
  return out;
}

export function classifyBatch(b: BatchRecordV1, asOf: DateKey, cfg: A3Config = DEFAULT_A3, expiryRequired = cfg.expiryRequired): BatchView {
  const issues = validateBatch(b), reasons: string[] = [];
  const addReason = (r: string) => { if (!reasons.includes(r)) reasons.push(r); };
  const qtyOk = Number.isSafeInteger(b.qtyRemaining) && b.qtyRemaining >= 0;
  const physical = qtyOk ? b.qtyRemaining : 0;
  const reserved = Number.isSafeInteger(b.qtyReserved) && b.qtyReserved > 0 ? Math.min(b.qtyReserved, physical) : 0;

  const ex = b.expiry, bb = b.bestBefore;
  // ---- label dates: what range does each allow? ----
  let hardE: DateKey | undefined, hardL: DateKey | undefined;
  if (ex) {
    if (ex.verification === "invalid") addReason("EXPIRY_DATE_INVALID");
    else if (usable(ex)) { hardE = ex.earliest; hardL = ex.latest; }
    else addReason("EXPIRY_DATE_UNKNOWN");
    if (ex.verification === "conflict") addReason("EXPIRY_DATES_CONFLICT");
    if (ex.precision === "month" || ex.precision === "year") addReason("EXPIRY_DATE_NOT_EXACT");
  }
  let bbE: DateKey | undefined, bbL: DateKey | undefined;
  if (bb) {
    if (bb.verification === "invalid") addReason("BEST_BEFORE_INVALID");
    else if (usable(bb)) { bbE = bb.earliest; bbL = bb.latest; }
    if (bb.verification === "conflict") addReason("BEST_BEFORE_CONFLICT");
    if (bb.precision === "month" || bb.precision === "year") addReason("BEST_BEFORE_NOT_EXACT");
  }
  if (hardE === undefined && bbE === undefined && expiryRequired) addReason("NO_EXPIRY_DATE");
  if (issues.some((i) => i.code === "EXPIRY_BEFORE_MANUFACTURE")) addReason("EXPIRY_BEFORE_MANUFACTURE");
  if (issues.some((i) => i.code === "EXPIRED_ON_RECEIPT")) addReason("EXPIRED_ON_RECEIPT");

  // ---- planning cutoff: the earlier of expiry and (unless allowed) best-before; always the earliest date the label allows ----
  let cutoff: DateKey | undefined, kind: BatchView["cutoffKind"], basis: CutoffBasis = "none";
  if (hardE !== undefined) { cutoff = hardE; kind = "expiry"; basis = hardE === hardL ? "exact" : "earliest_possible"; }
  if (bbE !== undefined && cfg.afterBestBefore !== "allow" && (cutoff === undefined || bbE < cutoff)) { cutoff = bbE; kind = "best_before"; basis = bbE === bbL ? "exact" : "earliest_possible"; }

  // ---- state today ----
  let state: BatchState = "available";
  if (b.status === "written_off") state = "written_off";
  else if (b.status === "consumed" || (qtyOk && physical === 0)) state = "consumed";
  else if (!qtyOk) { state = "conflict"; addReason("NEGATIVE_OR_INVALID_QUANTITY"); }
  else if (b.status === "quarantined") state = "quarantined";
  else if (b.status === "damaged") state = "damaged";
  else if (hardL !== undefined && asOf > hardL) state = "expired";
  else if (hardE !== undefined && hardL !== undefined && asOf > hardE) { state = "date_uncertain_window"; addReason("DATE_WINDOW_OPEN"); }
  else if (bbL !== undefined && asOf > bbL) { state = cfg.afterBestBefore === "allow" ? "available" : "past_best_before"; if (cfg.afterBestBefore === "allow") addReason("PAST_BEST_BEFORE_ALLOWED"); }
  else if (bbE !== undefined && bbL !== undefined && asOf > bbE && cfg.afterBestBefore !== "allow") { state = "date_uncertain_window"; addReason("DATE_WINDOW_OPEN"); }
  if (state === "past_best_before" && cfg.afterBestBefore === "review") addReason("PAST_BEST_BEFORE_REVIEW");

  const sellableState = state === "available";
  const sellable = sellableState ? physical - reserved : 0;
  const held = state === "available" || state === "consumed" || state === "written_off" || state === "conflict" ? 0 : physical;
  // reserved units on a batch that cannot be sold cannot be honoured from it
  if (!sellableState && reserved > 0 && state !== "consumed") issues.push({ code: "RESERVED_ON_UNSELLABLE", severity: "warn", message: `${reserved} reserved unit(s) sit on a batch that cannot be sold; they need another batch or a call to the customer.` });

  const daysToCutoff = cutoff ? diffDays(cutoff, asOf) : undefined;
  const needsReview = reasons.some((r) => r !== "PAST_BEST_BEFORE_ALLOWED") || issues.some((i) => i.severity === "error");
  return { batchId: b.batchId, productId: b.productId, state, physical, reserved, sellable, held, cutoff, cutoffKind: kind, cutoffBasis: basis,
    sellableDays: daysToCutoff === undefined ? undefined : Math.max(0, daysToCutoff + 1), daysToCutoff, needsReview, reviewReasons: reasons, receiptDate: b.receiptDate, costPaise: Number.isSafeInteger(b.costPaise) && b.costPaise > 0 ? b.costPaise : 0, qtyReceived: b.qtyReceived, issues };
}

/** FEFO order: earliest cutoff first; unknown dates last; ties by receipt date, then batch id. Total and deterministic. */
export function fefoCompare(a: BatchView, b: BatchView): number {
  const ac = a.cutoff ?? "9999-12-31", bc = b.cutoff ?? "9999-12-31";
  return ac < bc ? -1 : ac > bc ? 1 : a.receiptDate < b.receiptDate ? -1 : a.receiptDate > b.receiptDate ? 1 : a.batchId < b.batchId ? -1 : a.batchId > b.batchId ? 1 : 0;
}
