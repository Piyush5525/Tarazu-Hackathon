// OWNER AND HELPERS FAR APART: separate Chrome profiles, a real relay (Cloudflare's own runtime on this computer, or RELAY_URL), the real screens.
// Local ways are cut: phone-to-phone links are removed from the browser and every /api call is blocked, so what arrives came through the relay.
// "Closing the app" closes the page; opening it offline needs the installed app files. Run: npm run build && node e2e/remote.mjs  (PART=money or PART=ui for one half; give each its own E2E_PORT and E2E_RELAY_PORT to run them side by side)
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn, spawnSync } from "node:child_process";
import { APP_URL, BASE, btn, expectEq, keys, launch, sleep, startAlone, startServer, waitText } from "./lib.mjs";

const RP = Number(process.env.E2E_RELAY_PORT || 8798), REAL = process.env.RELAY_URL || `http://127.0.0.1:${RP}`,
  /** The public app talks only to encrypted addresses. A local relay has none, so the browser is given a made-up one that leads to it. */ RELAY = APP_URL && !process.env.RELAY_URL ? "https://relay.test" : REAL, dir = path.resolve("cloud/relay"), wr = path.join(dir, "node_modules/wrangler/bin/wrangler.js"); let relayProc = null;
if (!process.env.RELAY_URL) {
  if (!fs.existsSync(wr)) { console.error("Install the relay's tools first:  npm ci --prefix cloud/relay"); process.exit(1); }
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-relay-")), env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
  for (const d of ["tarazu-sync-relay", "tarazu-backup"]) spawnSync(process.execPath, [wr, "d1", "migrations", "apply", d, "--local", "--persist-to", keep], { cwd: dir, env });
  relayProc = spawn(process.execPath, [wr, "dev", "--local", "--port", String(RP), "--persist-to", keep, "--show-interactive-dev-session=false"], { cwd: dir, env, stdio: "ignore" });
}
for (let i = 0; ; i++) { try { if ((await fetch(REAL + "/health")).ok) break; } catch { /* starting */ } if (i > 60) throw new Error("relay did not start"); await sleep(500); }

const server = await startServer(), browser = await launch(), t0 = Date.now(), log = (s) => console.log(`[${((Date.now() - t0) / 1000).toFixed(0)}s] ${s}`); let failed = false, api = 0, crashes = 0; const wire = [], PART = process.env.PART /* "money" or "ui" runs half; empty runs everything */, shots = process.env.SHOTS;
async function device(name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: "en-IN" });
  await ctx.addInitScript(() => { try { localStorage.setItem("tarazu-lang", "en"); } catch { /* */ } delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; });
  await ctx.route((u) => u.pathname.startsWith("/api/"), (r) => { api++; return r.abort(); });
  const toRelay = async () => { if (RELAY !== REAL) await ctx.route((u) => u.href.startsWith(RELAY), async (r) => { if (D.off) return r.abort(); try { const q = r.request(), h = await fetch(REAL + q.url().slice(RELAY.length), { method: q.method(), headers: q.headers(), body: q.postData() ?? undefined }); await r.fulfill({ status: h.status, headers: Object.fromEntries(h.headers), body: await h.text() }); } catch { await r.abort().catch(() => {}); } }); }; await toRelay();
  ctx.on("request", (r) => { if (r.url().startsWith(RELAY)) wire.push(r.postData() ?? ""); });
  const D = { name, ctx, page: null, off: false, toRelay, async open(p = "/counter") { D.page = await ctx.newPage(); D.page.on("console", (m) => { if (m.type() === "error" && /Content Security Policy|integrity|Hydration|Minified React/i.test(m.text())) { crashes++; console.log(`[${name}]`, m.text().slice(0, 300)); } }); D.page.on("pageerror", (e) => { crashes++; console.log(`[${name}]`, e.message); }); await D.page.goto(BASE + p, { waitUntil: "domcontentloaded" }); await sleep(700); }, async close() { await D.page.close(); }, async net(on) { D.off = !on; await ctx.setOffline(!on); } };
  return D;
}
const go = async (D, u) => { await D.page.goto(BASE + u, { waitUntil: "domcontentloaded" }); await sleep(500); };
const sheet = (D) => D.page.locator('[role="dialog"]').last();
const saved = async (D) => { await btn(D.page, /Yes, save/).click(); await waitText(D.page, /Saved on this phone/); };
const sale = async (D, qty, how, who) => { await go(D, "/counter"); await btn(D.page, /^Sale/).click(); await btn(D.page, /Add item/).click(); await sheet(D).getByRole("button", { name: /Maggi/ }).first().click(); await keys(D.page, qty); await btn(D.page, /^Add$/).click(); await btn(D.page, /Next: payment/).click(); if (who) { await btn(D.page, /Customer/).click(); await btn(D.page, who).click(); } await btn(D.page, how).click(); await btn(D.page, /Next: check/).click(); await saved(D); };
const stockIn = async (D, qty) => { await go(D, "/counter"); await D.page.locator('[data-tara="stockin"]').click(); await sheet(D).getByRole("button", { name: /Maggi/ }).first().click(); await keys(D.page, qty); await btn(D.page, /^Add$/).click(); await btn(D.page, /^Skip/).click(); await saved(D); };
const pay = async (D, amt) => { await go(D, "/counter"); await btn(D.page, /Payment received/).click(); await btn(D.page, /Raju/).click(); await keys(D.page, amt); await btn(D.page, /^Cash$/).click(); await btn(D.page, /Next: check/).click(); await saved(D); };
const stockOf = async (D) => { await go(D, "/stock"); await waitText(D.page, /Maggi/); return Number(/(-?\d+) packet/.exec(await D.page.locator("button", { hasText: "Maggi" }).first().innerText())?.[1]); };
const dueOf = async (D) => { await go(D, "/customers"); await waitText(D.page, /Raju/); return Number(/₹([\d,]+)/.exec(await D.page.locator("button", { hasText: "Raju" }).first().innerText())?.[1].replace(/,/g, "")); };
const row = async (D, k) => Number(await D.page.locator(`[data-remote="${k}"] b`).innerText());
const sync = async (D) => { if (!D.page.url().endsWith("/devices")) await go(D, "/devices"); const b = D.page.getByTestId("remote-sync"); await b.waitFor(); await D.page.waitForFunction(() => !document.querySelector('[data-testid="remote-sync"]')?.disabled, null, { timeout: 20000 }); await b.click(); await sleep(250); await D.page.waitForFunction(() => !document.querySelector('[data-testid="remote-sync"]')?.disabled, null, { timeout: 30000 }); await sleep(250); };
const line = (D) => D.page.getByTestId("remote-line").innerText();
const shot = async (D, n) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await D.page.screenshot({ path: `${shots}/${n}.png`, fullPage: true }); } };
const ready = (D) => D.page.waitForFunction(() => navigator.serviceWorker?.controller, null, { timeout: 90000 });
async function pair(O, name, typed) {
  await go(O, "/devices"); await O.page.getByTestId("remote-add").click(); await O.page.getByTestId("remote-invite").click(); await O.page.getByTestId("code-invite").waitFor({ timeout: 20000 });
  const code = typed ? await O.page.getByTestId("invite-text").innerText() : await O.page.getByTestId("code-invite").inputValue(); if (!typed) await shot(O, "owner-invite");
  const H = await device(name); await H.open("/"); await btn(H.page, /Connect to the owner's phone/).click(); await H.page.getByLabel("Your name").fill(name); await H.page.getByLabel("Name of this phone").fill(name + " phone"); await H.page.getByTestId("join-peer").click();
  await H.page.getByTestId("input-offer").fill(code); await H.page.getByTestId("use-offer").click(); await H.page.getByTestId("helper-check").waitFor({ timeout: 20000 }); const a = await H.page.getByTestId("helper-check").innerText(); await shot(H, "helper-waiting");
  if (!typed) { await H.close(); await H.open("/"); await H.page.getByTestId("helper-check").waitFor({ timeout: 20000 }); log("the new phone was closed while waiting, and still waits after opening"); }
  await O.page.getByTestId("join-request").waitFor({ timeout: 30000 }); expectEq(`${name}: the same number on both phones`, await O.page.getByTestId("owner-check").innerText(), a); await shot(O, "owner-join-request");
  await btn(O.page, /Yes, allow/).click(); await H.page.waitForURL("**/counter", { timeout: 40000 }); await ready(H); log(`${name} joined over the internet (${typed ? "typed" : "scanned"} code)`); return { H, code };
}
const onlyDefaultRelay = REAL.startsWith("https"); // a typed code has no address in it, so it needs the relay the app is built with
try {
  const O = await device("owner"); await O.open("/"); await startAlone(O.page); await ready(O);
  await go(O, "/stock"); await btn(O.page, /^Item/).click(); await O.page.getByLabel("Item name").fill("Maggi"); await O.page.getByLabel(/Selling price/).fill("20"); await O.page.getByLabel(/buying cost/).fill("12"); await O.page.getByLabel(/How many do you have now/).fill("100"); await btn(O.page, /Save item/).click(); await waitText(O.page, /100 packet/);
  await go(O, "/customers"); await btn(O.page, /^New/).click(); await O.page.getByLabel("Name", { exact: true }).fill("Raju"); await O.page.getByLabel(/Old balance/).fill("1000"); await btn(O.page, /Save customer/).click(); await waitText(O.page, /Raju/);
  await sleep(800); expectEq("nothing goes to the relay before the owner switches it on", wire.length, 0);
  await go(O, "/devices"); await O.page.getByTestId("remote-on").click(); await shot(O, "owner-switch-on"); await O.page.locator("details summary", { hasText: "another address" }).click(); await O.page.getByTestId("remote-url").fill(RELAY); await btn(O.page, /Yes, switch on/).click(); await O.page.getByTestId("remote-add").waitFor({ timeout: 30000 }); log("owner switched the internet connection on");
  const { H, code } = await pair(O, "Sunil", false); if (PART !== "ui") { const T = (await pair(O, "Bina", onlyDefaultRelay)).H;
  expectEq("Sunil's first copy: stock", await stockOf(H), 100); expectEq("Sunil's first copy: Raju owes", await dueOf(H), 1000);
  { const X = await device("Thief"); await X.open("/"); await btn(X.page, /Connect to the owner's phone/).click(); await X.page.getByLabel("Your name").fill("X"); await X.page.getByTestId("join-peer").click(); await X.page.getByTestId("input-offer").fill(code); await X.page.getByTestId("use-offer").click(); for (let i = 0; i < 8 && !(await X.page.getByText(/already used/).count()); i++) { await sync(O); await sleep(2500); } /* his request may still be on its way when the owner looks */ await waitText(X.page, /already used/, 5000); log("a used invitation is refused"); await X.ctx.close(); }

  // ---- both lose the internet; both work, close the app and open it again without internet ----
  await O.net(false); await H.net(false);
  await sale(O, "10", /^Cash$/); await stockIn(O, "50"); await pay(O, "300");
  await sale(H, "20", /^Cash$/); await sale(H, "5", /^Udhaar$/, /Raju/);
  for (const D of [O, H]) { await D.close(); await D.open("/counter"); }
  expectEq("offline after reopening: owner's stock", await stockOf(O), 140); expectEq("offline after reopening: helper's stock", await stockOf(H), 75); expectEq("offline: helper sees Raju", await dueOf(H), 1100);
  await H.page.goto(BASE + "/devices", { waitUntil: "commit" }); const said = new Set(); for (let i = 0; i < 60; i++) { const [a, n] = await H.page.evaluate(() => [document.querySelector('[data-testid="remote-line"]')?.innerText ?? "", Number(document.querySelector('[data-remote="unsent"] b')?.innerText ?? 0)]).catch(() => ["", 0]); if (a) said.add(a); if (/Waiting for internet/.test(a) && n === 2) break; await sleep(100); }
  expectEq("offline with 2 unsent entries, it never says synced, not even while opening", [...said].some((x) => /synced/i.test(x)), false); expectEq("helper: only on this phone", await row(H, "unsent"), 2); if (!/Waiting for internet/.test(await line(H))) throw new Error("helper should wait for internet: " + await line(H)); await shot(H, "helper-offline");
  // ---- the helper alone comes online, then goes away again ----
  await H.net(true); await sync(H); expectEq("sent, but not called synced: waiting for the owner's phone", await row(H, "atrelay"), 2); if (!/count for the shop when the owner's phone comes online/.test(await line(H))) throw new Error(await line(H)); await shot(H, "helper-sent");
  await go(H, "/history"); expectEq("History says the same", await H.page.locator("article", { hasText: "Sent, waiting for the owner's phone" }).count(), 2); await H.net(false); await H.close(); expectEq("the owner has not got it yet", await stockOf(O), 140);
  // ---- the owner alone comes online ----
  await O.net(true); await sync(O); expectEq("owner's phone took Sunil's entries: stock", await stockOf(O), 115); expectEq("Raju owes", await dueOf(O), 800); await sync(O); await O.net(false); await O.close();
  // ---- the helper comes back ----
  await H.net(true); await H.open("/devices"); await sync(H); expectEq("accepted by the owner's phone: nothing waits", await row(H, "atrelay") + await row(H, "unsent"), 0); expectEq("Sunil: stock", await stockOf(H), 115); expectEq("Sunil: Raju owes", await dueOf(H), 800);
  await sync(T); expectEq("Bina: stock", await stockOf(T), 115); log("the owner and the helper were never online together");
  await O.net(true); await O.open("/devices"); for (let i = 0; i < 10; i++) { await sync(H); await sync(O); await H.page.reload(); await O.page.reload(); await sleep(500); } for (const D of [O, H, T]) { expectEq(`after ten more syncs, ${D.name}: stock`, await stockOf(D), 115); expectEq(`${D.name}: Raju owes`, await dueOf(D), 800); }
  await go(O, "/owner"); const money = (await O.page.locator("main").innerText()).replace(/\s+/g, " "); if (!/Money received ₹900 ₹600 sales \+ ₹300 old dues/.test(money)) throw new Error("owner's money: " + money.slice(0, 600)); console.log("  ok  Owner page: ₹900 received = ₹600 sales + ₹300 old dues");
  await go(O, "/insights"); const rep = (await O.page.locator("main").innerText()).replace(/\s+/g, " "); if (!/₹700/.test(rep)) throw new Error("report should show sales 700: " + rep.slice(0, 500)); console.log("  ok  Report: sales ₹700");

  // ---- nobody presses anything: a sale travels by itself ----
  await go(O, "/counter"); await sale(H, "1", /^Cash$/); const s0 = Date.now(); await go(O, "/stock"); await O.page.getByText(/114 packet/).first().waitFor({ timeout: 60000 }); log(`a sale reached the other phone by itself in ${((Date.now() - s0) / 1000).toFixed(0)} s, both apps open`);
  // ---- the owner removes Sunil while Sunil is offline ----
  await H.net(false); await sale(H, "2", /^Cash$/); await go(O, "/devices"); O.page.on("dialog", (d) => d.accept()); await O.page.locator("div.rounded-xl", { hasText: "Sunil phone" }).getByRole("button", { name: /Remove/ }).click(); await sleep(500); await sync(O); await H.net(true); await sync(H); if (!/access was removed/.test(await line(H))) throw new Error(await line(H)); await shot(H, "helper-removed"); expectEq("his entry is still on his phone", await stockOf(H), 112); expectEq("and not in the shop's book", await stockOf(O), 114); await waitText(H.page, /removed by the owner/);
  await go(O, "/devices"); await O.page.getByTestId("allow-again").click(); await sleep(400); await sync(O); await sync(H); await sync(O); await sync(H); expectEq("allowed again: the waiting entry arrives", await stockOf(O), 112);
  // ---- a price nobody but the owner may see ----
  const seen = await H.page.evaluate(() => new Promise((ok) => { const q = indexedDB.open("tarazu-retail-v1"); q.onsuccess = () => { const a = q.result.transaction("events").objectStore("events").getAll(); a.onsuccess = () => ok(JSON.stringify(a.result)); }; })); expectEq("no buying price on the helper's phone", /costPaise/.test(seen), false);
  const all = wire.join("\n"); expectEq("nothing readable was sent to the relay", ["Maggi", "Raju", "Sunil", "Fictional", "Meena", "SALE"].filter((w) => all.includes(w)).join(), ""); log(`${wire.length} requests to the relay in the whole run`);
  // ---- the relay is gone: the shop goes on ----
  for (const D of [O, H]) await D.ctx.route((u) => u.href.startsWith(RELAY), (r) => r.abort()); await sale(H, "1", /^Cash$/); expectEq("relay gone: selling goes on", await stockOf(H), 111); await sync(H); if (!/Waiting for internet/.test(await line(H))) throw new Error(await line(H)); for (const D of [O, H]) await D.ctx.unrouteAll({ behavior: "ignoreErrors" }); for (const D of [O, H]) await D.ctx.route((u) => u.pathname.startsWith("/api/"), (r) => { api++; return r.abort(); }); for (const D of [O, H]) await D.toRelay(); await sync(H); await sync(O); await sync(H); expectEq("relay back: it catches up", await stockOf(O), 111);
  }
  // ---- three languages, small and large ----
  if (PART !== "money")
  for (const lang of ["hi", "bn", "en"]) for (const w of [320, 390, 1366]) for (const D of [O, H]) { await D.ctx.addInitScript((l) => localStorage.setItem("tarazu-lang", l), lang); await D.page.setViewportSize({ width: w, height: 800 }); await go(D, "/devices"); /* offsetHeight: the laid-out size; cards are drawn slightly smaller while they scroll into view */ const r = await D.page.evaluate(() => { const p = document.querySelector('[data-testid="remote-panel"]'); return { over: document.documentElement.scrollWidth - innerWidth, small: [...p.querySelectorAll("button, summary, input")].filter((e) => e.offsetParent && e.offsetHeight < 48).map((e) => `${e.innerText.slice(0, 30)} ${e.offsetHeight}px`), latin: localStorage.getItem("tarazu-lang") === "en" ? [] : [...p.querySelectorAll("p,b,span,button,h2,summary")].filter((e) => e.offsetParent && !e.children.length && /[A-Za-z]{4,}/.test(e.innerText) && !/workers|http|AM|PM/.test(e.innerText) && !/^\d+ \w+ \d+/.test(e.innerText)).map((e) => e.innerText.slice(0, 40)) }; }); if (r.over > 1 || r.small.length || r.latin.length) throw new Error(`${D.name} ${lang} ${w}: ${JSON.stringify(r)}`); if (w !== 320) await shot(D, `${D.name}-${lang}-${w}`); }
  if (PART !== "money") console.log("  ok  the panel fits at 320, 390 and 1366 px in three languages, every target at least 48 px");
  // ---- switch it off: the relay forgets the shop ----
  await go(O, "/devices"); await O.page.setViewportSize({ width: 390, height: 800 }); await O.page.locator("summary", { hasText: "Details for support" }).click(); await O.page.getByTestId("remote-off").click(); await btn(O.page, /Yes, switch off/).click(); await O.page.getByTestId("remote-on").waitFor({ timeout: 20000 }); log("switched off");
  expectEq("no page errors", crashes, 0); console.log(`  local calls blocked: ${api}`); console.log("\nFAR-APART PHONES PASSED (" + (process.env.RELAY_URL ? "deployed relay" : "local relay") + (APP_URL ? ", public app " + APP_URL : "") + ")");
} catch (e) { failed = true; console.error("\nFAR-APART PHONES FAILED:", e); if (shots) for (const c of browser.contexts()) for (const p of c.pages()) await p.screenshot({ path: `${shots}/fail-${Math.random().toString(36).slice(2, 6)}.png` }).catch(() => {}); }
finally { await browser.close(); server.stop(); if (relayProc) { if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(relayProc.pid), "/t", "/f"]); else relayProc.kill(); } process.exit(failed ? 1 : 0); }
