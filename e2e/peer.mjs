// NO COMPUTER: the owner's phone is the shop server and the helper's phone connects straight to it over WebRTC.
// Two isolated browser profiles (separate IndexedDB). The Tarazu server process is used ONLY to deliver the app files once (like
// installing from a link); every /api call is blocked and counted, and must be zero. Run:  npm run build && node e2e/peer.mjs
// Note: a page reload ends the phone-to-phone link (as closing the app would), so phones navigate by tapping, and "offline" = not linked.
import { btn, expectEq, keys, launch, phone, sleep, startServer, waitText, BASE } from "./lib.mjs";

const server = await startServer();
// Chrome hides LAN addresses behind mDNS names; two profiles on one machine can't always resolve them, so the test turns that off. Real phones: see docs.
const browser = await launch(["--disable-features=WebRtcHideLocalIpsWithMdns"]);
const t0 = Date.now(); const log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`);
let apiCalls = 0;
try {
  const O = await phone(browser, "owner"), H = await phone(browser, "helper");
  for (const P of [O, H]) await P.ctx.route((u) => u.pathname.startsWith("/api/"), (r) => { apiCalls++; console.log("  API CALL BLOCKED:", r.request().url()); return r.abort(); });
  const go = async (P, path) => { const l = P.page.locator(`a[href="${path}"]`); if (!(await l.count())) await P.page.locator("nav[aria-label=Main] button[aria-expanded]").dispatchEvent("click"); await sleep(200); /* Udhaar and Phones sit under More */ await l.first().dispatchEvent("click"); await P.page.waitForURL("**" + path); await sleep(250); };
  const stockOf = async (P) => { await go(P, "/stock"); await waitText(P.page, /Maggi/); const t = await P.page.locator("button", { hasText: "Maggi" }).first().innerText(); return Number(/(-?\d+) packet/.exec(t)?.[1]); };
  const dueOf = async (P) => { await go(P, "/customers"); await waitText(P.page, /Ramesh/); const t = await P.page.locator("button", { hasText: "Ramesh" }).first().innerText(); return Number(/₹([\d,]+)/.exec(t)?.[1].replace(/,/g, "")); };
  const text = (P, id) => P.page.getByTestId(id).first().inputValue();
  const bump = async (P) => { /* let async IndexedDB writes and link traffic settle */ await sleep(1500); };

  // ---- owner starts a shop on THIS phone: no computer ----
  await O.page.goto(BASE + "/"); await O.page.locator("#lg-shop").waitFor();
  await O.page.locator("#lg-shop").fill("Gupta Kirana"); await O.page.locator("#lg-name").fill("Meena"); await btn(O.page, /Name this phone/).click(); await O.page.locator("#lg-dev").fill("Owner phone");
  await O.page.getByTestId("start-local").click(); await O.page.waitForURL("**/counter");
  await go(O, "/stock"); await btn(O.page, /^Item/).click();
  await O.page.getByLabel("Item name").fill("Maggi"); await O.page.getByLabel(/Selling price/).fill("10"); await O.page.getByLabel(/How many do you have now/).fill("100");
  await btn(O.page, /Save item/).click(); await waitText(O.page, /100 packet/);
  await go(O, "/customers"); await btn(O.page, /^New/).click();
  await O.page.getByLabel("Name", { exact: true }).fill("Ramesh"); await O.page.getByLabel(/Old balance/).fill("1000"); await btn(O.page, /Save customer/).click(); await waitText(O.page, /Ramesh/);
  log("owner phone alone: shop, Maggi x100 @10, Ramesh owes 1000");

  // ---- helper joins by scanning/pasting the owner's code; the owner then takes the helper's code ----
  await go(O, "/devices"); await O.page.getByTestId("owner-begin").nth(1).click();
  await O.page.getByTestId("code-offer").waitFor({ timeout: 15000 });
  const offer = await text(O, "code-offer"); log(`owner code: ${offer.length} characters`);
  await H.page.goto(BASE + "/"); await btn(H.page, /Connect to the owner's phone/).click();
  await H.page.getByLabel("Your name").fill("Raju"); await H.page.getByLabel("Name of this phone").fill("Helper phone");
  await H.page.getByTestId("join-peer").click();
  await H.page.getByTestId("input-offer").fill(offer); await H.page.getByTestId("use-offer").click();
  await H.page.getByTestId("code-answer").waitFor({ timeout: 20000 });
  const answer = await text(H, "code-answer");
  await O.page.getByTestId("input-answer").fill(answer); await O.page.getByTestId("use-answer").click();
  await waitText(O.page, /Connected\. The other phone is syncing/, 30000);
  await H.page.waitForURL("**/counter", { timeout: 30000 }); log("helper joined over the direct link");
  await bump(H);
  expectEq("helper received Maggi", await stockOf(H), 100); expectEq("helper received Ramesh due", await dueOf(H), 1000);
  // a second, different person cannot reuse the invite (single use): ask the owner's hub directly through a throwaway link is covered in unit tests

  // ---- the link ends (phone locked / app closed / out of range): both keep working alone ----
  await H.page.reload(); await sleep(1200 + 800);
  const sale = async (P, qty, customer, how) => {
    await go(P, "/counter"); await btn(P.page, /^Sale/).click();
    await btn(P.page, /Add item/).click(); await P.page.locator("div.fixed button", { hasText: "Maggi" }).first().click(); await keys(P.page, qty); await btn(P.page, /^Add$/).click();
    await btn(P.page, /Next: payment/).click();
    if (customer) { await btn(P.page, /Customer/).click(); await btn(P.page, /Ramesh/).click(); }
    await btn(P.page, how).click(); await btn(P.page, /Next: check/).click(); await btn(P.page, /Yes, save/).click(); await waitText(P.page, /Saved on this phone/);
  };
  await sale(O, "10", true, /^Udhaar$/);
  await sale(H, "20", false, /^Cash$/);
  await go(H, "/counter"); await btn(H.page, /Payment received/).click(); await btn(H.page, /Ramesh/).click(); await keys(H.page, "300"); await btn(H.page, /^Cash$/).click(); await btn(H.page, /Next: check/).click(); await btn(H.page, /Yes, save/).click(); await waitText(H.page, /Saved on this phone/);
  expectEq("unlinked owner stock", await stockOf(O), 90); expectEq("unlinked owner due", await dueOf(O), 1100);
  expectEq("unlinked helper stock", await stockOf(H), 80); expectEq("unlinked helper due", await dueOf(H), 700);

  // ---- they meet again: re-link (owner shows a code, helper scans it, helper shows one back) ----
  const relink = async () => {
    await go(O, "/devices"); await O.page.getByTestId("owner-begin").first().click(); await O.page.getByTestId("code-offer").waitFor({ timeout: 15000 });
    const o = await text(O, "code-offer");
    await go(H, "/devices"); await H.page.getByTestId("input-offer").fill(o); await H.page.getByTestId("use-offer").click(); await H.page.getByTestId("code-answer").waitFor({ timeout: 20000 });
    const a = await text(H, "code-answer");
    await O.page.getByTestId("input-answer").fill(a); await O.page.getByTestId("use-answer").click(); await waitText(O.page, /Connected\. The other phone is syncing/, 30000);
    await waitText(H.page, /Connected to the owner/, 30000); await sleep(3500);
  };
  await relink(); log("phones met again");
  for (const P of [O, H]) { expectEq(`converged stock ${P.name}`, await stockOf(P), 70); expectEq(`converged due ${P.name}`, await dueOf(P), 800); }
  for (const [P, other] of [[O, "Raju"], [H, "Meena"]]) {
    await go(P, "/counter"); await P.page.getByLabel("what changed").waitFor({ timeout: 10000 });
    const banner = await P.page.getByLabel("what changed").innerText(); if (!banner.includes(other)) throw new Error(`${P.name} banner should name ${other}: ${banner}`);
    log(`${P.name} sees: "${banner.split("\n")[0]}"`);
  }
  await go(O, "/history"); await O.page.locator("article").first().waitFor(); const hist = await O.page.locator("article").allInnerTexts();
  expectEq("sale by Raju appears once", hist.filter((x) => /Raju sold 20/.test(x)).length, 1);
  expectEq("payment appears once", hist.filter((x) => /Ramesh paid ₹300/.test(x)).length, 1);

  // ---- competing absolute edits to the same stock item and the same customer balance, while not linked ----
  await H.page.reload(); await sleep(1200 + 800);
  const count = async (P, n) => { await go(P, "/stock"); await P.page.locator("button", { hasText: "Maggi" }).first().click(); await btn(P.page, /I counted/).click(); await keys(P.page, n); await btn(P.page, /^Next$/).click(); await btn(P.page, /Yes, save/).click(); await sleep(400); };
  const setBal = async (P, n) => { await go(P, "/customers"); await P.page.locator("button", { hasText: "Ramesh" }).first().click(); await btn(P.page, /Correct balance/).click(); await keys(P.page, n); await btn(P.page, /^Next$/).click(); await btn(P.page, /Yes, save/).click(); await sleep(400); };
  await count(O, "68"); await setBal(O, "750"); await count(H, "69"); await setBal(H, "780");
  await relink();
  await go(O, "/review"); await waitText(O.page, /Last figure everyone agrees on/);
  const cards = await O.page.locator("article").allInnerTexts();
  expectEq("two open conflicts on the owner's phone", cards.filter((c) => /Decide/.test(c)).length, 2);
  if (!/Meena/.test(cards.join()) || !/Raju/.test(cards.join())) throw new Error("conflict cards must name both actors");
  await go(H, "/review"); await waitText(H.page, /Only the owner can decide/);
  expectEq("helper cannot decide", await H.page.getByRole("button", { name: /^Decide/ }).count(), 0);
  const decide = async (idx, pickRe) => { await go(O, "/review"); await O.page.getByRole("button", { name: /^Decide/ }).nth(idx).click(); await btn(O.page, pickRe).click(); await O.page.getByLabel(/Why this figure/).fill("recount together"); await btn(O.page, /Yes, save/).click(); await sleep(600); };
  await go(O, "/review");
  const first = await O.page.locator("article").first().innerText();
  if (/Maggi/.test(first)) { await decide(0, /This is right: 69/); await decide(0, /This is right: ₹750/); } else { await decide(0, /This is right: ₹750/); await decide(0, /This is right: 69/); }
  await sleep(3500); // the owner's phone tells the connected helper there is something new
  for (const P of [O, H]) { expectEq(`resolved stock ${P.name}`, await stockOf(P), 69); expectEq(`resolved due ${P.name}`, await dueOf(P), 750); }
  await go(H, "/review"); await waitText(H.page, /Nothing to review/);
  log("owner's resolution reached the helper over the link");

  // ---- the owner's phone restarts: the shop, helper list and everything survive ----
  await O.page.reload(); await sleep(1200 + 800);
  expectEq("after owner restart: stock", await stockOf(O), 69);
  await H.page.reload(); await sleep(800 + 800);
  await go(O, "/counter"); await sale(O, "1", false, /^Cash$/);
  await relink();
  expectEq("restarted owner serves the same helper again (token still valid): stock", await stockOf(H), 68);
  await go(O, "/devices"); await O.page.getByText(/Helper phone/).first().waitFor();
  expectEq("no call to any server during the whole run", apiCalls, 0);
  console.log("\nPEER (NO COMPUTER) SCENARIO PASSED");
} catch (e) { console.error("\nPEER SCENARIO FAILED:", e.message); process.exitCode = 1; }
finally { await browser.close(); server.stop(); }
