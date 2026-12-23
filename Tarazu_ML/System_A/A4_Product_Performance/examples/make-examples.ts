// Writes example input and output JSON. Illustration only: every product, date and quantity is invented.
//   npx tsx Tarazu_ML/System_A/A4_Product_Performance/examples/make-examples.ts
import fs from "node:fs";
import { createDefaultEngine } from "../../A2_Inventory_Optimization/src/a1-default";
import { addDays } from "../../A2_Inventory_Optimization/src/calendar";
import { BATCH_SCHEMA, type BatchRecordV1 } from "../../A3_Expiry_Risk/src/contract";
import { parseBatchDate } from "../../A3_Expiry_Risk/src/dates";
import type { A3ProductInput } from "../../A3_Expiry_Risk/src/risk";
import { createSystemA } from "../../orchestration/pipeline";
import { analyze } from "../src/analyze";
import { rowsOf } from "../src/facts";
import { redactAnalysis } from "../src/redact";
import { growingCategories, mightExpireUnsold, purchaseLess, runningOut, salesGrowth, topSellers } from "../src/tara";
import { Shop } from "../tests/util";

const here = (f: string) => new URL(f, import.meta.url), START = "2024-09-03", ASOF = addDays(START, 90);
const shop = new Shop();
const spec = [["rice", 14], ["biscuit", 9], ["soap", 4], ["oil", 6], ["tea", 2], ["incense", 0]] as const;
for (const [id] of spec) shop.product(id, START, { opening: 400, costPaise: 700 });
for (let i = 0; i < 90; i++) for (const [id, per] of spec) { const d = addDays(START, i); if (id === "incense" && i > 10) continue; if (per && (i % 7 !== 6 || id !== "tea")) shop.sale(d, [{ id, qty: per + (i % 5) }], { hour: 10 + (id.length % 6) }); if (i % 15 === 0 && per) shop.stockIn(id, d, per * 14, per * 14 * 640, 7); }
const facts = shop.facts(START, addDays(ASOF, -1), { categoryOf: (p) => ({ rice: "Groceries", biscuit: "Groceries", oil: "Groceries", soap: "Personal Care", tea: "Groceries", incense: "Household" }[p.productId] ?? "Other") });

const mod = { at: 1, byActorId: "o", byRole: "owner" as const, rev: 1 };
const b = (id: string, p: string, qty: number, exp: string): BatchRecordV1 => ({ schema: BATCH_SCHEMA, shopId: "shop-1", productId: p, batchId: id, receiptDate: addDays(ASOF, -6), qtyReceived: qty, qtyRemaining: qty, qtyReserved: 0, costPaise: qty * 640, status: "available", expiry: parseBatchDate(exp, "expiry", "manual", true), modified: mod });
const hist = (id: string, per: number) => Array.from({ length: 90 }, (_, i) => ({ date: addDays(ASOF, -(90 - i)), units: per + (i % 5) }));
const products: A3ProductInput[] = spec.filter(([id]) => id !== "incense").map(([id, per]) => ({ shopId: "shop-1", productId: id, name: id, baseUnit: "pc", unitLabel: "packet", category: id === "soap" ? "Personal Care" : "Groceries", history: hist(id, per), shelfLifeDays: 60, expiryRequired: true,
  supplier: { leadTimeDays: 3, leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 12, packCostPaise: 7680 },
  batches: id === "biscuit" ? [b("biscuit-old", id, 300, addDays(ASOF, 9)), b("biscuit-new", id, 60, addDays(ASOF, 50))] : [b(id + "-b1", id, per * 6, addDays(ASOF, 40))] }));
const sys = createSystemA({ engine: createDefaultEngine(), withA2: true }), ownerRun = sys.withA4(products, ASOF, facts);
const hSys = createSystemA({ engine: createDefaultEngine(), withA2: true, viewer: "helper" }), helperFacts = shop.facts(START, addDays(ASOF, -1), { viewer: "helper" });
const helperRun = hSys.withA4(products, ASOF, helperFacts);
const owner = ownerRun.analysis, helper = redactAnalysis(helperRun.analysis), plain = analyze(facts);

fs.writeFileSync(here("fact-rows.example.json"), JSON.stringify({ NOTE: "Invented example. First 14 days of one product.", rows: rowsOf(facts, "rice").slice(0, 14) }, null, 2));
fs.writeFileSync(here("analysis.owner.example.json"), JSON.stringify(owner, null, 2));
fs.writeFileSync(here("analysis.helper.example.json"), JSON.stringify(helper, null, 2));
fs.writeFileSync(here("recommendations.example.json"), JSON.stringify({ NOTE: "Advice only. Nothing here is applied automatically.", owner: owner.products.map((p) => ({ productId: p.productId, recommendation: p.recommendation })), withoutForecastOrExpiryInputs: plain.products.map((p) => ({ productId: p.productId, actions: p.recommendation.actions.map((i) => i.code) })) }, null, 2));
const tara = (a: typeof owner, role: "owner" | "helper") => [topSellers(a, { role }), salesGrowth(a, { role }), growingCategories(a, { role }), purchaseLess(a, { role }), runningOut(a, { role }), mightExpireUnsold(a, { role })];
fs.writeFileSync(here("tara-answers.example.json"), JSON.stringify({ owner: tara(owner, "owner"), helper: tara(helper, "helper") }, null, 2));
console.log("written; products:", owner.products.length, "| actions:", JSON.stringify(Object.fromEntries(owner.products.map((p) => [p.productId, p.recommendation.actions.map((i) => i.code)]))));
