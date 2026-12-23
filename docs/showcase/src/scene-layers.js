// The architecture as six floating floors, the same six groups as the map. Entries go down one side when something is saved and come back up as figures.
import { Group, Vector3 } from "three";
import { small, std } from "./three-kit.js";
import { barcode, bars, book, bubble, clamp, drum, glow, laptop, light, loopScene, mats, parcels, pawn, plate, pulse, shade, shield, standPhone, yesNo } from "./scene-parts.js";

export const FLOORS = ["People", "Screens", "Shop rules", "Intelligence", "Storage on the phone", "Sync"];
const GAP = 1.86, Y = (i) => (2.5 - i) * GAP;

export function layersScene(host) {
  let floors, names, down, up, chosen = null, open = 1, turn = 0, spin = 0, drag = null; const lift = FLOORS.map(() => 0);
  const api = loopScene(host, { label: "Six floating floors: people, screens, shop rules, intelligence, storage on the phone, and sync. Dots carry entries down and figures back up.", fov: 24, seconds: 12, still: 0.29,
    build(s) {
      const m = mats(); light(s, { at: [-6, 14, 8], reach: 9, floor: null, power: 2.7 });
      const tone = [0x1f6f5b, 0x23806a, 0x1f6f5b, 0x9a7420, 0x1f6f5b, 0x23806a];
      floors = FLOORS.map((_, i) => { const g = new Group(), top = std(tone[i], { roughness: 0.55, emissive: tone[i], emissiveIntensity: 0 }); g.add(plate(6.4, 2.7, m.ink, 0.2, 0.4)); const t = plate(6.2, 2.5, top, 0.1, 0.34); t.position.y = 0.08; g.add(t); g.userData.top = top; s.scene.add(g); return g; });
      const put = (i, o, x, z = 0.25, k = 0.9, r = 0) => { o.position.set(x, 0.13, z); o.scale.setScalar(k); o.rotation.y += r; floors[i].add(o); return shade(o); };
      put(0, pawn(m, m.gold), -0.9, 0.2, 0.95); put(0, pawn(m, m.mint), 0.9, 0.2, 0.95);
      ["counter", "stock", "udhaar", "report", "tara"].forEach((n, i) => put(1, standPhone(s, n, 0.58), -2.1 + i * 1.05, 0.25, 0.95));
      put(2, shield(m), -1.8, 0.1, 1); put(2, yesNo(m), 0, 0.35, 0.95); put(2, book(m), 1.85, 0.3, 0.85, -0.25);
      put(3, bars(m), -1.9, 0.3, 1.1); put(3, bubble(m), 0, 0.3, 1); put(3, barcode(m), 1.85, 0.35, 0.95);
      put(4, drum(m), -1.9, 0.2, 1.05); put(4, book(m), 0, 0.3, 1, 0.2); put(4, parcels(m), 1.85, 0.25, 1);
      put(5, standPhone(s, "history", 0.44), -2, 0.3, 1); put(5, laptop(m), 0, -0.05, 0.82); put(5, standPhone(s, "review", 0.44), 2, 0.3, 1);
      down = Array.from({ length: 9 }, () => glow(0.075)); up = Array.from({ length: 9 }, () => glow(0.075, 0x8ff0cf)); s.scene.add(...down, ...up); names = FLOORS.map((n, i) => s.label("f" + i, n, "floor"));
      s.resized = () => { const v = Math.tan((24 * Math.PI) / 360); s.z = Math.max(8.8 / 2 / (v * s.camera.aspect), 12.6 / 2 / v); };
    },
    pose(s, u, moving) {
      const T = Math.PI * 2; if (!drag) { spin *= 0.92; turn += spin; turn *= 0.985; }
      floors.forEach((g, i) => { const a = i / 6 + 0.02, auto = pulse(u, a, a + 0.03, a + 0.13, a + 0.16), want = chosen === null ? auto : Number(chosen === i); lift[i] = moving && chosen !== null ? lift[i] + (want - lift[i]) * 0.14 : want; const k = lift[i]; g.position.set(k * 0.5, Y(i) * open + (s.steady ? 0 : Math.sin((u + i * 0.09) * T) * 0.045), k * 0.75); g.userData.top.emissiveIntensity = k * 0.75; names[i].at.set(g.position.x - (small() ? 0 : 2.5), g.position.y - 0.2, g.position.z + 1.42); names[i].e.classList.toggle("lit", k > 0.4); });
      const run = (list, x, way) => list.forEach((d, i) => { const k = (u * 3 + i / list.length) % 1, y = Y(0) + 0.4 - (way > 0 ? k : 1 - k) * (GAP * 5 + 0.4); d.position.set(x, y, 0.95); d.material.opacity = clamp(Math.min(k, 1 - k) * 12); }); run(down, 3.45, 1); run(up, -3.45, -1);
      const a = 0.4 + (s.steady ? 0 : Math.sin(u * T) * 0.1) + turn, e = 0.3; s.camera.position.set(Math.sin(a) * Math.cos(e) * s.z, 0.1 + Math.sin(e) * s.z, Math.cos(a) * Math.cos(e) * s.z); s.camera.lookAt(0, 0.1, 0);
    } });
  host.addEventListener("pointerdown", (e) => { drag = e.clientX; host.setPointerCapture(e.pointerId); });
  host.addEventListener("pointermove", (e) => { if (drag === null) return; spin = (drag - e.clientX) * 0.006; turn += spin; drag = e.clientX; api.stage.draw(200); });
  for (const t of ["pointerup", "pointercancel"]) host.addEventListener(t, () => { drag = null; api.stage.draw(900); });
  return { ...api, choose(i) { chosen = i; api.stage.draw(900); } };
}
