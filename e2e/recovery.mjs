// THE OWNER LOSES THE PHONE: backup with a recovery code, a new phone, the helper goes on, the old phone comes back. Real screens, real relay code, fictional shop.
// Run: npm run build && node e2e/recovery.mjs   (APP_URL and RELAY_URL test the public app and the deployed relay)
import fs from "node:fs";
import { BASE, btn, expectEq, keys, launch, sleep, startAlone, startServer, waitText } from "./lib.mjs";
import { farPhone, RELAY, startRelay } from "./far.mjs";

const relay = await startRelay(), server = await startServer(), browser = await launch(), t0 = Date.now(), log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`), shots = process.env.SHOTS, all = []; let failed = false;
const phone = async (n) => { const D = await farPhone(browser, n); all.push(D); return D; };
const go = async (D, u) => { await D.page.goto(BASE + u, { waitUntil: "domcontentloaded" }); await sleep(500); };
const sheet = (D) => D.page.locator('[role="dialog"]').last();
const shot = async (D, n) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await D.page.screenshot({ path: `${shots}/${n}.png`, fullPage: true }); } };
const sale = async (D, qty, expect = /Saved on this phone/) => { await go(D, "/counter"); await btn(D.page, /^Sale/).click(); await btn(D.page, /Add item/).click(); await sheet(D).getByRole("button", { name: /Maggi/ }).first().click(); await keys(D.page, qty); await btn(D.page, /^Add$/).click(); await btn(D.page, /Next: payment/).click(); await btn(D.page, /^Cash$/).click(); await btn(D.page, /Next: check/).click(); await btn(D.page, /Yes, save/).click(); await waitText(D.page, expect); };
const stockOf = async (D) => { await go(D, "/stock"); await waitText(D.page, /Maggi/); return Number(/(-?\d+) packet/.exec(await D.page.locator("button", { hasText: "Maggi" }).first().innerText())?.[1]); };
const idle = (D) => D.page.waitForFunction(() => !document.querySelector('[data-testid="remote-sync"]')?.disabled, null, { timeout: 25000 });
const sync = async (D) => { if (!D.page.url().endsWith("/devices")) await go(D, "/devices"); await D.page.getByTestId("remote-sync").waitFor(); await idle(D); await D.page.getByTestId("remote-sync").click(); await sleep(300); await idle(D); await sleep(300); };
const backupDone = (D) => D.page.waitForFunction(() => document.querySelector('[data-testid="backup-line"]')?.textContent?.includes("Every entry is in it"), null, { timeout: 40000 });
async function findShop(D, code) { await D.open("/"); await D.page.getByTestId("go-restore").click(); await D.page.locator("summary", { hasText: "another address" }).click(); await D.page.getByTestId("restore-url").fill(RELAY); await D.page.getByTestId("restore-code").fill(code); await D.page.getByTestId("restore-find").click(); }
try {
  const O = await phone("owner"); await O.open("/"); await startAlone(O.page); await O.page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 90000 });
  await go(O, "/stock"); await btn(O.page, /^Item/).click(); await O.page.getByLabel("Item name").fill("Maggi"); await O.page.getByLabel(/Selling price/).fill("20"); await O.page.getByLabel(/buying cost/).fill("12"); await O.page.getByLabel(/How many do you have now/).fill("100"); await btn(O.page, /Save item/).click(); await waitText(O.page, /100 packet/);
  await go(O, "/devices"); await O.page.getByTestId("remote-on").click(); await O.page.locator("details summary", { hasText: "another address" }).click(); await O.page.getByTestId("remote-url").fill(RELAY); await btn(O.page, /Yes, switch on/).click(); await O.page.getByTestId("remote-add").waitFor({ timeout: 30000 });
  // a helper joins
  await O.page.getByTestId("remote-add").click(); await O.page.getByTestId("remote-invite").click(); await O.page.getByTestId("code-invite").waitFor({ timeout: 20000 }); const inv = await O.page.getByTestId("code-invite").inputValue();
  const H = await phone("Sunil"); await H.open("/"); await btn(H.page, /Connect to the owner's phone/).click(); await H.page.getByLabel("Your name").fill("Sunil"); await H.page.getByLabel("Name of this phone").fill("Sunil phone"); await H.page.getByTestId("join-peer").click(); await H.page.getByTestId("input-offer").fill(inv); await H.page.getByTestId("use-offer").click();
  await O.page.getByTestId("join-request").waitFor({ timeout: 40000 }); await btn(O.page, /Yes, allow/).click(); await H.page.waitForURL("**/counter", { timeout: 40000 }); log("the helper joined");

  // ---- the backup is off until the owner switches it on; the code must be typed back ----
  await go(O, "/devices"); expectEq("nothing was backed up before", O.wire.some((w) => /"claim"/.test(w)), false); await O.page.getByTestId("backup-on").click(); const code = await O.page.getByTestId("recovery-code").getAttribute("data-code"); await shot(O, "backup-code");
  await btn(O.page, /I wrote it down/).click(); await O.page.getByTestId("recovery-check").fill("AAAABBBB"); await btn(O.page, /Yes, back up/).click(); await waitText(O.page, /not the end of the code/); await O.page.getByTestId("recovery-check").fill(code.split("-").slice(-2).join(" ").toLowerCase()); await btn(O.page, /Yes, back up/).click(); await backupDone(O); await shot(O, "backup-on"); log("the first backup is complete");
  expectEq("the code never left the phone", [...O.wire].some((w) => w.includes(code) || w.includes(code.replaceAll("-", ""))), false); expectEq("nothing readable left the phone", O.wire.some((w) => /Maggi|Meena|Fictional/.test(w)), false);
  expectEq("the code is not kept on the phone", await O.page.evaluate(async (c) => { const db = await new Promise((ok) => { const r = indexedDB.open("tarazu-retail-v1"); r.onsuccess = () => ok(r.result); }); const rows = await new Promise((ok) => { const r = db.transaction("meta").objectStore("meta").getAll(); r.onsuccess = () => ok(r.result); }); db.close(); const t = JSON.stringify(rows) + JSON.stringify(localStorage); return t.includes(c) || t.includes(c.replaceAll("-", "")); }, code), false);
  await sale(O, "10"); await go(O, "/devices"); expectEq("a new sale is honestly shown as not in the backup", await O.page.getByTestId("backup-line").getAttribute("data-behind"), "1"); await waitText(O.page, /1 newer entry is only on this phone/); await O.page.getByTestId("backup-now").click(); await backupDone(O);
  const [file] = await Promise.all([O.page.waitForEvent("download"), O.page.getByTestId("backup-file").click()]), filePath = await file.path(); expectEq("the backup file is locked", /Maggi|Meena/.test(fs.readFileSync(filePath, "utf8")), false);

  // ---- after the backup: the helper sells, the owner takes it in and sells too, the helper hears of it. Then the owner's phone is gone ----
  await sale(H, "5"); await sync(H); await sync(O); await sale(O, "3"); await sync(O); await sync(H); await sync(H); expectEq("helper before the loss", await stockOf(H), 82); await sale(H, "2"); await O.net(false); await O.close(); log("the owner's phone is lost");

  // ---- a new phone ----
  const N = await phone("new phone"); await findShop(N, "ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2-3456"); await N.page.getByRole("alert").first().waitFor(); expectEq("a wrong code opens nothing", await N.page.getByText(/entries, as of/).count(), 0); await shot(N, "restore-wrong");
  await N.page.getByTestId("restore-code").fill(code.toLowerCase().replaceAll("-", " ")); await N.page.getByTestId("restore-find").click(); await waitText(N.page, /Fictional Kirana: \d+ entries, as of/, 30000); await shot(N, "restore-ask"); await btn(N.page, /Yes, bring it here/).click();
  await N.page.waitForURL("**/devices", { timeout: 40000 }); await N.page.getByTestId("moved-here").waitFor(); await shot(N, "restored"); await btn(N.page, /I looked/).click(); await N.page.getByTestId("moved-here").waitFor({ state: "detached" }); log("the shop is on the new phone");
  await sync(N); await sync(H); await sync(H); await sync(N); expectEq("helper sales and the owner's sale after the backup are back", await stockOf(N), 80); await sync(H); expectEq("helper agrees", await stockOf(H), 80); expectEq("nothing of the helper waits", Number(await (await go(H, "/devices"), H.page.locator('[data-remote="unsent"] b')).innerText()), 0);
  await sale(N, "1"); await sync(N); await sync(H); expectEq("the helper goes on with the new phone, without connecting again", await stockOf(H), 79);
  await go(N, "/devices"); await N.page.getByTestId("backup-now").click(); await backupDone(N); log("the new phone goes on with the same backup and code");

  // ---- the old phone is found: it was offline and somebody sold on it ----
  await O.open("/counter"); await sale(O, "4"); expectEq("the old phone, still offline, does not know yet", await stockOf(O), 78);
  await O.net(true); await go(O, "/devices"); await O.page.getByTestId("moved-away").waitFor({ timeout: 60000 }); await waitText(O.page, /from this phone not in the backup: sent to the new phone/, 30000); await shot(O, "old-phone");
  await sale(O, "9", /on another phone now/); expectEq("the old phone writes nothing more", await stockOf(O), 78);
  await sync(N); await N.page.getByTestId("held-entries").waitFor({ timeout: 30000 }); expectEq("nothing of it counts before the owner's yes", await stockOf(N), 79); await go(N, "/devices"); await N.page.getByTestId("held-entries").waitFor(); await shot(N, "held");
  await btn(N.page, /Yes, add$/).click(); await N.page.getByTestId("held-entries").waitFor({ state: "detached", timeout: 20000 }); expectEq("after the yes it counts once", await stockOf(N), 75); await sync(N); await sync(H); expectEq("and for the helper", await stockOf(H), 75); await go(N, "/devices"); await N.page.getByTestId("backup-now").click(); await backupDone(N);

  // ---- a second try with the old file must not bring back an older state ----
  const X = await phone("third"); await X.open("/"); await X.page.getByTestId("go-restore").click(); await X.page.getByTestId("restore-code").fill(code); await X.page.getByTestId("restore-file").setInputFiles(filePath); await X.page.getByTestId("restore-find").click(); await waitText(X.page, /entries, as of/); await btn(X.page, /Yes, bring it here/).click(); await waitText(X.page, /newer backup exists/, 30000); log("an old backup file does not win over the newer online backup");

  // ---- leave nothing behind at the relay ----
  await go(N, "/devices"); await N.page.locator("summary", { hasText: "Lost the code" }).click(); await N.page.getByTestId("backup-off").click(); await btn(N.page, /Yes, delete it/).click(); await N.page.getByTestId("backup-on").waitFor({ timeout: 20000 });
  await N.page.locator("details summary", { hasText: "Details for support" }).click(); await N.page.getByTestId("remote-off").click(); await btn(N.page, /Yes, switch off/).click(); await N.page.getByTestId("remote-on").waitFor({ timeout: 20000 });
  expectEq("page errors", all.reduce((n, D) => n + D.errors, 0), 0); console.log("\nRECOVERY PASSED");
} catch (e) { failed = true; console.log("\nRECOVERY FAILED:", e); for (const D of all) try { console.log(D.name, D.page.url(), (await D.page.locator("body").innerText()).slice(0, 700).replace(/\n+/g, " | ")); await D.page.screenshot({ path: `${process.env.TEMP}/fail-${D.name}.png` }); } catch { /* closed */ } }
await browser.close(); server.stop(); relay.stop(); process.exit(failed ? 1 : 0);
