// Shared Three.js plumbing: one renderer per scene, made when the scene comes near, paused when it leaves, thrown away on teardown.
// Everything is built from primitives in code. The only textures are the app's own screenshots.
import { ACESFilmicToneMapping, BoxGeometry, Color, CylinderGeometry, DoubleSide, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, MeshStandardMaterial, PCFSoftShadowMap, PerspectiveCamera, PMREMGenerator, PlaneGeometry, Scene, Shape, ShapeGeometry, SRGBColorSpace, Texture, WebGLRenderer } from "three";
import { motion, onMotion } from "./motion.js";

export const C = { green: 0x12594a, deep: 0x0a3329, mint: 0xdcebe4, gold: 0xe9b23a, ink: 0x10231c, clay: 0xc4553b, white: 0xf6faf7 };
export const small = () => innerWidth < 760;

export function canUse3D() {
  if ((navigator.deviceMemory && navigator.deviceMemory <= 1) || navigator.connection?.saveData) return false;
  try { const c = document.createElement("canvas"), g = c.getContext("webgl2"); const ok = !!g; g?.getExtension("WEBGL_lose_context")?.loseContext(); return ok; } catch { return false; }
}

/** A small room of glowing panels, made in code, so metal has something to reflect. */
function room(renderer) {
  const s = new Scene(), p = (w, h, x, y, z, i, c = 0xffffff) => { const m = new Mesh(new PlaneGeometry(w, h), new MeshBasicMaterial({ color: new Color(c).multiplyScalar(i), side: DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m); };
  s.background = new Color(0x3a4a35);
  p(8, 5, 0, 9, 2, 7); p(3, 8, -9, 2, 3, 3.5, 0xfff0cf); p(3, 8, 9, 2, 1, 2.6, 0xd6fff0); p(10, 1.2, 0, 1, 10, 2.2); p(9, 9, 0, -7, 3, 1.1, 0xffe3a8); p(9, 5, 0, 3, -9, 1.2, 0xd6fff0);
  const g = new PMREMGenerator(renderer), t = g.fromScene(s, 0.03).texture; g.dispose(); s.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); }); return t;
}

export function makeStage(host, { fov = 30, label, build }) {
  const canvas = document.createElement("canvas"); canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", label); host.append(canvas);
  const renderer = new WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: "low-power" });
  renderer.toneMapping = ACESFilmicToneMapping; renderer.outputColorSpace = SRGBColorSpace; renderer.toneMappingExposure = 1.02;
  renderer.shadowMap.enabled = !small(); renderer.shadowMap.type = PCFSoftShadowMap; renderer.setPixelRatio(Math.min(devicePixelRatio, small() ? 1.5 : 2));
  const scene = new Scene(), camera = new PerspectiveCamera(fov, 1, 0.1, 80); scene.environment = room(renderer);
  let seen = false, raf = 0, last = 0, dead = false, dirty = true, busy = 0;
  const st = { host, canvas, renderer, scene, camera, tick: null, resized: null, get aspect() { return camera.aspect; },
    /** ask for a frame; `ms` keeps drawing for that long (used while something settles even when motion is off) */
    draw(ms = 0) { dirty = true; busy = Math.max(busy, performance.now() + ms); loop(); }, dispose };
  const loop = () => { if (!raf && !dead && seen) raf = requestAnimationFrame(frame); };
  function frame(t) {
    raf = 0; if (dead || !seen || document.hidden) return; const dt = Math.min(0.05, last ? (t - last) / 1000 : 0.016); last = t;
    const more = st.tick?.(dt, t / 1000, motion.on); if (dirty || motion.on || more || t < busy) renderer.render(scene, camera); dirty = false;
    if (motion.on || more || t < busy) loop(); else last = 0;
  }
  const size = () => { const w = host.clientWidth, h = host.clientHeight; if (!w || !h) return; renderer.setSize(w, h, false); camera.aspect = w / h; st.resized?.(w, h); camera.updateProjectionMatrix(); st.draw(); };
  const io = new IntersectionObserver((e) => { seen = e[e.length - 1].isIntersecting; last = 0; if (seen) st.draw(); }, { rootMargin: "80px" }); io.observe(host);
  const ro = new ResizeObserver(size), off = onMotion(() => { last = 0; st.draw(600); }), vis = () => { last = 0; loop(); }; document.addEventListener("visibilitychange", vis);
  canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); host.dispatchEvent(new CustomEvent("lost3d")); dispose(); });
  function dispose() { if (dead) return; dead = true; cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); off(); document.removeEventListener("visibilitychange", vis); scene.traverse((o) => { o.geometry?.dispose(); for (const m of [o.material].flat()) { m?.map?.dispose(); m?.dispose(); } }); scene.environment?.dispose(); renderer.dispose(); canvas.remove(); }
  build(st); size(); ro.observe(host); renderer.domElement.dataset.ready = "1";
  addEventListener("pagehide", (e) => { if (!e.persisted) dispose(); }, { once: true });
  return st;
}

export function roundRect(w, h, r) {
  const s = new Shape(), x = -w / 2, y = -h / 2; s.moveTo(x + r, y); s.lineTo(x + w - r, y); s.absarc(x + w - r, y + r, r, -Math.PI / 2, 0); s.lineTo(x + w, y + h - r); s.absarc(x + w - r, y + h - r, r, 0, Math.PI / 2); s.lineTo(x + r, y + h); s.absarc(x + r, y + h - r, r, Math.PI / 2, Math.PI); s.lineTo(x, y + r); s.absarc(x + r, y + r, r, Math.PI, Math.PI * 1.5); return s;
}
export function slab(w, h, d, r, mat, bevel = 0.02) {
  const g = new ExtrudeGeometry(roundRect(w - bevel * 2, h - bevel * 2, Math.max(0.001, r - bevel)), { depth: d - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4, curveSegments: 14 }); g.translate(0, 0, -(d - bevel * 2) / 2);
  const m = new Mesh(g, mat); m.castShadow = m.receiveShadow = true; return m;
}
export const std = (color, o = {}) => new MeshStandardMaterial({ color, roughness: 0.55, metalness: 0, envMapIntensity: 0.7, ...o });
export const goldMat = () => std(C.gold, { metalness: 0.92, roughness: 0.26, envMapIntensity: 1.35 });

/** A screenshot, unchanged, on a flat rounded surface. Basic material: lights never tint it. */
export function screen(w, h, r) {
  const g = new ShapeGeometry(roundRect(w, h, r), 12), p = g.attributes.position, uv = g.attributes.uv; for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / w + 0.5, p.getY(i) / h + 0.5);
  const m = new Mesh(g, new MeshBasicMaterial({ color: 0x0d2a22, toneMapped: false })); return m;
}
const cache = new Map();
const load = (url) => cache.get(url) ?? cache.set(url, new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; })).get(url);
export async function setScreen(mesh, url, st) {
  mesh.userData.url = url; const img = await load(url).catch(() => null); if (!img || mesh.userData.url !== url) return false;
  const t = new Texture(img); t.colorSpace = SRGBColorSpace; t.anisotropy = Math.min(8, st.renderer.capabilities.getMaxAnisotropy()); t.needsUpdate = true;
  mesh.material.map?.dispose(); mesh.material.map = t; mesh.material.color.set(0xffffff); mesh.material.needsUpdate = true; st.draw(); return true;
}
export function phone(w = 1, h = 2.221) { // the screenshots are 824 x 1830
  const g = new Group(), b = 0.055, body = slab(w + b * 2, h + b * 2, 0.13, 0.17, std(0x16211d, { metalness: 0.65, roughness: 0.32 }), 0.025), s = screen(w, h, 0.115); s.position.z = 0.0665; g.add(body, s);
  const key = new Mesh(new BoxGeometry(0.022, 0.26, 0.045), std(0x24332d, { metalness: 0.7, roughness: 0.35 })); key.position.set(w / 2 + b + 0.004, 0.42, 0); g.add(key); g.userData.screen = s; return g;
}
export const rod = (r, h, mat, seg = 16) => { const m = new Mesh(new CylinderGeometry(r, r, h, seg), mat); m.castShadow = true; return m; };
