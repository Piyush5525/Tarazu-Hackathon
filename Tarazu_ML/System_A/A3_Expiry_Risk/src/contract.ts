// Batch data contract, version "tarazu.batch/1". INTEGRATION CONTRACT ONLY: the current ledger has no batch events.
// See docs/A3_BATCH_MANAGEMENT.md for the persistent schema changes this needs. Quantities are integer base units
// (same as the ledger); money is integer paise.
import type { DateKey } from "../../A2_Inventory_Optimization/src/types";

export const BATCH_SCHEMA = "tarazu.batch/1" as const;

export type DatePrecision = "day" | "month" | "year" | "unknown";
/** unverified = typed or scanned but nobody has checked it against the pack; conflict = two sources disagree; invalid = cannot be a real date */
export type DateVerification = "verified" | "unverified" | "conflict" | "invalid";
export type DateKind = "manufacture" | "expiry" | "use_by" | "best_before";
export type DateSource = "manual" | "scan" | "barcode" | "supplier" | "migration";

export interface BatchDate {
  kind: DateKind;
  /** exactly what the person typed or the scan read; never rewritten */
  raw?: string;
  precision: DatePrecision;
  verification: DateVerification;
  source: DateSource;
  /** the range this date allows. Equal for a full date. Absent for unknown/invalid. */
  earliest?: DateKey; latest?: DateKey;
  /** other readings of the same date that disagree (verification = "conflict") */
  alternates?: string[];
  /** why it is invalid or assumed, in plain words */
  problem?: string;
  assumptions?: string[];
}

/** units physically in the shop must be one of these. "available" can still be partly reserved. */
export type BatchStatus = "available" | "quarantined" | "damaged" | "written_off" | "consumed";

export interface Modified { at: number; byActorId: string; byRole: "owner" | "helper"; deviceId?: string; reason?: string; /** starts at 1, +1 per change */ rev: number }

export interface BatchRecordV1 {
  schema: typeof BATCH_SCHEMA;
  shopId: string;
  productId: string;
  /** barcode (EAN/UPC) or the shop's variant id. Several batches may share one. An ordinary retail barcode identifies the product only; supported GS1 formats (GS1-128, DataMatrix) may also carry batch and date attributes, and a date read from one is stored as an `ExpiryDate` with source "barcode". */
  variantId?: string; barcode?: string;
  batchId: string;
  mfrBatchNo?: string;
  manufacturedOn?: BatchDate;
  /** expiry or use-by: a safety date. */
  expiry?: BatchDate;
  /** quality date: stock past it is a policy decision, not a safety stop. */
  bestBefore?: BatchDate;
  receiptDate: DateKey;
  qtyReceived: number;
  /** physically on hand now, including reserved units */
  qtyRemaining: number;
  /** promised to customers; a part of qtyRemaining, never added to it */
  qtyReserved: number;
  /** what the whole received quantity cost, paise. Owner-only data. */
  costPaise: number;
  supplierId?: string;
  status: BatchStatus;
  modified: Modified;
}

export interface Issue { code: string; severity: "info" | "warn" | "error"; message: string }
