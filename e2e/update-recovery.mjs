// A new version of the app arrives while a page is open. The server no longer has the old version's files.
// 1) the open page must still be able to open its other screens and Tara; 2) if the files are really gone, the person sees a plain
// "Open again" screen (never a blank "Application error"), it never reloads in a loop, and saved entries are still there.
import http from "node:http";
import { btn, expectEq, launch, phone, sleep, startServer, signup, waitText, BASE, PORT } from "./lib.mjs";
const BEHIND = PORT + 400, server = await startServer({ PORT: String(BEHIND) }), browser = await launch();
let updated = false, lost = false; // lost: only the Batches screen's own file is missing
// after the "deploy": a different sw.js, and every old script file is 404
const proxy = http.createServer((q, s) => {
  if ((updated && q.url.startsWith("/_next/static/chunks/")) || (lost && q.url.startsWith("/_next/static/chunks/app/stock/batches/"))) { s.writeHead(404); s.end(); return; }
  const up = http.request({ host: "127.0.0.1", port: BEHIND, path: q.url, method: q.method, headers: updated && q.url === "/sw.js" ? { ...q.headers, "accept-encoding": "identity", "if-none-match": "", "if-modified-since": "" } : q.headers }, (r) => {
    if (!(updated && q.url === "/sw.js")) { s.writeHead(r.statusCode, r.headers); r.pipe(s); return; }
    const b = []; r.on("data", (d) => b.push(d)); r.on("end", () => { const t = Buffer.concat(b).toString("utf8").replace(/const VERSION = "[^"]*"/, 'const VERSION = "next-build"').replace(/const STATIC = \[[^\n]*\];/, "const STATIC = [];"); const h = { ...r.headers }; delete h["content-length"]; delete h.etag; s.writeHead(200, h); s.end(t); });
  }); up.on("error", () => { s.writeHead(502); s.end(); }); q.pipe(up);
});
await new Promise((r) => proxy.listen(PORT, r));
let failed = false;
try {
  const P = await phone(browser, "update"), { page } = P; let loads = 0; page.on("load", () => loads++);
  await signup(page, { shop: "Test Kirana", name: "Meena" });
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await waitText(page, /Ramesh/);
  await page.goto(BASE + "/counter");
  await page.waitForFunction(async () => { const k = (await caches.keys()).find((x) => x.startsWith("tarazu-shell-")); return !!navigator.serviceWorker.controller && !!k && (await (await caches.open(k)).keys()).length > 40; }, null, { timeout: 40000 });
  updated = true; loads = 0;
  await page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update(); });
  await page.waitForFunction(async () => (await caches.keys()).includes("tarazu-shell-next-build") && (await navigator.serviceWorker.getRegistration()).active?.state === "activated" && !(await navigator.serviceWorker.getRegistration()).installing, null, { timeout: 40000 });
  await sleep(500); expectEq("the version before is kept for open pages", await page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith("tarazu-shell-")).length), 2);
  await page.getByRole("button", { name: "Tara", exact: true }).click(); const box = page.getByRole("textbox", { name: "Tara" }); await box.fill("who owes the most"); await page.keyboard.press("Enter");
  await page.locator(".tz-msg:not(.tz-me)").last().getByText(/Nobody owes|Total due/i).waitFor({ timeout: 10000 }); console.log("  ok  Tara answers after the update");
  await page.keyboard.press("Escape"); await page.evaluate(() => window.next.router.push("/insights")); await page.waitForURL("**/insights"); await sleep(1500);
  const t = await page.locator("body").innerText(); if (/Application error|did not open/.test(t)) throw new Error("the Report screen broke after the update: " + t.slice(0, 120));
  expectEq("the open page was never reloaded", loads, 0);

  // the worst case: no cache at all and the files are gone
  await page.goto(BASE + "/counter"); await page.waitForTimeout(500);
  await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); });
  updated = false; await page.goto(BASE + "/counter"); await page.getByRole("button", { name: "Tara", exact: true }).waitFor();
  await page.evaluate(async () => { for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister(); for (const k of await caches.keys()) if (k.startsWith("tarazu-shell-")) await caches.delete(k); });
  const cdp = await P.ctx.newCDPSession(page); await cdp.send("Network.clearBrowserCache"); let gone = 0; page.on("response", (x) => { if (x.status() === 404 && x.url().includes("/chunks/")) gone++; });
  lost = true; loads = 0; await page.evaluate(() => window.next.router.push("/stock/batches")); await waitText(page, /This screen did not open/, 20000);
  if (!gone) throw new Error("this test did not lose any file"); await sleep(3000); expectEq("it opened the page again by itself once, not in a loop", loads, 1);
  if (/Application error/.test(await page.locator("body").innerText())) throw new Error("blank error page"); await page.screenshot({ path: process.env.SHOT || undefined }).catch(() => {});
  lost = false; await page.getByRole("button", { name: "Open again" }).click(); await waitText(page, /Batches and dates/, 20000); console.log("  ok  Open again opens the screen once the file is back");
  updated = false; await page.goto(BASE + "/customers"); await waitText(page, /Ramesh/); console.log("  ok  the saved customer is still there");
  console.log("\nUPDATE RECOVERY E2E PASSED");
} catch (e) { failed = true; console.error("\nUPDATE RECOVERY E2E FAILED:", e.message); }
finally { await browser.close(); proxy.close(); server.stop(); }
process.exit(failed ? 1 : 0);
