// A BIG SHOP on a slow phone (simulated: Chrome with the processor slowed down; not a real phone). 3,000 items, 2,000 customers, 20,000 entries,
// all invented. Measures opening, searching and saving. Run: npm run build && npm run test:e2e:large   (ITEMS, CUSTOMERS, SALES, SLOW change it)
import { DeviceCore } from "../shared/core/ledger/device";
import type { Ev, EventData } from "../shared/core/ledger/types";
// @ts-expect-error plain script
import { BASE, btn, expectEq, keys, launch, phone, sleep, startAlone, startServer, waitText } from "./lib.mjs";
const N = (k: string, d: number) => Number(process.env[k] ?? d), ITEMS = N("ITEMS", 3000), CUSTOMERS = N("CUSTOMERS", 2000), SALES = N("SALES", 15000), SLOW = N("SLOW", 4);
const server = await startServer(), browser = await launch(); let failed = false;
try {
  const { page, ctx } = await phone(browser, "big"); await page.goto(BASE + "/"); await startAlone(page); await sleep(800);
  const creds = await page.evaluate(() => new Promise((ok) => { const r = indexedDB.open("tarazu-retail-v1"); r.onsuccess = () => { const q = r.result.transaction("meta").objectStore("meta").get("creds"); q.onsuccess = () => { r.result.close(); ok(q.result.value); }; }; })) as { deviceId: string; deviceName: string; memberId: string; memberName: string };
  let now = Date.now() - 200 * 86_400_000; const d = new DeviceCore({ deviceId: creds.deviceId, deviceName: creds.deviceName, actorId: creds.memberId, actorName: creds.memberName, role: "owner" }, () => now), made: Ev[] = [], add = (x: EventData) => { now += 60_000; made.push(d.create(x)); };
  const step = 200 * 86_400_000 / (ITEMS + CUSTOMERS + SALES) - 60_000;
  for (let i = 0; i < ITEMS; i++) add({ k: "PRODUCT_SAVED", productId: `item-${String(i).padStart(5, "0")}`, name: `Fictional item ${i}`, aliases: [], baseUnit: "pc", unitLabel: "packet", ratePaise: 1000 + i, rateBase: 1, costPaise: 800 + i, lowStockBase: 5, isNew: true, openingBase: 1000 });
  for (let i = 0; i < CUSTOMERS; i++) add({ k: "CUSTOMER_SAVED", customerId: `cust-${String(i).padStart(5, "0")}`, name: `Fictional person ${i}`, isNew: true, openingDuePaise: i % 3 ? 0 : 10_000 });
  for (let i = 0; i < SALES; i++) { now += Math.max(0, step); const p = (i * 7919) % ITEMS, q = 1 + (i % 4), t = q * (1000 + p), due = i % 5 === 0; add({ k: "SALE", lines: [{ productId: `item-${String(p).padStart(5, "0")}`, qtyBase: q, ratePaise: 1000 + p, rateBase: 1, linePaise: t }], totalPaise: t, paidPaise: due ? 0 : t, pay: { method: due ? "udhaar" : "cash" }, ...(due ? { customerId: `cust-${String((i * 31) % CUSTOMERS).padStart(5, "0")}` } : {}) } as EventData); }
  for (let i = 0; i < made.length; i += 2000) await page.evaluate((l) => new Promise<void>((ok, no) => { const r = indexedDB.open("tarazu-retail-v1"); r.onsuccess = () => { const t = r.result.transaction("events", "readwrite"), s = t.objectStore("events"); for (const ev of l as { id: string; deviceId: string; seq: number }[]) s.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: "synced", ev }); t.oncomplete = () => { r.result.close(); ok(); }; t.onerror = () => no(t.error); }; }), made.slice(i, i + 2000) as never);
  const cdp = await ctx.newCDPSession(page); await cdp.send("Emulation.setCPUThrottlingRate", { rate: SLOW }); const out: Record<string, number> = {}, time = async (what: string, f: () => Promise<unknown>) => { const s = Date.now(); await f(); out[what] = Date.now() - s; console.log(`  ${what}: ${out[what]} ms`); };
  console.log(`${made.length} entries, ${ITEMS} items, ${CUSTOMERS} customers, processor ${SLOW} times slower (simulated)`);
  await time("open the app, home ready", async () => { await page.goto(BASE + "/counter"); await btn(page, /^Sale/).waitFor(); });
  await time("open the item list", async () => { await page.goto(BASE + "/stock"); await waitText(page, /Fictional item/, 60_000); });
  await time("find an item", async () => { await page.getByRole("searchbox").or(page.locator('input[type="search"], input[placeholder]')).first().fill("item 2999"); await page.locator("main button.card", { hasText: "Fictional item 2999" }).first().waitFor({ timeout: 60_000 }); await page.waitForFunction(() => document.querySelectorAll("main button.card").length < 5); });
  await time("open the customer list", async () => { await page.goto(BASE + "/customers"); await waitText(page, /Fictional person/, 60_000); });
  await time("open the history", async () => { await page.goto(BASE + "/history"); await page.locator("article").first().waitFor({ timeout: 60_000 }); });
  await time("open the owner's reports", async () => { await page.goto(BASE + "/insights"); await sleep(50); await page.locator("main h1, main h2").first().waitFor({ timeout: 60_000 }); });
  await page.goto(BASE + "/counter"); await btn(page, /^Sale/).click(); await btn(page, /Add item/).click(); const box = page.locator('[role="dialog"]').last();
  await time("find an item in a sale", async () => { await box.locator("input").first().fill("item 2998"); await box.getByRole("button", { name: /Fictional item 2998/ }).first().click(); });
  await keys(page, "2"); await btn(page, /^Add$/).click(); await btn(page, /Next: payment/).click(); await btn(page, /^Cash$/).click(); await btn(page, /Next: check/).click();
  await time("save a sale", async () => { await btn(page, /Yes, save/).click(); await waitText(page, /Saved on this phone/, 60_000); });
  const m = await cdp.send("Performance.enable").then(() => cdp.send("Performance.getMetrics")); console.log(`  memory of the page: ${Math.round(m.metrics.find((x) => x.name === "JSHeapUsedSize")!.value / 1e6)} MB, elements: ${m.metrics.find((x) => x.name === "Nodes")!.value}`);
  expectEq("the sale is in the book", await page.evaluate((n) => new Promise((ok) => { const r = indexedDB.open("tarazu-retail-v1"); r.onsuccess = () => { const q = r.result.transaction("events").objectStore("events").count(); q.onsuccess = () => ok(q.result === n); }; }), made.length + 1), true);
  for (const [k, v] of Object.entries(out)) if (v > N("MAX_MS", 10_000)) throw new Error(`${k} took ${v} ms`); console.log("\nLARGE SHOP PASSED");
} catch (e) { failed = true; console.log("\nLARGE SHOP FAILED:", e); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
