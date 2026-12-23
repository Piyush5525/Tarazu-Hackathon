// The computer layout (1366 px, Windows look) used with the keyboard only: Ctrl K finds an item and a customer and acts on the choice with
// Enter, Escape closes, Tab + Enter starts a sale, and the menu folds with Ctrl B. Made-up shop. Run: npm run build && node e2e/desktop-keys.mjs
import { BASE, btn, expectEq, launch, signup, sleep, startServer, waitText } from "./lib.mjs";
const server = await startServer(), browser = await launch(); let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, locale: "en-IN" }); await ctx.addInitScript(() => { try { localStorage.setItem("tarazu-lang", "en"); } catch {} });
  const p = await ctx.newPage(); await signup(p, { shop: "Desk Kirana", name: "Meena" });
  await p.goto(BASE + "/stock"); await btn(p, /^Item/).click(); await p.getByLabel("Item name").fill("Atta"); await p.getByLabel(/Selling price/).fill("50"); await p.getByLabel(/How many do you have now/).fill("40"); await btn(p, /Save item/).click(); await waitText(p, /40 packet/);
  await p.goto(BASE + "/customers"); await btn(p, /^New/).click(); await p.getByLabel("Name", { exact: true }).fill("Sita"); await btn(p, /Save customer/).click(); await waitText(p, /Sita/);
  await p.goto(BASE + "/counter"); await sleep(1500);
  expectEq("the computer layout is in use", await p.locator(".dw-search").count() > 0, true);
  const focusedIsInput = () => p.evaluate(() => document.activeElement?.tagName === "INPUT");
  // Ctrl K: the search box opens with the cursor in it; an item is found; Enter starts a sale of it
  await p.keyboard.press("Control+k"); await sleep(400); expectEq("Ctrl K opens the search with the cursor in it", await focusedIsInput(), true);
  await p.keyboard.type("Atta"); await sleep(400); await p.getByText(/40 packet left, sell it/).first().waitFor({ timeout: 5000 }); console.log("  ok  typing finds the item with its stock");
  await p.keyboard.press("Enter"); await sleep(800); const dlg = p.locator('[role="dialog"]').last(); await dlg.waitFor({ timeout: 5000 });
  expectEq("Enter on the item opens a sale", /Atta/.test(await dlg.innerText()), true);
  await p.keyboard.press("Escape"); await sleep(600); expectEq("Escape closes it", await p.locator('[role="dialog"]').count(), 0);
  // a customer
  await p.keyboard.press("Control+k"); await sleep(400); await p.keyboard.type("Sita"); await sleep(400); expectEq("the customer is found", await p.getByText(/Sita/).count() > 0, true);
  await p.keyboard.press("Escape"); await sleep(400); expectEq("Escape closes the search", await focusedIsInput(), false);
  // Tab to the Sale button and press Enter
  await p.goto(BASE + "/counter"); await sleep(1200); let reached = false;
  for (let i = 0; i < 60 && !reached; i++) { await p.keyboard.press("Tab"); reached = await p.evaluate(() => document.activeElement?.getAttribute("data-tara") === "sale"); }
  expectEq("the Sale button can be reached with Tab", reached, true);
  const ring = await p.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineStyle !== "none" || s.boxShadow !== "none"; }); expectEq("the focused button shows a focus mark", ring, true);
  await p.keyboard.press("Enter"); await sleep(800); expectEq("Enter on Sale opens the sale sheet", await p.locator('[role="dialog"]').count() > 0, true); await p.keyboard.press("Escape"); await sleep(500);
  // Ctrl B folds the menu and unfolds it again
  const w0 = await p.locator("nav").first().evaluate((n) => n.getBoundingClientRect().width); await p.keyboard.press("Control+b"); await sleep(700); const w1 = await p.locator("nav").first().evaluate((n) => n.getBoundingClientRect().width);
  expectEq("Ctrl B folds the menu (narrower)", w1 < w0, true); await p.keyboard.press("Control+b"); await sleep(700);
  console.log("\nDESKTOP KEYBOARD E2E PASSED");
} catch (e) { failed = true; console.error("\nDESKTOP KEYBOARD E2E FAILED:", e.message); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
