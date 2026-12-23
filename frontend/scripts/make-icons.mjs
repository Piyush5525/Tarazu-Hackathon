// Renders PNG app icons from public/images/logo-tarazu.svg using the installed Chrome (no extra dependencies).
import { chromium } from "playwright-core"; import fs from "node:fs";
const svg = fs.readFileSync("frontend/public/images/logo-tarazu.svg", "utf8");
const b = await chromium.launch({ executablePath: process.env.CHROME || "C:/Program Files/Google/Chrome/Application/chrome.exe" });
const shot = async (size, pad, file) => {
  const p = await b.newPage({ viewport: { width: size, height: size } });
  const inner = Math.round(size * (1 - pad * 2));
  await p.setContent(`<body style="margin:0;background:#F6F1E7;display:grid;place-items:center;height:100vh"><div style="width:${inner}px;height:${inner}px">${svg.replace(/<svg/, '<svg width="100%" height="100%"')}</div></body>`);
  await p.screenshot({ path: file }); await p.close();
};
await shot(192, 0.12, "frontend/public/images/icon-192.png"); await shot(512, 0.12, "frontend/public/images/icon-512.png"); await shot(512, 0.22, "frontend/public/images/icon-maskable-512.png"); await shot(180, 0.12, "frontend/public/images/apple-touch-icon.png");
await b.close(); console.log("icons written");
