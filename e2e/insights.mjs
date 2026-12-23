// "Report" page against 12 days of real entries made through the UI with the phone clock moved back (display clock only; causality never uses it).
import { btn, expectEq, keys, launch, phone, sleep, startServer, BASE, signup, login } from "./lib.mjs";
const server = await startServer(), browser = await launch(); let failed = false;
const DAY = 86_400_000, NOW = Date.now();
try {
  const { page } = await phone(browser, "insights");
  const at = (d) => page.clock.setFixedTime(NOW - d * DAY);
  await at(12);
  await signup(page, { shop: "Test Kirana", name: "Meena" });
  for (const [n, r, c] of [["Maggi", "10", "40"], ["Biscuit", "5", "40"]]) {
    await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
    await page.getByLabel("Item name").fill(n); await page.getByLabel(/Selling price/).fill(r); await page.getByLabel(/How many do you have now/).fill(c); await btn(page, /Save item/).click(); await page.getByText(new RegExp(c + " ")).first().waitFor();
  }
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await page.getByLabel(/Old balance/).fill("500"); await btn(page, /Save customer/).click(); await page.getByText(/Ramesh/).first().waitFor();
  const sell = async (item, n) => {
    await page.goto(BASE + "/counter"); await page.locator('[data-tara="sale"]').click();
    await btn(page, /Add item/).click(); await page.locator('[class*="z-[70]"] button').filter({ hasText: new RegExp(item) }).first().click(); await keys(page, String(n)); await btn(page, /^Add$/).click();
    await btn(page, /Next: payment/).click(); await btn(page, /^Cash$/).click(); await btn(page, /Next: check/).click(); await btn(page, /Yes, save/).click(); await sleep(500);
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
  // System A with real history: 7 / 15 / 30-day estimates rise with the days, are called estimates, and the pace is counted from sales
  const exp = page.locator('section[aria-label="expected sales"]'); await exp.getByText(/≈/).first().waitFor({ timeout: 40000 });
  const guess = async (d) => { await exp.getByRole("radio", { name: d + " days" }).click(); await sleep(200); return Number(/Maggi[\s\S]*?≈ (\d+) packet/.exec(await exp.innerText())?.[1]); };
  const g7 = await guess(7), g15 = await guess(15), g30 = await guess(30); console.log("  Maggi estimates:", g7, g15, g30);
  expectEq("estimates rise from 7 to 15 to 30 days", g7 > 0 && g7 < g15 && g15 < g30, true);
  expectEq("they are called estimates", /estimate[\s\S]*not a promise/.test(await exp.innerText()), true);
  console.log("\nINSIGHTS E2E PASSED");
} catch (e) { failed = true; console.error("\nINSIGHTS E2E FAILED:", e.message); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
