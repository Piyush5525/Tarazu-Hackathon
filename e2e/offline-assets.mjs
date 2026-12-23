// Real Chrome, real service worker, real production build: after one visit the barcode decoder and the product catalogue must be usable with
// the shop server STOPPED and no network at all, including after the browser is closed and opened again.
import { chromium } from "playwright-core";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import crypto from "node:crypto";
import { startServer, BASE, sleep, expectEq } from "./lib.mjs";
const CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-offline-profile-"));
const open = () => chromium.launchPersistentContext(profile, { executablePath: CHROME, headless: true, viewport: { width: 390, height: 800 } });
const want = { wasm: fs.statSync("frontend/public/barcode/zxing_reader.wasm").size, gz: fs.statSync("frontend/public/data/india_catalogue.json.gz").size, sha: crypto.createHash("sha256").update(fs.readFileSync("frontend/public/data/india_catalogue.json.gz")).digest("hex") };
const probe = async (page) => page.evaluate(async () => {
  const w = await fetch("/barcode/zxing_reader.wasm"), wb = await w.arrayBuffer(); let wasmOk = false; try { await WebAssembly.compile(wb); wasmOk = true; } catch {}
  const c = await fetch("/data/india_catalogue.json.gz"), cb = await c.arrayBuffer();
  const digest = [...new Uint8Array(await crypto.subtle.digest("SHA-256", cb))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const json = JSON.parse(await new Response(new Blob([cb]).stream().pipeThrough(new DecompressionStream("gzip"))).text());
  let m = null; try { m = await (await fetch("/data/catalogue.manifest.json")).json(); } catch {} // not cached on purpose: it is the "is there an update" question and needs a network
  return { wasmStatus: w.status, wasmBytes: wb.byteLength, wasmOk, catStatus: c.status, catBytes: cb.byteLength, catSha: digest, rows: json.rows?.length ?? null, schema: json.meta?.schema ?? null, manifestOk: !!m, caches: await caches.keys() };
});
let failed = false, server;
try {
  server = await startServer();
  // --- first visit, online: the service worker installs the shell and (separately) the large assets
  let ctx = await open(), page = await ctx.newPage();
  await page.goto(BASE + "/"); await sleep(3000);
  const reg = await page.evaluate(async () => { const r = await navigator.serviceWorker.ready; r.active.postMessage("sync-assets"); return !!r.active; }); expectEq("service worker active", reg, true);
  await sleep(4000);
  const online = await probe(page);
  expectEq("online: decoder served, bytes", online.wasmBytes, want.wasm); expectEq("online: decoder compiles", online.wasmOk, true); expectEq("online: catalogue bytes", online.catBytes, want.gz); expectEq("online: catalogue rows", online.rows, 22008);
  console.log("  caches:", online.caches.join(", "));
  expectEq("assets cache exists beside the shell cache", online.caches.some((k) => k === "tarazu-assets-v1") && online.caches.some((k) => k.startsWith("tarazu-shell-")), true);
  await ctx.close();
  // --- everything off: server stopped, browser reopened with the same profile
  server.stop(); await sleep(1000);
  ctx = await open(); page = await ctx.newPage();
  await page.goto(BASE + "/counter", { waitUntil: "domcontentloaded" }).catch((e) => { throw new Error("app did not open with the server stopped: " + e.message); }); await sleep(2500);
  const txt = await page.locator("body").innerText(); expectEq("app opens with the server stopped", txt.length > 20 && !/ERR_|can.t be reached/i.test(txt), true);
  const off = await probe(page);
  expectEq("offline after restart: decoder bytes", off.wasmBytes, want.wasm); expectEq("offline after restart: decoder compiles", off.wasmOk, true);
  expectEq("offline after restart: catalogue sha256 equals the shipped file", off.catSha, want.sha); expectEq("offline after restart: catalogue rows", off.rows, 22008); expectEq("offline after restart: licence/schema intact", off.schema, "tarazu.public_catalogue/1");
  await ctx.close();
  console.log("\nOFFLINE ASSETS CHECK PASSED");
} catch (e) { failed = true; console.error("\nOFFLINE ASSETS CHECK FAILED:", e.message); } finally { try { server?.stop(); } catch {} try { fs.rmSync(profile, { recursive: true, force: true }); } catch {} }
process.exit(failed ? 1 : 0);
