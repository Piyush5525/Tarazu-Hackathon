// Does a phone keep its shop when the public app is updated? Two steps with one kept browser profile and a fictional shop:
//   PROFILE=dir APP_URL=https://... node e2e/live-update.mjs before     (then publish the new version)
//   PROFILE=dir APP_URL=https://... node e2e/live-update.mjs after
import { chromium } from "playwright-core"; import fs from "node:fs"; import path from "node:path";
import { BASE, btn, expectEq, keys, sleep, startAlone, waitText, until } from "./lib.mjs";
const step = process.argv[2], dir = process.env.PROFILE; if (!dir || !process.env.APP_URL || !["before", "after"].includes(step)) { console.error("set PROFILE and APP_URL; say before or after"); process.exit(1); }
const ctx = await chromium.launchPersistentContext(dir, { executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, viewport: { width: 390, height: 800 }, locale: "en-IN" }), page = ctx.pages()[0] ?? await ctx.newPage(), noteFile = path.join(dir, "note.json"); let failed = false, errors = 0; page.on("pageerror", (e) => { errors++; console.log("page error", e.message); });
const build = () => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("tarazu-shell-"))), ids = () => page.evaluate(() => new Promise((ok) => { const r = indexedDB.open("tarazu-retail-v1"); r.onsuccess = () => { const q = r.result.transaction("events").objectStore("events").getAll(); q.onsuccess = () => { r.result.close(); ok(q.result.map((x) => x.id).sort()); }; }; }));
const stock = async () => { await page.goto(BASE + "/stock"); await waitText(page, /Maggi/); return Number(/(-?\d+) packet/.exec(await page.locator("button", { hasText: "Maggi" }).first().innerText())?.[1]); };
const sale = async (q) => { await page.goto(BASE + "/counter"); await btn(page, /^Sale/).click(); await btn(page, /Add item/).click(); await page.locator('[role="dialog"]').last().getByRole("button", { name: /Maggi/ }).first().click(); await keys(page, q); await btn(page, /^Add$/).click(); await btn(page, /Next: payment/).click(); await btn(page, /^Cash$/).click(); await btn(page, /Next: check/).click(); await btn(page, /Yes, save/).click(); await waitText(page, /Saved on this phone/); };
const synced = async () => { await page.goto(BASE + "/devices"); await page.getByTestId("remote-sync").waitFor(); await page.getByTestId("remote-sync").click(); await sleep(2500); await page.waitForFunction(() => !document.querySelector('[data-testid="remote-sync"]')?.disabled, null, { timeout: 25000 }); };
try {
  if (step === "before") {
    await ctx.addInitScript(() => { if (!localStorage.getItem("tarazu-lang")) localStorage.setItem("tarazu-lang", "en"); }); await page.goto(BASE + "/"); await startAlone(page, { shop: "Fictional Update Test" });
    await page.goto(BASE + "/stock"); await btn(page, /^Item/).click(); await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("20"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 packet/); await sale("7");
    await page.goto(BASE + "/devices"); await page.getByTestId("remote-on").click(); await btn(page, /Yes, switch on/).click(); await page.getByTestId("remote-add").waitFor({ timeout: 40000 }); await synced();
    await until(page, async () => (await caches.keys()).some((k) => k.startsWith("tarazu-shell-")) && !!navigator.serviceWorker.controller, null, { timeout: 120000 }); await sleep(3000); fs.writeFileSync(noteFile, JSON.stringify({ build: await build(), ids: await ids(), stock: await stock() })); console.log("before:", fs.readFileSync(noteFile, "utf8").slice(0, 200)); await synced();
  } else {
    const was = JSON.parse(fs.readFileSync(noteFile, "utf8")); expectEq("the shop opens", await stock(), was.stock); await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration())?.update(); });
    await until(page, async (o) => (await caches.keys()).some((k) => k.startsWith("tarazu-shell-") && !o.includes(k)), was.build, { timeout: 180000 }); await sleep(2000); await page.reload(); console.log("  now:", await build(), "was:", was.build);
    const now = await ids(); expectEq("every entry is still there", was.ids.every((x) => now.includes(x)), true); expectEq("stock", await stock(), was.stock); await sale("3"); expectEq("and it goes on", await stock(), was.stock - 3); await synced();
    await ctx.setOffline(true); expectEq("opens without internet", await stock(), was.stock - 3); await ctx.setOffline(false);
    await page.goto(BASE + "/devices"); await page.locator("details summary", { hasText: "Details for support" }).click(); await page.getByTestId("remote-off").click(); await btn(page, /Yes, switch off/).click(); await page.getByTestId("remote-on").waitFor({ timeout: 20000 });
  }
  expectEq("page errors", errors, 0); console.log(`\nLIVE UPDATE (${step}) PASSED`);
} catch (e) { failed = true; console.log(`\nLIVE UPDATE (${step}) FAILED:`, e, page.url(), (await page.locator("body").innerText().catch(() => "")).slice(0, 600)); }
await ctx.close(); process.exit(failed ? 1 : 0);
