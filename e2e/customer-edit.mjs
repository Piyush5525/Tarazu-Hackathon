// Customer editing through the real screens, on two isolated browser profiles (owner Meena, helper Raju) and the real server, with a made-up
// shop ("Edit Kirana", item Atta ₹50, customer "Raju Sharma"). Expected balances are worked out here from the entries made, not read from the app.
//   create → udhaar → part repayment → edit (invalid input, cancel, review, double Yes) → balance unchanged → history → search by new name
//   → another sale → restart offline → second phone → different fields on both phones offline → the same field on both (owner chooses)
//   → helper with editing switched off → a Tara preview made before a rename is refused.
// Browser simulation only (two Chrome profiles on one laptop): NOT physical-phone evidence.  Run:  npm run build && node e2e/customer-edit.mjs
import { BASE, STRONG_PW, btn, expectEq, keys, launch, login, phone, signup, sleep, startServer, waitText } from "./lib.mjs";

const server = await startServer(), browser = await launch(); let failed = false;
const PRICE = 50;
const sheet = (pg) => pg.locator('[role="dialog"]').last();
const go = async (pg, path) => { await pg.goto(BASE + path); await sleep(700); };
const text = async (loc) => (await loc.innerText()).replace(/\s+/g, " ");
const sync = async (pg) => { await go(pg, "/devices"); await btn(pg, /Sync now/).click().catch(() => {}); await sleep(2500); };
const dueOf = async (pg, name) => { await go(pg, "/customers"); const m = (await text(pg.locator("main"))).match(new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "[^₹]*₹\\s?([\\d,]+)")); return m ? Number(m[1].replace(/,/g, "")) : NaN; };
const openCustomer = async (pg, name) => { await go(pg, "/customers"); await pg.getByRole("button", { name: new RegExp(name) }).first().click(); await sheet(pg).waitFor(); await sleep(300); };
const startEdit = async (pg, name) => { await openCustomer(pg, name); await sheet(pg).getByRole("button", { name: /^Edit customer/ }).click(); await sheet(pg).getByLabel("Name", { exact: true }).waitFor(); };
const confirmEdit = async (pg) => { await sheet(pg).getByRole("button", { name: /^Save changes/ }).click(); await sheet(pg).getByRole("button", { name: /^Yes, confirm changes/ }).click(); await waitText(pg, /Customer updated successfully/); await sheet(pg).getByRole("button", { name: /^Done/ }).click(); await sleep(300); await pg.keyboard.press("Escape"); await sleep(300); };
const udhaar = async (pg, who, n) => {
  await go(pg, "/counter"); await pg.locator('[data-tara="sale"]').click(); await btn(pg, /Add item/).click(); await sheet(pg).getByRole("button", { name: /Atta/ }).first().click(); await keys(pg, String(n)); await btn(pg, /^Add$/).click(); await btn(pg, /Next: payment/).click();
  await btn(pg, /^Udhaar$/).click(); await sheet(pg).getByRole("button", { name: /^Customer/ }).click(); await sheet(pg).getByRole("button", { name: new RegExp(who) }).first().click(); await btn(pg, /Next: check/).click();
  await sheet(pg).getByRole("button", { name: /^Yes, save/ }).click(); await sheet(pg).waitFor({ state: "detached", timeout: 10000 }).catch(() => {}); await sleep(500);
};
const repay = async (pg, who, rupees) => { await go(pg, "/counter"); await pg.locator('[data-tara="payment"]').click(); await sheet(pg).getByRole("button", { name: new RegExp(who) }).first().click(); await keys(pg, String(rupees)); await btn(pg, /^Cash$/).click(); await btn(pg, /Next: check/).click(); await sheet(pg).getByRole("button", { name: /^Yes, save/ }).click(); await sleep(800); };
const edits = async (pg) => { await go(pg, "/history"); await sleep(400); return (await pg.locator("article").allInnerTexts()).filter((t) => /changed details of customer/.test(t)).length; };
const tara = async (pg, words) => { await pg.getByRole("button", { name: "Tara", exact: true }).click(); await pg.getByRole("textbox", { name: "Tara" }).fill(words); await pg.getByRole("button", { name: "send" }).click(); await sleep(800); };
const net = async (who, offline) => { await who.ctx.setOffline(offline); await sleep(offline ? 0 : 400); who.offline = offline; };
const api = async (path, token, body) => { const r = await fetch(BASE + path, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined }); return r.json(); };

try {
  const O = await phone(browser, "owner"), H = await phone(browser, "helper"); let p = O.page; const h = H.page;
  // console errors are collected with whether that phone was offline at the time: a failed network fetch is expected only while offline
  const errors = [], watch = (pg, who) => pg.on("console", (m) => { if (m.type() === "error") errors.push({ text: m.text(), offline: who.offline }); });
  watch(p, O); watch(h, H);
  await signup(p, { shop: "Edit Kirana", name: "Meena", login: "meena-edit@mail.com" });
  await go(p, "/stock"); await btn(p, /^Item/).click(); await p.getByLabel("Item name").fill("Atta"); await p.getByLabel(/Selling price/).fill(String(PRICE)); await p.getByLabel(/How many do you have now/).fill("100"); await btn(p, /Save item/).click(); await waitText(p, /100 packet/);
  // 1. create a customer
  await go(p, "/customers"); await btn(p, /^New/).click(); await p.getByLabel("Name", { exact: true }).fill("Raju Sharma"); await p.getByLabel(/Phone/).fill("9876543210"); await btn(p, /Save customer/).click(); await waitText(p, /Raju Sharma/);
  await go(p, "/devices"); await p.getByLabel("Helper's name").fill("Raju"); await p.getByLabel(/Helper's email or mobile/).fill("raju-edit@mail.com"); await p.getByLabel(/Password for the helper/).fill("raju-edit-pass"); await btn(p, /Save helper/).click(); await waitText(p, /can now log in/);
  await login(h, "raju-edit@mail.com", "raju-edit-pass"); await sleep(2500);

  // 2-4. udhaar ₹200 (4 × ₹50), part repayment ₹50: owes 150
  await udhaar(p, "Raju Sharma", 4); await repay(p, "Raju Sharma", 50);
  let due = 4 * PRICE - 50;
  expectEq("before the edit: Raju Sharma owes", await dueOf(p, "Raju Sharma"), due);

  // 5. edit: nothing changed yet, invalid input, cancel with typing
  await startEdit(p, "Raju Sharma");
  expectEq("Save is off while nothing has changed", await sheet(p).getByRole("button", { name: /^Save changes/ }).isDisabled(), true);
  await sheet(p).getByLabel(/^Mobile number/).fill("12345");
  await waitText(p, /Invalid mobile number/); expectEq("invalid mobile: Save off", await sheet(p).getByRole("button", { name: /^Save changes/ }).isDisabled(), true);
  await sheet(p).getByLabel("Name", { exact: true }).fill("   ");
  await waitText(p, /Customer name is required/);
  await sheet(p).getByRole("button", { name: /^Cancel/ }).click(); await waitText(p, /Unsaved changes/);
  await sheet(p).getByRole("button", { name: /^Keep editing/ }).click();
  await p.keyboard.press("Escape"); await waitText(p, /Unsaved changes/); // closing the sheet asks too
  await sheet(p).getByRole("button", { name: /^Throw away/ }).first().click(); await sleep(500);
  expectEq("thrown away: no edit saved", await edits(p), 0);

  // 6. a real edit, reviewed, Yes pressed twice
  await startEdit(p, "Raju Sharma");
  await sheet(p).getByLabel("Name", { exact: true }).fill("Rajesh Sharma"); await sheet(p).getByLabel(/^Mobile number/).fill("+91 91234-56789"); await sheet(p).getByLabel(/^Address/).fill("Shop 4, Station Road");
  await sheet(p).getByRole("button", { name: /^Save changes/ }).click();
  const review = await text(sheet(p));
  expectEq("review shows old → new name", /Raju Sharma.*Rajesh Sharma/.test(review), true);
  expectEq("review shows the cleaned number", /9876543210.*9123456789/.test(review), true);
  expectEq("review says the balance stays", review.includes(`Balance stays ₹${due}`), true);
  await sheet(p).getByRole("button", { name: /^Yes, confirm changes/ }).dblclick(); await waitText(p, /Customer updated successfully/);
  await sheet(p).getByRole("button", { name: /^Done/ }).click(); await sleep(300); await p.keyboard.press("Escape");
  // 7-9. new details shown, balance unchanged, one edit, history intact
  expectEq("double Yes: one edit saved", await edits(p), 1);
  expectEq("after the edit: Rajesh Sharma owes the same", await dueOf(p, "Rajesh Sharma"), due);
  await openCustomer(p, "Rajesh Sharma"); const st = await text(sheet(p));
  expectEq("statement shows the new number and address", st.includes("9123456789") && st.includes("Shop 4, Station Road"), true);
  expectEq("statement still lists the sale and the payment", /sold .*Atta/.test(st) && /paid ₹50/.test(st), true);
  expectEq("owner sees what changed", /Raju Sharma → Rajesh Sharma/.test(st), true);
  await p.keyboard.press("Escape");
  // 10. search by the new name and number; the old name no longer finds him
  await go(p, "/customers"); const search = p.getByPlaceholder(/Search name or phone/);
  await search.fill("Rajesh"); await sleep(300); expectEq("search 'Rajesh' finds him", await p.getByRole("button", { name: /Rajesh Sharma/ }).count(), 1);
  await search.fill("91234 56789"); await sleep(300); expectEq("search by the new number finds him", await p.getByRole("button", { name: /Rajesh Sharma/ }).count(), 1);
  await search.fill("Raju Sharma"); await sleep(300); expectEq("the old name finds nobody", await p.getByRole("button", { name: /Rajesh Sharma/ }).count(), 0);
  // 11. another udhaar sale, picked by the new name
  await udhaar(p, "Rajesh Sharma", 2); due += 2 * PRICE;
  expectEq("another udhaar sale: owes", await dueOf(p, "Rajesh Sharma"), due);
  // 12-13. restart while offline
  await net(O, true); await p.close(); p = await O.ctx.newPage(); watch(p, O);
  expectEq("restarted offline: name and balance kept", await dueOf(p, "Rajesh Sharma"), due);
  await net(O, false); await sync(p);
  // 14-15. the second phone
  await sync(h);
  expectEq("helper phone: new name, same balance", await dueOf(h, "Rajesh Sharma"), due);
  await openCustomer(h, "Rajesh Sharma"); expectEq("helper phone: new number", (await text(sheet(h))).includes("9123456789"), true); await h.keyboard.press("Escape");

  // different fields on both phones, offline
  await net(O, true); await net(H, true);
  await startEdit(p, "Rajesh Sharma"); await sheet(p).getByLabel(/^Address/).fill("Lane 2, Bazaar"); await confirmEdit(p);
  await startEdit(h, "Rajesh Sharma"); await sheet(h).getByLabel(/^Other mobile/).fill("99887 76655"); await confirmEdit(h);
  await net(O, false); await net(H, false); await sync(h); await sync(p); await sync(h);
  for (const [n, pg] of [["owner", p], ["helper", h]]) { await openCustomer(pg, "Rajesh Sharma"); const s = await text(sheet(pg)); expectEq(`${n}: both offline changes kept`, s.includes("Lane 2, Bazaar") && s.includes("9988776655"), true); expectEq(`${n}: no conflict for different fields`, /Synchronization conflict/.test(s), false); await pg.keyboard.press("Escape"); }

  // the same field on both phones, offline: kept side by side, the owner chooses
  await net(O, true); await net(H, true);
  await startEdit(p, "Rajesh Sharma"); await sheet(p).getByLabel("Name", { exact: true }).fill("Rajesh K Sharma"); await confirmEdit(p);
  await startEdit(h, "Rajesh Sharma"); await sheet(h).getByLabel("Name", { exact: true }).fill("Rajesh V Sharma"); await confirmEdit(h);
  await net(O, false); await net(H, false); await sync(h); await sync(p); await sync(h);
  await go(h, "/review"); expectEq("helper: conflict shown, only the owner chooses", /Synchronization conflict.*Only the owner can choose/.test(await text(h.locator("main"))), true);
  await go(p, "/review"); const rv = await text(p.locator("main"));
  expectEq("owner: both names kept side by side", rv.includes("Rajesh K Sharma") && rv.includes("Rajesh V Sharma"), true);
  await p.getByRole("button", { name: "This is right: Rajesh K Sharma" }).click();
  await btn(p, /^Yes, save/).click(); await sleep(800); await sync(p); await sync(h);
  for (const [n, pg] of [["owner", p], ["helper", h]]) { await go(pg, "/review"); expectEq(`${n}: conflict closed`, /Synchronization conflict/.test(await text(pg.locator("main"))), false); expectEq(`${n}: chosen name, same balance`, await dueOf(pg, "Rajesh K Sharma"), due); }

  // a Tara preview made before a rename is refused, nothing is saved
  await go(h, "/counter"); await tara(h, "give Rajesh K Sharma 2 packets of Atta on credit");
  const pv = await text(h.locator("div.tz-msg:not(.tz-me)").last());
  expectEq("Tara previews the udhaar sale for the customer", /Rajesh K Sharma|₹100/.test(pv), true);
  await startEdit(p, "Rajesh K Sharma"); await sheet(p).getByLabel("Name", { exact: true }).fill("Rajesh Kumar Sharma"); await confirmEdit(p); await sync(p);
  // the Tara panel stays open; the helper phone's own "back online" sync pulls the rename in the background
  await h.evaluate(() => window.dispatchEvent(new Event("online"))); await sleep(4000);
  await h.getByRole("button", { name: /^Yes/ }).last().click(); await sleep(1200);
  const after = await text(h.locator("div.tz-msg:not(.tz-me)").last());
  console.log("  Tara said:", after.slice(0, 160));
  expectEq("stale preview: refused, nothing saved", /Nothing was saved/.test(after), true);
  await h.keyboard.press("Escape").catch(() => {});
  expectEq("stale preview: balance unchanged", await dueOf(p, "Rajesh Kumar Sharma"), due);

  // the owner switches customer editing off for the helper, on the Phones screen
  await go(p, "/devices");
  const sw = p.getByRole("switch", { name: /^Raju/ });
  expectEq("permission switch starts on", await sw.getAttribute("aria-checked"), "true");
  await sw.click(); await waitText(p, /Raju will not be able to add or change customers/);
  await p.getByRole("button", { name: /^Yes/ }).last().click(); await waitText(p, /Raju can no longer add or change customers/);
  expectEq("permission switch now off", await p.getByRole("switch", { name: /^Raju/ }).getAttribute("aria-checked"), "false");
  await p.reload(); await sleep(1500);
  expectEq("switch still off after the owner's app restarts", await p.getByRole("switch", { name: /^Raju/ }).getAttribute("aria-checked"), "false");
  await sync(h); await openCustomer(h, "Rajesh Kumar Sharma");
  const hs = await text(sheet(h));
  expectEq("helper with editing off: no Edit button", await sheet(h).getByRole("button", { name: /^Edit customer/ }).count(), 0);
  expectEq("helper with editing off: told plainly", /Permission denied/.test(hs), true);
  await h.keyboard.press("Escape");
  // the helper cannot switch it back on through the API either
  const htok = (await api("/api/auth/login", "", { login: "raju-edit@mail.com", password: "raju-edit-pass", deviceName: "Test script H" })).token;
  const self = await api("/api/v1/members/permissions", htok, { memberId: "anything", denied: [] });
  expectEq("helper cannot change permissions", self.error, "owner_only");
  expectEq("helper cannot list members", (await api("/api/v1/members", htok)).error, "owner_only");
  // switched on again: the helper can edit again after the next sync
  await go(p, "/devices"); await p.getByRole("switch", { name: /^Raju/ }).click(); await p.getByRole("button", { name: /^Yes/ }).last().click(); await waitText(p, /can add and change customers again/);
  await sync(h); await openCustomer(h, "Rajesh Kumar Sharma");
  expectEq("helper with editing back on: Edit button back", await sheet(h).getByRole("button", { name: /^Edit customer/ }).count(), 1);
  await h.keyboard.press("Escape");

  const offlineFetch = /ERR_INTERNET_DISCONNECTED|Failed to load resource|Failed to fetch|net::ERR/;
  expectEq("no console errors (a failed fetch is allowed only while that phone is offline)", errors.filter((e) => !(e.offline && offlineFetch.test(e.text))).map((e) => e.text.slice(0, 200)).join(" | "), "");
  console.log("CUSTOMER EDIT E2E PASSED");
} catch (e) { failed = true; console.error(e); console.log("CUSTOMER EDIT E2E FAILED"); }
finally { await browser.close(); server.stop(); process.exit(failed ? 1 : 0); }
