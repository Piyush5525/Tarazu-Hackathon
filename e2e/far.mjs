// Shared by the browser tests with phones that are far apart: a relay on this computer (Cloudflare's own runtime), and phones that can reach
// nothing but that relay. RELAY_URL uses a deployed relay instead; APP_URL the public app instead of a shop computer.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn, spawnSync } from "node:child_process";
import { APP_URL, BASE, sleep } from "./lib.mjs";

const RP = Number(process.env.E2E_RELAY_PORT || 8798), REAL = process.env.RELAY_URL || `http://127.0.0.1:${RP}`, dir = path.resolve("cloud/relay"), wr = path.join(dir, "node_modules/wrangler/bin/wrangler.js");
/** The public app talks only to encrypted addresses. A local relay has none, so the browser is given a made-up one that leads to it. */
export const RELAY = APP_URL && !process.env.RELAY_URL ? "https://relay.test" : REAL;
export async function startRelay() {
  let proc = null;
  if (!process.env.RELAY_URL) {
    if (!fs.existsSync(wr)) { console.error("Install the relay's tools first:  npm ci --prefix cloud/relay"); process.exit(1); }
    const keep = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-relay-")), env = { ...process.env, CI: "1", WRANGLER_SEND_METRICS: "false" };
    for (const d of ["tarazu-sync-relay", "tarazu-backup"]) { const r = spawnSync(process.execPath, [wr, "d1", "migrations", "apply", d, "--local", "--persist-to", keep], { cwd: dir, env, encoding: "utf8" }); if (r.status) throw new Error(r.stdout + r.stderr); }
    proc = spawn(process.execPath, [wr, "dev", "--local", "--port", String(RP), "--persist-to", keep, "--show-interactive-dev-session=false"], { cwd: dir, env, stdio: "ignore" });
  }
  for (let i = 0; ; i++) { try { if ((await fetch(REAL + "/health")).ok) break; } catch { /* starting */ } if (i > 60) throw new Error("relay did not start"); await sleep(500); }
  return { stop() { if (proc) spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"]); } };
}
/** One phone = one browser profile. Phone-to-phone links are removed and the shop computer's /api is cut, so everything goes through the relay. */
export async function farPhone(browser, name, o = {}) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: "en-IN", acceptDownloads: true, ...o }), D = { name, ctx, page: null, off: false, wire: [], errors: 0 };
  await ctx.addInitScript(() => { try { if (!localStorage.getItem("tarazu-lang")) localStorage.setItem("tarazu-lang", "en"); } catch { /* */ } delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; });
  await ctx.route((u) => u.pathname.startsWith("/api/"), (r) => r.abort());
  if (RELAY !== REAL) await ctx.route((u) => u.href.startsWith(RELAY), async (r) => {
    if (D.off) return r.abort();
    try { const q = r.request(), h = await fetch(REAL + q.url().slice(RELAY.length), { method: q.method(), headers: q.headers(), body: q.postData() ?? undefined }); await r.fulfill({ status: h.status, headers: Object.fromEntries(h.headers), body: await h.text() }); } catch { await r.abort().catch(() => {}); }
  });
  ctx.on("request", (r) => { if (r.url().startsWith(RELAY)) D.wire.push(r.postData() ?? ""); });
  D.net = async (on) => { D.off = !on; await ctx.setOffline(!on); };
  D.open = async (p = "/counter") => {
    D.page = await ctx.newPage(); const bad = (x) => { D.errors++; console.log(`[${name}]`, x.slice(0, 300)); };
    D.page.on("console", (m) => { if (m.type() === "error" && /Content Security Policy|integrity|Hydration|Minified React/i.test(m.text())) bad(m.text()); }); D.page.on("pageerror", (e) => bad(e.message));
    await D.page.goto(BASE + p, { waitUntil: "domcontentloaded" }); await sleep(400);
  };
  D.close = async () => { await D.page.close(); };
  return D;
}
