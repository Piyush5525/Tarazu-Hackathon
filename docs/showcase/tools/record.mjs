// Renders the README previews from the showcase's own scenes, frame by frame. Needs Chrome, and Python with Pillow for the WebP files.
//   CHROME=/path/to/chrome node docs/showcase/tools/record.mjs   (GPU=1 draws with the graphics card, which is much faster)
import { spawn, spawnSync } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { chromium } from "playwright-core";
const out = "docs/showcase/assets/animations", tmp = fs.mkdtempSync(path.join(os.tmpdir(), "tz-")), port = Number(process.env.PORT || 4198), srv = spawn(process.execPath, ["docs/showcase/serve.mjs"], { env: { ...process.env, PORT: String(port) } }); await new Promise((r) => srv.stdout.once("data", r)); fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, channel: process.env.CHROME ? undefined : "chrome", args: process.env.GPU ? ["--use-angle=default", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--no-sandbox"] }), FPS = 12;
const only = process.argv[2]; // hero or shop, to record just one
async function film(name, size, css, setup, plan) {
  if (only && only !== name) return;
  const p = await b.newPage({ viewport: size }); await p.clock.install(); await p.goto(`http://localhost:${port}/?capture`); await p.addStyleTag({ content: css + "#motion{display:none!important}html{scroll-behavior:auto!important;scroll-padding:0!important}*{transition:none!important}" });
  for (let i = 0; i < 60; i++) { await p.clock.runFor(100); await new Promise((r) => setTimeout(r, 40)); } await p.evaluate(setup); for (let i = 0; i < 60; i++) { await p.clock.runFor(100); await new Promise((r) => setTimeout(r, 40)); }
  let n = 0; for (const [act, sec] of plan) { if (act) await p.evaluate(act); for (let i = 0; i < sec * FPS; i++) { await p.clock.runFor(1000 / FPS / 2); await p.clock.runFor(1000 / FPS / 2); await p.screenshot({ path: path.join(tmp, `${name}-${String(n++).padStart(4, "0")}.png`) }); } }
  await p.close(); console.log(name, n, "frames");
  const py = `import glob\nfrom PIL import Image\nf=[Image.open(x).convert('RGB').resize((1000,500),Image.LANCZOS) for x in sorted(glob.glob(r'${tmp}/${name}-*.png'))]\nImage.open(sorted(glob.glob(r'${tmp}/${name}-*.png'))[0]).convert('RGB').save(r'${out}/${name}.jpg',quality=88,optimize=False)\nf[0].save(r'${out}/${name}.webp',save_all=True,append_images=f[1:],duration=${Math.round(1000 / FPS)},loop=0,quality=50,method=6)`;
  const r = spawnSync("python3", ["-c", py], { stdio: "inherit" }); if (r.status) throw new Error("could not write " + name);
}
/** Scenes that are a pure function of time: draw frame i of n, so the loop closes exactly. */
async function loop(name, size, still, fps, quality, width) {
  if (only && only !== name) return;
  const p = await b.newPage({ viewport: size }); await p.goto(`http://localhost:${port}/render.html?scene=${name}`); await p.waitForFunction(() => window.__scene); await p.waitForTimeout(1500);
  const n = Math.round((await p.evaluate(() => window.__scene.seconds)) * fps), shot = async (u, f) => { await p.evaluate((k) => window.__scene.frame(k), u); await p.screenshot({ path: path.join(tmp, f) }); };
  for (let i = 0; i < n; i++) await shot(i / n, `${name}-${String(i).padStart(4, "0")}.png`); await shot(still, `still-${name}.png`); await p.close();
  const r = spawnSync("python3", ["-c", `import glob\nfrom PIL import Image\nf=[Image.open(x).convert('RGB').resize((${width},${Math.round((size.height * width) / size.width)}),Image.LANCZOS) for x in sorted(glob.glob(r'${tmp}/${name}-*.png'))]\nImage.open(r'${tmp}/still-${name}.png').convert('RGB').save(r'${out}/${name}.jpg',quality=86,optimize=True)\nf[0].save(r'${out}/${name}.webp',save_all=True,append_images=f[1:],duration=${Math.round(1000 / fps)},loop=0,quality=${quality},method=6)`], { stdio: "inherit" }); if (r.status) throw new Error("could not write " + name); console.log(name, n, "frames");
}
await loop("banner", { width: 1280, height: 440 }, 0, 12, 38, 1000);
await loop("workflow", { width: 1200, height: 460 }, 0.52, 10, 34, 1000);
await loop("layers", { width: 1000, height: 820 }, 0.29, 10, 34, 760);
await loop("sync3d", { width: 1200, height: 500 }, 0.9, 10, 34, 1000);
await film("hero", { width: 1200, height: 600 }, "nav,.herotext .row,.herotext>p:not(.note){display:none!important}.hero{min-height:600px!important;height:600px;grid-template:1fr/5fr 7fr!important}.herotext{padding-bottom:12px!important;align-self:center}h1{font-size:92px!important}.note{font-size:21px!important;margin-top:30px!important;min-height:4.8em!important}#balance{min-height:0!important}", () => scrollTo(0, 0),
  [[null, 1.5], [() => document.querySelector("#cut").click(), 3], [() => document.querySelector("#cut").click(), 4]]);
await film("shop", { width: 1200, height: 600 }, ".story{display:block!important;max-width:none!important}.stops{display:none!important}#shop3d{height:600px!important;position:relative!important}.dark{margin:0!important}.labels span{font-size:18px!important}", () => document.querySelector("#shop").scrollIntoView(),
  [[() => window.__tarazu.shop.setStop(0), 2], [() => window.__tarazu.shop.setStop(1), 2], [() => window.__tarazu.shop.setStop(2), 2.5], [() => window.__tarazu.shop.setStop(3), 2], [() => window.__tarazu.shop.setStop(0), 1.5]]);
await b.close(); srv.kill(); fs.rmSync(tmp, { recursive: true, force: true });
