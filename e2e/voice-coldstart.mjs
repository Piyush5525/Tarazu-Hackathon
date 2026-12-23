// TRUE offline cold start of voice, in real Chrome, with a persistent profile (like a phone's browser):
//   1. online: sign up (fictional shop), install the Hindi test pack from the shop server, Check files
//   2. close the whole browser, STOP the shop server, DELETE the browser's HTTP caches (only the service worker cache and the pack's own
//      storage remain), switch the network off, open the browser again
//   3. the app opens, Tara listens (fake microphone playing real Hindi speech), the words are worked out on the phone, the person corrects
//      them, Tara previews, Yes saves
//   4. close and open again, still offline: the sale is there and the pack is still installed
// Then the failure cases on a fresh phone: server unreachable, interrupted install + resume, damaged file, missing runtime file, storage
// evicted, delete + reinstall, a pack built for another runtime version. In every case typing to Tara must still work.
// Needs (not in Git): VOICE_PACKS (dir with indicconformer-hi-int8@1, licence field set for tests) and VOICE_WAV (16 kHz Hindi WAV).
// The pack folder must be on a volume where hard links work (the version-mismatch case links the model instead of copying 200 MB).
import { chromium } from "playwright-core";
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import crypto from "node:crypto";
import { BASE, btn, expectEq, launch, phone, signup, sleep, startServer, waitText } from "./lib.mjs";

const PACKS = process.env.VOICE_PACKS, WAV = process.env.VOICE_WAV, CHROME = process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe";
if (!PACKS || !WAV) { console.log("VOICE COLD START SKIPPED: set VOICE_PACKS and VOICE_WAV (see the header)"); process.exit(0); }
const PACK = "indicconformer-hi-int8@1";

// ---- fake microphone input: the WAV as 16-bit PCM, scaled to a 0.5 peak (as a phone's automatic gain would), with 0.6 s of silence each side
function pcm16Wav(src, out) {
  const b = fs.readFileSync(src), dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let pos = 12, fmt = null, x = null;
  while (pos + 8 <= b.length) { const id = b.toString("latin1", pos, pos + 4), len = dv.getUint32(pos + 4, true), body = pos + 8;
    if (id === "fmt ") fmt = { f: dv.getUint16(body, true), rate: dv.getUint32(body + 4, true) };
    if (id === "data") { const n = fmt.f === 3 ? len / 4 : len / 2; x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = fmt.f === 3 ? dv.getFloat32(body + i * 4, true) : dv.getInt16(body + i * 2, true) / 32768; break; }
    pos = body + len + (len & 1); }
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v)); const g = 0.5 / (peak || 1), pad = Math.round(fmt.rate * 0.6), n = x.length + 2 * pad, o = Buffer.alloc(44 + n * 2), w = (p, s) => o.write(s, p, "latin1");
  w(0, "RIFF"); o.writeUInt32LE(36 + n * 2, 4); w(8, "WAVE"); w(12, "fmt "); o.writeUInt32LE(16, 16); o.writeUInt16LE(1, 20); o.writeUInt16LE(1, 22); o.writeUInt32LE(fmt.rate, 24); o.writeUInt32LE(fmt.rate * 2, 28); o.writeUInt16LE(2, 32); o.writeUInt16LE(16, 34); w(36, "data"); o.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < x.length; i++) o.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i] * g)) * 32767), 44 + (pad + i) * 2);
  fs.writeFileSync(out, o); return Math.round((n / fmt.rate) * 1000);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-cold-")), wav = path.join(tmp, "speech.wav"), clipMs = pcm16Wav(WAV, wav);
const profile = path.join(tmp, "profile"); fs.mkdirSync(profile);
const ARGS = ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${wav}%noloop`, "--use-fake-ui-for-media-stream"];
const openProfile = async ({ offline }) => {
  const ctx = await chromium.launchPersistentContext(profile, { executablePath: CHROME, headless: true, viewport: { width: 390, height: 800 }, locale: "en-IN", args: ARGS, permissions: ["microphone"], offline });
  await ctx.addInitScript(() => { try { localStorage.setItem("tarazu-lang", "en"); } catch {} });
  const page = ctx.pages()[0] ?? (await ctx.newPage()); page.on("pageerror", (e) => console.log("  [pageerror]", e.message));
  return { ctx, page };
};

const panel = (page) => page.getByRole("dialog", { name: /Tara/ });
const openTara = async (page) => { if (!(await panel(page).count())) await page.getByRole("button", { name: "Tara", exact: true }).click(); await panel(page).waitFor(); };
const saleCount = async (page) => { await page.goto(BASE + "/history"); await sleep(800); return (await page.locator("article").allInnerTexts()).filter((t) => /sold/.test(t)).length; };
const card = (page, k = PACK) => page.locator(`[data-pack="${k}"]`);
async function addMaggi(page) {
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 /);
}
async function install(page, k = PACK) {
  await page.goto(BASE + "/devices"); await card(page, k).waitFor({ timeout: 30000 }); const t0 = Date.now();
  await card(page, k).getByRole("button", { name: /^(Install|Continue download)$/ }).click();
  await card(page, k).getByText(/On this phone/).waitFor({ timeout: 300000 }); return Date.now() - t0;
}
async function checkFiles(page, k = PACK) { await card(page, k).getByRole("button", { name: "Check files" }).click(); await card(page, k).getByText(/All files are correct|Some files are damaged/).waitFor({ timeout: 120000 }); return (await card(page, k).getByText(/All files are correct|Some files are damaged/).innerText()); }
/** speak to Tara: record the whole clip, stop, return the words heard (or null + the problem shown) */
async function speak(page) {
  await openTara(page); const mic = panel(page).getByRole("button", { name: "Speak" }); await mic.waitFor({ timeout: 20000 });
  await mic.click(); await panel(page).getByText(/Listening/).waitFor({ timeout: 15000 }); await sleep(clipMs + 300);
  const stop = panel(page).getByRole("button", { name: "Stop" });
  if (await stop.count()) { const t0 = Date.now(); await stop.click(); const box = panel(page).locator("[data-voice-review] textarea");
    await Promise.race([box.waitFor({ timeout: 120000 }), panel(page).locator(".tz-voice-problem, [role=alert]").first().waitFor({ timeout: 120000 })]).catch(() => {});
    if (await box.count()) return { heard: await box.inputValue(), ms: Date.now() - t0 }; }
  return { heard: null, problem: (await panel(page).innerText()).replace(/\s+/g, " ").slice(-300) };
}
async function typedTaraWorks(page) {
  await page.goto(BASE + "/counter"); await openTara(page);
  await page.getByRole("textbox", { name: "Tara" }).fill("sold 2 packets of Maggi for cash"); await page.getByRole("button", { name: "send" }).click();
  await panel(page).getByText(/Is this right\?/).waitFor({ timeout: 20000 }); await panel(page).getByRole("button", { name: /^No$/ }).click(); await page.keyboard.press("Escape");
}
/** the typed Tara fallback in full, for a voice failure state: Tara opens; a typed read is answered from the ledger; a typed sale gives a
 *  preview; nothing is saved while the preview waits, nor after No; stock and sales are unchanged; every request stays on this shop's own
 *  server and none goes to a model or a speech service. Returns the stock answer so callers can compare across states. */
async function typedFallback(page, ctx, label, { stock = /\b100\b/ } = {}) {
  const reqs = []; const rec = (r) => reqs.push(r.url()); ctx.on("request", rec);
  const replies = () => panel(page).locator("div.tz-msg:not(.tz-me)"); // the empty-chat examples are tz-msg buttons, not replies
  const ask = async (text, want) => {
    const n = await replies().count();
    await page.getByRole("textbox", { name: "Tara" }).fill(text); await page.getByRole("button", { name: "send" }).click();
    for (let i = 0; i < 100; i++) { if ((await replies().count()) > n) { const t = (await replies().last().innerText()).replace(/\s+/g, " "); if (want.test(t)) return t; } await sleep(200); }
    throw new Error(`${label}: no answer to "${text}" matching ${want}: ` + (await panel(page).innerText()).replace(/\s+/g, " ").slice(-300));
  };
  try {
    const sales0 = await saleCount(page);
    await page.goto(BASE + "/counter"); await openTara(page);
    const read1 = await ask("how many packets of maggi are left", /Maggi/i);
    if (!stock.test(read1)) throw new Error(`${label}: stock read wrong: ${read1}`);
    // a valid typed sale: preview with the right numbers; leave it unanswered and check nothing was written
    const pv = await ask("sold 4 packets of Maggi for cash", /Is this right\?/);
    if (!/4 packet/.test(pv) || !/₹40/.test(pv) || !/cash/i.test(pv)) throw new Error(`${label}: preview wrong: ${pv}`);
    expectEq(`${label}: nothing saved while the preview waits`, await saleCount(page), sales0);
    // again, and this time No
    await page.goto(BASE + "/counter"); await openTara(page); await ask("sold 4 packets of Maggi for cash", /Is this right\?/);
    await panel(page).getByRole("button", { name: /^No$/ }).click(); await panel(page).getByText(/not saved/).last().waitFor({ timeout: 10000 });
    await page.keyboard.press("Escape"); expectEq(`${label}: nothing saved after No`, await saleCount(page), sales0);
    await page.goto(BASE + "/counter"); await openTara(page); const read2 = await ask("how many packets of maggi are left", /Maggi/i); await page.keyboard.press("Escape");
    // compare the figure itself (the answer also names the last sync time, which moves)
    const qty = (t) => (t.match(/Maggi:\s*(\d+)\s*packet/i) ?? [])[1] ?? "unreadable: " + t;
    expectEq(`${label}: Maggi stock unchanged (ledger intact)`, qty(read2), qty(read1));
    const origin = new URL(BASE).origin, away = reqs.filter((u) => !u.startsWith("data:") && !u.startsWith("blob:") && new URL(u).origin !== origin);
    expectEq(`${label}: requests to anywhere but this shop's server`, away.length, 0);
    const speechOrModel = reqs.filter((u) => /\/api\/tara|transcri|\/asr|\/stt|\/speech(?!-packs\/)/i.test(u));
    expectEq(`${label}: requests to a model or speech service`, speechOrModel.length, 0);
    expectEq(`${label}: browser (cloud) speech recogniser started`, await page.evaluate(() => window.__tarazuCloudRec ?? 0), 0);
    return read1;
  } finally { ctx.off("request", rec); }
}
/** operate on the pack's files in the browser's private storage (OPFS), as a damaged phone or an evicting browser would */
const opfs = (page, op, rel) => page.evaluate(async ([op, rel]) => {
  let d = await navigator.storage.getDirectory(); const parts = ["tarazu-speech", ...rel.split("/")], name = parts.pop();
  for (const p of parts) d = await d.getDirectoryHandle(p);
  if (op === "remove") { await d.removeEntry(name, { recursive: true }); return "removed"; }
  const f = await d.getFileHandle(name), file = await f.getFile(), w = await f.createWritable({ keepExistingData: true });
  await w.write({ type: "write", position: Math.floor(file.size / 2), data: new Uint8Array(4096).fill(0x5a) }); await w.close(); return "damaged " + file.size;
}, [op, rel]);

let failed = false; const ev = { label: "Chrome " + "on this laptop (desktop), NOT an Android phone", clipMs };
const server = await startServer({ TARAZU_SPEECH_PACKS: PACKS });
try {
  // ---------- 1. online: sign up, install, check
  let { ctx, page } = await openProfile({ offline: false });
  await signup(page, { shop: "Cold Start Kirana", name: "Meena" }); await addMaggi(page);
  ev.installMs = await install(page); expectEq("Check files after install", await checkFiles(page), "All files are correct.");
  ev.persisted = await page.evaluate(() => navigator.storage.persisted());
  ev.swControlled = await page.evaluate(async () => { await navigator.serviceWorker.ready; return !!navigator.serviceWorker.controller; });
  ev.shellCacheHasOrtLoader = await page.evaluate(async () => { for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (/ort\.wasm\.bundle/.test(r.url)) return true; return false; });
  ev.shellCacheHasOrtWasm = await page.evaluate(async () => { for (const k of await caches.keys()) for (const r of await (await caches.open(k)).keys()) if (/ort-wasm[^/]*\.wasm$/.test(r.url)) return true; return false; });
  expectEq("service worker controls the page", ev.swControlled, true); expectEq("the ONNX Runtime loader is in the offline cache", ev.shellCacheHasOrtLoader, true);
  expectEq("the 15 MB engine copy is NOT in the offline cache (it comes from the pack)", ev.shellCacheHasOrtWasm, false);
  await ctx.close();

  // ---------- 2. everything off: browser closed, server stopped, HTTP caches deleted, network off
  server.stop(); await sleep(800);
  const wiped = []; for (const d of ["Default/Cache", "Default/Code Cache", "Default/GPUCache"]) { const p = path.join(profile, d); if (fs.existsSync(p)) { fs.rmSync(p, { recursive: true, force: true }); wiped.push(d); } }
  ev.httpCacheDeleted = wiped; console.log("  deleted browser HTTP caches: " + wiped.join(", "));
  ({ ctx, page } = await openProfile({ offline: true }));
  const reqs = [], fails = []; ctx.on("request", (r) => reqs.push(new URL(r.url()).pathname)); ctx.on("requestfailed", (r) => fails.push(new URL(r.url()).pathname + " " + (r.failure()?.errorText ?? "")));
  await page.goto(BASE + "/counter", { waitUntil: "domcontentloaded" }); await page.getByRole("button", { name: "Tara", exact: true }).waitFor({ timeout: 30000 });
  console.log("  app opened offline, still signed in");
  const s1 = await speak(page); ev.offlineColdHeard = s1.heard; ev.offlineColdStopToTextMs = s1.ms;
  if (!s1.heard || !/[\u0900-\u097F]{2,}/.test(s1.heard)) throw new Error("no Hindi transcript after the offline restart: " + JSON.stringify(s1));
  console.log(`  heard offline after restart (${s1.ms} ms after Stop): ${s1.heard}`);
  await panel(page).locator("[data-voice-review] textarea").fill("sold 4 packets of Maggi for cash");
  await panel(page).getByRole("button", { name: /Yes, send/ }).click(); await panel(page).getByText(/Is this right\?/).waitFor({ timeout: 20000 });
  expectEq("no sale before Yes", await panel(page).getByText(/Saved on this phone/).count(), 0);
  await panel(page).getByRole("button", { name: /Yes, save/ }).click(); await panel(page).getByText(/Saved on this phone/).waitFor({ timeout: 10000 });
  await page.keyboard.press("Escape");
  ev.offlineRequestsFailed = [...new Set(fails)]; ev.ortWasmRequested = reqs.some((p) => /ort-wasm[^/]*\.wasm$/.test(p));
  const essential = ev.offlineRequestsFailed.filter((f) => /\/_next\/static\/|\/sw\.js|\.wasm|\.mjs/.test(f));
  console.log("  failed while offline: " + (ev.offlineRequestsFailed.join(" | ") || "none"));
  expectEq("no app or engine file failed while offline", essential.length, 0); expectEq("the app's own ort-wasm file was never requested", ev.ortWasmRequested, false);
  await ctx.close();

  // ---------- 3. reopen offline again: persistence
  ({ ctx, page } = await openProfile({ offline: true }));
  expectEq("the sale is still there after a restart", await saleCount(page), 1);
  await page.goto(BASE + "/devices"); await card(page).getByText(/On this phone/).waitFor({ timeout: 30000 }); console.log("  ok  the pack is still installed after a restart (offline, no server)");
  const s2 = await speak(page); expectEq("voice works after a second offline restart", !!s2.heard, true);
  await ctx.close();
} catch (e) { failed = true; console.error("\nVOICE COLD START FAILED:", e.message); }

// ---------- failure cases, on a fresh phone (non-persistent profile), shop server running again
if (!failed) {
  await server.restart();
  const browser = await launch(ARGS);
  const linkDir = path.join(path.dirname(path.resolve(PACKS)), ".tarazu-e2e-mismatch-" + process.pid);
  try {
    const { ctx, page } = await phone(browser, "owner"); await ctx.grantPermissions(["microphone"], { origin: BASE });
    // count any use of the browser's own speech recogniser (in Chrome it sends audio to a cloud service): it must never start
    await ctx.addInitScript(() => { for (const k of ["SpeechRecognition", "webkitSpeechRecognition"]) { const C = window[k]; if (!C) continue; window[k] = class extends C { constructor(...a) { super(...a); window.__tarazuCloudRec = (window.__tarazuCloudRec ?? 0) + 1; } }; } });
    const ranges = []; ctx.on("request", (r) => { if (/model\.onnx$/.test(r.url())) ranges.push(r.headers()["range"] ?? "none"); });
    await signup(page, { shop: "Failure Kirana", name: "Meena" }); await addMaggi(page);

    // server unreachable before anything is installed (first wait until the app is saved for offline use, as on a real phone)
    await page.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 60000 });
    await page.goto(BASE + "/devices"); await card(page).waitFor({ timeout: 30000 }); // the phone has seen the pack list once (it is kept for offline use)
    server.stop(); await sleep(800);
    await page.goto(BASE + "/devices").catch(() => {}); // the service worker serves the page
    await page.getByText(/Cannot reach the shop computer/).waitFor({ timeout: 20000 }); console.log("  ok  server unreachable: clear message");
    await typedTaraWorks(page); console.log("  ok  typing to Tara works with the server down");
    await server.restart();

    // interrupted install, then resume from where it stopped
    await page.goto(BASE + "/devices"); await btn(page, /^Refresh$/).click(); await card(page).waitFor({ timeout: 30000 });
    // the connection drops after 4 chunks of the model (the server keeps running, as when a phone leaves the shop Wi-Fi)
    let cut = false; const cutter = (r) => (cut ? r.abort("connectionreset") : r.continue()); await ctx.route(/model\.onnx$/, cutter);
    await card(page).getByRole("button", { name: /^Install$/ }).click();
    for (let i = 0; i < 600 && ranges.length < 4; i++) await sleep(50); cut = true;
    await page.getByText(/The download stopped/).waitFor({ timeout: 60000 }); console.log(`  ok  interrupted download (connection cut after ${ranges.length} requests): clear message, part kept`);
    await card(page).getByText(/Half downloaded/).waitFor({ timeout: 30000 }); await ctx.unroute(/model\.onnx$/, cutter);
    await page.goto(BASE + "/counter"); await openTara(page); expectEq("interrupted install: no microphone offered", await panel(page).getByRole("button", { name: "Speak" }).count(), 0); await page.keyboard.press("Escape");
    await typedFallback(page, ctx, "interrupted install"); console.log("  ok  interrupted install: typed Tara read, preview, no write, ledger unchanged, no cloud");
    await page.goto(BASE + "/devices"); await card(page).getByText(/Half downloaded/).waitFor({ timeout: 30000 });
    const before = ranges.length; await btn(page, /^Refresh$/).click();
    await card(page).getByRole("button", { name: /^Continue download$/ }).waitFor({ timeout: 30000 });
    await install(page); const resumedFirst = ranges[before] ?? "";
    expectEq("resumed from where it stopped (first range after resume does not start at 0)", /^bytes=0-/.test(resumedFirst), false); console.log("    first request after resume: " + resumedFirst);
    expectEq("Check files after the resumed install", await checkFiles(page), "All files are correct.");

    // a damaged model file (same size): found by Check files; pressing the microphone gives a clear message and stops; typing works
    await page.reload(); console.log("  " + await opfs(page, "damage", `packs/${PACK}/model.onnx`));
    await page.goto(BASE + "/devices"); expectEq("damaged file found by Check files", await checkFiles(page), "Some files are damaged. Delete and install again.");
    await card(page).getByText("Damaged").waitFor(); await typedTaraWorks(page); console.log("  ok  damaged pack: typing still works");
    // delete + reinstall
    await page.goto(BASE + "/devices"); await card(page).getByRole("button", { name: "Delete" }).click(); await card(page).getByRole("button", { name: /^Install$/ }).waitFor({ timeout: 30000 });
    await page.goto(BASE + "/counter"); await openTara(page); expectEq("deleted pack: no microphone offered", await panel(page).getByRole("button", { name: "Speak" }).count(), 0); await page.keyboard.press("Escape");
    await typedFallback(page, ctx, "after delete"); console.log("  ok  after delete: typed Tara read, preview, no write, ledger unchanged, no cloud");
    await install(page); expectEq("reinstalled after delete", await checkFiles(page), "All files are correct.");
    await page.goto(BASE + "/counter"); await openTara(page); await panel(page).getByRole("button", { name: "Speak" }).waitFor({ timeout: 20000 }); await page.keyboard.press("Escape");
    await typedFallback(page, ctx, "after reinstall"); console.log("  ok  after reinstall: microphone back; typed Tara read, preview, no write, ledger unchanged, no cloud");

    // a missing runtime file (the engine binary inside the pack)
    await page.reload(); await opfs(page, "remove", `packs/${PACK}/ort-wasm-simd-threaded.wasm`);
    await page.goto(BASE + "/devices"); await card(page).getByText("Damaged").waitFor({ timeout: 30000 }); console.log("  ok  missing runtime file: pack shown as Damaged, not usable");
    await page.goto(BASE + "/counter"); await openTara(page); expectEq("no microphone offered with a damaged pack", await panel(page).getByRole("button", { name: "Speak" }).count(), 0); await page.keyboard.press("Escape");
    await typedFallback(page, ctx, "missing engine file"); console.log("  ok  missing engine file: typed Tara read, preview, no write, ledger unchanged, no cloud");
    await page.goto(BASE + "/devices"); await card(page).getByRole("button", { name: "Delete" }).click(); await card(page).getByRole("button", { name: /^Install$/ }).waitFor({ timeout: 30000 }); await install(page);

    // the browser evicts the site's storage for voice packs (the whole private folder disappears)
    await page.reload(); await opfs(page, "remove", "packs"); await opfs(page, "remove", "installed.json").catch(() => {});
    await page.goto(BASE + "/devices"); await card(page).getByRole("button", { name: /^Install$/ }).waitFor({ timeout: 30000 }); console.log("  ok  evicted storage: the pack shows as not installed, Install is offered again");
    await page.goto(BASE + "/counter"); await openTara(page); await panel(page).getByText(/Voice needs an offline voice pack/).waitFor({ timeout: 15000 }); await page.keyboard.press("Escape");
    await typedTaraWorks(page); console.log("  ok  evicted storage: typing still works");

    // a pack built for another ONNX Runtime Web version: refused at load with a clear message (files hard-linked, not copied)
    const src = path.join(PACKS, PACK), dst = path.join(linkDir, "indicconformer-hi-int8@2"); fs.mkdirSync(dst, { recursive: true });
    const man = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8")); man.packVersion = "2";
    for (const f of man.files) { if (f.path === "contract.json") { const c = JSON.parse(fs.readFileSync(path.join(src, f.path), "utf8")); c.runtime = { ...(c.runtime ?? {}), ortWeb: "1.0.0" }; const b = Buffer.from(JSON.stringify(c)); fs.writeFileSync(path.join(dst, f.path), b); f.bytes = b.length; f.sha256 = crypto.createHash("sha256").update(b).digest("hex"); } else fs.linkSync(path.join(src, f.path), path.join(dst, f.path)); }
    fs.writeFileSync(path.join(dst, "manifest.json"), JSON.stringify(man, null, 1));
    for (const d of fs.readdirSync(PACKS)) if (d !== "indicconformer-hi-int8@2" && !d.startsWith(".")) { try { fs.symlinkSync(path.join(PACKS, d), path.join(linkDir, d), "junction"); } catch {} }
    server.stop(); await sleep(500);
    const s2 = await startServer({ TARAZU_SPEECH_PACKS: linkDir });
    try {
      await page.goto(BASE + "/devices"); await btn(page, /^Refresh$/).click(); await install(page, "indicconformer-hi-int8@2");
      // the model cannot load, so the recording stops by itself (it may end before "Listening" is even seen): wait for the message instead
      await page.goto(BASE + "/counter"); await openTara(page); const mic = panel(page).getByRole("button", { name: "Speak" }); await mic.waitFor({ timeout: 20000 }); await mic.click();
      await panel(page).getByText(/damaged or missing/).waitFor({ timeout: 60000 });
      expectEq("a pack for another runtime version gives no transcript", await panel(page).locator("[data-voice-review]").count(), 0);
      expectEq("version mismatch: the recording has stopped (no Stop button)", await panel(page).getByRole("button", { name: "Stop" }).count(), 0);
      console.log("  ok  runtime version mismatch: refused at load, clear message, recording stopped");
      await typedTaraWorks(page); console.log("  ok  version mismatch: typing still works");
    } finally { s2.stop(); }
  } catch (e) {
    failed = true; console.error("\nVOICE FAILURE CASES FAILED:", e.message);
    const p = browser.contexts()[0]?.pages()[0]; // what the person would have seen, for diagnosis
    if (p) { console.error("  page " + p.url() + ":\n" + (await p.locator("main").innerText().catch(() => "(no text)")).slice(0, 1500)); if (process.env.VOICE_OUT) await p.screenshot({ path: process.env.VOICE_OUT.replace(/\.json$/, "") + "-failure.png" }).catch(() => {}); }
  }
  finally { await browser.close(); try { fs.rmSync(linkDir, { recursive: true, force: true }); } catch {} }
}
try { server.stop(); } catch {}
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
if (process.env.VOICE_OUT) fs.writeFileSync(process.env.VOICE_OUT, JSON.stringify(ev, null, 1));
console.log(failed ? "" : "\nVOICE COLD START + FAILURE CASES PASSED"); process.exit(failed ? 1 : 0);
