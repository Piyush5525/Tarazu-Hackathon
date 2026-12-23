// One switch for all movement on the page. Starts from the system's reduced-motion setting; the button in the corner overrides it.
const mq = matchMedia("(prefers-reduced-motion: reduce)");
let chosen = null; try { chosen = localStorage.getItem("tarazu-motion"); } catch { /* private window */ }
const subs = new Set();
export const motion = { on: chosen ? chosen === "on" : !mq.matches };
const apply = () => { document.documentElement.dataset.motion = motion.on ? "on" : "off"; for (const f of subs) f(motion.on); };
export const onMotion = (f) => { subs.add(f); return () => subs.delete(f); };
export function setMotion(on, save = true) { motion.on = on; if (save) try { localStorage.setItem("tarazu-motion", on ? "on" : "off"); } catch { /* private window */ } apply(); }
mq.addEventListener("change", () => { if (!chosen) setMotion(!mq.matches, false); });
document.documentElement.dataset.motion = motion.on ? "on" : "off";

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export function el(tag, attrs = {}, ...kids) {
  const svg = ["svg", "g", "path", "rect", "circle", "text", "tspan", "line", "defs", "marker", "title"].includes(tag);
  const n = svg ? document.createElementNS("http://www.w3.org/2000/svg", tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) { if (v === undefined || v === null || v === false) continue; if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else n.setAttribute(k, v === true ? "" : v); }
  for (const c of kids.flat()) if (c !== null && c !== undefined && c !== false) n.append(c);
  return n;
}
/** Runs f once, a little before the element comes into view. */
export function nearView(node, f, margin = "300px") {
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); f(); } }, { rootMargin: margin });
  io.observe(node);
}
export function watchView(node, f, threshold = 0) { new IntersectionObserver((es) => f(es[es.length - 1].isIntersecting), { threshold }).observe(node); }

/** Count up to a figure that is already in the page, so the text is right even if nothing runs. */
export function countUp(node) {
  const end = Number(node.dataset.count); if (!motion.on) return;
  const t0 = performance.now(), f = (t) => { const p = Math.min(1, (t - t0) / 1100), v = Math.round(end * (1 - (1 - p) ** 3)); node.textContent = v.toLocaleString("en-IN"); if (p < 1 && motion.on) requestAnimationFrame(f); else node.textContent = end.toLocaleString("en-IN"); };
  requestAnimationFrame(f);
}

const ICON = { play: "M7 5v14l12-7z", pause: "M7 5h4v14H7zM14 5h4v14h-4z", prev: "M7 5h2v14H7zM19 5v14l-9-7z", next: "M15 5h2v14h-2zM5 5v14l9-7z", again: "M12 5a7 7 0 1 1-6.6 4.6l1.9.7A5 5 0 1 0 12 7v3L7.500 6 12 2z", plus: "M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z", minus: "M5 11h14v2H5z", fit: "M4 4h6v2H6v4H4zM14 4h6v6h-2V6h-4zM4 14h2v4h4v2H4zM18 14h2v6h-6v-2h4z" };
export const icon = (k) => el("svg", { viewBox: "0 0 24 24", width: 20, height: 20, "aria-hidden": "true" }, el("path", { d: ICON[k], fill: "currentColor" }));

/** Step player used by the three simulations: play, pause, back, next, restart and speed. */
export class Player {
  constructor(host, { onStep, label }) {
    this.onStep = onStep; this.i = 0; this.n = 1; this.speed = 1; this.playing = false; this.t = null;
    const b = (k, text, f, main) => el("button", { type: "button", class: main ? "btn main" : "btn", onclick: f }, icon(k), el("span", {}, text));
    this.playB = b("play", "Play", () => (this.playing ? this.pause() : this.play()), true);
    this.count = el("span", { class: "count", "aria-live": "off" });
    const sp = el("select", { "aria-label": "Speed", onchange: (e) => { this.speed = Number(e.target.value); if (this.playing) this.tick(); } }, ...[["0.5", "Half speed"], ["1", "Normal speed"], ["2", "Double speed"]].map(([v, t]) => el("option", { value: v, selected: v === "1" }, t)));
    this.backB = b("prev", "Back", () => { this.pause(); this.go(this.i - 1); }); this.nextB = b("next", "Next", () => { this.pause(); this.go(this.i + 1); });
    this.bar = el("div", { class: "player", role: "group", "aria-label": label }, this.playB, this.backB, this.nextB, b("again", "Restart", () => { this.go(0); if (motion.on) this.play(); }), sp, this.count);
    host.append(this.bar);
    this.bar.addEventListener("keydown", (e) => { if (e.target.tagName === "SELECT") return; if (e.key === "ArrowRight") { this.pause(); this.go(this.i + 1); e.preventDefault(); } if (e.key === "ArrowLeft") { this.pause(); this.go(this.i - 1); e.preventDefault(); } });
    onMotion((on) => { if (!on) this.pause(); });
  }
  load(n) { this.pause(); this.n = n; this.go(0); }
  go(i) { this.i = Math.max(0, Math.min(this.n - 1, i)); this.count.textContent = `Step ${this.i + 1} of ${this.n}`; this.backB.disabled = this.i === 0; this.nextB.disabled = this.i === this.n - 1; this.onStep(this.i, this.speed); }
  set(p) { this.playing = p; this.playB.replaceChildren(icon(p ? "pause" : "play"), el("span", {}, p ? "Pause" : "Play")); }
  play() { if (this.i >= this.n - 1) this.go(0); this.set(true); this.tick(); }
  pause() { clearTimeout(this.t); if (this.playing || this.t) this.set(false); this.t = null; }
  tick() { clearTimeout(this.t); this.t = setTimeout(() => { if (this.i >= this.n - 1) return this.pause(); this.go(this.i + 1); if (this.i >= this.n - 1) this.pause(); else this.tick(); }, 2600 / this.speed); }
}
