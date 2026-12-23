// The real camera path in real Chrome: a generated video plays as the camera (a drawn barcode, not a photo of a packet).
// Video: item A, nothing, two barcodes together, nothing, the right half of A cut off, nothing. It repeats.
// A must be added once per showing, two together must add nothing and say so, half a barcode must never add anything by itself.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import sharp from "sharp"; import { chromium } from "playwright-core";
import { writeBarcode } from "zxing-wasm/full";
import { btn, expectEq, phone, sleep, startServer, waitText, BASE, signup } from "./lib.mjs";
const W = 1280, H = 720, FPS = 10, A = "8901058000290", B = "8901491002905", dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-cam-")), file = path.join(dir, "cam.y4m");
const png = async (t) => sharp(Buffer.from(await (await writeBarcode(t, { format: "EAN13", scale: 4, withQuietZones: true })).image.arrayBuffer())).resize({ width: 300, height: 150, fit: "fill" }).png().toBuffer();
const a = await png(A), b = await png(B), out = fs.createWriteStream(file); out.write(`YUV4MPEG2 W${W} H${H} F${FPS}:1 Ip A1:1 C420jpeg\n`);
const frame = async (layers) => { const g = await sharp({ create: { width: W, height: H, channels: 3, background: "#d8b070" } }).composite(layers).greyscale().raw().toBuffer(); return Buffer.concat([Buffer.from("FRAME\n"), g.length === W * H ? g : Buffer.from(g.filter((_, i) => i % (g.length / (W * H)) === 0)), Buffer.alloc((W * H) / 2, 128)]); };
const at = (input, left, top) => ({ input, left, top }), half = await sharp(a).extract({ left: 0, top: 0, width: 165, height: 150 }).png().toBuffer();
for (const [secs, make] of [[3, (j) => [at(a, 490 + j, 285)]], [2, () => []], [3, (j) => [at(a, 320 + j, 200), at(b, 660 + j, 370)]], [2, () => []], [3, (j) => [at(half, 490 + j, 285)]], [2, () => []]])
  for (let i = 0; i < secs * FPS; i++) out.write(await frame(make((i % 5) * 2)));
await new Promise((ok) => out.end(ok));
const server = await startServer(); let failed = false;
const browser = await chromium.launch({ channel: "chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--use-file-for-fake-video-capture=" + file] });
try {
  const { page } = await phone(browser, "cam"); await signup(page, { shop: "Test Kirana", name: "Meena" });
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 packet/);
  await page.goto(BASE + "/scan"); await page.getByText(/New barcode\. Which item is it\?/).waitFor({ timeout: 40000 });
  expectEq("the camera read the drawn number", (await page.locator(".tz-basket .num").first().innerText()).trim(), A);
  await page.locator(".tz-choose button").filter({ hasText: /^Maggi$/ }).first().click(); await btn(page, /Yes, save/).click(); await page.locator(".tz-line").first().waitFor();
  // watch about two rounds of the video
  const seen = { two: 0, hold: 0, wrong: 0, doubt: 0 }, end = Date.now() + 32000; let max = 1;
  while (Date.now() < end) {
    const t = await page.locator("main").innerText(); if (/Two barcodes here/.test(t)) seen.two++; if (/Hold it still/.test(t)) seen.hold++;
    if (/New barcode/.test(t)) { seen.wrong++; await btn(page, /Skip this one/).click(); }
    if (await page.getByText(/Check the number/).count()) { seen.doubt++; await btn(page, /No, change/).click(); }
    const n = Number(await page.locator(".tz-count strong").first().innerText()); if (n > max) max = n; await sleep(120);
  }
  console.log("  seen:", JSON.stringify(seen), "Maggi", max);
  expectEq("'show only one' was said for two barcodes", seen.two > 0, true); expectEq("no other item was offered", seen.wrong, 0);
  expectEq("one packet more for each showing (2 or 3 in two rounds), never a burst", max >= 3 && max <= 4, true);
  expectEq("only one line in the basket", await page.locator(".tz-line").count(), 1);
  console.log("\nSCAN CAMERA E2E PASSED");
} catch (e) { failed = true; console.error("\nSCAN CAMERA E2E FAILED:", e.message); }
finally { await browser.close(); server.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(failed ? 1 : 0);
