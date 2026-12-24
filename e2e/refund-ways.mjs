// A return paid back another way than the sale was paid, through the real screens of a made-up shop. Every place that shows money must agree:
// first screen (phone, Windows, Mac), Report, Owner page, History, Tara, the server, and the same after an offline restart.
// Rice Rs 30. UPI sale of 3 = 90, cash sale of 4 = 120. Back: 1 from the UPI bill in cash (30), 2 from the cash bill by UPI (60).
//   cash 120 - 30 = 90     UPI 90 - 60 = 30     sold at first 210, came back 90, stands 120
import { BASE, btn, expectEq, keys, launch, phone, signup, sleep, startServer, waitText } from "./lib.mjs";
const server = await startServer(), browser = await launch(); let failed = false;
const has = async (label, scope, re) => { const t = (await scope.innerText()).replace(/\s+/g, " "); if (!re.test(t)) throw new Error(`FAIL ${label}: ${t.slice(0, 700)}`); console.log("  ok  " + label); };
try {
  const O = await phone(browser, "owner"), p = O.page, main = p.locator("main"), sheet = p.locator('[role="dialog"]').last(); let crashes = 0; p.on("pageerror", () => crashes++);
  const go = async (u) => { await p.goto(BASE + u); await sleep(700); }, yes = async () => { await sheet.getByRole("button", { name: /^Yes, save/ }).click(); await sheet.waitFor({ state: "detached", timeout: 10000 }).catch(() => {}); await sleep(400); };
  await signup(p, { shop: "Test Kirana", name: "Meena" });
  await go("/stock"); await btn(p, /^Item/).click(); await p.getByLabel("Item name").fill("Rice"); await p.getByLabel(/Selling price/).fill("30"); await p.getByLabel(/buying cost/).fill("20"); await p.getByLabel(/How many do you have now/).fill("50"); await btn(p, /Save item/).click(); await waitText(p, /50 packet/);
  const sell = async (n, upi) => { await go("/counter"); await p.locator('[data-tara="sale"]').click(); await btn(p, /Add item/).click(); await sheet.getByRole("button", { name: /Rice/ }).first().click(); await keys(p, String(n)); await btn(p, /^Add$/).click(); await btn(p, /Next: payment/).click(); await btn(p, upi ? /^UPI$/ : /^Cash$/).click(); if (upi) await btn(p, /Yes, it came/).click(); await btn(p, /Next: check/).click(); await yes(); };
  const back = async (n, q, way) => { await go("/history?show=bills"); await p.locator("article").filter({ hasText: new RegExp(`sold ${n} packet Rice`) }).getByRole("button", { name: /Return items/ }).first().click(); for (let i = 0; i < q; i++) await sheet.getByRole("button", { name: /^More Rice/ }).click(); await btn(p, /Next: check the money/).click(); await sheet.getByRole("button", { name: way }).click(); await yes(); };
  await sell(3, true); await sell(4, false); await go("/counter"); await has("before any return: cash 120, UPI 90", main, /₹210.*₹120 in cash, ₹90 by UPI/);
  await back(3, 1, /^Cash$/); await go("/counter"); await has("UPI sale returned in cash: cash falls, UPI does not", main, /₹180.*₹90 in cash, ₹90 by UPI, after money given back/);
  await back(4, 2, /^UPI$/); await sleep(1500);
  const everywhere = async (when) => {
    await go("/counter"); await has(when + ": first screen", main, /₹120.*₹90 in cash, ₹30 by UPI, after money given back/);
    await go("/insights"); await has(when + ": Report", p.locator('section[aria-label="money today"]'), /Cash ₹90 UPI ₹30 .*₹30 given back in cash, ₹60 by UPI/);
    await go("/owner"); await has(when + ": Owner card", main, /Money received ₹210 ₹210 sales \+ ₹0 old dues\. Gave back ₹90, left ₹120/);
    const s = p.locator('section[aria-label="cash and upi"]'); await has(when + ": cash", s.locator('[data-way="cash"]'), /₹120.*− ₹30.*Left ₹90/); await has(when + ": UPI", s.locator('[data-way="upi"]'), /₹90.*− ₹60.*Left ₹30/);
    await has(when + ": sales add up", p.locator('section[aria-label="money by mode"]'), /Sold at first ₹210 Came back from these bills − ₹90 .*All sales after returns ₹120/); await has(when + ": profit is 4 packets at ₹10", p.locator('section[aria-label="profit working"]'), /Gross profit ₹40/);
  };
  await everywhere("online");
  await go("/history"); await has("History names both ways", main, /₹60 given back by UPI.*₹30 given back in cash/);
  await go("/counter"); await p.getByRole("button", { name: "Tara", exact: true }).click(); const ask = async (q) => { const n = await p.locator(".tz-msg:not(.tz-me)").count(); await p.getByRole("textbox", { name: "Tara" }).fill(q); await p.locator('.tz-chat button[aria-label="send"]').click(); await p.waitForFunction((k) => document.querySelectorAll(".tz-msg:not(.tz-me)").length > k, n); return p.locator(".tz-msg:not(.tz-me)").last(); };
  await has("Tara: cash", await ask("cash received today"), /₹120 came in cash.*₹30 was given back in cash, so ₹90 cash is left/); await has("Tara: UPI", await ask("UPI received today"), /₹90 came by UPI.*₹60 was given back by UPI, so ₹30 is left/); await p.keyboard.press("Escape");
  await p.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 20000 }); for (const u of ["/insights", "/owner", "/history"]) await go(u);
  await O.ctx.setOffline(true); await p.reload(); await sleep(800); await everywhere("offline after a restart"); await O.ctx.setOffline(false);
  for (const lang of ["en", "hi", "bn"]) for (const w of [320, 390]) { await O.ctx.addInitScript((l) => localStorage.setItem("tarazu-lang", l), lang); await p.setViewportSize({ width: w, height: 800 }); for (const u of ["/counter", "/insights", "/owner"]) { await go(u); const r = await p.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, bad: /undefined|NaN/.test(document.body.innerText) })); if (r.over > 0 || r.bad) throw new Error(`${u} ${lang} ${w}px: ${JSON.stringify(r)}`); } } console.log("  ok  no overflow at 320 and 390 px in three languages");
  await O.ctx.addInitScript(() => localStorage.setItem("tarazu-lang", "en")); await p.setViewportSize({ width: 1366, height: 800 }); await go("/counter"); await has("Windows first screen: received today, less what went back", p.locator("body"), /Money received today ₹\s?120/i);
  expectEq("no page errors", crashes, 0); console.log("REFUND WAYS PASSED");
} catch (e) { failed = true; console.error(e); } finally { await browser.close(); server.stop(); process.exit(failed ? 1 : 0); }
