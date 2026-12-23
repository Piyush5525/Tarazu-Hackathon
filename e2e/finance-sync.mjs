// Money and sync journeys the other suites do not cover, through the real screens with a made-up shop ("Final Kirana", item Atta:
// price ₹50, buying cost ₹40, 40 packets; customer Sita) on two isolated browser profiles (owner Meena, helper Raju) and the real server.
// Every expected figure is worked out here from the list of entries, not read from the app:
//   duplicate Yes · a sale sheet closed or reloaded before Yes · owner online / helper offline · helper online / owner offline (with a
//   restart while offline) · pressing Sync again and again · the shop server down while both phones keep selling · backup and restore.
// Browser simulation only (two Chrome profiles on one laptop): NOT physical-phone evidence.  Run:  npm run build && node e2e/finance-sync.mjs
import fs from "node:fs";
import { BASE, STRONG_PW, btn, expectEq, keys, launch, login, phone, signup, sleep, startServer, waitText } from "./lib.mjs";

const server = await startServer(), browser = await launch(); let failed = false;
const PRICE = 50, COST = 40, START = 40;
const book = []; // what we expect: { who, kind: "cash"|"udhaar"|"repay", qty?, paise? }
const expected = () => {
  const sold = book.filter((x) => x.kind === "cash" || x.kind === "udhaar").reduce((a, x) => a + x.qty, 0);
  const due = book.filter((x) => x.kind === "udhaar").reduce((a, x) => a + x.qty * PRICE, 0) - book.filter((x) => x.kind === "repay").reduce((a, x) => a + x.rupees, 0);
  return { stock: START - sold, due, sales: book.filter((x) => x.kind !== "repay").length, salesRupees: sold * PRICE, costRupees: sold * COST };
};
const sheet = (pg) => pg.locator('[role="dialog"]').last();
const go = async (pg, path) => { await pg.goto(BASE + path); await sleep(700); };
const stockOf = async (pg) => { await go(pg, "/stock"); const m = (await pg.locator("main").innerText()).replace(/\s+/g, " ").match(/Atta.*?(\d+) packet/); return m ? Number(m[1]) : NaN; };
const dueOf = async (pg) => { await go(pg, "/customers"); const m = (await pg.locator("main").innerText()).replace(/\s+/g, " ").match(/Sita[^₹]*₹\s?([\d,]+)/); return m ? Number(m[1].replace(/,/g, "")) : 0; };
const salesOf = async (pg) => { await go(pg, "/history"); await sleep(500); return (await pg.locator("article").allInnerTexts()).filter((t) => /sold/.test(t)).length; };
const sync = async (pg) => { await go(pg, "/devices"); await btn(pg, /Sync now/).click().catch(() => {}); await sleep(2500); };
const startSale = async (pg, n) => { await go(pg, "/counter"); await pg.locator('[data-tara="sale"]').click(); await btn(pg, /Add item/).click(); await sheet(pg).getByRole("button", { name: /Atta/ }).first().click(); await keys(pg, String(n)); await btn(pg, /^Add$/).click(); await btn(pg, /Next: payment/).click(); };
const yes = async (pg) => { await sheet(pg).getByRole("button", { name: /^Yes, save/ }).click(); await sheet(pg).waitFor({ state: "detached", timeout: 10000 }).catch(() => {}); await sleep(500); };
const cashSale = async (pg, who, n) => { await startSale(pg, n); await btn(pg, /^Cash$/).click(); await btn(pg, /Next: check/).click(); await yes(pg); book.push({ who, kind: "cash", qty: n }); };
const udhaarSale = async (pg, who, n) => { await startSale(pg, n); await btn(pg, /^Udhaar$/).click(); await sheet(pg).getByRole("button", { name: /^Customer/ }).click(); await sheet(pg).getByRole("button", { name: /Sita/ }).first().click(); await btn(pg, /Next: check/).click(); await yes(pg); book.push({ who, kind: "udhaar", qty: n }); };
const repay = async (pg, who, rupees) => { await go(pg, "/counter"); await pg.locator('[data-tara="payment"]').click(); await sheet(pg).getByRole("button", { name: /Sita/ }).first().click(); await keys(pg, String(rupees)); await btn(pg, /^Cash$/).click(); await btn(pg, /Next: check/).click(); await yes(pg); book.push({ who, kind: "repay", rupees }); };
const has = async (pg, label, scope, re) => expectEq(label, re.test((await scope.innerText()).replace(/\s+/g, " ")), true);
const both = async (label, O, H) => { const e = expected(); for (const [n, pg] of [["owner", O], ["helper", H]]) { expectEq(`${label}: ${n} stock`, await stockOf(pg), e.stock); expectEq(`${label}: ${n} Sita owes`, await dueOf(pg), e.due); expectEq(`${label}: ${n} sales in History`, await salesOf(pg), e.sales); } };

try {
  const O = await phone(browser, "owner"), H = await phone(browser, "helper"), p = O.page, h = H.page;
  await signup(p, { shop: "Final Kirana", name: "Meena", login: "meena-final@mail.com" });
  await go(p, "/stock"); await btn(p, /^Item/).click(); await p.getByLabel("Item name").fill("Atta"); await p.getByLabel(/Selling price/).fill(String(PRICE)); await p.getByLabel(/buying cost/).fill(String(COST)); await p.getByLabel(/How many do you have now/).fill(String(START)); await btn(p, /Save item/).click(); await waitText(p, new RegExp(`${START} packet`));
  await go(p, "/customers"); await btn(p, /^New/).click(); await p.getByLabel("Name", { exact: true }).fill("Sita"); await btn(p, /Save customer/).click(); await waitText(p, /Sita/);
  await go(p, "/devices"); await p.getByLabel("Helper's name").fill("Raju"); await p.getByLabel(/Helper's email or mobile/).fill("raju-final@mail.com"); await p.getByLabel(/Password for the helper/).fill("raju-final-pass"); await btn(p, /Save helper/).click(); await waitText(p, /can now log in/);
  await login(h, "raju-final@mail.com", "raju-final-pass"); await sleep(2500);

  // 1. a double press on Yes saves once
  await startSale(p, 2); await btn(p, /^Cash$/).click(); await btn(p, /Next: check/).click();
  await sheet(p).getByRole("button", { name: /^Yes, save/ }).dblclick(); await sleep(1500); book.push({ who: "owner", kind: "cash", qty: 2 });
  expectEq("double press on Yes: one sale", await salesOf(p), 1); expectEq("double press on Yes: stock 40 − 2", await stockOf(p), 38);

  // 2. a sale sheet closed, or the page reloaded, before Yes writes nothing
  await startSale(p, 5); await btn(p, /^Cash$/).click(); await btn(p, /Next: check/).click(); await p.keyboard.press("Escape"); await sleep(500);
  await startSale(p, 7); await p.reload(); await sleep(1000);
  expectEq("closed or reloaded before Yes: still one sale", await salesOf(p), 1); expectEq("closed or reloaded before Yes: stock unchanged", await stockOf(p), 38);

  // 3. owner online, helper offline: both write; the helper comes back
  await sync(h); await go(h, "/counter"); await H.ctx.setOffline(true);
  await cashSale(h, "helper", 3); await udhaarSale(p, "owner", 1);
  await H.ctx.setOffline(false); await sync(h); await sync(p); await sync(h);
  await both("owner online, helper was offline", p, h);

  // 4. helper online, owner offline; the owner's app is closed and reopened while still offline
  await go(p, "/counter"); await O.ctx.setOffline(true);
  await cashSale(p, "owner", 2); await repay(h, "helper", 20);
  await p.close(); const p2 = await O.ctx.newPage(); await go(p2, "/stock"); const offStock = Number(((await p2.locator("main").innerText()).replace(/\s+/g, " ").match(/Atta.*?(\d+) packet/) ?? [])[1]);
  expectEq("owner restarted offline: own sale still there (40 − 2 − 3 − 1 − 2)", offStock, 32);
  await O.ctx.setOffline(false); await sync(p2); await sync(h); await sync(p2);
  await both("helper online, owner was offline", p2, h);
  expectEq("repayment is not a sale (sales count unchanged by it)", await salesOf(p2), expected().sales);

  // 5. pressing Sync again and again changes nothing
  for (let i = 0; i < 3; i++) { await sync(p2); await sync(h); }
  await both("after 3 more syncs on each phone", p2, h);

  // 6. the shop server is down; both phones keep selling; it comes back
  server.stop(); await sleep(800);
  await cashSale(p2, "owner", 1); await cashSale(h, "helper", 4);
  await server.restart(); await sleep(1500); await sync(p2); await sync(h); await sync(p2);
  await both("server was down, both phones sold", p2, h);

  // 7. the owner's money report agrees with the arithmetic here (repayment excluded, every cost written)
  const e = expected(); await go(p2, "/owner"); const work = (await p2.locator('section[aria-label="profit working"]').innerText()).replace(/\s+/g, " ");
  console.log(`  report: ${work.slice(0, 200)}`);
  for (const [l, v] of [["sales", e.salesRupees], ["cost", e.costRupees], ["profit", e.salesRupees - e.costRupees]]) expectEq(`money report shows ${l} ₹${v}`, work.includes(`₹${v.toLocaleString("en-IN")}`), true);

  // 8. backup and restore
  await go(p2, "/devices"); const dl = p2.waitForEvent("download"); await btn(p2, /Save a backup file/).click(); const file = await (await dl).path();
  const j = JSON.parse(fs.readFileSync(file, "utf8")); expectEq("backup is a Tarazu backup of this shop", j.format, "tarazu-backup-1"); console.log(`    backup holds ${j.events.length} entries`);
  await p2.locator('input[type="file"]').setInputFiles(file); await waitText(p2, /Restored 0\. Skipped \d+ already here/); console.log("  ok  restoring the same backup adds nothing (no double entries)");
  await both("after restoring the backup over itself", p2, h);
  const bad = file + ".bad.json"; fs.writeFileSync(bad, "{\"not\":\"tarazu\"}"); await go(p2, "/devices"); await p2.locator('input[type="file"]').setInputFiles(bad); await waitText(p2, /not a Tarazu backup file/); console.log("  ok  a wrong file is refused with a message");
  // a sale made while offline has not reached the shop server; the backup taken now holds it
  await go(p2, "/counter"); await O.ctx.setOffline(true); await startSale(p2, 1); await btn(p2, /^Cash$/).click(); await btn(p2, /Next: check/).click(); await yes(p2);
  await go(p2, "/devices"); const dl2 = p2.waitForEvent("download"); await btn(p2, /Save a backup file/).click(); const file2 = await (await dl2).path();
  expectEq("the offline backup holds the unsynced sale", JSON.parse(fs.readFileSync(file2, "utf8")).events.filter((x) => x.delivery === "local").length, 1);
  // the same owner logs in on a wiped phone (all browser data gone): what reached the server comes back by itself
  const N = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: "en-IN" }); await N.addInitScript(() => { try { localStorage.setItem("tarazu-lang", "en"); } catch {} });
  const n = await N.newPage(); await login(n, "meena-final@mail.com", STRONG_PW); await sleep(3000); await sync(n);
  expectEq("wiped phone after login: stock back from the server (without the unsynced sale)", await stockOf(n), expected().stock); expectEq("wiped phone after login: Sita\x27s dues back", await dueOf(n), expected().due);
  // restoring the backup there does NOT bring back the unsynced sale: a new login is a new phone identity, so its entries count as
  // "from other phones" (measured limitation, see docs/FINAL_APPLICATION_AUDIT.md). Nothing is doubled either.
  await go(n, "/devices"); await n.locator("input[type=\"file\"]").setInputFiles(file2); const msg = (await n.getByText(/Restored \d+\. Skipped/).first().innerText()).replace(/\s+/g, " "); console.log(`    restore on the new login: ${msg}`);
  expectEq("restore on a new login: the unsynced sale is counted as from another phone, not added", /^Restored 0\. Skipped 9 already here, 1 from other phones/.test(msg), true);
  expectEq("restore on a new login: stock unchanged (nothing doubled)", await stockOf(n), expected().stock);
  // the sale reaches the shop when the phone that wrote it is online again
  await O.ctx.setOffline(false); await sync(p2); book.push({ who: "owner", kind: "cash", qty: 1 }); await sync(n); await sync(h);
  await both("the old phone came back online and synced", n, h); expectEq("old phone agrees", await stockOf(p2), expected().stock);

  // 9. editing an item: new sales use the new price, old bills keep theirs
  await go(n, "/stock"); await n.locator("main button.card").filter({ hasText: "Atta" }).first().click(); await btn(n, /Edit price \/ name/).click();
  await n.getByLabel(/Selling price/).fill("55"); await btn(n, /Save item/).click(); await sleep(800);
  await startSale(n, 1); await btn(n, /^Cash$/).click(); await btn(n, /Next: check/).click(); await yes(n);
  await go(n, "/history"); const hist = (await n.locator("main").innerText()).replace(/\s+/g, " ");
  expectEq("new sale at the new price (₹55)", /sold 1 packet Atta ₹55 paid/.test(hist), true); expectEq("older bills keep ₹50 a packet", /sold 2 packet Atta ₹100 paid/.test(hist), true);
  expectEq("stock after the ₹55 sale", await stockOf(n), expected().stock - 1);
  // 10. the owner cancels that sale: stock comes back once, the original stays in History, the money report leaves it out
  await go(n, "/history"); await n.locator("article").filter({ hasText: /₹55 paid/ }).first().getByRole("button", { name: /Cancel this entry/ }).click();
  await has(n, "the cancel read-back says the original stays", sheet(n), /The original stays in history/); await yes(n); await sleep(800);
  expectEq("after cancelling: stock back", await stockOf(n), expected().stock);
  await go(n, "/history"); const after = (await n.locator("main").innerText()).replace(/\s+/g, " "); console.log("    history after the cancel: " + (after.match(/[^|]{0,80}cancel[^|]{0,80}/i) ?? [""])[0]);
  expectEq("the cancelled sale is still in History (audit trail)", /sold 1 packet Atta ₹55 paid/.test(after), true);
  expectEq("it has no second Cancel button", await n.locator("article").filter({ hasText: /₹55 paid/ }).first().getByRole("button", { name: /Cancel this entry/ }).count(), 0);
  { const e2 = expected(); await go(n, "/owner"); const w = (await n.locator('section[aria-label="profit working"]').innerText()).replace(/\s+/g, " "); expectEq(`money report leaves the cancelled sale out (sales ₹${e2.salesRupees})`, w.includes(`₹${e2.salesRupees.toLocaleString("en-IN")}`), true); }
  // 11. a helper cannot cancel a paid sale (that would give money back)
  await sync(n); await sync(h); await go(h, "/history"); await h.locator("article").filter({ hasText: /Raju sold 4 packet Atta/ }).first().getByRole("button", { name: /Cancel this entry/ }).click();
  await has(h, "helper cancelling a paid sale is refused", sheet(h), /Only the owner can do this/); expectEq("with no save button", await sheet(h).getByRole("button", { name: /^Yes, save/ }).count(), 0); await h.keyboard.press("Escape");
  // 12. the owner removes the helper's phone: its next entries are refused by the shop server and never reach the owner
  n.on("dialog", (d) => d.accept()); await go(n, "/devices"); const devs = n.locator("main li, main article, main div").filter({ hasText: /Raju/ }).filter({ has: n.getByRole("button", { name: /Remove/ }) });
  await devs.last().getByRole("button", { name: /Remove/ }).click(); await sleep(1500); await has(n, "the helper phone shows as removed", n.locator("main"), /removed/);
  const before = await stockOf(n); await cashSale(h, "helper", 1); book.pop(); await sync(h); await sync(n);
  expectEq("a removed phone's new sale does not reach the owner", await stockOf(n), before);
  await sync(h); await go(h, "/counter"); await sleep(1500); await has(h, "the removed helper is told plainly", h.locator("body"), /This phone was removed by the owner/);
  console.log("\nFINANCE AND SYNC E2E PASSED");
} catch (e) { failed = true; console.error("\nFINANCE AND SYNC E2E FAILED:", e.message); for (const c of browser.contexts()) for (const g of c.pages()) console.error("--- page:", g.url(), "\n", (await g.locator("body").innerText().catch(() => "")).replace(/\n+/g, " | ").slice(0, 900)); }
finally { await browser.close(); try { server.stop(); } catch {} }
process.exit(failed ? 1 : 0);
