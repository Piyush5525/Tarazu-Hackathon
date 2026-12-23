// Barcode counter in real Chrome, offline after the first visit: a typed barcode (no camera in headless Chrome), an unknown code with a
// public-catalogue suggestion that must be confirmed, a code linked to an existing item, a repeat scan, then a CASH sale and stock-in.
// Codes: 8901491002905 (Kurkure) and 8901058000290 (maggi) are in the bundled Open Food Facts snapshot; 8901063010321 is not.
import { btn, expectEq, launch, phone, sleep, startServer, waitText, BASE, signup } from "./lib.mjs";

const server = await startServer(), browser = await launch(); let failed = false;
const typeCode = async (page, code) => {
  await btn(page, /No barcode/).click(); await page.getByPlaceholder(/Item name or barcode number/).fill(code);
  await page.getByRole("button", { name: /Use this barcode number|^Add / }).first().click(); await sleep(300);
};
const stockOf = async (page, name) => { await page.goto(BASE + "/stock"); await sleep(700); const t = (await page.locator("main").innerText()).replace(/\s+/g, " "); return (t.match(new RegExp(name + " ₹[\\d,.]+ / packet (\\d+) packet", "i")) || [])[1]; };
try {
  const { page } = await phone(browser, "scan");
  await signup(page, { shop: "Test Kirana", name: "Meena" });
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 packet/);

  // first visit online so the service worker keeps the app, the decoder and the product list; then OFFLINE for the rest
  await page.goto(BASE + "/scan"); await page.getByText(/Ready to scan/).waitFor(); await sleep(4000);
  await page.context().setOffline(true); await page.reload(); await page.getByText(/Ready to scan/).waitFor({ timeout: 30000 });
  console.log("  offline: scan page loaded");

  // 1. unknown code that the public list knows: a suggestion, not a save
  await typeCode(page, "8901491002905");
  await page.getByText(/New barcode\. Which item is it\?/).waitFor();
  await page.getByText(/The public product list says this may be/).waitFor({ timeout: 20000 });
  const sug = (await page.locator(".tz-basket").innerText()).replace(/\s+/g, " "); console.log("  suggestion: " + (sug.match(/may be: ?[^·]*/) || [""])[0]);
  expectEq("suggestion names Kurkure", /Kurkure/.test(sug), true);
  expectEq("ODbL credit shown", /Open Food Facts · ODbL/.test(sug), true);
  await btn(page, /Yes, make it a new item/).click();
  expectEq("name prefilled from the list, still editable", await page.getByLabel("Item name").inputValue(), "Kurkure");
  await page.getByLabel(/Selling price/).fill("20"); await page.getByLabel(/How many do you have now/).fill("50"); await btn(page, /Save item/).click();
  await page.getByText(/Kurkure/).first().waitFor(); await sleep(400);

  // 2. a code for an item the shop already has: the person picks it; the public name is not applied
  await typeCode(page, "8901058000290");
  await page.getByText(/New barcode\. Which item is it\?/).waitFor();
  await page.locator(".tz-choose button").filter({ hasText: /^Maggi$/ }).first().click();
  await page.getByText(/This barcode will always open Maggi/).waitFor(); // one tap no longer links a barcode for ever
  await btn(page, /Yes, save/).click(); await sleep(400);

  // 3. the same code again opens Maggi straight away (one more packet)
  await typeCode(page, "8901058000290"); await sleep(300);
  const basket = (await page.locator(".tz-basket").innerText()).replace(/\s+/g, " "); console.log("  basket: " + basket.slice(0, 140));
  expectEq("2 items in the basket", /2 items/.test(basket), true);

  // 3b. the reported fault: a packet of one item kept opening another. 8901725118914 is a Bingo Tedhe Medhe packet in the public list.
  const maggiCount = async () => Number(((await page.locator(".tz-line").filter({ hasText: "Maggi" }).locator(".tz-count strong").innerText()) || "0").trim());
  const tapMaggi = () => page.locator(".tz-choose button").filter({ hasText: /^Maggi$/ }).first().click();
  await typeCode(page, "8901725118914"); await page.getByText(/The public product list says this may be/).waitFor({ timeout: 20000 });
  await tapMaggi(); await page.getByText(/Careful\. The public list says this barcode is .*(Tedhe|Bingo).*, not Maggi/i).waitFor(); console.log("  warned before linking to the wrong item");
  await btn(page, /No, change/).click(); await sleep(400);
  expectEq("nothing was linked or added", await page.getByText(/New barcode\. Which item is it\?/).count(), 1);
  await tapMaggi(); await btn(page, /Yes, save/).click(); await sleep(500); expectEq("Maggi in the basket after a wrong link", await maggiCount(), 3);
  await page.locator(".tz-line").filter({ hasText: "Maggi" }).getByRole("button", { name: /Wrong item/ }).click(); await btn(page, /It is something else/).click(); await sleep(600);
  expectEq("taking the code off asks which item it is", await page.getByText(/New barcode\. Which item is it\?/).count(), 1);
  await btn(page, /Skip this one/).click(); expectEq("the wrong scan was taken back", await maggiCount(), 2);
  // an OLD wrong link, made before this warning existed: the next scan questions it
  await typeCode(page, "8901725118914"); await tapMaggi(); await page.getByText(/This barcode will always open|Careful/).waitFor(); await btn(page, /Yes, save/).click(); await sleep(500);
  await page.evaluate(() => localStorage.removeItem("tarazu-barcode-right")); await typeCode(page, "8901725118914");
  await page.getByText(/Your shop opens Maggi for this barcode, but the public list says/).waitFor({ timeout: 10000 }); await btn(page, /No, change/).click(); await sleep(600);
  await btn(page, /Skip this one/).click(); await page.getByRole("button", { name: "Fewer Maggi" }).click(); await sleep(200); expectEq("Maggi back to 2", await maggiCount(), 2);
  // a number typed with one wrong digit
  await btn(page, /No barcode/).click(); await page.getByPlaceholder(/Item name or barcode number/).fill("8901725118915");
  await page.getByText(/The last digit does not fit this number/).waitFor(); console.log("  wrong last digit noticed"); await page.keyboard.press("Escape"); await sleep(400);

  // 4. a code nobody knows: no suggestion, nothing guessed
  await typeCode(page, "8901063010321"); await page.getByText(/New barcode\. Which item is it\?/).waitFor(); await sleep(1500);
  expectEq("no suggestion for an unknown code", await page.getByText(/The public product list says/).count(), 0);
  await btn(page, /Skip this one/).click();

  // 5. sell the basket for CASH
  await page.locator(".tz-next button").click();
  await btn(page, /Next: payment/).click(); await btn(page, /^Cash$/).click(); await btn(page, /Next: check/).click();
  const say = await page.locator("p.text-xl").first().innerText(); console.log("  read-back: " + say);
  expectEq("read-back says cash", /by cash/.test(say), true);
  await btn(page, /Yes, save/).click(); await waitText(page, /Saved on this phone/);
  expectEq("Maggi stock 98", await stockOf(page, "Maggi"), "98");
  expectEq("Kurkure stock 49", await stockOf(page, "Kurkure"), "49");
  await page.context().setOffline(false);
  console.log("\nSCAN E2E PASSED");
} catch (e) { failed = true; console.error("\nSCAN E2E FAILED:", e.message); }
finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
