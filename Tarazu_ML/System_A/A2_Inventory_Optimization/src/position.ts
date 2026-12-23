// Inventory position: what is really usable, what is coming, what is already promised. Pure and unit-tested.
import { addDays, diffDays, isDateKey } from "./calendar";
import { projectBatches } from "../../shared/batch-projection";
import { isNonNegInt } from "./stats";
import type { A2Config, BatchInput, DateKey, IncomingOrder, Position, ProductInput, Reservation, Warning } from "./types";

export interface PositionResult { pos: Position; conflict: boolean; warnings: Warning[]; batchesUncertain: boolean }

export function computePosition(input: ProductInput, asOf: DateKey, leadDays: number, protectDays: number, ratePerDay: number | null, cfg: A2Config): PositionResult {
  const warnings: Warning[] = []; let conflict = !!input.stockDisputed, uncertain = false;
  if (input.stockDisputed) warnings.push({ code: "STOCK_DISPUTED", severity: "error", message: "The stock figure has an open conflict between two phones. The owner needs to settle it; this plan uses the last agreed figure." });

  let batches: BatchInput[] = input.batches ?? [];
  if (!batches.length && input.onHandBase !== undefined) batches = [{ batchId: "ledger", qty: input.onHandBase }];
  const usable: { qty: number; exp: number }[] = [];
  let physical = 0, held = 0, expired = 0;
  const seen = new Set<string>();
  for (const b of batches) {
    if (!b || typeof b.batchId !== "string") { warnings.push({ code: "INVALID_BATCH", severity: "warn", message: "A batch without an id was ignored." }); continue; }
    if (seen.has(b.batchId)) { warnings.push({ code: "DUPLICATE_BATCH", severity: "warn", message: `Batch ${b.batchId} appears twice; counted once.` }); continue; }
    seen.add(b.batchId);
    if (typeof b.qty === "number" && Number.isFinite(b.qty) && b.qty < 0) { conflict = true; warnings.push({ code: "NEGATIVE_STOCK", severity: "error", message: `Batch ${b.batchId} shows ${b.qty}. Stock cannot be below zero: someone sold more than was recorded. It is counted as 0 and needs a stock count.` }); continue; }
    if (!isNonNegInt(b.qty)) { warnings.push({ code: "INVALID_BATCH", severity: "warn", message: `Batch ${b.batchId} has an invalid quantity and was ignored.` }); continue; }
    if (b.uncertain) uncertain = true;
    if (b.expiryDate !== undefined && !isDateKey(b.expiryDate)) { warnings.push({ code: "EXPIRY_INVALID", severity: "warn", message: `Batch ${b.batchId} has an invalid expiry date; it is treated as having none.` }); uncertain = true; }
    physical += b.qty;
    const exp = b.expiryDate && isDateKey(b.expiryDate) ? b.expiryDate : undefined;
    const isExpired = b.status === "expired" || (exp !== undefined && exp < asOf);
    if (isExpired) { expired += b.qty; continue; }
    if (b.status === "damaged" || b.status === "quarantine") { held += b.qty; continue; }
    usable.push({ qty: b.qty, exp: exp ? diffDays(exp, asOf) + 1 : Infinity });
  }
  if (input.shelfLifeDays !== undefined && batches.some((b) => b && !b.expiryDate && isNonNegInt(b.qty) && b.qty > 0 && (b.status ?? "ok") === "ok")) {
    uncertain = true;
    warnings.push({ code: "EXPIRY_UNKNOWN", severity: "warn", message: "This product has a shelf life but some stock has no expiry date, so it is assumed sellable." });
  }
  if (uncertain && batches.some((b) => b?.uncertain)) warnings.push({ code: "BATCH_UNCERTAIN", severity: "warn", message: "Some batch counts or dates are unverified." });
  if (expired > 0) warnings.push({ code: "EXPIRED_STOCK", severity: "warn", message: `${expired} unit(s) are past their date and are not counted as usable stock.` });
  if (held > 0) warnings.push({ code: "HELD_STOCK", severity: "info", message: `${held} unit(s) are damaged or on hold and are not counted as usable stock.` });

  const usableQty = usable.reduce((s, b) => s + b.qty, 0);
  // FEFO: earliest expiry sells first. A batch can only contribute what the expected rate can sell before its last day.
  let sellable = usableQty;
  if (ratePerDay !== null && usable.some((b) => b.exp !== Infinity)) {
    // shared FEFO projection (also used by A3): the same demand is never given to two batches
    const ordered = [...usable].sort((x, y) => x.exp - y.exp);
    const horizon = Math.min(400, Math.max(...ordered.map((b) => (b.exp === Infinity ? 0 : b.exp))));
    const res = projectBatches(ordered.map((b, i) => ({ id: String(i), qty: b.qty, start: 1, end: b.exp === Infinity ? Number.MAX_SAFE_INTEGER : b.exp })), new Array(horizon).fill(ratePerDay));
    sellable = res.reduce((a, r) => a + (r.assessed ? r.sold : r.qty), 0);
  }

  // reservations: each id once; promised stock is removed from the position exactly once
  let reserved = 0; const rs = new Set<string>();
  for (const r of input.reservations ?? [] as Reservation[]) {
    if (!r || typeof r.id !== "string") continue;
    if (rs.has(r.id)) { warnings.push({ code: "DUPLICATE_RESERVATION", severity: "warn", message: `Reservation ${r.id} appears twice; counted once.` }); continue; }
    rs.add(r.id);
    if (!isNonNegInt(r.qty)) { warnings.push({ code: "INVALID_RESERVATION", severity: "warn", message: `Reservation ${r.id} has an invalid quantity and was ignored.` }); continue; }
    if (r.dueDate && isDateKey(r.dueDate) && diffDays(r.dueDate, asOf) > protectDays) continue; // due after the window: considered at a later review
    reserved += r.qty;
  }
  const reservedInPosition = cfg.reservationsIncludedInForecast ? 0 : reserved;

  // incoming: only supplier-confirmed, open, valid, and not long overdue
  let counted = 0, late = 0, byArrival = 0, unconfirmed = 0; const ids = new Set<string>();
  for (const o of input.incoming ?? [] as IncomingOrder[]) {
    if (!o || typeof o.id !== "string" || ids.has(o.id)) { if (o && ids.has(o.id)) warnings.push({ code: "DUPLICATE_INCOMING", severity: "warn", message: `Incoming order ${o.id} appears twice; counted once.` }); continue; }
    ids.add(o.id);
    if ((o.status ?? "open") !== "open") continue;
    if (!o.confirmed) { unconfirmed++; continue; }
    if (!isNonNegInt(o.qty) || o.qty === 0 || !isDateKey(o.expectedDate)) { warnings.push({ code: "INVALID_INCOMING", severity: "warn", message: `Incoming order ${o.id} has an invalid quantity or date and was ignored.` }); continue; }
    let lag = diffDays(o.expectedDate, asOf);
    if (lag < -cfg.overdueGraceDays) { warnings.push({ code: "INCOMING_OVERDUE", severity: "warn", message: `Order ${o.id} is ${-lag} days past its date; it is not counted until the supplier confirms a new date.` }); continue; }
    if (lag < 0) { warnings.push({ code: "INCOMING_DELAYED", severity: "info", message: `Order ${o.id} is ${-lag} day(s) past its date; assumed to arrive today.` }); lag = 0; }
    if (lag <= protectDays) { counted += o.qty; if (lag <= leadDays) byArrival += o.qty; } else late += o.qty;
  }
  if (unconfirmed) warnings.push({ code: "INCOMING_UNCONFIRMED", severity: "info", message: `${unconfirmed} unconfirmed order(s) are not counted as incoming stock.` });
  if (late) warnings.push({ code: "INCOMING_TOO_LATE", severity: "info", message: `${late} unit(s) arrive after the next re-order chance, so they do not protect against a stockout now.` });
  void addDays;

  const pos: Position = {
    physicalOnHand: physical, usable: usableQty, heldQty: held, expiredQty: expired,
    sellable, expiryAtRisk: usableQty - sellable,
    reserved, reservedInPosition, incomingCounted: counted, incomingLate: late, incomingByArrival: byArrival,
    inventoryPosition: sellable + counted - reservedInPosition,
    availableByArrival: sellable + byArrival - reservedInPosition,
  };
  return { pos, conflict, warnings, batchesUncertain: uncertain };
}
