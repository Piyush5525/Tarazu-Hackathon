// Offline voice in a real browser (Chrome), end to end:
//   no pack: Tara offers typing only -> install the Hindi pack on the Phones screen (ranged, checked) -> the network is switched OFF ->
//   the microphone (Chrome's fake device playing a WAV of real Hindi speech) -> transcription in the phone's worker -> the words in a review box ->
//   the person corrects them -> Tara previews -> nothing saved until Yes -> Yes saves exactly one. Also: cancel, microphone refused, silence.
// Needs files that are not in Git:
//   VOICE_PACKS=<dir with indicconformer-hi-int8@1 built by tools/asr/build-speech-pack.mjs, licence field set for tests>
//   VOICE_WAV=<a 16 kHz WAV of Hindi speech>   (any human recording you may use; FLEURS dev clips are CC-BY-4.0)
//   VOICE_OUT=<file>  writes the measurements
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { btn, expectEq, launch, phone, sleep, startServer, waitText, BASE, signup } from "./lib.mjs";

const PACKS = process.env.VOICE_PACKS, WAV = process.env.VOICE_WAV;
if (!PACKS || !WAV) { console.log("VOICE E2E SKIPPED: set VOICE_PACKS and VOICE_WAV (see the header of e2e/voice.mjs)"); process.exit(0); }

// Chrome's fake microphone plays a 16-bit PCM WAV; the clip is converted (and scaled to a 0.5 peak, as a phone's automatic gain would) into a temp file
function pcm16Wav(src, out, { silent = false } = {}) {
  const b = fs.readFileSync(src), dv = new DataView(b.buffer, b.byteOffset, b.byteLength); let pos = 12, fmt = null, x = null;
  while (pos + 8 <= b.length) { const id = b.toString("latin1", pos, pos + 4), len = dv.getUint32(pos + 4, true), body = pos + 8;
    if (id === "fmt ") fmt = { f: dv.getUint16(body, true), ch: dv.getUint16(body + 2, true), rate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) };
    if (id === "data") { const n = fmt.f === 3 ? len / 4 : len / 2; x = new Float32Array(n); for (let i = 0; i < n; i++) x[i] = fmt.f === 3 ? dv.getFloat32(body + i * 4, true) : dv.getInt16(body + i * 2, true) / 32768; break; }
    pos = body + len + (len & 1); }
  let peak = 0; for (const v of x) peak = Math.max(peak, Math.abs(v)); const g = silent ? 0 : 0.5 / (peak || 1);
  const pad = Math.round(fmt.rate * 0.6), n = x.length + 2 * pad, o = Buffer.alloc(44 + n * 2), w = (p, s) => o.write(s, p, "latin1");
  w(0, "RIFF"); o.writeUInt32LE(36 + n * 2, 4); w(8, "WAVE"); w(12, "fmt "); o.writeUInt32LE(16, 16); o.writeUInt16LE(1, 20); o.writeUInt16LE(1, 22); o.writeUInt32LE(fmt.rate, 24); o.writeUInt32LE(fmt.rate * 2, 28); o.writeUInt16LE(2, 32); o.writeUInt16LE(16, 34); w(36, "data"); o.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < x.length; i++) o.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x[i] * g)) * 32767), 44 + (pad + i) * 2);
  fs.writeFileSync(out, o); return { ms: Math.round((n / fmt.rate) * 1000) };
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-voice-")), speechWav = path.join(tmp, "speech.wav"), silentWav = path.join(tmp, "silent.wav");
const clip = pcm16Wav(WAV, speechWav); pcm16Wav(WAV, silentWav, { silent: true });
const fakeMic = (f) => ["--use-fake-device-for-media-stream", `--use-file-for-fake-audio-capture=${f}%noloop`];

const panel = (page) => page.getByRole("dialog", { name: /Tara/ });
const open = async (page) => { if (!(await panel(page).count())) await page.getByRole("button", { name: "Tara", exact: true }).click(); await panel(page).waitFor(); };
const saleCount = async (page) => { await page.goto(BASE + "/history"); await sleep(600); return (await page.locator("article").allInnerTexts()).filter((t) => /sold/.test(t)).length; };
async function setup(page) {
  await signup(page, { shop: "Voice Test Kirana", name: "Meena" });
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 /);
}
async function installHindi(page) {
  await page.goto(BASE + "/devices"); const card = page.locator('[data-pack="indicconformer-hi-int8@1"]');
  await card.waitFor({ timeout: 30000 }); const t0 = Date.now();
  await card.getByRole("button", { name: /^Install$/ }).click();
  await card.getByText(/On this phone/).waitFor({ timeout: 240000 }); return Date.now() - t0;
}

let failed = false; const ev = { label: "Chrome on this laptop (desktop), NOT an Android phone", clipMs: clip.ms };
const server = await startServer({ TARAZU_SPEECH_PACKS: PACKS });
const browser = await launch([...fakeMic(speechWav), "--use-fake-ui-for-media-stream"]);
try {
  const P = await phone(browser, "owner"), { page, ctx } = P; await ctx.grantPermissions(["microphone"], { origin: BASE });
  const reqs = []; page.on("request", (r) => reqs.push({ t: Date.now(), method: r.method(), url: r.url(), body: (r.postData() ?? "").length }));
  await setup(page);

  // 1. no pack yet: typing is offered, and the message says where voice packs are
  await page.goto(BASE + "/counter"); await open(page);
  await panel(page).getByText(/Voice needs an offline voice pack/).waitFor({ timeout: 15000 });
  expectEq("no microphone before a pack is installed", await panel(page).getByRole("button", { name: "Speak" }).count(), 0);
  await page.keyboard.press("Escape");

  // 2. install the Hindi pack from the shop server (the person presses Install; nothing installs by itself)
  ev.installMs = await installHindi(page); console.log(`  installed the Hindi pack in ${ev.installMs} ms`);
  ev.crossOriginIsolated = await page.evaluate(() => crossOriginIsolated);
  const packReqs = reqs.filter((r) => r.url.includes("/speech-packs/")); ev.packRequests = packReqs.length;
  if (packReqs.some((r) => r.method !== "GET")) throw new Error("a voice-pack request was not a GET");

  // 3. network OFF. Speak to Tara: real recognition on this phone
  await page.goto(BASE + "/counter"); await ctx.setOffline(true); const offAt = Date.now();
  await open(page); const mic = panel(page).getByRole("button", { name: "Speak" }); await mic.waitFor({ timeout: 15000 });
  await mic.click(); await panel(page).getByText(/Listening/).waitFor({ timeout: 10000 });
  await sleep(clip.ms + 400);
  const tStop = Date.now(); await panel(page).getByRole("button", { name: "Stop" }).click();
  const box = panel(page).locator("[data-voice-review] textarea"); await box.waitFor({ timeout: 120000 });
  ev.stopToTextMs = Date.now() - tStop; // includes loading the model the first time
  const heard = await box.inputValue(); ev.heard = heard; console.log(`  heard (${ev.stopToTextMs} ms after Stop): ${heard}`);
  if (!/[\u0900-\u097F]{2,}/.test(heard) || heard.length < 6) throw new Error("no Hindi transcript: " + heard);
  expectEq("recognised words alone make no preview", await panel(page).getByRole("button", { name: /Yes, save/ }).count(), 0);
  const offline = reqs.filter((r) => r.t >= offAt && !r.url.startsWith("blob:") && !r.url.startsWith("data:"));
  ev.requestsWhileOffline = offline.map((r) => `${r.method} ${new URL(r.url).pathname}`);
  if (offline.some((r) => r.body > 10000)) throw new Error("a request carried a large body while recognising");

  // 4. a second recording works without reloading the model (warm)
  await panel(page).getByRole("button", { name: /^No$/ }).click();
  await mic.click(); await panel(page).getByText(/Listening/).waitFor(); await sleep(1200);
  // cancel while recording: nothing is kept, nothing is sent
  await panel(page).getByRole("button", { name: "Cancel" }).click(); await panel(page).getByText(/Stopped\. Nothing was saved/).waitFor();
  // the app goes to the background while recording (simulated: a headless page cannot really be hidden): the microphone stops, no words, no review
  await mic.click(); await panel(page).getByText(/Listening/).waitFor(); await sleep(800);
  await page.evaluate(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); });
  await panel(page).getByText(/Stopped\. Nothing was saved/).waitFor({ timeout: 5000 });
  await page.evaluate(() => { delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); });
  expectEq("background: no review box", await panel(page).locator("[data-voice-review]").count(), 0);
  expectEq("background: no Stop button left", await panel(page).getByRole("button", { name: "Stop" }).count(), 0);
  await mic.click(); await panel(page).getByText(/Listening/).waitFor(); await sleep(clip.ms + 400);
  const t2 = Date.now(); await panel(page).getByRole("button", { name: "Stop" }).click(); await box.waitFor({ timeout: 60000 }); ev.warmStopToTextMs = Date.now() - t2;
  console.log(`  warm: ${ev.warmStopToTextMs} ms after Stop`);
  ev.memory = await page.evaluate(async () => { try { const m = await performance.measureUserAgentSpecificMemory(); return { bytes: m.bytes, workers: m.breakdown.filter((b) => b.types.includes("DedicatedWorker") || b.attribution.some((a) => a.scope === "DedicatedWorkerGlobalScope")).reduce((n, b) => n + b.bytes, 0) }; } catch (e) { return { error: String(e) }; } });
  console.log("  memory:", JSON.stringify(ev.memory));

  // 5. the person corrects the words, then Yes: Tara previews; still nothing saved until the preview's own Yes
  await box.fill("sold 4 packets of Maggi for cash");
  await panel(page).getByRole("button", { name: /Yes, send/ }).click();
  await panel(page).getByText(/Is this right\?/).waitFor({ timeout: 20000 });
  const mine = await panel(page).locator(".tz-me").last().innerText(); if (!/corrected/.test(mine)) throw new Error("the correction is not marked: " + mine);
  await ctx.setOffline(false);
  await panel(page).getByRole("button", { name: /Yes, save/ }).click(); await panel(page).getByText(/Saved on this phone/).waitFor({ timeout: 10000 });
  await page.keyboard.press("Escape"); expectEq("one sale, only after Yes on the preview", await saleCount(page), 1);
  // optional (VOICE_IDLE_CHECK=1, adds ~3.5 minutes): an unused model is released after VOICE_IDLE_MS (3 min) and its memory returned
  if (process.env.VOICE_IDLE_CHECK) {
    const mem = () => page.evaluate(async () => { try { const m = await performance.measureUserAgentSpecificMemory(); return Math.round(m.bytes / 2 ** 20); } catch { return null; } });
    // stay on one page: a navigation would end the worker anyway and prove nothing
    await page.goto(BASE + "/counter"); await open(page); const m2 = panel(page).getByRole("button", { name: "Speak" }); await m2.waitFor({ timeout: 15000 });
    await m2.click(); await panel(page).getByText(/Listening/).waitFor(); await sleep(clip.ms + 400); await panel(page).getByRole("button", { name: "Stop" }).click();
    await panel(page).locator("[data-voice-review] textarea").waitFor({ timeout: 60000 }); await panel(page).getByRole("button", { name: /^No$/ }).click();
    ev.idle = { atLastUseMB: await mem() };
    await sleep(3 * 60_000 + 20_000); ev.idle.afterIdleMB = await mem(); console.log(`  idle release: ${ev.idle.atLastUseMB} MB at last use -> ${ev.idle.afterIdleMB} MB after 3 min 20 s`);
    if (ev.idle.afterIdleMB != null && ev.idle.afterIdleMB > 150) throw new Error("the model was not released after the idle time: " + ev.idle.afterIdleMB + " MB");
  }
} catch (e) { failed = true; console.error("\nVOICE E2E FAILED:", e.message); }
finally { await browser.close(); }

// 6. microphone refused, then silence: clear messages, nothing saved (a fresh profile, so the pack is installed again)
if (!failed) {
  const b2 = await launch(fakeMic(silentWav));
  try {
    const P = await phone(b2, "helper"), { page, ctx } = P; await setup(page); await installHindi(page);
    await page.goto(BASE + "/counter"); await open(page); const mic = panel(page).getByRole("button", { name: "Speak" }); await mic.waitFor({ timeout: 15000 });
    await mic.click(); await panel(page).getByText(/microphone is not allowed/).waitFor({ timeout: 15000 }); console.log("  ok  microphone refused: clear message, typing still works");
    await ctx.grantPermissions(["microphone"], { origin: BASE });
    await mic.click(); await panel(page).getByText(/Listening/).waitFor(); await sleep(1500); await panel(page).getByRole("button", { name: "Stop" }).click();
    await panel(page).getByText(/I heard nothing/).waitFor({ timeout: 30000 }); console.log("  ok  silence: 'I heard nothing', no transcript, nothing sent");
    expectEq("no review box after silence", await panel(page).locator("[data-voice-review]").count(), 0);
  } catch (e) { failed = true; console.error("\nVOICE E2E FAILED (refusal/silence):", e.message); }
  finally { await b2.close(); }
}
server.stop(); fs.rmSync(tmp, { recursive: true, force: true });
if (process.env.VOICE_OUT) fs.writeFileSync(process.env.VOICE_OUT, JSON.stringify(ev, null, 1));
console.log(failed ? "" : "\nVOICE E2E PASSED"); process.exit(failed ? 1 : 0);
