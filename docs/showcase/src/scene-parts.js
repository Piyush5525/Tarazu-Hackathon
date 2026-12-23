// Small models shared by the banner, workflow, layers and sync scenes, and the seamless loop they all run on. Everything is geometry made here.
import { BoxGeometry, CapsuleGeometry, CylinderGeometry, DirectionalLight, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry, ShadowMaterial, Shape, SphereGeometry, Vector3 } from "three";
import { C, makeStage, phone, setScreen, slab, small, std } from "./three-kit.js";

export const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
export const ease = (x) => { const k = clamp(x); return k * k * (3 - 2 * k); };
/** 0 before a, rises to 1 at b */
export const ramp = (u, a, b) => ease((u - a) / (b - a));
/** up between a and b, down again between c and d */
export const pulse = (u, a, b, c, d) => ramp(u, a, b) - ramp(u, c, d);

export const mats = () => ({
  gold: std(0xf0ae22, { roughness: 0.34, metalness: 0.2 }), green: std(0x2a8a6f, { roughness: 0.45 }), mint: std(0x7fd0b4, { roughness: 0.4 }), pale: std(0xe6f1eb), cream: std(0xfbf6e8, { roughness: 0.42 }),
  clay: std(C.clay), ink: std(0x14231d, { metalness: 0.4, roughness: 0.4 }), deep: std(0x0f4a3b, { roughness: 0.6 }),
});
export const shade = (g) => { g.traverse((o) => { if (o.isMesh && !o.material.isMeshBasicMaterial) o.castShadow = o.receiveShadow = true; }); return g; };
export const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const b = new Mesh(new BoxGeometry(w, h, d), m); b.position.set(x, y, z); return b; };
const group = (...k) => { const g = new Group(); g.add(...k); return shade(g); };
const solid = (shape, depth, m, bevel = 0.025) => { const g = new ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 18 }); g.translate(0, 0, -depth / 2); return new Mesh(g, m); };
export { solid };

export const drum = (m) => group(...[0, 1, 2].map((i) => { const c = new Mesh(new CylinderGeometry(0.36, 0.36, 0.17, 40), i === 1 ? m.gold : m.pale); c.position.y = 0.1 + i * 0.21; return c; }));
export const book = (m) => { const p = []; for (let i = 0; i < 5; i++) { const b = box(0.92 - i * 0.012, 0.05, 0.68, i % 2 ? m.pale : m.cream, 0, 0.12 + i * 0.055, 0); b.rotation.y = (i - 2) * 0.012; p.push(b); } return group(...p, box(0.98, 0.06, 0.74, m.green, 0, 0.06, 0), box(0.98, 0.06, 0.74, m.green, 0, 0.42, 0), box(0.1, 0.075, 0.76, m.gold, -0.33, 0.421, 0)); };
export const parcels = (m) => group(box(0.46, 0.4, 0.46, m.gold, -0.24, 0.2, 0.05), box(0.4, 0.34, 0.4, m.clay, 0.25, 0.17, 0.12), box(0.36, 0.3, 0.36, m.mint, -0.12, 0.55, 0.02), box(0.47, 0.41, 0.08, m.pale, -0.24, 0.2, 0.05), box(0.41, 0.35, 0.08, m.pale, 0.25, 0.17, 0.12));
/** four bars; grow(k) stretches them from the ground */
export const bars = (m) => { const list = [0.3, 0.46, 0.38, 0.72].map((h, i) => { const b = box(0.17, h, 0.2, i === 3 ? m.mint : m.gold, -0.36 + i * 0.24, 0, 0); b.userData.h = h; return b; }), g = group(box(1.02, 0.06, 0.4, m.pale, 0, 0.03, 0), ...list); g.userData.grow = (k) => list.forEach((b) => { const s = Math.max(0.04, k); b.scale.y = s; b.position.y = 0.06 + (b.userData.h * s) / 2; }); g.userData.grow(1); return g; };
export const bubble = (m) => { const sh = new Shape(), r = 0.14, w = 0.92, h = 0.6; sh.moveTo(-w / 2 + r, 0); sh.lineTo(-0.2, 0); sh.lineTo(-0.28, -0.2); sh.lineTo(-0.02, 0); sh.lineTo(w / 2 - r, 0); sh.absarc(w / 2 - r, r, r, -Math.PI / 2, 0); sh.absarc(w / 2 - r, h - r, r, 0, Math.PI / 2); sh.absarc(-w / 2 + r, h - r, r, Math.PI / 2, Math.PI); sh.absarc(-w / 2 + r, r, r, Math.PI, Math.PI * 1.5); const b = solid(sh, 0.12, m.gold, 0.03); b.position.y = 0.26; return group(b, ...[-0.22, 0, 0.22].map((x) => { const d = new Mesh(new SphereGeometry(0.055, 16, 12), m.ink); d.position.set(x, 0.56, 0.1); return d; })); };
export const barcode = (m) => { const g = group(box(1.1, 0.62, 0.07, m.cream, 0, 0.34, 0), ...[3, 1, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1].map((b, i) => box(b * 0.018, 0.42, 0.02, m.ink, -0.44 + i * 0.08, 0.36, 0.045)), box(1.16, 0.025, 0.05, m.clay, 0, 0.36, 0.07)); g.rotation.x = -0.16; return g; };
export const laptop = (m) => { const lid = std(0x1f7a64, { roughness: 0.4 }), g = group(box(1.5, 0.09, 1.05, m.ink, 0, 0.05, 0.42), box(1.5, 1, 0.08, m.ink, 0, 0.62, -0.12), box(1.38, 0.88, 0.02, lid, 0, 0.62, -0.07), ...[0, 1, 2].map((i) => box(1.1 - i * 0.22, 0.07, 0.02, i ? m.pale : m.gold, -0.02 - i * 0.11, 0.84 - i * 0.2, -0.05)), ...[0, 1, 2].map((i) => box(1.2, 0.02, 0.1, m.deep, 0, 0.105, 0.3 + i * 0.17))); g.userData.lid = lid; return g; };
export const pawn = (m, c) => { const b = new Mesh(new CapsuleGeometry(0.2, 0.3, 8, 24), c), h = new Mesh(new SphereGeometry(0.17, 28, 20), m.cream); b.position.y = 0.36; h.position.y = 0.92; return group(b, h); };
const tickShape = () => { const s = new Shape(); s.moveTo(-0.3, 0.02); s.lineTo(-0.2, 0.12); s.lineTo(-0.08, 0); s.lineTo(0.2, 0.28); s.lineTo(0.3, 0.18); s.lineTo(-0.08, -0.2); s.closePath(); return s; };
export const tick = (m, c = m.cream) => solid(tickShape(), 0.07, c, 0.015);
export const shield = (m) => { const s = new Shape(); s.moveTo(0, 1.02); s.bezierCurveTo(0.16, 0.92, 0.32, 0.87, 0.46, 0.86); s.bezierCurveTo(0.48, 0.42, 0.3, 0.14, 0, 0); s.bezierCurveTo(-0.3, 0.14, -0.48, 0.42, -0.46, 0.86); s.bezierCurveTo(-0.32, 0.87, -0.16, 0.92, 0, 1.02); const t = tick(m); t.position.set(0, 0.52, 0.1); return group(solid(s, 0.14, m.green, 0.03), t); };
/** the big Yes button with a small No beside it; press(k) pushes Yes down */
export const yesNo = (m) => { const yes = new Group(), cap = new Mesh(new CylinderGeometry(0.42, 0.46, 0.2, 48), m.mint), t = tick(m, m.ink); t.rotation.x = -Math.PI / 2; t.scale.setScalar(0.95); t.position.set(0, 0.13, 0); yes.add(cap, t); yes.position.set(-0.16, 0.28, 0); const base = new Mesh(new CylinderGeometry(0.53, 0.56, 0.14, 48), m.ink); base.position.set(-0.16, 0.07, 0); const no = new Mesh(new CylinderGeometry(0.19, 0.21, 0.16, 36), m.clay), nb = new Mesh(new CylinderGeometry(0.25, 0.27, 0.1, 36), m.ink); no.position.set(0.58, 0.16, 0.2); nb.position.set(0.58, 0.05, 0.2); const x = [0.78, -0.78].map((r) => { const b = box(0.2, 0.03, 0.045, m.cream, 0.58, 0.25, 0.2); b.rotation.y = r; return b; }), g = group(base, yes, no, nb, ...x); g.userData.press = (k) => (yes.position.y = 0.28 - k * 0.12); return g; };
export const standPhone = (s, shot, w = 0.62) => { const g = new Group(), p = phone(w, w * 2.221); p.position.y = (w * 2.221) / 2 + 0.05; p.rotation.x = -0.12; g.add(p); setScreen(p.userData.screen, `assets/originals/phone-${shot}.webp`, s); g.userData.phone = p; return g; };
export const parcel = (size = 0.2) => { const g = new Group(), a = new Mesh(new BoxGeometry(size, size, size), std(0xffc83d, { roughness: 0.3, emissive: 0xffa800, emissiveIntensity: 0.55 })); a.castShadow = true; g.add(a); return g; };
export const glow = (r = 0.06, c = 0xffc83d) => new Mesh(new SphereGeometry(r, 14, 10), new MeshBasicMaterial({ color: c, transparent: true }));
export const plate = (w, d, m, h = 0.2, r = 0.3) => { const p = slab(w, d, h, r, m, 0.04); p.rotation.x = -Math.PI / 2; return p; };

export function light(s, { at = [-5, 9, 6], reach = 8, power = 2.6, floor = 0, shadow = 0.32 } = {}) {
  const sun = new DirectionalLight(0xfff4dc, power); sun.position.set(...at); sun.castShadow = true; sun.shadow.mapSize.set(...(small() ? [1024, 1024] : [4096, 4096])); Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, far: 40 }); sun.shadow.radius = 4; sun.shadow.bias = -0.0005; s.scene.add(sun);
  if (floor === null) return; const f = new Mesh(new PlaneGeometry(60, 60), new ShadowMaterial({ opacity: shadow })); f.rotation.x = -Math.PI / 2; f.position.y = floor; f.receiveShadow = true; s.scene.add(f);
}

/** A scene that is a pure function of u (0 to 1), so its last frame meets its first. `still` is the moment shown when motion is off. */
export function loopScene(host, { label, fov, seconds, still, build, pose }) {
  const layer = document.createElement("div"); layer.className = "labels"; layer.setAttribute("aria-hidden", "true"); host.append(layer);
  let u = 0, held = null; const labels = new Map(), v = new Vector3();
  const st = makeStage(host, { fov, label, build(s) { s.label = (id, text, cls = "") => { const e = document.createElement("span"); e.className = cls; e.textContent = text; layer.append(e); const l = { e, at: new Vector3(), on: true }; labels.set(id, l); return l; }; build(s); } });
  const place = () => { st.camera.updateMatrixWorld(); const W = host.clientWidth, H = host.clientHeight; for (const l of labels.values()) { l.e.classList.toggle("on", l.on); v.copy(l.at).project(st.camera); const hw = l.e.offsetWidth / 2 + 6; l.e.style.transform = `translate(${clamp((v.x * 0.5 + 0.5) * W, hw, W - hw).toFixed(1)}px, ${((0.5 - v.y * 0.5) * H).toFixed(1)}px) translate(-50%, -50%)`; } };
  const at = (k, moving) => { pose(st, k, moving); place(); };
  st.tick = (dt, t, moving) => { if (moving && held === null) u = (u + dt / seconds) % 1; at(held ?? (moving ? u : still), moving); return false; };
  return { stage: st, seconds, hold(k) { held = k; st.draw(300); }, frame(k) { at(k, true); st.renderer.render(st.scene, st.camera); }, dispose() { st.dispose(); layer.remove(); } };
}
