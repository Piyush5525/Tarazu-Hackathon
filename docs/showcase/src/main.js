import { mountDiagram } from "./diagram.js";
import { mountRoutes } from "./routing.js";
import { mountFefo, mountPipe, mountSync, mountTara, mountTransactions } from "./sims.js";
import { $, $$, countUp, icon, motion, nearView, onMotion, setMotion } from "./motion.js";

const btn = $("#motion"), paint = () => { btn.replaceChildren(icon(motion.on ? "pause" : "play"), Object.assign(document.createElement("span"), { textContent: motion.on ? "Pause motion" : "Play motion" })); }; btn.addEventListener("click", () => setMotion(!motion.on)); onMotion(paint); paint(); setMotion(motion.on, false);

// ---------- 3D, loaded only when it is about to be seen ----------
let three; const load3D = () => (three ??= import("./scenes.js"));
const noScene = (host) => host.classList.add("flat");
async function scene(host, name) {
  try { const m = await load3D(); if (!m.canUse3D()) { noScene(host); return null; } const s = m[name](host); host.classList.add("live"); host.addEventListener("lost3d", () => { host.classList.remove("live"); noScene(host); }); return s; } catch (e) { console.warn("3D is not available here:", e.message); noScene(host); return null; }
}
const hero = $("#balance"), off = $("#cut"), note = $("#cutnote"); let bal = null, cut = false;
scene(hero, "balanceScene").then((s) => (bal = s));
off.addEventListener("click", () => { cut = !cut; bal?.setOffline(cut); hero.classList.toggle("cut", cut); off.textContent = cut ? "Bring it back online" : "Take one phone offline"; note.textContent = cut ? "The helper keeps selling. Two entries wait on that phone, so the books differ for now." : "Both entries reached the owner. The books agree again."; });

const dev = $("#device"), picks = $$("[data-screen]"); let devs = null, kind = "phone", shown = "counter";
const PH = ["counter", "payment", "check", "stock", "batches", "udhaar", "report", "estimate", "owner", "history", "returns", "review", "tara"], PC = ["counter", "stock", "report", "owner"];
function paintDevice() {
  const ok = kind === "phone" ? PH : PC; if (!ok.includes(shown)) shown = "counter";
  for (const b of picks) { b.hidden = !ok.includes(b.dataset.screen); b.setAttribute("aria-pressed", String(b.dataset.screen === shown)); } for (const b of $$("[data-kind]")) b.setAttribute("aria-pressed", String(b.dataset.kind === kind));
  const b = picks.find((x) => x.dataset.screen === shown); $("#devcap").textContent = b.dataset.cap; const img = $("img", dev); img.src = `assets/originals/${kind}-${shown}.webp`; img.alt = `${b.textContent} screen on ${kind === "phone" ? "a phone" : kind === "mac" ? "a Mac" : "a Windows computer"}`; dev.dataset.kind = kind; devs?.show(kind, shown);
}
for (const b of picks) b.addEventListener("click", () => { shown = b.dataset.screen; paintDevice(); }); for (const b of $$("[data-kind]")) b.addEventListener("click", () => { kind = b.dataset.kind; paintDevice(); });
$("#spinl").addEventListener("click", () => devs?.spin(-0.16)); $("#spinr").addEventListener("click", () => devs?.spin(0.16)); paintDevice();
nearView(dev, () => scene(dev, "devicesScene").then((s) => { devs = s; if (s) paintDevice(); }), "500px");

const shop = $("#shop3d"), stops = $$(".stop"); let shopS = null, at = 0;
nearView(shop, () => scene(shop, "shopScene").then((s) => { shopS = s; s?.setStop(at); }), "600px");
const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { at = stops.indexOf(e.target); shopS?.setStop(at); stops.forEach((s, i) => s.classList.toggle("on", i === at)); } }, { rootMargin: innerWidth < 900 ? "-62% 0px -30% 0px" : "-45% 0px -45% 0px" }); stops.forEach((s) => io.observe(s));

// ---------- one sale in 3D, and the architecture as floors ----------
const flow = $("#flow3d"); nearView(flow, () => scene(flow, "workflowScene"), "500px");
const floors = $("#layers3d"), fb = $$("[data-floor]"); let floorS = null, floor = null;
const paintFloor = () => { for (const b of fb) b.setAttribute("aria-pressed", String(Number(b.dataset.floor) === floor)); $("#floorcap").textContent = floor === null ? "Choose a floor, or drag to turn the model." : fb[floor].dataset.cap; floorS?.choose(floor); };
for (const b of fb) b.addEventListener("click", () => { const i = Number(b.dataset.floor); floor = floor === i ? null : i; paintFloor(); }); paintFloor();
nearView(floors, () => scene(floors, "layersScene").then((s) => { floorS = s; if (s && floor !== null) s.choose(floor); }), "500px");

// ---------- the rest ----------
nearView($("#mapbox"), () => mountDiagram($("#mapbox"), $("#mappanel")), "500px");
mountTransactions($("#tx")); mountSync($("#syncsim")); mountTara($("#tarasim")); mountRoutes($("#routes")); mountFefo($("#fefo"));
mountPipe($("#pipea"), [
  ["Past entries", "Sales, receipts and counts already on this phone. Nothing is uploaded.", "Tarazu_ML/System_A/live/live.ts"], ["Clean days", "Each day is sold, zero, out of stock, closed or missing. Missing is never read as zero.", "Tarazu_ML/System_A/A2_Inventory_Optimization/src/history.ts"],
  ["Features", "Recent rates, the same period last year, and price history.", "Tarazu_ML/System_A/A1_Demand_Forecasting/V2/extracted/forecast.mjs"], ["Forecast for 7, 15 and 30 days", "A trained model is used only if it beat a plain average on this item's own past. Otherwise the average is used.", "Tarazu_ML/System_A/A2_Inventory_Optimization/src/a1-adapter.ts"],
  ["What to order", "Stock, supplier days and pack size become a suggested order.", "Tarazu_ML/System_A/A2_Inventory_Optimization/src/optimize.ts"], ["What may expire", "Batches are matched against expected sales to find packets that may not sell in time.", "Tarazu_ML/System_A/A3_Expiry_Risk/src/risk.ts"], ["Report", "Shown as an estimate with every data warning. A person decides.", "frontend/src/app/insights/page.tsx"]]);
mountPipe($("#pipec"), [
  ["Camera or typed digits", "The picture stays on the phone.", "frontend/src/components/tarazu/Camera.tsx"], ["Read the code", "The phone's own reader, or ZXing in WebAssembly when there is none.", "frontend/src/components/tarazu/reader.ts"], ["Check the digit", "A wrong check digit is refused.", "shared/core/shop/gtin.ts"],
  ["Look it up", "First the shop's own items, then the product list on the phone.", "shared/core/shop/commands.ts"], ["Person confirms", "Name, price and quantity. The list never sets a price.", "frontend/src/app/scan/page.tsx"], ["Batch and date", "A batch number and date can be added when stock arrives.", "shared/core/shop/batches.ts"], ["Sell nearest date first", "The earliest safe batch is suggested at the counter.", "shared/core/shop/fefo.ts"]]);
const cio = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { cio.unobserve(e.target); if (e.target.dataset.count) countUp(e.target); else e.target.classList.add("grown"); } }, { threshold: 0.6 }); $$("[data-count], .bar").forEach((n) => cio.observe(n));

// where am I
const links = $$("nav a[href^='#']"), secs = links.map((a) => $(a.getAttribute("href"))); const nio = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) links.forEach((a, i) => (secs[i] === e.target ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current"))); }, { rootMargin: "-40% 0px -55% 0px" }); secs.forEach((s) => nio.observe(s));
const menu = $("nav details"); menu?.addEventListener("click", (e) => { if (e.target.closest("a")) menu.open = false; }); document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menu?.open) { menu.open = false; $("summary", menu).focus(); } });
document.documentElement.dataset.ready = "1";
if (new URLSearchParams(location.search).has("capture")) window.__tarazu = { get bal() { return bal; }, get devs() { return devs; }, get shop() { return shopS; } };
