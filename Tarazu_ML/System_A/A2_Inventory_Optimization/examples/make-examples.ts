// Writes example-input.json, example-output-owner.json, example-output-helper.json. Demo values, not a real shop.
import fs from "node:fs";
import { createDefaultEngine } from "../src/a1-default";
import { optimizeCatalogue } from "../src/catalogue";
import { addDays } from "../src/calendar";
import type { ProductInput } from "../src/types";

const ASOF = "2024-12-02";
const noise = (s: number) => () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
const days = (n: number, f: (i: number) => number) => Array.from({ length: n }, (_, i) => ({ date: addDays(ASOF, -(n - i)), units: f(i) }));
const r = noise(5);
const inputs: ProductInput[] = [
  { productId: "demo-maggi", name: "Maggi (DEMO)", baseUnit: "pc", unitLabel: "packet", category: "Groceries", history: days(120, () => Math.round(18 + r() * 14)), batches: [{ batchId: "b1", qty: 40, expiryDate: "2025-03-01" }], incoming: [{ id: "po-1", qty: 48, expectedDate: addDays(ASOF, 2), confirmed: true }], supplier: { supplierId: "demo-sup", leadTimeDays: 3, leadTimeSdDays: 1, reviewDays: 7, packSizeBase: 24, moqBase: 48, packCostPaise: 24000 }, importance: "essential" },
  { productId: "demo-milk", name: "Milk pouch (DEMO)", baseUnit: "pc", unitLabel: "pouch", category: "Groceries", history: days(90, () => Math.round(40 + r() * 20)), batches: [{ batchId: "m1", qty: 30, expiryDate: addDays(ASOF, 2) }, { batchId: "m2", qty: 20 }], shelfLifeDays: 3, supplier: { leadTimeDays: 1, reviewDays: 1, packSizeBase: 20, packCostPaise: 9000 } },
  { productId: "demo-agarbatti", name: "Agarbatti (DEMO)", baseUnit: "pc", unitLabel: "box", history: days(40, (i) => (i % 4 === 0 ? 1 : 0)), batches: [], onHandBase: 14, supplier: { packSizeBase: 6, packCostPaise: 3000 } },
];
const engine = createDefaultEngine();
const here = (f: string) => new URL("./" + f, import.meta.url);
fs.writeFileSync(here("example-input.json"), JSON.stringify({ note: "DEMO values for documentation. asOf = " + ASOF, asOf: ASOF, budgetPaise: 500000, products: inputs }, null, 1));
fs.writeFileSync(here("example-output-owner.json"), JSON.stringify(optimizeCatalogue(inputs, { asOf: ASOF, engine }, { budgetPaise: 500000 }), null, 1));
fs.writeFileSync(here("example-output-helper.json"), JSON.stringify(optimizeCatalogue(inputs, { asOf: ASOF, engine }, { budgetPaise: 500000, viewerRole: "helper" }), null, 1));
for (const p of optimizeCatalogue(inputs, { asOf: ASOF, engine }, { budgetPaise: 500000 }).plans) console.log(p.explanation, "\n");
