// The other README scenes: the device line-up, Tara reading a sentence, the test results, the small turning icons and the link buttons.
import { Group } from "three";
import { C, screen, setScreen, slab, std } from "./three-kit.js";
import { barcode, bars, book, box, bubble, clamp, drum, laptop, light, loopScene, mats, parcels, pawn, plate, pulse, ramp, shade, shield, standPhone, yesNo } from "./scene-parts.js";

const T = Math.PI * 2, look = (s, a, e, z, y) => { s.camera.position.set(Math.sin(a) * Math.cos(e) * z, y + Math.sin(e) * z, Math.cos(a) * Math.cos(e) * z); s.camera.lookAt(0, y, 0); };
const fit = (s, fov, w, h) => { const v = Math.tan((fov * Math.PI) / 360); s.resized = () => (s.z = Math.max(w / 2 / (v * s.camera.aspect), h / 2 / v)); };

export function lineupScene(host) {
  let phones;
  return loopScene(host, { label: "Five phones and two computers showing real Tarazu screens.", fov: 20, seconds: 9, still: 0.5,
    build(s) {
      const m = mats(); light(s, { at: [-4, 9, 9], reach: 8, shadow: 0.45 }); fit(s, 20, 10.6, 5.5);
      const metal = std(0xb9c4bf, { metalness: 0.8, roughness: 0.35 });
      for (const [x, shot, h, ry] of [[-2.55, "windows-owner", 2.45, 0.1], [2.55, "mac-counter", 2.72, -0.1]]) { const g = new Group(), w = 4.35, y = 3.0, b = slab(w + 0.16, h + 0.16, 0.14, 0.12, m.ink, 0.02), sc = screen(w, h, 0.05); b.position.y = sc.position.y = y; sc.position.z = 0.0725; g.add(b, sc, box(0.6, 2, 0.1, metal, 0, 1, -0.14), box(1.7, 0.07, 1, metal, 0, 0.035, 0)); g.position.set(x, 0, -2); g.rotation.y = ry; setScreen(sc, `assets/originals/${shot}.webp`, s); s.scene.add(shade(g)); }
      phones = ["stock", "udhaar", "counter", "report", "tara"].map((n, i) => { const p = standPhone(s, n, 1.16), k = i - 2; p.position.set(k * 1.72, 0, 0.9 - Math.abs(k) * 0.35); p.userData.k = k; p.userData.z = p.position.z; s.scene.add(shade(p)); return p; });
    },
    pose(s, u) { phones.forEach((p, i) => { const a = 0.06 + i * 0.17, k = pulse(u, a, a + 0.07, a + 0.13, a + 0.2); p.position.y = k * 0.22; p.position.z = p.userData.z + k * 0.55; p.rotation.y = -p.userData.k * 0.13 * (1 - k); }); look(s, s.steady ? 0 : Math.sin(u * T) * 0.06, 0.1, s.z, 2.12); } });
}

const WORDS = [["Ramesh", "Customer"], ["2 packets", "Quantity"], ["Maggi", "Item"], ["Udhaar", "Payment"]];
export function taraScene(host) {
  let bub, tiles, tags, said, card, btn, done, step;
  return loopScene(host, { label: "Tara reads: Ramesh ko 2 packet Maggi udhaar de do. She finds the customer, quantity, item and payment, shows that the due goes from 1,000 to 1,020 rupees, and saves after a person presses Yes.", fov: 20, seconds: 11, still: 0.72,
    build(s) {
      const m = mats(); light(s, { at: [-4, 9, 8], reach: 8, shadow: 0.42 }); fit(s, 20, 11.4, 5.35);
      bub = bubble(m); bub.scale.setScalar(1.5); bub.position.set(-4.35, 1.55, 0); s.scene.add(bub);
      const tone = [m.mint, m.gold, m.clay, m.green]; tiles = WORDS.map((_, i) => { const g = new Group(), b = slab(1.62, 0.92, 0.34, 0.2, tone[i], 0.05); g.add(b); s.scene.add(shade(g)); return g; }); tags = WORDS.map(([w, c], i) => s.label("w" + i, c + "\n" + w, "tile"));
      btn = yesNo(m); btn.scale.setScalar(1.35); btn.position.set(3.95, 0.1, 0.35); btn.rotation.x = 0.16; const pad = plate(2.7, 1.9, m.ink, 0.2, 0.36); pad.position.set(3.95, 0, 0.35); s.scene.add(btn, shade(pad));
      said = s.label("said", "Ramesh ko 2 packet Maggi udhaar de do", "said"); card = s.label("card", "2 Maggi, ₹20 on udhaar\nDue ₹1,000 → ₹1,020", "tile card"); done = s.label("done", "Saved once", "tile ok"); step = s.label("step", "", "say");
    },
    pose(s, u) {
      const out = ramp(u, 0.95, 1), txt = u < 0.18 ? "A sentence comes in" : u < 0.48 ? "Fixed rules find four facts" : u < 0.7 ? "Tara shows the figures first" : u < 0.95 ? "A person's Yes saves it" : ""; if (step.e.textContent !== txt) step.e.textContent = txt; step.at.set(0, 4.05, 0);
      bub.position.y = 1.55 + Math.sin(u * T * 3) * 0.05; bub.rotation.y = 0.25 + Math.sin(u * T) * 0.12; said.at.set(-1.05, 3.05, 0); said.on = u > 0.02 && u < 0.96;
      tiles.forEach((g, i) => { const a = 0.18 + i * 0.065, f = ramp(u, a, a + 0.09), x = -2.35 + (i % 2) * 1.86, y = i < 2 ? 1.95 : 0.82; g.position.set(-4.35 + (x + 4.35) * f, 2.1 + (y - 2.1) * f + Math.sin(f * Math.PI) * 0.5, 0.35 * f); g.rotation.y = (1 - f) * 2.4; g.scale.setScalar(Math.max(0.001, f * (1 - out))); tags[i].at.set(x, y, 0.62); tags[i].on = f > 0.96 && !out; });
      const p = pulse(u, 0.7, 0.735, 0.76, 0.79); btn.userData.press(p); card.at.set(3.75, 2.35, 0); card.on = u > 0.48 && u < 0.95; done.at.set(3.95, 1.5, 0.4); done.on = u > 0.76 && u < 0.95; look(s, 0, 0.16, s.z, 1.82);
    } });
}

const PROOF = [[1378, "unit and backend tests passed"], [23, "browser and API scripts passed"], [33, "API contract checks passed"], [7, "voice failures, typing still worked"]];
export function proofScene(host) {
  let objs, nums, caps;
  return loopScene(host, { label: "Test results: 1,378 unit and backend tests, 23 browser and API scripts and 33 API contract checks passed. In all 7 voice failures, typing still worked.", fov: 20, seconds: 8, still: 0.6,
    build(s) {
      const m = mats(); light(s, { at: [-4, 9, 8], reach: 8, shadow: 0.4, floor: -0.1 }); fit(s, 20, 11.8, 4.3);
      objs = [shield(m), laptop(m), drum(m), bubble(m)].map((o, i) => { const x = -4.35 + i * 2.9, p = plate(2.3, 1.7, m.ink, 0.2, 0.36), t = plate(2.12, 1.52, m.deep, 0.1, 0.3); p.position.set(x, 0, 0); t.position.set(x, 0.09, 0); o.position.set(x, 0.14, i === 1 ? -0.3 : 0); o.scale.setScalar(i === 1 ? 0.78 : 1.12); s.scene.add(shade(p), shade(t), o); return o; });
      nums = PROOF.map((_, i) => s.label("n" + i, "0", "big")); caps = PROOF.map(([, c], i) => s.label("c" + i, c, "cap"));
    },
    pose(s, u) { PROOF.forEach(([n], i) => { const a = 0.04 + i * 0.05, k = 1 - (1 - clamp((u - a) / 0.2)) ** 3, t = Math.round(n * k).toLocaleString("en-IN"); if (nums[i].e.textContent !== t) nums[i].e.textContent = t; const x = -4.35 + i * 2.9; nums[i].at.set(x, 2.2, 0); caps[i].at.set(x, -0.5, 1); objs[i].rotation.y = Math.sin(u * T + i) * 0.35; objs[i].position.y = 0.14 + Math.abs(Math.sin(clamp((u - a) / 0.24) * Math.PI)) * 0.25; }); look(s, 0, 0.24, s.z, 0.86); } });
}

const ICONS = {
  yes: (m) => [yesNo(m), 0.5, 1.7], stock: (m) => [parcels(m), 0.42, 1.6], people: (m) => { const g = new Group(), a = pawn(m, m.gold), b = pawn(m, m.mint); a.position.x = -0.28; b.position.set(0.3, 0, -0.15); g.add(a, b); return [g, 0.56, 1.62]; }, tara: (m) => [bubble(m), 0.52, 1.5], barcode: (m) => [barcode(m), 0.36, 1.55], reports: (m) => [bars(m), 0.42, 1.5], shield: (m) => [shield(m), 0.52, 1.5],
  phone: (m, s) => [standPhone(s, "counter", 0.6), 0.72, 1.72], book: (m) => [book(m), 0.26, 1.45], computer: (m) => { const g = new Group(), l = laptop(m); l.position.z = -0.35; g.add(l); return [g, 0.55, 2]; },
};
export function iconScene(host, name) {
  let obj, mid;
  return loopScene(host, { label: "", fov: 24, seconds: 4, still: 0.1,
    build(s) { const m = mats(); light(s, { at: [-3, 6, 6], reach: 3, floor: null, power: 2.9 }); const [o, y, size] = ICONS[name](m, s); obj = o; mid = y; const g = new Group(); g.add(o); s.scene.add(shade(g)); obj = g; fit(s, 24, size, size); },
    pose(s, u) { obj.rotation.y = Math.sin(u * T) * 0.6; obj.position.y = Math.sin(u * T * 2) * 0.035; look(s, 0, 0.34, s.z, mid); } });
}

const BUTTONS = { "btn-3d": ["See it in 3D", "phone", 1], "btn-start": ["Get started", "yes"], "btn-map": ["Architecture", "computer"], "btn-demo": ["Demo guide", "book"] };
export function buttonScene(host, name) {
  const [text, icon, main] = BUTTONS[name]; let obj, body, l;
  return loopScene(host, { label: text, fov: 16, seconds: 4, still: 0.1,
    build(s) { const m = mats(); light(s, { at: [-3, 6, 7], reach: 4, floor: null, power: 2.7 }); fit(s, 16, 3.32, 1.12); body = new Group(); const b = slab(3.12, 0.84, 0.34, 0.24, main ? std(0xf4b52e, { roughness: 0.35 }) : std(C.green, { roughness: 0.45 }), 0.05); body.add(b); const [o, y, size] = ICONS[icon](m, s), k = 0.62 / size; obj = new Group(); o.scale.multiplyScalar(k); o.position.y = -y * k; obj.add(o); obj.position.set(-1.08, 0, 0.4); obj.rotation.x = 0.25; body.add(obj); s.scene.add(shade(body)); l = s.label("t", text, main ? "btntext dark" : "btntext"); },
    pose(s, u) { obj.rotation.y = Math.sin(u * T) * 0.6; l.at.set(0.38, 0, 0.2); look(s, 0, 0.2, s.z, 0); } });
}
export const ICON_NAMES = Object.keys(ICONS), BUTTON_NAMES = Object.keys(BUTTONS);
