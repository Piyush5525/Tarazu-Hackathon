// Is the production build installable? Asks Chrome itself (CDP) and checks the service worker serves the app offline.
import { launch, startServer, BASE, sleep, expectEq } from "./lib.mjs";
const server = await startServer(), browser = await launch(); let failed = false;
try {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 } }), page = await ctx.newPage();
  await page.goto(BASE + "/"); await sleep(4000);
  const cdp = await ctx.newCDPSession(page);
  const { installabilityErrors: all } = await cdp.send("Page.getInstallabilityErrors"); const installabilityErrors = all.filter((e) => e.errorId !== "in-incognito"); /* test contexts are incognito-like */
  const { url, errors, data } = await cdp.send("Page.getAppManifest"); const manifest = data;
  console.log("  manifest:", url, "| parse errors:", errors.length);
  const m = JSON.parse(manifest); console.log("  name:", m.name, "| start_url:", m.start_url, "| icons:", m.icons.map((i) => i.sizes + "/" + i.purpose).join(", "));
  if (installabilityErrors.length) console.log(JSON.stringify(installabilityErrors)); expectEq("installability errors", installabilityErrors.length, 0);
  const ok = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); return !!r?.active; }); expectEq("service worker active", ok, true);
  await ctx.setOffline(true); await page.goto(BASE + "/counter"); await sleep(1500);
  const txt = await page.locator("body").innerText(); expectEq("loads offline (no dino page)", txt.length > 20 && !/ERR_|No internet/i.test(txt), true);
  for (const f of ["/images/icon-192.png", "/images/icon-512.png", "/images/icon-maskable-512.png", "/images/apple-touch-icon.png"]) { const r = await page.evaluate((u) => fetch(u).then((x) => x.status), f); expectEq("asset " + f, r, 200); }
  console.log("\nINSTALL CHECK PASSED");
} catch (e) { failed = true; console.error("\nINSTALL CHECK FAILED:", e.message); } finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
