// "Report" page against 12 days of real entries made through the UI with the phone clock moved back (display clock only; causality never uses it).
import { btn, expectEq, keys, launch, phone, sleep, startServer, BASE } from "./lib.mjs";
const server = await startServer(), browser = await launch(); let failed = false;
const DAY = 86_400_000, NOW = Date.now();
try {
  const { page } = await phone(browser, "insights");
  const at = (d) => page.clock.setFixedTime(NOW - d * DAY);
  await at(12);
  await page.goto(BASE + "/"); await btn(page, /Start my shop/).click();
  await page.getByLabel("Shop name").fill("Test Kirana"); await page.getByLabel("Your name").fill("Meena"); await page.getByLabel(/Email or mobile/).fill("u"+Math.random().toString(36).slice(2)+"@mail.com"); await page.getByLabel(/Make a password/).fill("secret12"); await btn(page, /Continue/).click(); await page.waitForURL("**/counter");
  for (const [n, r, c] of [["Maggi", "10", "40"], ["Biscuit", "5", "40"]]) {
    await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
    await page.getByLabel("Item name").fill(n); await page.getByLabel(/Selling price/).fill(r); await page.getByLabel(/How many do you have now/).fill(c); await btn(page, /Save item/).click(); await page.getByText(new RegExp(c + " ")).first().waitFor();
  }
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await page.getByLabel(/Old balance/).fill("500"); await btn(page, /Save customer/).click(); await page.getByText(/Ramesh/).first().waitFor();
  const sell = async (item, n) => {
    await page.goto(BASE + "/counter"); await page.locator('[data-tara="sale"]').click();
    await btn(page, /Add item/).click(); await page.locator('[class*="z-[70]"] button').filter({ hasText: new RegExp(item) }).first().click(); await keys(page, String(n)); await btn(page, /^Add$/).click();
    await btn(page, /Next: payment/).click(); await btn(page, /All paid now/).click(); await btn(page, /Next: check/).click(); await btn(page, /Yes, save/).click(); await sleep(500);
  };
  await at(11); await sell("Biscuit", 2);
  for (let d = 10; d >= 1; d--) { await at(d); await sell("Maggi", 3); }
  await at(0); await page.goto(BASE + "/insights"); await sleep(800);
  const txt = await page.locator("main").innerText(); console.log(txt.replace(/\n+/g, " | ").slice(0, 700));
  await page.screenshot({ path: "docs/screenshots/ps3-report.png" });
  expectEq("best seller is Maggi", /Selling well[\s\S]*1\. Maggi/.test(txt), true);
  expectEq("Maggi may run out", /May run out soon[\s\S]*Maggi/.test(txt), true);
  expectEq("Ramesh listed as owing ₹500", /Who owes you[\s\S]*Ramesh[\s\S]*₹500/.test(txt), true);
  expectEq("last 7 days = 6 sales x ₹30 = ₹180", /₹180/.test(txt), true);
  console.log("\nINSIGHTS E2E PASSED");
} catch (e) { failed = true; console.error("\nINSIGHTS E2E FAILED:", e.message); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
