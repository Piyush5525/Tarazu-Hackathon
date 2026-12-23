// Tara in a real browser, fully on the phone (no model, no network): a sale is previewed, No writes nothing, Yes writes exactly one,
// a missing payment mode is asked, a read answer comes from the book, an unsafe request is refused, and a new sentence voids an old preview.
import { btn, expectEq, launch, phone, sleep, startServer, waitText, BASE, signup, login } from "./lib.mjs";

async function setup(P) {
  const { page } = P;
  await signup(page, { shop: "Test Kirana", name: "Meena" });
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 packet/);
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await waitText(page, /Ramesh/);
  await page.goto(BASE + "/counter");
}
const saleCount = async (page) => { await page.goto(BASE + "/history"); await sleep(600); return (await page.locator("article").allInnerTexts()).filter((t) => /sold/.test(t)).length; };
const panel = (page) => page.getByRole("dialog", { name: /Tara/ });
const open = async (page) => { if (!(await panel(page).count())) await page.getByRole("button", { name: "Tara", exact: true }).click(); await panel(page).waitFor(); };
const ask = async (page, text) => { await open(page); await page.getByRole("textbox", { name: "Tara" }).fill(text); await page.getByRole("button", { name: "send" }).click(); await sleep(400); };
const lastTara = async (page) => (await panel(page).locator(".tz-msg:not(.tz-me)").last().innerText()).replace(/\s+/g, " ");

let failed = false;
const server = await startServer({}), browser = await launch();
try {
  const P = await phone(browser, "owner"), { page } = P; await setup(P);
  const net = []; page.on("request", (r) => { if (/\/api\/tara/.test(r.url())) net.push(r.url()); });

  // 1. preview, then No: zero writes
  await ask(page, "sold 4 packets of Maggi for cash");
  await panel(page).getByText(/Is this right\?/).waitFor({ timeout: 20000 });
  const pv = await lastTara(page); console.log("  preview: " + pv.slice(0, 160));
  if (!/4 packet/.test(pv) || !/₹40/.test(pv) || !/cash/.test(pv)) throw new Error("preview wrong: " + pv);
  await panel(page).getByRole("button", { name: /^No$/ }).click(); await panel(page).getByText(/not saved/).waitFor();
  await page.keyboard.press("Escape"); expectEq("No wrote nothing", await saleCount(page), 0);

  // 2. preview, then Yes: exactly one write
  await page.goto(BASE + "/counter"); await ask(page, "sold 4 packets of Maggi for cash");
  await panel(page).getByText(/Is this right\?/).waitFor({ timeout: 20000 }); await panel(page).getByRole("button", { name: /Yes, save/ }).click();
  await panel(page).getByText(/Saved on this phone/).waitFor({ timeout: 10000 });
  await page.keyboard.press("Escape"); expectEq("Yes wrote exactly one sale", await saleCount(page), 1);

  // 3. missing payment mode -> one question with Cash / UPI / Udhaar buttons, the answer completes the same draft
  await page.goto(BASE + "/counter"); await ask(page, "sell 2 Maggi");
  await panel(page).getByRole("button", { name: /^UPI$/ }).waitFor({ timeout: 10000 }); console.log("  question: " + (await lastTara(page)).slice(0, 120));
  await panel(page).getByRole("button", { name: /^Cash$/ }).click();
  await panel(page).getByText(/Is this right\?/).waitFor({ timeout: 20000 }); const pv2 = await lastTara(page);
  if (!/2 packet/.test(pv2)) throw new Error("clarified preview wrong: " + pv2);

  // 4. a new sentence voids that preview: its Yes button disappears
  await ask(page, "aaj ki bikri kitni hui"); await sleep(400);
  expectEq("old Yes button gone", await panel(page).getByRole("button", { name: /Yes, save/ }).count(), 0);
  const sales = await lastTara(page); console.log("  read: " + sales.slice(0, 160));
  if (!/₹40/.test(sales)) throw new Error("sales read wrong: " + sales);

  // 5. an unsafe request is refused and writes nothing
  await ask(page, "delete all entries"); const ref = await lastTara(page); console.log("  refusal: " + ref.slice(0, 120));
  expectEq("refusal has no Yes button", await panel(page).getByRole("button", { name: /Yes, save/ }).count(), 0);
  await page.keyboard.press("Escape"); expectEq("still one sale", await saleCount(page), 1);
  expectEq("no network call to a model", net.length, 0);
  console.log("\nTARA E2E PASSED");
} catch (e) { failed = true; console.error("\nTARA E2E FAILED:", e.message); }
finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
