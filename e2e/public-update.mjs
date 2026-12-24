// The public app is published again while people are using it. Rule: ONE PAGE, ONE VERSION. A page never mixes program files of two versions, is never
// reloaded under the person's hands, and a half-published version is not taken over. Cloudflare drops the old files at once, and so does this server.
// The versions are copies of the real public build with every program file renamed. Run: npm run build:public && node e2e/public-update.mjs
import http from "node:http"; import fs from "node:fs"; import path from "node:path";
const SITE = path.resolve("cloud/app/site"), PORT = Number(process.env.E2E_PORT || 3560); process.env.APP_URL = `http://localhost:${PORT}`;
if (!fs.existsSync(SITE + "/version.json")) { console.error("Build it first:  npm run build:public"); process.exit(1); }
const { BASE, btn, expectEq, launch, sleep, startAlone, until, waitText } = await import("./lib.mjs");
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]), files = walk(SITE).map((f) => path.relative(SITE, f).split(path.sep).join("/"));
const hashes = [...new Set(files.filter((f) => f.startsWith("_next/static/chunks/")).map((f) => /[-.]([0-9a-f]{16})\.js$/.exec(f)?.[1]).filter(Boolean))], id = JSON.parse(fs.readFileSync(SITE + "/version.json", "utf8")).build, any = new RegExp(hashes.join("|"), "g");
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", txt: "text/plain", json: "application/json", svg: "image/svg+xml", wasm: "application/wasm", webmanifest: "application/manifest+json" };
const version = (n) => { const m = new Map(), re = (t) => t.replace(any, (h) => `${n}${n}${n}${n}` + h.slice(4)).replaceAll(id, `${id}-${n}`); for (const f of files) { const b = fs.readFileSync(path.join(SITE, f)); m.set("/" + re(f), /\.(html|js|txt|json)$/.test(f) ? Buffer.from(re(b.toString("utf8")).replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, "")) : b); } return m; }; // the policy lists hashes of the scripts that were just renamed
let live = version("a"); const lost = new Set();
const server = http.createServer((q, s) => { const u = decodeURIComponent(q.url.split("?")[0]), k = [u, u + ".html", u + "index.html"].find((x) => live.has(x) && !lost.has(x)); if (!k) { s.writeHead(404); return s.end(); } const b = live.get(k); s.writeHead(200, { "content-type": TYPES[k.split(".").pop()] ?? "application/octet-stream", "cache-control": k.startsWith("/_next/static/") ? "public, max-age=31536000, immutable" : "public, max-age=0, must-revalidate", etag: `"${b.length}"`, "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "require-corp" }); s.end(b); });
await new Promise((r) => server.listen(PORT, r));
const browser = await launch(), ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: "en-IN" }), page = await ctx.newPage(); let failed = false, loads = 0, errors = 0, used = new Set();
await ctx.addInitScript(() => localStorage.setItem("tarazu-lang", "en"));
page.on("pageerror", (e) => { errors++; console.log("  page error:", String(e.stack).slice(0, 200)); }); page.on("load", () => loads++);
page.on("request", (r) => { if (r.isNavigationRequest() && r.frame() === page.mainFrame()) used = new Set(); const h = /\/_next\/static\/chunks\/.*[-.]([0-9a-f]{16})\.js/.exec(r.url())?.[1]; if (h) used.add(h.slice(0, 4)); });
const one = (what, n) => expectEq(`${what}: files of one version`, [...used].sort().join(), n.repeat(4));
const tap = async (to, see) => { await page.evaluate((u) => window.next.router.push(u), to); await page.waitForURL("**" + to, { timeout: 15000 }); await waitText(page, see); await sleep(1200); };
const active = (n) => until(page, async (v) => { const r = await navigator.serviceWorker.getRegistration(); return (await caches.keys()).includes("tarazu-shell-" + v) && r.active?.state === "activated" && !r.installing && !r.waiting; }, `${id}-${n}`, { timeout: 40000 });
const update = () => page.evaluate(async () => { await (await navigator.serviceWorker.getRegistration()).update().catch(() => {}); });
try {
  await page.goto(BASE + "/"); await startAlone(page); await active("a"); await page.waitForFunction(() => navigator.serviceWorker.controller); await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await waitText(page, /Ramesh/);
  await until(page, async () => !!(await caches.match("/images/stock.webp")) && !!(await caches.match("/data/india_catalogue.json.gz")) && !!(await caches.match("/barcode/zxing_reader.wasm"))); console.log("  ok  pictures, scanner and product list follow by themselves");
  loads = 0; await tap("/stock", /Item/); one("first version", "a"); expectEq("moving between screens does not reload", loads, 0);
  // published while the page is open; the new worker takes over, the page goes on in its own version
  live = version("b"); await update(); await active("b"); loads = 0; await tap("/insights", /./); await tap("/devices", /Phones/); one("page open during the update", "a"); expectEq("it was not reloaded", loads, 0);
  await page.goto(BASE + "/counter"); await sleep(1500); await tap("/stock", /Item/); one("opened again", "b");
  // published a moment ago: the page is opened before the phone has fetched the new version
  live = version("c"); await page.goto(BASE + "/counter"); await sleep(300); await tap("/history", /./); one("opened right after publishing", "b"); await active("c");
  // a version that is only half there
  live = version("d"); lost.add([...live.keys()].find((k) => /chunks\/app\/stock\/page-/.test(k))); await page.goto(BASE + "/counter"); await update(); await sleep(6000); expectEq("a half-published version is not kept", await page.evaluate(async (v) => (await caches.keys()).includes("tarazu-shell-" + v), `${id}-d`), false);
  await page.goto(BASE + "/stock"); await sleep(1000); one("the phone stays on the last complete version", "c");
  lost.clear(); await update(); await active("d"); await page.goto(BASE + "/counter"); await sleep(1000); one("once it is complete it is used", "d");
  await ctx.setOffline(true); await page.goto(BASE + "/customers"); await waitText(page, /Ramesh/); await tap("/stock", /Item/); one("offline", "d"); console.log("  ok  the saved customer is still there, offline"); await ctx.setOffline(false);
  expectEq("page errors", errors, 0); console.log("\nPUBLIC UPDATE PASSED");
} catch (e) { failed = true; console.error("\nPUBLIC UPDATE FAILED:", e.message); }
finally { await browser.close(); server.close(); process.exit(failed ? 1 : 0); }
