// Excel/CSV import through the real UI, production build, real server. Offline after load. Re-import must not double-post.
import { btn, expectEq, launch, phone, sleep, startServer, BASE } from "./lib.mjs";
import path from "node:path";
const fx = (n) => path.resolve("e2e/fixtures", n);
const server = await startServer(), browser = await launch(); let failed = false;
try {
  const { page, ctx } = await phone(browser, "import");
  await page.goto(BASE + "/"); await btn(page, /Start my shop/).click();
  await page.getByLabel("Shop name").fill("Test Kirana"); await page.getByLabel("Your name").fill("Meena"); await page.getByLabel(/Email or mobile/).fill("u"+Math.random().toString(36).slice(2)+"@mail.com"); await page.getByLabel(/Make a password/).fill("secret12"); await btn(page, /Continue/).click(); await page.waitForURL("**/counter");
  await page.goto(BASE + "/stock"); await sleep(600);
  await page.getByRole("link", { name: /Bring in Excel/ }).click(); await page.waitForURL("**/import");
  await ctx.setOffline(true); // everything below must work with the network off
  await page.locator('input[type=file]').setInputFiles(fx("stock.csv"));
  await btn(page, /My stock today/).click(); await sleep(500);
  const txt = await page.locator("main").innerText();
  console.log(txt.replace(/\n+/g, " | ").slice(0, 600));
  await page.screenshot({ path: "docs/screenshots/lite-import-preview.png" });
  expectEq("2 ready", /2\s*\n?\s*Ready/.test(txt), true);
  expectEq("1 already there (second Maggi)", /1\s*\n?\s*Already there/.test(txt), true);
  expectEq("1 cannot read (Namak x)", /1\s*\n?\s*Cannot read/.test(txt), true);
  await btn(page, /Continue with 2 rows/).click();
  expectEq("read-back says not a sale", /This is not a sale/.test(await page.locator("main").innerText()), true);
  // nothing written yet
  await page.goto(BASE + "/stock"); await sleep(500);
  expectEq("no items before yes", /No items yet/.test(await page.locator("main").innerText()), true);
  await page.goto(BASE + "/import"); await page.locator('input[type=file]').setInputFiles(fx("stock.csv")); await btn(page, /My stock today/).click(); await btn(page, /Continue with 2 rows/).click();
  await btn(page, /Yes, save/).click(); await page.getByText(/Done\. 2 entries saved/).waitFor({ timeout: 15000 });
  await page.goto(BASE + "/stock"); await sleep(600);
  let s = await page.locator("main").innerText(); console.log(s.replace(/\n+/g, " | ").slice(0, 300));
  expectEq("sugar 12.5 kg in stock", /12\.5 kg/.test(s), true); expectEq("maggi 24 packet", /24 packet/.test(s), true);
  // the SAME file again: nothing is ready, so nothing can double-post
  await page.goto(BASE + "/import"); await page.locator('input[type=file]').setInputFiles(fx("stock.csv")); await btn(page, /My stock today/).click(); await sleep(500);
  expectEq("re-import: 0 ready", /0\s*\n?\s*Ready/.test(await page.locator("main").innerText()), true);
  // dues, never a sale
  await page.locator('input[type=file]').setInputFiles(fx("dues.csv")); await btn(page, /Old udhaar balances/).click(); await sleep(400);
  await btn(page, /Continue with 2 rows/).click(); await btn(page, /Yes, save/).click(); await page.getByText(/Done\. 2 entries saved/).waitFor({ timeout: 15000 });
  await page.goto(BASE + "/customers"); await sleep(600);
  s = await page.locator("main").innerText(); console.log(s.replace(/\n+/g, " | ").slice(0, 300));
  expectEq("owed total ₹1,050", /₹1,050/.test(s), true);
  await page.goto(BASE + "/insights"); await sleep(600);
  expectEq("imports are not sales: no revenue", !/₹1,050|₹30\b/.test((await page.locator("main").innerText()).split("Who owes")[0]), true);
  console.log("\nIMPORT E2E PASSED");
} catch (e) { failed = true; console.error("\nIMPORT E2E FAILED:", e.message); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
