// Writes example input and output JSON. Illustration only: the products, dates and quantities are invented.
//   npx tsx Tarazu_ML/System_A/A3_Expiry_Risk/examples/make-examples.ts
import fs from "node:fs";
import { createDefaultEngine } from "../../A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import { analyzeCatalogue } from "../src/catalogue";
import { BATCH_SCHEMA, type BatchRecordV1 } from "../src/contract";
import { parseBatchDate } from "../src/dates";
import { expiringWithin, stockAtRisk } from "../src/tara";
import type { A3ProductInput } from "../src/risk";

const ASOF = "2024-12-02", here = (f: string) => new URL(f, import.meta.url);
const mod = { at: 1_733_100_000_000, byActorId: "owner-1", byRole: "owner" as const, rev: 1 };
const b = (id: string, qty: number, o: Partial<BatchRecordV1>): BatchRecordV1 => ({ schema: BATCH_SCHEMA, shopId: "shop-1", productId: "biscuit", barcode: "8901234567890", batchId: id, receiptDate: addDays(ASOF, -6), qtyReceived: qty, qtyRemaining: qty, qtyReserved: 0, costPaise: qty * 800, status: "available", modified: mod, ...o });
const day = (d: string) => parseBatchDate(d, "expiry", "manual", true);
const hist = Array.from({ length: 90 }, (_, i) => ({ date: addDays(ASOF, -(90 - i)), units: 6 + (i % 7 === 5 ? 3 : 0) }));
const input: A3ProductInput[] = [{
  shopId: "shop-1", productId: "biscuit", name: "Biscuit (example)", baseUnit: "pc", unitLabel: "packet", category: "Groceries", history: hist, shelfLifeDays: 60, expiryRequired: true,
  supplier: { leadTimeDays: 3, leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 12, packCostPaise: 9600 },
  batches: [b("B-OLD", 80, { expiry: day("2024-12-10") }), b("B-NEW", 200, { expiry: day("2025-02-20"), receiptDate: addDays(ASOF, -1) }), b("B-MONTH", 40, { expiry: parseBatchDate("01/2025", "expiry") }), b("B-GONE", 25, { expiry: day("2024-11-28") }), b("B-NODATE", 30, {})],
}];
const ctx = { asOf: ASOF, engine: createDefaultEngine() };
const owner = analyzeCatalogue(input, ctx, { viewer: "owner", withA2: true }), helper = analyzeCatalogue(input, ctx, { viewer: "helper", withA2: true });
fs.writeFileSync(here("batch-input.example.json"), JSON.stringify({ NOTE: "Invented example. Sales history is 90 days of made-up demand.", asOf: ASOF, products: input }, null, 2));
fs.writeFileSync(here("catalogue-output.owner.example.json"), JSON.stringify(owner, null, 2));
fs.writeFileSync(here("catalogue-output.helper.example.json"), JSON.stringify(helper, null, 2));
fs.writeFileSync(here("tara-answers.example.json"), JSON.stringify({ owner: [expiringWithin(owner.reports, 30, { role: "owner" }), stockAtRisk(owner.reports, { role: "owner" })], helper: [expiringWithin(helper.reports, 30, { role: "helper" }), stockAtRisk(helper.reports, { role: "helper" })] }, null, 2));
console.log("wrote examples; owner at-risk units:", owner.totals);
