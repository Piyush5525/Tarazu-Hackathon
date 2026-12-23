// Real-browser judge scenario: two isolated browser profiles (separate IndexedDB), a real production server with SQLite, real offline mode.
// Run:  npm run build && node e2e/judge.mjs
import { btn, expectEq, keys, launch, phone, sleep, startServer, waitText, BASE } from "./lib.mjs";

const server = await startServer(); const browser = await launch();
const t0 = Date.now(); const log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
try {
  const O = await phone(browser, "owner"), H = await phone(browser, "helper");
  const stockOf = async (P) => { await P.page.goto(BASE + "/stock"); await waitText(P.page, /Maggi/); const t = await P.page.locator("button", { hasText: "Maggi" }).first().innerText(); return Number(/(-?\d+) packet/.exec(t)?.[1]); };
  const dueOf = async (P) => { await P.page.goto(BASE + "/customers"); await waitText(P.page, /Ramesh/); const t = await P.page.locator("button", { hasText: "Ramesh" }).first().innerText(); return Number(/₹([\d,]+)/.exec(t)?.[1].replace(/,/g, "")); };

  // ---- owner creates the shop, item and customer through the real UI ----
  await O.page.goto(BASE + "/"); await btn(O.page, /Start my shop/).click();
  await O.page.getByLabel("Shop name").fill("Gupta Kirana"); await O.page.getByLabel("Your name").fill("Meena"); await O.page.getByLabel(/Email or mobile/).fill("u"+Math.random().toString(36).slice(2)+"@mail.com"); await O.page.getByLabel(/Make a password/).fill("secret12"); await O.page.getByLabel("Name of this phone").fill("Owner phone");
  await btn(O.page, /Continue/).click(); await O.page.waitForURL("**/counter");
  await O.page.goto(BASE + "/stock"); await btn(O.page, /^Item/).click();
  await O.page.getByLabel("Item name").fill("Maggi"); await O.page.getByLabel(/Selling price/).fill("10"); await O.page.getByLabel(/How many do you have now/).fill("100");
  await btn(O.page, /Save item/).click(); await waitText(O.page, /100 packet/);
  await O.page.goto(BASE + "/customers"); await btn(O.page, /^New/).click();
  await O.page.getByLabel("Name", { exact: true }).fill("Ramesh"); await O.page.getByLabel(/Old balance/).fill("1000"); await btn(O.page, /Save customer/).click(); await waitText(O.page, /Ramesh/);
  log("owner: shop, Maggi x100 @10, Ramesh owes 1000");

  // ---- owner adds the helper; the helper logs in with the password ----
  await O.page.goto(BASE + "/devices");
  await O.page.getByLabel("Helper's name").fill("Raju"); await O.page.getByLabel(/Helper's email or mobile/).fill("raju@mail.com"); await O.page.getByLabel(/Password for the helper/).fill("raju-pass");
  await btn(O.page, /Save helper/).click(); await waitText(O.page, /can now log in/);
  await H.page.goto(BASE + "/");
  await H.page.getByLabel(/Email or mobile number/).fill("raju@mail.com"); await H.page.getByLabel(/^Password/).fill("raju-pass");
  await btn(H.page, /^Log in$/).click(); await H.page.waitForURL("**/counter");
  const replay = await H.page.evaluate(async () => (await fetch("/api/shop/join", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status);
  expectEq("old invite/join route is gone (404)", replay, 404);
  await sleep(2500);
  expectEq("initial: helper sees Maggi", await stockOf(H), 100); expectEq("initial: helper sees Ramesh due", await dueOf(H), 1000);
  expectEq("initial: owner sees Maggi", await stockOf(O), 100); expectEq("initial: owner sees Ramesh due", await dueOf(O), 1000);
  // let the service worker finish precaching before cutting the network
  await O.page.goto(BASE + "/counter"); await H.page.goto(BASE + "/counter");
  for (const P of [O, H]) await P.page.waitForFunction(async () => { const r = await navigator.serviceWorker?.getRegistration(); return !!r?.active && (await caches.keys()).length > 0; }, null, { timeout: 30000 });
  await sleep(3000);

  // ---- both phones lose connectivity ----
  await O.ctx.setOffline(true); await H.ctx.setOffline(true);
  const sale = async (P, qty, customer, how) => {
    await P.page.goto(BASE + "/counter"); await btn(P.page, /^Sale/).click();
    await btn(P.page, /Add item/).click(); await btn(P.page, /Maggi/).click(); await keys(P.page, qty); await btn(P.page, /^Add$/).click();
    await btn(P.page, /Next: payment/).click();
    if (customer) { await btn(P.page, /Customer/).click(); await btn(P.page, /Ramesh/).click(); }
    await btn(P.page, how).click(); await btn(P.page, /Next: check/).click(); await btn(P.page, /Yes, save/).click(); await waitText(P.page, /Saved on this phone/);
  };
  await sale(O, "10", true, /All on udhaar/);
  await sale(H, "20", false, /All paid now/);
  await H.page.goto(BASE + "/counter"); await btn(H.page, /Payment received/).click(); await btn(H.page, /Ramesh/).click(); await keys(H.page, "300"); await btn(H.page, /Next: check/).click(); await btn(H.page, /Yes, save/).click(); await waitText(H.page, /Saved on this phone/);
  expectEq("offline owner stock", await stockOf(O), 90); expectEq("offline owner due", await dueOf(O), 1100);
  expectEq("offline helper stock", await stockOf(H), 80); expectEq("offline helper due", await dueOf(H), 700);

  // ---- restart while isolated: close the page entirely and open again ----
  await O.page.close(); await H.page.close(); O.page = await O.ctx.newPage(); H.page = await H.ctx.newPage();
  expectEq("restart offline: owner stock", await stockOf(O), 90); expectEq("restart offline: helper due", await dueOf(H), 700);

  // ---- helper reconnects first ----
  await H.ctx.setOffline(false); await H.page.goto(BASE + "/history"); await btn(H.page, /Sync now|Syncing/).click().catch(() => {}); await sleep(3000);
  await O.ctx.setOffline(false); await O.page.goto(BASE + "/devices"); await btn(O.page, /Sync now/).click(); await sleep(3500);
  await btn(H.page, /Sync now/).click().catch(() => {}); await H.page.goto(BASE + "/devices"); await btn(H.page, /Sync now/).click(); await sleep(3500);
  for (const P of [O, H]) { expectEq(`converged stock ${P.name}`, await stockOf(P), 70); expectEq(`converged due ${P.name}`, await dueOf(P), 800); }
  // "what changed and who changed it": each phone is told what the OTHER person added, by name
  for (const [P, other] of [[O, "Raju"], [H, "Meena"]]) {
    await P.page.goto(BASE + "/counter"); await P.page.getByLabel("what changed").waitFor({ timeout: 10000 });
    const banner = await P.page.getByLabel("what changed").innerText(); if (!banner.includes(other)) throw new Error(`${P.name} banner should name ${other}: ${banner}`);
    log(`${P.name} sees: "${banner.split("\n")[0]}"`);
  }
  await O.page.goto(BASE + "/history"); await O.page.locator("article").first().waitFor(); const hist = await O.page.locator("article").allInnerTexts();
  if (process.env.DEBUG_E2E) console.log(hist.join("\n---\n"));
  expectEq("sale by Raju appears once", hist.filter((x) => /Raju sold 20/.test(x)).length, 1);
  expectEq("payment appears once", hist.filter((x) => /Ramesh paid ₹300/.test(x)).length, 1);
  await O.page.goto(BASE + "/owner"); await btn(O.page, /^All/).click(); const ov = await O.page.innerText("main");
  if (!/₹300/.test(ov) || !/₹500/.test(ov)) throw new Error("owner overview missing sales 300 / cash 500:\n" + ov);
  log("owner overview shows Sales ₹300, Cash collected ₹500");
  await O.page.screenshot({ path: "docs/screenshots/ps3-owner-overview.png" });

  // ---- competing absolute edits ----
  await O.ctx.setOffline(true); await H.ctx.setOffline(true);
  const count = async (P, n) => { await P.page.goto(BASE + "/stock"); await P.page.locator("button", { hasText: "Maggi" }).first().click(); await btn(P.page, /I counted/).click(); await keys(P.page, n); await btn(P.page, /^Next$/).click(); await btn(P.page, /Yes, save/).click(); await sleep(400); };
  const setBal = async (P, n) => { await P.page.goto(BASE + "/customers"); await P.page.locator("button", { hasText: "Ramesh" }).first().click(); await btn(P.page, /Correct balance/).click(); await keys(P.page, n); await btn(P.page, /^Next$/).click(); await btn(P.page, /Yes, save/).click(); await sleep(400); };
  await count(O, "68"); await setBal(O, "750"); await count(H, "69"); await setBal(H, "780");
  await O.ctx.setOffline(false); await H.ctx.setOffline(false);
  for (const P of [O, H]) { await P.page.goto(BASE + "/devices"); await btn(P.page, /Sync now/).click(); await sleep(3000); }
  await O.page.goto(BASE + "/devices"); await btn(O.page, /Sync now/).click(); await sleep(2500);
  await O.page.goto(BASE + "/review"); await waitText(O.page, /Last figure everyone agrees on/);
  const cards = await O.page.locator("article").allInnerTexts();
  expectEq("two open conflicts", cards.filter((c) => /Decide/.test(c)).length, 2);
  if (!/Meena/.test(cards.join()) || !/Raju/.test(cards.join())) throw new Error("conflict cards must name both actors");
  await O.page.screenshot({ path: "docs/screenshots/ps3-review-conflicts.png", fullPage: true });
  await H.page.goto(BASE + "/review"); await waitText(H.page, /Only the owner can decide/);
  expectEq("helper cannot decide (no Decide button)", await H.page.getByRole("button", { name: /^Decide/ }).count(), 0);
  // owner verifies 69 and 750
  const decide = async (idx, pickRe) => { await O.page.goto(BASE + "/review"); await O.page.getByRole("button", { name: /^Decide/ }).nth(idx).click(); await btn(O.page, pickRe).click(); await O.page.getByLabel(/Why this figure/).fill("recount together"); await btn(O.page, /Yes, save/).click(); await sleep(600); };
  await O.page.goto(BASE + "/review");
  const first = await O.page.locator("article").first().innerText();
  if (/Maggi/.test(first)) { await decide(0, /This is right: 69/); await decide(0, /This is right: ₹750/); } else { await decide(0, /This is right: ₹750/); await decide(0, /This is right: 69/); }
  await btn(O.page, /Sync now|Syncing/).click().catch(() => {}); await O.page.goto(BASE + "/devices"); await btn(O.page, /Sync now/).click(); await sleep(2500);
  await H.page.goto(BASE + "/devices"); await btn(H.page, /Sync now/).click(); await sleep(3000);
  for (const P of [O, H]) { expectEq(`resolved stock ${P.name}`, await stockOf(P), 69); expectEq(`resolved due ${P.name}`, await dueOf(P), 750); }
  await H.page.goto(BASE + "/review"); await waitText(H.page, /Nothing to review/);
  log("owner resolution replicated to helper");

  // ---- server restart: nothing lost, devices keep working ----
  await server.restart(); await H.page.goto(BASE + "/devices"); await btn(H.page, /Sync now/).click(); await sleep(2500);
  expectEq("after server restart helper stock", await stockOf(H), 69);
  console.log("\nJUDGE SCENARIO PASSED");
} catch (e) { console.error("\nJUDGE SCENARIO FAILED:", e.message); process.exitCode = 1; }
finally { await browser.close(); server.stop(); }
