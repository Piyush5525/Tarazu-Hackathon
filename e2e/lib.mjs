import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";

export const PORT = Number(process.env.E2E_PORT || 3555), /** APP_URL: test the public app (cloud/app) at this address instead of starting a shop computer */ APP_URL = process.env.APP_URL?.replace(/\/$/, "") || "", BASE = APP_URL || `http://localhost:${PORT}`;
export async function startServer(extraEnv = {}) {
  if (APP_URL) return { dir: "", proc: null, async restart() {}, stop() {} };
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
/** Start a shop with no computer, on the shop computer's copy of the app or on the public one. */
export async function startAlone(page, { shop = "Fictional Kirana", name = "Meena", device = "Owner phone" } = {}) {
  await page.locator("#lg-shop").fill(shop); await page.locator("#lg-name").fill(name);
  if (APP_URL) await page.locator("button.lg-submit").click(); else { await page.getByRole("button", { name: /Name this phone/ }).click(); await page.locator("#lg-dev").fill(device); await page.getByTestId("start-local").click(); }
  await page.waitForURL("**/counter", { timeout: 30000 });
}
export const launch = (args = []) => chromium.launch({ executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe", headless: true, args });
/** Waits until an ASYNC condition in the page is true. Playwright's waitForFunction must not be used for that: it takes the promise itself for "true" and does not wait. */
export async function until(page, fn, arg, { timeout = 30000 } = {}) { for (const end = Date.now() + timeout; ; await sleep(150)) { if (await page.evaluate(fn, arg).catch(() => false)) return; if (Date.now() > end) throw new Error("waited " + timeout / 1000 + " s for: " + String(fn).slice(0, 160)); } }
/** Opens "Details for support"; taps again if the page moved under the first tap. */
export async function supportDetails(page) { for (let i = 0; i < 4; i++) { await page.locator("details summary", { hasText: "Details for support" }).click(); if (await page.getByTestId("remote-off").waitFor({ timeout: 2500 }).then(() => true, () => false)) return; } throw new Error("Details for support does not open"); }
export const btn = (page, re) => page.getByRole("button", { name: re }).first();
export async function keys(page, digits) { for (const d of digits) await page.locator(`button[aria-label="${d}"]`).click(); }
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function waitText(page, re, ms = APP_URL.startsWith("https") ? 45000 : 15000 /* the public address over a slow line, with other phones downloading beside it */) { await page.getByText(re).first().waitFor({ timeout: ms }); }
export const expectEq = (label, got, want) => { if (got !== want) throw new Error(`FAIL ${label}: got ${got}, want ${want}`); console.log(`  ok  ${label}: ${got}`); };

// ---- the redesigned login screen (frontend/src/app/page.tsx): signup is the first card, a password must be 15+ characters ----
export const STRONG_PW = "kirana-test-ledger-2026";
export async function signup(page, { shop = "Test Kirana", name = "Meena", login, device } = {}) {
  await page.goto(BASE + "/"); await page.locator("#lg-shop").waitFor({ timeout: 30000 });
  await page.locator("#lg-shop").fill(shop); await page.locator("#lg-name").fill(name);
  if (device) { await page.getByRole("button", { name: /Name this phone/ }).click(); await page.locator("#lg-dev").fill(device); }
  await page.locator("#lg-login").fill(login ?? "u" + Math.random().toString(36).slice(2) + "@mail.com");
  await page.locator("#lg-pw").fill(STRONG_PW);
  await page.locator("button.lg-submit").click(); await page.waitForURL("**/counter", { timeout: 30000 });
}
export async function login(page, loginId, password) {
  await page.goto(BASE + "/"); await page.locator(".lg-switch button").click(); await page.locator("#lg-login").waitFor();
  await page.locator("#lg-login").fill(loginId); await page.locator("#lg-pw").fill(password);
  await page.locator("button.lg-submit").click(); await page.waitForURL("**/counter", { timeout: 30000 });
}
