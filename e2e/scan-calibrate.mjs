// Prints what the offline reader makes of different writing styles (honest accuracy check, not a pass/fail test).
import fs from "node:fs";
import { btn, launch, phone, startServer, BASE } from "./lib.mjs";
const OUT = "docs/screenshots/scan"; fs.mkdirSync(OUT, { recursive: true });
const server = await startServer(), browser = await launch();
const img = async (lines, name, font, size = 54, rot = 0) => { const p = await browser.newPage({ viewport: { width: 900, height: 160 + lines.length * 90 } }); await p.setContent(`<body style="margin:0;background:#fffdf5"><div style="padding:30px 50px;font:${size}px '${font}';line-height:90px;color:#222;transform:rotate(${rot}deg)">${lines.map((l) => `<div>${l}</div>`).join("")}</div></body>`); const f = `${OUT}/${name}.png`; await p.screenshot({ path: f }); await p.close(); return f; };
const chip = (l) => page.locator('[aria-label="language of writing"]').getByRole("button", { name: l === "eng" ? /^English$/ : l === "hin+eng" ? /हिंदी/ : /বাংলা/ }).click();
let page;
try {
  ({ page } = await phone(browser, "cal"));

  await page.goto(BASE + "/"); await btn(page, /Start my shop/).click();
  await page.getByLabel("Shop name").fill("T"); await page.getByLabel("Your name").fill("M"); await page.getByLabel(/Email or mobile/).fill("u"+Math.random().toString(36).slice(2)+"@mail.com"); await page.getByLabel(/Make a password/).fill("secret12"); await btn(page, /Continue/).click(); await page.waitForURL("**/counter");
  await page.goto(BASE + "/scan"); await page.waitForTimeout(1500); await page.screenshot({ path: OUT + "/cal-debug.png" });
  for (const lang of ["eng", "hin+eng", "ben+eng"]) { await chip(lang); await page.waitForTimeout(400); await page.getByText(/Scanner is on this phone|not on this phone yet/).first().waitFor(); if (await page.getByRole("button", { name: /Get scanner/ }).count()) await page.getByRole("button", { name: /Get scanner/ }).click(); await page.getByText(/Scanner is on this phone/).waitFor({ timeout: 20000 }).catch(async (e) => { await page.screenshot({ path: OUT + "/cal-fail.png" }); throw e; }); }
  const cases = [
    ["eng", "Printed Arial", ["Maggi 3", "Sugar 2 kg", "Biscuit 12", "Chai Patti 1"], "Arial", 54, 0],
    ["eng", "Handwriting font (Ink Free)", ["Maggi 3", "Sugar 2 kg", "Biscuit 12", "Chai Patti 1"], "Ink Free", 54, 0],
    ["eng", "Handwriting font (Segoe Print) tilted 3deg", ["Maggi 3", "Sugar 2 kg", "Biscuit 12", "Chai Patti 1"], "Segoe Print", 48, 3],
    ["eng", "Small printed text", ["Maggi 3", "Sugar 2 kg", "Biscuit 12", "Chai Patti 1"], "Arial", 26, 0],
    ["hin+eng", "Hindi printed", ["मैगी 3", "चीनी 2 किलो", "बिस्कुट 12", "चायपत्ती 1"], "Nirmala UI", 54, 0],
    ["ben+eng", "Bengali printed", ["ম্যাগি ৩", "চিনি ২ কেজি", "বিস্কুট ১২"], "Nirmala UI", 54, 0],
  ];
  for (const [lang, label, lines, font, size, rot] of cases) {
    await chip(lang);
    const f = await img(lines, label.replace(/\W+/g, "_"), font, size, rot);
    const t = Date.now(); await page.locator('input[aria-label="gallery"]').setInputFiles(f);
    await page.getByRole("heading", { name: /Check what I read/ }).waitFor({ timeout: 120000 });
    console.log(`\n[${label}] ${Date.now() - t} ms\n  wanted: ${lines.join(" / ")}\n  read:   ${JSON.stringify(await page.locator('textarea[aria-label="text read"]').inputValue())}`);
  }
} finally { await browser.close(); server.stop(); }
