// The owner's and helper's money and stock workflows, through the real screens with a made-up shop:
// batches and dates, nearest-date-first selling, cash / UPI / udhaar sales, repayment, part returns, the helper refund rule,
// UPI checking, owner-only profit, System A on the Report page, and everything still there after an offline restart.
import fs from "node:fs";
import { BASE, btn, expectEq, keys, launch, login, phone, signup, sleep, startServer, waitText } from "./lib.mjs";
const OUT = process.env.WORKFLOWS_OUT || "docs/screenshots/workflows"; fs.mkdirSync(OUT, { recursive: true });
const server = await startServer(), browser = await launch(); let failed = false;
const has = async (label, scope, re) => expectEq(label, re.test((await scope.innerText()).replace(/\s+/g, " ")), true);
const yearFrom = (n) => String(new Date().getFullYear() + n);
try {
  const O = await phone(browser, "owner"), H = await phone(browser, "helper"), p = O.page;
  const sheet = (pg) => pg.locator('[role="dialog"]').last(), shot = (pg, n) => pg.screenshot({ path: `${OUT}/${n}.png` });
  const yes = async (pg) => { await sheet(pg).getByRole("button", { name: /^Yes, save/ }).click(); await sheet(pg).waitFor({ state: "detached", timeout: 10000 }).catch(() => {}); await sleep(400); };
  const go = async (pg, path) => { await pg.goto(BASE + path); await sleep(600); };
  await signup(p, { shop: "Test Kirana", name: "Meena" });

  // ---- setup: one item with dates, one without a buying cost, a customer, a helper ----
  const item = async (name, price, cost, dated, have) => {
    await go(p, "/stock"); await btn(p, /^Item/).click(); await p.getByLabel("Item name").fill(name); await p.getByLabel(/Selling price/).fill(price); if (cost) await p.getByLabel(/buying cost/).fill(cost);
    if (have) await p.getByLabel(/How many do you have now/).fill(have); if (dated) await p.getByRole("switch", { name: /expiry date/ }).click(); await btn(p, /Save item/).click(); await sleep(600);
  };
  await item("Milk", "30", "", true); await item("Soap", "20", "", false, "50");
  await go(p, "/customers"); await btn(p, /^New/).click(); await p.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(p, /Save customer/).click(); await waitText(p, /Ramesh/);
  await go(p, "/devices"); await p.getByLabel("Helper's name").fill("Raju"); await p.getByLabel(/Helper's email or mobile/).fill("raju@mail.com"); await p.getByLabel(/Password for the helper/).fill("raju-pass"); await btn(p, /Save helper/).click(); await waitText(p, /can now log in/);

  // ---- stock arrives with a batch: full date, month-only date, and a date that has passed ----
  const receive = async (n, lot, { d, m, y }, cost) => {
    await go(p, "/counter"); await p.locator('[data-tara="stockin"]').click(); await sheet(p).getByRole("button", { name: /Milk/ }).first().click(); await keys(p, String(n)); await btn(p, /^Add$/).click();
    const s = sheet(p); await s.getByLabel(/Batch number/).fill(lot); await s.getByLabel(/Expiry date: year/).selectOption(y); await s.getByLabel(/Expiry date: month/).selectOption(m); if (d) await s.getByLabel(/Expiry date: day/).selectOption(d);
    return { s, finish: async () => { await btn(p, /Use this batch/).click(); if (cost) await keys(p, String(cost)); await sheet(p).getByRole("button", { name: cost ? /^Next/ : /^Skip/ }).click(); await yes(p); } };
  };
  const bad = await receive(6, "BAD", { d: "31", m: "02", y: yearFrom(1) }); await has("31 February is refused", bad.s, /not a real date/); expectEq("and cannot be used", await btn(p, /Use this batch/).isDisabled(), true);
  const near = await receive(6, "NEAR", { m: "06", y: yearFrom(1) }, 120); await shot(p, "1-batch-form"); await near.finish();
  await (await receive(10, "FAR", { d: "15", m: "09", y: yearFrom(2) }, 220)).finish();
  const old = await receive(3, "OLD", { m: "01", y: yearFrom(-1) }); await has("a passed date is said plainly", old.s, /already passed/); await old.finish();
  await go(p, "/stock"); await has("stock is the sum of the batches", p.locator("main"), /Milk.*19 packet/);
  await go(p, "/stock/batches"); const main = p.locator("main");
  await has("the passed batch is listed first", main, /Batch OLD, expires Jan \d{4}.*3 packet.*Date passed/); await shot(p, "2-batches");
  await p.getByRole("tab", { name: /All batches/ }).click(); await has("month-only date stays month-only", main, /Batch NEAR, expires Jun \d{4}/);

  // ---- selling: nearest date first, the passed batch never offered, the person can say other packs went out ----
  const saleTo = async (pg, name, n) => { await go(pg, "/counter"); await pg.locator('[data-tara="sale"]').click(); await btn(pg, /Add item/).click(); await sheet(pg).getByRole("button", { name: new RegExp(name) }).first().click(); await keys(pg, String(n)); await btn(pg, /^Add$/).click(); await btn(pg, /Next: payment/).click(); };
  await saleTo(p, "Milk", 8); await btn(p, /^Cash$/).click(); await btn(p, /Next: check/).click();
  await has("suggestion: all of NEAR, then FAR", sheet(p), /give these packs first Batch NEAR, expires Jun \d{4} 6 packet Batch FAR, expires 15 Sept? \d{4} 2 packet/);
  await shot(p, "3-fefo"); await btn(p, /Giving other packs/).click();
  await has("the passed batch cannot be picked", sheet(p), /Batch OLD[^B]*Date passed, cannot sell/);
  const fewer = sheet(p).getByRole("button", { name: "Fewer" }), more = sheet(p).getByRole("button", { name: "More" });
  await fewer.first().click(); expectEq("not finished until every pack has a batch", await btn(p, /Use these packs/).isDisabled(), true); await more.nth(1).click(); await btn(p, /Use these packs/).click();
  await has("the choice is shown", sheet(p), /you chose these packs.*NEAR.*5 packet.*FAR.*3 packet/); await yes(p);
  await saleTo(p, "Milk", 12); await btn(p, /^Cash$/).click(); await btn(p, /Next: check/).click();
  await has("more than the sellable batches is stopped, with the reason", sheet(p), /Only 8 packet of Milk can be sold.*3 packet is past its date/); await p.keyboard.press("Escape");

  await saleTo(p, "Soap", 3); await btn(p, /^UPI$/).click(); expectEq("UPI needs an answer first", await btn(p, /Next: check/).isDisabled(), true); await btn(p, /Yes, it came/).click(); await btn(p, /Next: check/).click(); await has("UPI is on his word", sheet(p), /bank has not confirmed/); await yes(p);
  await saleTo(p, "Soap", 5); await btn(p, /^Udhaar$/).click(); await sheet(p).getByRole("button", { name: /^Customer/ }).click(); await sheet(p).getByRole("button", { name: /Ramesh/ }).first().click(); await btn(p, /Next: check/).click(); await yes(p);
  await go(p, "/counter"); await p.locator('[data-tara="payment"]').click(); await sheet(p).getByRole("button", { name: /Ramesh/ }).first().click(); await keys(p, "40"); await btn(p, /^UPI$/).click(); await btn(p, /Yes, it came/).click(); await btn(p, /Next: check/).click(); await yes(p);
  await go(p, "/customers"); await has("Ramesh owes ₹100 − ₹40", p.locator("main"), /Ramesh.*₹60/);

  // ---- a part return: first the udhaar bill, then the cash bill twice ----
  const bill = (pg, re) => pg.locator("article").filter({ hasText: re }).filter({ has: pg.getByRole("button", { name: /Return items/ }) }).first();
  await go(p, "/history?show=bills"); await bill(p, /sold 5 packet Soap to Ramesh/).getByRole("button", { name: /Return items/ }).click(); await sheet(p).getByRole("button", { name: /^More Soap/ }).click(); await btn(p, /Next: check the money/).click();
  await has("udhaar return: no money back, balance falls", sheet(p), /No money to give back.*Udhaar goes down by ₹20.*₹60 → ₹40/); await shot(p, "4-return"); await yes(p);
  await go(p, "/history?show=bills"); await bill(p, /sold 8 packet Milk/).getByRole("button", { name: /Return items/ }).click(); const m = sheet(p).getByRole("button", { name: /^More Milk/ }); await m.click(); await m.click(); await btn(p, /Next: check the money/).click();
  await sheet(p).getByRole("button", { name: /^Yes, save/ }).click(); await has("nothing is saved until cash or UPI is chosen", sheet(p), /First choose how you give the money back/); await sheet(p).getByRole("button", { name: /^Cash$/ }).click();
  await has("cash return: money back and the batch it goes to", sheet(p), /Give back ₹60 in cash.*2 packet: Batch FAR/); await yes(p);
  await go(p, "/history?show=bills"); await has("the first bill is marked part returned", p.locator("main"), /part returned/); await bill(p, /Bill after a return: 6 packet Milk/).getByRole("button", { name: /Return items/ }).click();
  await has("what came back earlier is shown", sheet(p), /Sold 8 packet, 2 packet came back earlier, 6 packet left/); for (let i = 0; i < 6; i++) await sheet(p).getByRole("button", { name: /^More Milk/ }).click();
  expectEq("never more than is left", await sheet(p).getByRole("button", { name: /^More Milk/ }).isDisabled(), true); await p.keyboard.press("Escape");
  await go(p, "/stock"); await has("stock after sale and return: 19 − 8 + 2", p.locator("main"), /Milk.*13 packet/);

  // ---- the helper: no profit, no cost, no UPI check, no refund until the owner allows it ----
  await login(H.page, "raju@mail.com", "raju-pass"); await sleep(2500); await go(H.page, "/history?show=bills");
  await bill(H.page, /3 packet Soap/).getByRole("button", { name: /Return items/ }).click(); await sheet(H.page).getByRole("button", { name: /^More Soap/ }).click(); await btn(H.page, /Next: check the money/).click();
  await has("helper refund is refused in plain words", sheet(H.page), /gives ₹20 back. Only the owner can do this/); expectEq("with no save button", await sheet(H.page).getByRole("button", { name: /^Yes, save/ }).count(), 0); await shot(H.page, "5-helper-refund"); await H.page.keyboard.press("Escape");
  for (const [path, re] of [["/owner", /for the owner only/], ["/owner/upi", /Only the owner can check UPI/]]) { await go(H.page, path); await has(`helper is kept out of ${path}`, H.page.locator("main"), re); expectEq(`and sees no figure on ${path}`, /₹/.test(await H.page.locator("main").innerText()), false); }
  await go(H.page, "/stock/batches"); await H.page.getByRole("tab", { name: /All batches/ }).click(); await H.page.locator("[data-batch]").first().click(); expectEq("helper sees no buying cost on a batch", /You paid/.test(await sheet(H.page).innerText()), false);
  await go(H.page, "/insights"); expectEq("no profit link on the helper's report", await H.page.getByText(/Profit and UPI check/).count(), 0);

  // ---- the owner allows small refunds; the helper then can ----
  await go(p, "/owner"); await p.getByRole("button", { name: /Can helpers give money back/ }).click(); await p.getByRole("radio", { name: /Yes, up to a limit/ }).click(); await p.getByLabel(/Most a helper may give back/).fill("25"); await sheet(p).getByRole("button", { name: /^Next/ }).click(); await yes(p); await sleep(2000);
  await go(H.page, "/devices"); await btn(H.page, /Sync now/).click().catch(() => {}); await sleep(2500); await go(H.page, "/history?show=bills"); await bill(H.page, /3 packet Soap/).getByRole("button", { name: /Return items/ }).click(); await sheet(H.page).getByRole("button", { name: /^More Soap/ }).click(); await btn(H.page, /Next: check the money/).click();
  await sheet(H.page).getByRole("button", { name: /^UPI$/ }).click(); await has("UPI refund is only written down", sheet(H.page), /it cannot send money/); await yes(H.page); await sleep(2500);

  // ---- UPI checking ----
  await go(p, "/devices"); await btn(p, /Sync now/).click(); await sleep(2500); await go(p, "/owner/upi");
  await has("two UPI payments wait; the returned bill stays UPI", p.locator("main"), /₹80 Not checked \(2\)/); await shot(p, "6-upi");
  await p.locator("[data-upi]").filter({ hasText: "No name" }).click(); await has("the first amount is explained", sheet(p), /Your bank will show the first amount: ₹60/);
  await btn(p, /Yes, I see it/).click(); await sheet(p).getByLabel(/UPI reference/).fill("UTR12345"); await sheet(p).getByRole("button", { name: /^Yes, save/ }).click(); await sleep(700);
  await has("marked found, with its reference", sheet(p), /Found in bank.*UTR12345/); expectEq("cannot be marked again", await btn(p, /Yes, I see it/).count(), 0); await p.keyboard.press("Escape"); await sleep(400);
  await p.locator("[data-upi]").filter({ hasText: "Ramesh" }).click(); await btn(p, /^Not there/).click(); await sheet(p).getByRole("button", { name: /^Yes, save/ }).click(); await sleep(700); await has("not received does not look paid", sheet(p), /Not received.*This money has not come/);
  await btn(p, /Cancel this payment/).click(); await has("what cancelling does", sheet(p), /Ramesh will owe ₹40 more again/); await sheet(p).getByRole("button", { name: /^Yes, save/ }).click(); await sleep(700); await has("cancelled once, history kept", sheet(p), /not counted anywhere.*Earlier checks.*not received/i); expectEq("no second cancel", await btn(p, /Cancel this payment/).count(), 0); await p.keyboard.press("Escape");
  await go(p, "/customers"); await has("the balance is back: 40 + 40", p.locator("main"), /Ramesh.*₹80/);

  // ---- take the passed batch out, correct a date ----
  await go(p, "/stock/batches?show=expired"); await p.locator("[data-batch]").first().click(); await btn(p, /Take out of stock/).click(); await btn(p, /^All of it/).click(); await sheet(p).getByRole("button", { name: /^Next/ }).click(); await has("write-off read-back", sheet(p), /Take out 3 packet of Milk \(date passed\)/); await sheet(p).getByRole("button", { name: /^Yes, save/ }).click(); await sleep(700); await p.keyboard.press("Escape"); await sleep(400);
  await has("nothing past its date now", p.locator("main"), /Nothing in stock is past its date/);
  await p.getByRole("tab", { name: /All batches/ }).click(); await p.locator("[data-batch]").filter({ hasText: "FAR" }).click(); await btn(p, /Correct the date/).click(); await sheet(p).getByLabel(/Expiry date: month/).selectOption("10"); await sheet(p).getByRole("button", { name: /^Next/ }).click(); await has("old and new date read back", sheet(p), /from 15 Sept? \d{4} to 15 Oct \d{4}/); await sheet(p).getByRole("button", { name: /^Yes, save/ }).click(); await sleep(700); await has("both dates are in its history", sheet(p), /expires|15 Oct[\s\S]*History of this batch/); await p.keyboard.press("Escape");

  // ---- profit: only from written costs. Milk cost (120+220)/16 = ₹21.25; 6 sold for ₹180 ----
  await go(p, "/owner"); await has("profit is partly known and says so", p.locator("main"), /Profit cannot be fully worked out: 1 item has no buying cost\. Soap/);
  await has("the working adds up", p.locator('section[aria-label="profit working"]'), /Sales after returns ₹300 .*not written − ₹120 Cost of these goods − ₹127\.50 Gross profit ₹52\.50/);
  await has("repaid udhaar is not a sale", p.locator('section[aria-label="money by mode"]'), /Old udhaar paid back not a sale/); await has("losses and refunds", p.locator('section[aria-label="losses and returns"]'), /Date passed .*₹63\.75.*Money given back ₹80/); await p.screenshot({ path: `${OUT}/7-owner.png`, fullPage: true });
  await btn(p, /Choose dates/).click(); await p.getByLabel("From", { exact: true }).fill("2024-01-01"); await p.getByLabel("To", { exact: true }).fill("2024-01-31"); await has("another range has its own answer", p.locator("main"), /No sales in the days you chose/);

  // ---- System A says when it knows too little ----
  await go(p, "/insights"); await p.locator('section[aria-label="expected sales"]').getByText(/at least 3 days of sales/).waitFor({ timeout: 40000 }); console.log("  ok  demand estimate waits for enough history");

  // ---- offline: sell, close, reopen; nothing is lost and it syncs later ----
  await go(p, "/stock/batches"); await go(p, "/counter"); await sleep(1500); await O.ctx.setOffline(true);
  await p.locator('[data-tara="sale"]').click(); await btn(p, /Add item/).click(); await sheet(p).getByRole("button", { name: /Milk/ }).first().click(); await keys(p, "1"); await btn(p, /^Add$/).click(); await btn(p, /Next: payment/).click(); await btn(p, /^Cash$/).click(); await btn(p, /Next: check/).click(); await yes(p);
  await p.close(); const q = await O.ctx.newPage(); await q.goto(BASE + "/stock/batches"); await sleep(1500); await q.getByRole("tab", { name: /All batches/ }).click();
  await has("after an offline restart: NEAR 6 − 5 − 1", q.locator("main"), /Batch NEAR[^B]*0 packet Finished/); await O.ctx.setOffline(false); await q.goto(BASE + "/devices"); await btn(q, /Sync now/).click(); await sleep(2500); await go(H.page, "/devices"); await btn(H.page, /Sync now/).click(); await sleep(2500);
  await go(H.page, "/stock"); await has("the helper's phone has the same stock: 13 − 3 − 1", H.page.locator("main"), /Milk.*9 packet/);
  console.log("\nWORKFLOWS E2E PASSED");
} catch (e) { failed = true; console.error("\nWORKFLOWS E2E FAILED:", e.message); for (const c of browser.contexts()) for (const [i, g] of c.pages().entries()) { await g.screenshot({ path: `${OUT}/fail-${browser.contexts().indexOf(c)}-${i}.png` }).catch(() => {}); console.error("--- page:", g.url(), "\n", (await g.locator("body").innerText().catch(() => "")).replace(/\n+/g, " | ").slice(0, 1200)); } } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
