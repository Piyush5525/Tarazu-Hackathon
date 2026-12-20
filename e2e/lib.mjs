import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";

export const PORT = Number(process.env.E2E_PORT || 3555), BASE = `http://localhost:${PORT}`;
export async function startServer(extraEnv = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-e2e-"));
  const env = { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", TARAZU_DATA_DIR: dir, TARAZU_HTTP: "1", NODE_ENV: "production", ...extraEnv };
  const start = () => new Promise((res, rej) => {
    const p = spawn(process.execPath, ["backend/server.mjs"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; p.stdout.on("data", (d) => { out += d; if (out.includes("listening")) res(p); }); p.stderr.on("data", (d) => (out += d));
    p.on("exit", (c) => rej(new Error("server exited " + c + "\n" + out)));
    setTimeout(() => rej(new Error("server start timeout\n" + out)), 60000);
  });
  let proc = await start();
  return { dir, get proc() { return proc; }, async restart() { proc.removeAllListeners("exit"); proc.kill(); await new Promise((r) => setTimeout(r, 800)); proc = await start(); }, stop() { proc.removeAllListeners("exit"); proc.kill(); } };
}
export async function phone(browser, name) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: "en-IN" });
  await ctx.addInitScript(() => { try { localStorage.setItem("tarazu-lang", "en"); } catch {} });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => console.log(`[${name}] pageerror`, e.message));
  return { ctx, page, name };
}
export const launch = (args = []) => chromium.launch({ executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args });
export const btn = (page, re) => page.getByRole("button", { name: re }).first();
export async function keys(page, digits) { for (const d of digits) await page.locator(`button[aria-label="${d}"]`).click(); }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function waitText(page, re, ms = 15000) { await page.getByText(re).first().waitFor({ timeout: ms }); }
export const expectEq = (label, got, want) => { if (got !== want) throw new Error(`FAIL ${label}: got ${got}, want ${want}`); console.log(`  ok  ${label}: ${got}`); };
