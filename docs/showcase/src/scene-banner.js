// The README banner: the word TARAZU ("weighing balance") in solid letters. The T is a working balance with one phone in each pan.
import { CylinderGeometry, Group, LatheGeometry, Mesh, Path, Shape, SphereGeometry, Vector2 } from "three";
import { goldMat, rod, setScreen, phone, std } from "./three-kit.js";
import { barcode, bars, book, clamp, glow, light, loopScene, mats, parcel, parcels, pulse, ramp, shade, solid } from "./scene-parts.js";

const poly = (S, pts) => { const s = new S(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath(); return s; };
const LETTER = {
  A() { const s = poly(Shape, [[0, 0], [0.42, 0], [0.55, 0.4], [1.11, 0.4], [1.24, 0], [1.66, 0], [1.07, 1.6], [0.59, 1.6]]); s.holes.push(poly(Path, [[0.66, 0.72], [0.83, 1.22], [1, 0.72]])); return [s, 1.66]; },
  R() { const s = new Shape(); s.moveTo(0, 0); s.lineTo(0.4, 0); s.lineTo(0.4, 0.52); s.lineTo(0.62, 0.52); s.lineTo(0.94, 0); s.lineTo(1.4, 0); s.lineTo(1.02, 0.6); s.bezierCurveTo(1.24, 0.7, 1.35, 0.86, 1.35, 1.07); s.bezierCurveTo(1.35, 1.42, 1.1, 1.6, 0.74, 1.6); s.lineTo(0, 1.6); s.closePath(); const h = new Path(); h.moveTo(0.4, 0.84); h.lineTo(0.4, 1.28); h.lineTo(0.72, 1.28); h.bezierCurveTo(1.02, 1.28, 1.02, 0.84, 0.72, 0.84); h.closePath(); s.holes.push(h); return [s, 1.4]; },
  Z() { return [poly(Shape, [[0, 0], [1.36, 0], [1.36, 0.34], [0.56, 0.34], [1.36, 1.28], [1.36, 1.6], [0.04, 1.6], [0.04, 1.26], [0.8, 1.26], [0, 0.32]]), 1.36]; },
  U() { const s = new Shape(); s.moveTo(0, 1.6); s.lineTo(0, 0.68); s.absarc(0.68, 0.68, 0.68, Math.PI, Math.PI * 2, false); s.lineTo(1.36, 1.6); s.lineTo(0.96, 1.6); s.lineTo(0.96, 0.68); s.absarc(0.68, 0.68, 0.28, Math.PI * 2, Math.PI, true); s.lineTo(0.4, 1.6); s.closePath(); return [s, 1.36]; },
};
const TX = -4.35, TOP = 2.62, ARM = 1.2, DROP = 1.86;

export function bannerScene(host) {
  let beam, pans, letters = [], left, right, dots;
  return loopScene(host, { label: "The word Tarazu in solid letters. The T is a golden balance with a phone in each pan. It tips as each phone records a sale, then levels when they exchange entries.", fov: 20, seconds: 8, still: 0,
    build(s) {
      const m = mats(), gold = goldMat(), cream = std(0xfff9ea, { roughness: 0.3, metalness: 0.05, emissive: 0xfff3d6, emissiveIntensity: 0.4 }), side = std(0xe3a32a, { roughness: 0.32, metalness: 0.55 }); light(s, { at: [-4, 8, 9], reach: 8, power: 2.5, shadow: 0.42 });
      const lathe = (pts) => new Mesh(new LatheGeometry(pts.map((p) => new Vector2(...p)), 56), gold), t = new Group(); t.position.x = TX;
      t.add(lathe([[0, 0], [0.62, 0], [0.64, 0.05], [0.6, 0.12], [0.34, 0.18], [0.2, 0.3], [0.17, 0.5], [0.21, 0.58], [0.21, 0.66], [0.16, 0.74], [0.14, 2.2], [0.2, 2.3], [0.2, 2.42], [0, 2.44]]));
      beam = new Group(); beam.position.y = TOP; const b = new Shape(), w = ARM + 0.2; b.moveTo(-w, -0.1); b.quadraticCurveTo(-w * 0.5, -0.12, -0.22, -0.2); b.lineTo(0.22, -0.2); b.quadraticCurveTo(w * 0.5, -0.12, w, -0.1); b.absarc(w, 0.02, 0.12, -Math.PI / 2, Math.PI / 2); b.quadraticCurveTo(w * 0.5, 0.16, 0.2, 0.26); b.lineTo(-0.2, 0.26); b.quadraticCurveTo(-w * 0.5, 0.16, -w, 0.14); b.absarc(-w, 0.02, 0.12, Math.PI / 2, Math.PI * 1.5);
      const knob = new Mesh(new SphereGeometry(0.13, 28, 20), gold); knob.position.y = 0.38; const hub = new Mesh(new CylinderGeometry(0.13, 0.13, 0.4, 36), cream); hub.rotation.x = Math.PI / 2; beam.add(solid(b, 0.2, gold, 0.03), knob, hub); t.add(beam); s.scene.add(shade(t));
      pans = [-1, 1].map((k, i) => { const g = new Group(), rim = 0.62; for (let n = 0; n < 3; n++) { const a = (n / 3) * Math.PI * 2 + Math.PI / 2 + Math.PI / 3, x = Math.cos(a) * rim, z = Math.sin(a) * rim, c = rod(0.01, Math.hypot(rim, DROP), gold, 8); c.position.set(x / 2, -DROP / 2, z / 2); c.lookAt(x, -DROP, z); c.rotateX(Math.PI / 2); g.add(c); }
        const pan = lathe([[0, -0.13], [0.3, -0.11], [0.54, -0.05], [0.66, 0.03], [0.64, 0.045], [0.52, -0.02], [0.28, -0.07], [0, -0.08]]); pan.position.y = -DROP; g.add(pan); const p = phone(0.66, 0.66 * 2.221); p.position.set(0, -DROP + 0.74, 0.02); p.rotation.x = -0.08; g.add(p); setScreen(p.userData.screen, `assets/originals/phone-${i ? "report" : "counter"}.webp`, s); g.userData.k = k; s.scene.add(shade(g)); return g; });
      let x = TX + 2.02; for (const ch of "ARAZU") { const [sh, wd] = LETTER[ch](), l = solid(sh, 0.5, [cream, side], 0.035), g = new Group(); l.position.x = -wd / 2; g.add(l); g.position.set(x + wd / 2, 0.036, 0); g.userData.x = g.position.x; x += wd + 0.17; letters.push(g); s.scene.add(shade(g)); }
      const prop = (g, px, pz, k, ry) => { g.scale.setScalar(k); g.position.set(px, 0, pz); g.rotation.y = ry; s.scene.add(g); return g; };
      prop(parcels(m), -1.62, 1, 0.56, 0.35); prop(barcode(m), 0.12, 1.05, 0.5, -0.2); prop(book(m), 1.85, 1.02, 0.58, 0.45); prop(bars(m), 3.5, 1, 0.58, -0.3);
      left = parcel(0.17); right = parcel(0.17); s.scene.add(left, right); dots = Array.from({ length: 10 }, () => { const d = glow(0.034); s.scene.add(d); return d; });
      s.resized = () => { const v = Math.tan((20 * Math.PI) / 360); s.z = Math.max(13.1 / 2 / (v * s.camera.aspect), 4.5 / 2 / v); };
    },
    pose(s, u) {
      const T = Math.PI * 2, tip = pulse(u, 0.08, 0.2, 0.3, 0.42) * 0.12 + Math.sin(clamp((u - 0.42) / 0.16) * T) * 0.018 * (1 - ramp(u, 0.42, 0.58)); beam.rotation.z = tip;
      for (const p of pans) { const x = p.userData.k * ARM; p.position.set(TX + Math.cos(tip) * x, TOP + Math.sin(tip) * x, 0); p.rotation.z = Math.sin(u * T * 3) * 0.012 * pulse(u, 0.08, 0.2, 0.5, 0.7); }
      // a sale lands on the left phone, then one on the right; then the two are exchanged and both phones hold both
      const lay = (o, p, z, a) => { const f = ramp(u, a, a + 0.09); o.position.set(p.position.x + p.userData.k * 0.44, p.position.y - DROP + 0.09 + (1 - f) * 2.1, 0.3 + z); o.rotation.y = 0.3; o.scale.setScalar(Math.max(0.001, pulse(u, a, a + 0.03, 0.5, 0.55))); }; lay(left, pans[0], 0, 0.03); lay(right, pans[1], 0, 0.25);
      dots.forEach((d, i) => { const way = i % 2 ? 1 : -1, k = clamp((u - 0.52 - Math.floor(i / 2) * 0.022) / 0.2), e = k * k * (3 - 2 * k), a = way * (1 - 2 * e); d.visible = k > 0 && k < 1; d.position.set(TX + a * ARM, 0.86 + Math.sin(e * Math.PI) * (way > 0 ? 0.5 : 0.24), 0.62); });
      const sweep = -4 + ramp(u, 0.68, 0.98) * 12; letters.forEach((g) => { const d = g.userData.x - sweep, h = Math.exp(-d * d * 0.9); g.position.y = 0.036 + h * 0.2; g.rotation.x = -h * 0.12; });
      const a = s.steady ? -0.05 : Math.sin(u * T) * 0.1; s.camera.position.set(Math.sin(a) * s.z, 2.2 + (s.steady ? 0 : Math.cos(u * T) * 0.12), Math.cos(a) * s.z); s.camera.lookAt(0.02, 1.22, 0);
    } });
}
