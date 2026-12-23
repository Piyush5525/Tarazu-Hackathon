// Tara in a real browser: real local-model inference, preview, cancel (zero writes), confirm (one write), and honest fallback when the model is off.
import { btn, expectEq, launch, phone, sleep, startServer, waitText, BASE } from "./lib.mjs";
const run = async (extraEnv, label, fn) => {
  const server = await startServer(extraEnv), browser = await launch();
  try { const P = await phone(browser, "owner"); await setup(P); await fn(P); } finally { await browser.close(); server.stop(); }
  console.log(`  done: ${label}`);
};
async function setup(P) {
  const { page } = P;
  await page.goto(BASE + "/"); await btn(page, /Start my shop/).click();
  await page.getByLabel("Shop name").fill("Test Kirana"); await page.getByLabel("Your name").fill("Meena"); await page.getByLabel(/Email or mobile/).fill("u"+Math.random().toString(36).slice(2)+"@mail.com"); await page.getByLabel(/Make a password/).fill("secret12"); await btn(page, /Continue/).click(); await page.waitForURL("**/counter");
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 packet/);
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await waitText(page, /Ramesh/);
  await page.goto(BASE + "/counter");
}
const saleCount = async (page) => { await page.goto(BASE + "/history"); await sleep(600); return (await page.locator("article").allInnerTexts()).filter((t) => /sold/.test(t)).length; };
const ask = async (page, text, model) => {
  await page.getByRole("button", { name: "Tara", exact: true }).click(); await page.getByRole("checkbox").setChecked(!!model);
  await page.getByRole("textbox", { name: "Tara" }).fill(text); await page.getByRole("button", { name: "send" }).click();
};
let failed = false;
try {
  await run({}, "model online", async ({ page }) => {
    await ask(page, "Ramesh bhaiya ke khaate mein teen packet Maggi likh dena", true);
    await page.getByText(/Is this right\?/).waitFor({ timeout: 90000 }); const say = await page.locator("p.text-xl").first().innerText(); console.log("  preview: " + say);
    if (!/3 packet/.test(say) || !/Ramesh/.test(say) || !/₹30/.test(say)) throw new Error("preview wrong: " + say);
    await btn(page, /No, change/).click(); await page.getByRole("button", { name: "Tara", exact: true }).click().catch(() => {}); console.log("  panel: " + ((await page.locator("body").innerText()).match(/understood by[^\n]*|rules[^\n]*/) || ["(no source label found)"])[0]); expectEq("cancel wrote nothing", await saleCount(page), 0);
    await page.goto(BASE + "/counter"); await ask(page, "Ramesh bhaiya ke khaate mein teen packet Maggi likh dena", true);
    await page.getByText(/Is this right\?/).waitFor({ timeout: 90000 }); await btn(page, /Yes, save/).click(); await waitText(page, /Saved on this phone/);
    expectEq("confirm wrote exactly one sale", await saleCount(page), 1);
  });
  await run({ OLLAMA_BASE_URL: "http://127.0.0.1:9" }, "model off: honest fallback", async ({ page }) => {
    await ask(page, "Ramesh bhaiya ke khaate mein teen packet Maggi likh dena", true);
    await page.getByText(/Is this right\?/).waitFor({ timeout: 30000 });
    await page.keyboard.press("Escape"); await page.getByRole("button", { name: "Tara", exact: true }).click();
    await page.getByText(/local model is not available/).waitFor({ timeout: 10000 });
    await page.getByText(/language model unavailable/).first().waitFor({ timeout: 10000 });
    console.log("  fallback message shown; rules-only status labelled");
  });
  console.log("\nTARA E2E PASSED");
} catch (e) { failed = true; console.error("\nTARA E2E FAILED:", e.message); }
process.exit(failed ? 1 : 0);
