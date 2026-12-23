// One entry, from a tap to both phones. Six stations on a path; the packet is the entry and each station does its real job as it arrives.
import { CatmullRomCurve3, Group, Mesh, MeshBasicMaterial, TubeGeometry, Vector3 } from "three";
import { std } from "./three-kit.js";
import { bars, book, box, clamp, ease, glow, laptop, light, loopScene, mats, parcel, parcels, plate, pulse, ramp, shield, standPhone, yesNo } from "./scene-parts.js";

export const STATIONS = ["1  Tap, type or scan", "2  Shop rules check it", "3  A person says Yes", "4  One entry is saved", "5  Stock and dues update", "6  Phones sync later"];
const X = (i) => -6.5 + i * 2.6, Z = (i) => (i % 2 ? -0.75 : 0.75), AT = (i) => 0.06 + i * 0.145, OUT = 0.05;

export function workflowScene(host) {
  let pads, pack, act = {}, trail, lines, names, dots;
  return loopScene(host, { label: "Six stations on a path. An entry starts on a phone, passes the shop rules, a person presses Yes, it is saved in the ledger, stock and dues update, and it syncs to the other phone.", fov: 22, seconds: 12, still: 0.52,
    build(s) {
      const m = mats(); light(s, { at: [-5, 10, 7], reach: 10, shadow: 0.38, floor: -0.12 });
      pads = STATIONS.map((_, i) => { const g = new Group(), top = std(0x17604e, { roughness: 0.6, emissive: 0x2fbf94, emissiveIntensity: 0 }); g.add(plate(2.06, 1.9, m.ink, 0.22, 0.36)); const t = plate(1.88, 1.72, top, 0.1, 0.3); t.position.y = 0.09; g.add(t); g.position.set(X(i), 0, Z(i)); g.userData.top = top; s.scene.add(g); return g; });
      const put = (i, o, x = 0, z = -0.1, k = 1) => { o.position.set(x, 0.14, z); o.scale.setScalar(k); pads[i].add(o); return o; };
      act.phone = put(0, standPhone(s, "counter", 0.78)); act.shield = put(1, shield(m), 0, -0.1, 1.25); act.yes = put(2, yesNo(m), -0.05, 0.05, 1.12); act.book = put(3, book(m), 0, 0, 1.2);
      act.page = box(0.86, 0.035, 0.6, m.cream); act.page.castShadow = true; pads[3].add(act.page); act.par = put(4, parcels(m), -0.42, 0.05, 0.84); act.bars = put(4, bars(m), 0.45, 0.1, 0.78); act.lap = put(5, laptop(m), -0.3, -0.4, 0.68); act.p2 = put(5, standPhone(s, "stock", 0.42), 0.55, 0.3);
      const pts = STATIONS.map((_, i) => new Vector3(X(i), 0.02, Z(i))); trail = new CatmullRomCurve3(pts, false, "catmullrom", 0.35); s.scene.add(new Mesh(new TubeGeometry(trail, 200, 0.05, 8), std(0xe3a32a, { roughness: 0.4, metalness: 0.4 })));
      lines = [new CatmullRomCurve3([new Vector3(-0.3, 0.75, -0.4), new Vector3(0.2, 1.5, 0), new Vector3(0.55, 0.95, 0.3)])]; const wire = new Mesh(new TubeGeometry(lines[0], 30, 0.012, 6), new MeshBasicMaterial({ color: 0xffd98a })); pads[5].add(wire); dots = [0, 1, 2].map(() => { const d = glow(0.05); pads[5].add(d); return d; });
      pack = parcel(0.3); s.scene.add(pack); names = STATIONS.map((n, i) => s.label("s" + i, n, "step"));
      s.resized = () => { const v = Math.tan((22 * Math.PI) / 360), a = s.camera.aspect; s.wide = a > 1.5; s.z = s.wide ? Math.max(16.9 / 2 / (v * a), 5.2 / 2 / v) : Math.max(3.9 / 2 / (v * a), 5 / 2 / v); };
    },
    pose(s, u, moving) {
      let where = 0; for (let i = 1; i < 6; i++) where += ramp(u, AT(i) - OUT, AT(i)); const seg = where % 1, hop = Math.sin(seg * Math.PI), p = trail.getPoint(clamp(where / 5)), gone = pulse(u, 0.0, 0.03, AT(5) + 0.03, AT(5) + 0.06);
      const on = pads.map((g, i) => { const k = pulse(u, AT(i) - 0.02, AT(i) + 0.02, AT(i) + 0.11, AT(i) + 0.16); g.position.y = k * 0.16; g.userData.top.emissiveIntensity = k * 0.5; names[i].at.set(X(i), i % 2 ? 1.95 : -0.12, i % 2 ? Z(i) - 0.5 : Z(i) + 1.32); names[i].e.classList.toggle("lit", k > 0.4); return k; });
      pack.position.set(p.x, 0.36 + hop * 1.15 + on[Math.round(where)] * 0.16, p.z + 0.72 * (1 - hop)); pack.rotation.set(seg * Math.PI, 0.5 + seg * Math.PI, 0); pack.scale.setScalar(Math.max(0.001, gone * (1 + 0.12 * Math.sin(u * 40) * (moving ? 1 : 0))));
      act.phone.userData.phone.rotation.y = Math.sin(u * Math.PI * 2) * 0.22; act.shield.rotation.y = ease(on[1]) * Math.PI * 2 * (u < AT(1) + 0.08 ? 1 : 0); act.yes.userData.press(pulse(u, AT(2) + 0.03, AT(2) + 0.05, AT(2) + 0.08, AT(2) + 0.1));
      const f = ramp(u, AT(3) + 0.01, AT(3) + 0.07); act.page.position.set(0, 0.66 + (1 - f) * 0.9, 0); act.page.rotation.y = (1 - f) * 1.2; act.page.scale.setScalar(Math.max(0.001, pulse(u, AT(3), AT(3) + 0.02, 0.95, 0.99)));
      act.bars.userData.grow(0.35 + 0.65 * pulse(u, AT(4), AT(4) + 0.07, 0.95, 0.995)); act.par.position.y = 0.14 + Math.sin(clamp((u - AT(4)) / 0.07) * Math.PI) * 0.16;
      dots.forEach((d, i) => { const k = (u * 12 + i / 3) % 1; lines[0].getPoint(k, d.position); d.visible = on[5] > 0.3; });
      // wide: the whole path. Narrow: the camera walks along with the entry.
      const sway = s.steady ? 0.02 : Math.sin(u * Math.PI * 2) * 0.05, cx = s.wide ? 0 : p.x * gone + X(0) * (1 - gone), cz = s.wide ? 0 : p.z * 0.5, dir = new Vector3(Math.sin(sway - 0.06), 0.62, Math.cos(sway - 0.06)).normalize(); s.camera.position.set(cx + dir.x * s.z, 0.55 + dir.y * s.z, cz + dir.z * s.z); s.camera.lookAt(cx, 0.55, cz);
      if (!s.wide) names.forEach((n, i) => (n.on = Math.abs(where - i) < 0.5));
    } });
}
