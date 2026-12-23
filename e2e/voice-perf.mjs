// Voice performance in real Chrome, through the app's own Voice check page (/voice-check): file check time, model load (cold), speed on a
// generated test sound (no microphone), memory with a model loaded and after the engine is released, repeated runs that switch Hindi <-> Bengali
// (to see memory growth), and long tasks on the page's main thread while the model works. DESKTOP numbers: never Android numbers.
// Needs (not in Git): VOICE_PACKS with the Hindi and Bengali test packs. VOICE_OUT=<file> writes the measurements; VOICE_ROUNDS (default 3).
import fs from "node:fs";
import { BASE, launch, phone, signup, sleep, startServer, expectEq } from "./lib.mjs";

const PACKS = process.env.VOICE_PACKS, ROUNDS = Number(process.env.VOICE_ROUNDS || 3);
if (!PACKS) { console.log("VOICE PERF SKIPPED: set VOICE_PACKS"); process.exit(0); }
const memNow = (page) => page.evaluate(async () => { try { const m = await performance.measureUserAgentSpecificMemory(); return Math.round(m.bytes / 2 ** 20); } catch { return null; } });

let failed = false; const out = { label: "Chrome 159 on a Windows laptop (Ryzen 7 7435HS, 8 cores / 16 threads) - desktop, NOT an Android phone", rounds: [] };
const server = await startServer({ TARAZU_SPEECH_PACKS: PACKS }), browser = await launch();
try {
  const { page } = await phone(browser, "owner");
  await page.addInitScript(() => { window.__long = []; try { new PerformanceObserver((l) => { for (const e of l.getEntries()) window.__long.push(Math.round(e.duration)); }).observe({ type: "longtask", buffered: true }); } catch {} });
  await signup(page, { shop: "Perf Kirana", name: "Meena" });
  await page.goto(BASE + "/devices");
  for (const k of ["indicconformer-hi-int8@1", "indicconformer-bn-int8@1"]) { const c = page.locator(`[data-pack="${k}"]`); await c.waitFor({ timeout: 30000 }); await c.getByRole("button", { name: /^Install$/ }).click(); await c.getByText(/On this phone/).waitFor({ timeout: 300000 }); }
  await page.goto(BASE + "/voice-check"); await page.getByRole("button", { name: /Check files and speed/ }).waitFor();
  await sleep(1500); out.idleBeforeMB = await memNow(page); console.log(`  memory before any model: ${out.idleBeforeMB} MB`);
  for (let r = 1; r <= ROUNDS; r++) {
    await page.evaluate(() => { window.__long = []; });
    const t0 = Date.now(); await page.getByRole("button", { name: /Check files and speed/ }).click();
    await page.getByRole("button", { name: /Checking/ }).waitFor({ timeout: 10000 }); await page.getByRole("button", { name: /Check files and speed/ }).waitFor({ timeout: 300000 });
    const dl = page.waitForEvent("download"); await page.getByRole("button", { name: "Save report" }).click(); const rep = JSON.parse(fs.readFileSync(await (await dl).path(), "utf8"));
    const long = await page.evaluate(() => window.__long); await sleep(1500); const after = await memNow(page);
    const round = { round: r, wallMs: Date.now() - t0, fileCheck: rep.packs.map((p) => `${p.lang}: ${p.fileCheck}`), speed: rep.speed.map((s) => ({ lang: s.lang, loadTotalMs: s.load?.totalMs, engineLoadMs: s.load?.loadMs, threads: s.load?.threads, runsMs: s.runsMs, rtf: s.realtimeFactor, error: s.error })),
      memoryWithModelMB: rep.memoryAfterTest, memoryAfterReleaseMB: after, longTasksMs: long, maxLongTaskMs: long.length ? Math.max(...long) : 0 };
    out.rounds.push(round); if (r === 1) out.device = rep.device;
    console.log(`  round ${r}: ` + round.speed.map((s) => `${s.lang} load ${s.loadTotalMs} ms (engine ${s.engineLoadMs}, ${s.threads} thr) runs ${s.runsMs?.join("/")} ms rtf ${s.rtf}`).join(" | ") + ` | with model ${JSON.stringify(round.memoryWithModelMB)} | after release ${after} MB | longest main-thread task ${round.maxLongTaskMs} ms`);
    for (const s of round.speed) if (s.error) throw new Error(`round ${r} ${s.lang}: ${s.error}`);
  }
  expectEq("SIMD available in this browser", out.device.wasmSimd, true);
  const rel = out.rounds.map((r) => r.memoryAfterReleaseMB).filter((x) => x != null);
  if (rel.length >= 2) { out.releaseGrowthMB = rel[rel.length - 1] - rel[0]; console.log(`  memory after release, round 1 -> ${ROUNDS}: ${rel.join(" -> ")} MB`); }
  console.log("\nVOICE PERF DONE");
} catch (e) { failed = true; console.error("\nVOICE PERF FAILED:", e.message); }
finally { await browser.close(); server.stop(); }
if (process.env.VOICE_OUT) fs.writeFileSync(process.env.VOICE_OUT, JSON.stringify(out, null, 1));
process.exit(failed ? 1 : 0);
