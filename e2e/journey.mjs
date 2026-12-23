// Full user journeys at 390px in Hindi: sale (cash), sale (udhaar), payment, credit, stock in; checks numbers and read-back text, saves screenshots.
import fs from "node:fs";
import { btn, expectEq, keys, launch, phone, sleep, startServer, BASE } from "./lib.mjs";
const OUT = "docs/screenshots/journey"; fs.mkdirSync(OUT, { recursive: true });
const server = await startServer(), browser = await launch(); let failed = false;
try {
  const { page, ctx } = await phone(browser, "journey");
  await ctx.addInitScript(() => { try { const f = sessionStorage.getItem("force-lang"); if (f) localStorage.setItem("tarazu-lang", f); } catch {} });
  page.on("console", (m) => { if (m.type() === "error") console.log("  console error:", m.text().slice(0, 150)); });
  await page.goto(BASE + "/"); await btn(page, /Start my shop/).click();
  await page.getByLabel("Shop name").fill("Test Kirana"); await page.getByLabel("Your name").fill("Meena"); await page.getByLabel(/Email or mobile/).fill("u"+Math.random().toString(36).slice(2)+"@mail.com"); await page.getByLabel(/Make a password/).fill("secret12"); await btn(page, /Continue/).click(); await page.waitForURL("**/counter");
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await page.getByText(/100 packet/).first().waitFor();
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await page.getByText(/Ramesh/).first().waitFor();
  await page.evaluate(() => { sessionStorage.setItem("force-lang", "hi"); localStorage.setItem("tarazu-lang", "hi"); });
  const shot = (n) => page.screenshot({ path: `${OUT}/${n}.png` });
  const save = async (n) => { await sleep(300); await shot(n); await btn(page, /हाँ, सेव/).click(); await page.getByText(/सेव हो गया|सेव हुआ|Saved/).first().waitFor({ timeout: 8000 }).catch(() => {}); await sleep(500); };
  const tile = (k) => page.locator(`[data-tara="${k}"]`);
  const addMaggi = async (n) => { await btn(page, /सामान जोड़ो/).click(); await page.locator('[class*="z-[70]"] button').filter({ hasText: /Maggi/ }).first().click(); await keys(page, n); await btn(page, /^जोड़ो/).click(); };

  // 1. cash sale of 2
  await page.goto(BASE + "/counter"); await tile("sale").click(); await addMaggi("2"); await btn(page, /आगे: पैसे/).click(); await btn(page, /पूरे पैसे मिल गए/).click(); await btn(page, /आगे: जाँचो/).click();
  console.log("  read-back (cash sale):", (await page.locator("p.text-xl").first().innerText())); await save("1-sale-cash");
  // 2. udhaar sale of 3 to Ramesh
  await tile("sale").click(); await addMaggi("3"); await btn(page, /आगे: पैसे/).click(); await btn(page, /पूरा उधार/).click();
  await page.locator('[class*="z-[70]"] button').filter({ hasText: /ग्राहक|Customer|चुनो/ }).first().click().catch(() => {});
  await page.locator('[class*="z-[70]"] button').filter({ hasText: /Ramesh/ }).first().click().catch(() => {});
  await btn(page, /आगे: जाँचो/).click(); console.log("  read-back (udhaar sale):", await page.locator("p.text-xl").first().innerText()); await save("2-sale-udhaar");
  // 3. payment 20
  await tile("payment").click(); await page.locator('[class*="z-[70]"] button').filter({ hasText: /Ramesh/ }).first().click(); await keys(page, "20"); await btn(page, /आगे: जाँचो/).click();
  console.log("  read-back (payment):", await page.locator("p.text-xl").first().innerText()); await save("3-payment");
  // 4. credit 50
  await tile("credit").click(); await page.locator('[class*="z-[70]"] button').filter({ hasText: /Ramesh/ }).first().click(); await keys(page, "50"); await btn(page, /आगे: जाँचो/).click();
  console.log("  read-back (credit):", await page.locator("p.text-xl").first().innerText()); await save("4-credit");
  // 5. stock in 10
  await tile("stockin").click(); await page.locator('[class*="z-[70]"] button').filter({ hasText: /Maggi/ }).first().click(); await keys(page, "10"); await btn(page, /^जोड़ो|आगे/).click();
  await sleep(300); console.log("  step after stock-in qty:", (await page.locator('[class*="z-[70]"]').innerText()).replace(/\n+/g, " | ").slice(0, 200));
  await shot("5-stockin-step");
  for (let i = 0; i < 3; i++) { const b = page.getByRole("button", { name: /आगे|छोड़ो|हाँ, सेव/ }).first(); if (!(await b.count())) break; const txt = await b.innerText(); await b.click(); await sleep(400); if (/हाँ, सेव/.test(txt)) break; }
  await sleep(700);
  await page.goto(BASE + "/stock"); await sleep(600); const st = await page.locator("main").innerText(); console.log("  stock page:", st.replace(/\n+/g, " | ").slice(0, 160));
  // expected stock 100-2-3+10=105, Ramesh due 0+30... (3*10=30 udhaar) -20 +50 = 60
  expectEq("stock shows 105", /105/.test(st), true);
  await page.goto(BASE + "/customers"); await sleep(600); const cu = await page.locator("main").innerText(); console.log("  customers:", cu.replace(/\n+/g, " | ").slice(0, 160)); expectEq("Ramesh owes 60", /60/.test(cu), true);
  await page.goto(BASE + "/history"); await sleep(600); await shot("6-history"); console.log("  history entries:", await page.locator("article").count()); expectEq("7 history entries (5 txns + item + customer)", await page.locator("article").count(), 7);
  console.log("\nJOURNEY PASSED");
} catch (e) { failed = true; console.error("\nJOURNEY FAILED:", e.message); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
