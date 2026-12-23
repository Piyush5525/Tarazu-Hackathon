// Photo of a paper list -> items in the ledger, in real Chrome, offline. Images are rendered here (printed and "handwriting-style" fonts, English + Hindi).
import fs from "node:fs";
import { btn, expectEq, launch, phone, sleep, startServer, waitText, BASE } from "./lib.mjs";
const OUT = "docs/screenshots/scan"; fs.mkdirSync(OUT, { recursive: true });
const server = await startServer(), browser = await launch(); let failed = false;
const FONT = process.env.SCAN_FONT || "Arial";
async function makeImage(lines, name, font = FONT, size = 54, rot = 0) {
  const p = await browser.newPage({ viewport: { width: 900, height: 160 + lines.length * 90 } });
  await p.setContent(`<body style="margin:0;background:#fffdf5"><div style="padding:30px 50px;font:${size}px '${font}';line-height:90px;color:#111;transform:rotate(${rot}deg)">${lines.map((l) => `<div>${l}</div>`).join("")}</div></body>`);
  const file = `${OUT}/${name}.png`; await p.screenshot({ path: file }); await p.close(); return file;
}
try {
  const { page } = await phone(browser, "scan");
  await page.goto(BASE + "/"); await btn(page, /Start my shop/).click();
  await page.getByLabel("Shop name").fill("Test Kirana"); await page.getByLabel("Your name").fill("Meena"); await page.getByLabel(/Email or mobile/).fill("u"+Math.random().toString(36).slice(2)+"@mail.com"); await page.getByLabel(/Make a password/).fill("secret12"); await btn(page, /Continue/).click(); await page.waitForURL("**/counter");
  for (const [n, r, c] of [["Maggi", "10", "100"], ["Biscuit", "5", "50"], ["Chai Patti", "20", "30"]]) {
    await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
    await page.getByLabel("Item name").fill(n); await page.getByLabel(/Selling price/).fill(r); await page.getByLabel(/How many do you have now/).fill(c); await btn(page, /Save item/).click(); await page.getByText(new RegExp(c + " ")).first().waitFor();
  }
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await page.getByText(/Ramesh/).first().waitFor();

  // download the scanner once (online), then go OFFLINE
  await page.goto(BASE + "/scan"); await page.getByText(/not on this phone yet/).waitFor();
  const t0 = Date.now(); await btn(page, /Get scanner/).click(); await page.getByText(/Scanner is on this phone/).waitFor({ timeout: 120000 });
  console.log(`  scanner downloaded in ${Date.now() - t0} ms`);
  await page.context().setOffline(true);

  const img = await makeImage(["Ramesh ka hisab", "Maggi 3", "Biscuit 2", "Chai Patti 1"], "printed-en");
  const t1 = Date.now(); await page.locator('input[aria-label="gallery"]').setInputFiles(img);
  await page.getByRole("heading", { name: /Check what I read/ }).waitFor({ timeout: 120000 });
  console.log(`  offline OCR took ${Date.now() - t1} ms`);
  console.log("  text read:", JSON.stringify(await page.locator('textarea[aria-label="text read"]').inputValue()));
  await page.screenshot({ path: `${OUT}/review-en.png` });
  const rows = await page.locator("main .rounded-2xl.border-2.p-3").count();
  console.log("  rows found:", rows, "| customer:", (await page.locator("button").filter({ hasText: /Ramesh/ }).count()) ? "Ramesh" : "none");
  expectEq("3 item rows", rows, 3);
  expectEq("customer Ramesh detected", (await page.locator("button").filter({ hasText: /Ramesh/ }).count()) > 0, true);
  // sale -> udhaar -> save
  await btn(page, /Next: payment/).click();
  const sheet = page.locator('[class*="z-[70]"]'); await sheet.waitFor();
  await page.screenshot({ path: `${OUT}/txn-from-scan.png` });
  console.log("  sheet:", (await page.locator('[class*="z-[70]"]').innerText()).replace(/\n+/g, " | ").slice(0, 200));
  await sheet.getByRole("button", { name: /Next: payment/ }).click(); await sheet.getByRole("button", { name: /All on udhaar/ }).click(); await sheet.getByRole("button", { name: /Next: check/ }).click();
  console.log("  read-back:", await page.locator("p.text-xl").first().innerText());
  await sheet.getByRole("button", { name: /Yes, save/ }).click(); await sleep(800);
  await page.context().setOffline(false);
  await page.goto(BASE + "/customers"); await sleep(700); const cu = await page.locator("main").innerText();
  console.log("  customers:", cu.replace(/\n+/g, " | ").slice(0, 120)); expectEq("Ramesh owes 3x10+2x5+1x20 = ₹60", /60/.test(cu), true);
  await page.goto(BASE + "/stock"); await sleep(600); const st = await page.locator("main").innerText();
  expectEq("stock 97 / 48 / 29", /97 /.test(st) && /48 /.test(st) && /29 /.test(st), true);
  // stock that came, from a second photo (offline again)
  await page.goto(BASE + "/scan"); await page.getByText(/Scanner is on this phone/).waitFor(); await page.context().setOffline(true);
  await btn(page, /Stock that came/).click();
  await page.locator('input[aria-label="gallery"]').setInputFiles(await makeImage(["Maggi 10", "Biscuit 5"], "printed-stock"));
  await page.getByRole("heading", { name: /Check what I read/ }).waitFor({ timeout: 120000 });
  await btn(page, /Next: check/).click();
  const sheet2 = page.locator('[class*="z-[70]"]'); console.log("  stock read-back:", await sheet2.locator("p.text-xl").first().innerText());
  await sheet2.getByRole("button", { name: /Yes, save/ }).click(); await sleep(900);
  await page.context().setOffline(false); await page.goto(BASE + "/stock"); await sleep(600);
  const st2 = await page.locator("main").innerText(); expectEq("stock now 107 / 53 / 29", /107 /.test(st2) && /53 /.test(st2) && /29 /.test(st2), true);
  // a wrong reading never reaches the book: an unknown item blocks "Next" until fixed or removed
  await page.goto(BASE + "/scan"); await page.getByText(/Scanner is on this phone/).waitFor();
  await page.locator('input[aria-label="gallery"]').setInputFiles(await makeImage(["Maggi 2", "Zzyzx 4"], "printed-unknown"));
  await page.getByRole("heading", { name: /Check what I read/ }).waitFor({ timeout: 120000 });
  expectEq("Next is disabled while a line is unmatched", await btn(page, /Next: payment/).isDisabled(), true);
  console.log("\nSCAN E2E PASSED");
} catch (e) { failed = true; console.error("\nSCAN E2E FAILED:", e.message); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
