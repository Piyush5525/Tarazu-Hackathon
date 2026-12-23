// Two phones lose the network, both keep selling, then agree. The figures are the recorded "reconnect" replay: 100, sell 10 and 20, both reach 70.
import { CatmullRomCurve3, Mesh, MeshBasicMaterial, TubeGeometry, Vector3 } from "three";
import { std } from "./three-kit.js";
import { box, clamp, ease, glow, laptop, light, loopScene, mats, plate, pulse, ramp, standPhone } from "./scene-parts.js";

export function syncScene(host) {
  let sold, arcs, tubes, dots, lap, L, m;
  return loopScene(host, { label: "Two phones start with 100 packets. Offline, one sells 10 and the other sells 20. When the shop computer is reachable again, both show 70.", fov: 22, seconds: 11, still: 0.9,
    build(s) {
      m = mats(); light(s, { at: [-4, 9, 8], reach: 8, floor: -0.12, shadow: 0.4 });
      for (const x of [-3.7, 3.7]) { const p = plate(3.3, 2.5, m.ink, 0.22, 0.4), t = plate(3.1, 2.3, m.deep, 0.1, 0.34); p.position.x = t.position.x = x; t.position.y = 0.09; s.scene.add(p, t); const ph = standPhone(s, "counter", 1.05); ph.position.set(x - Math.sign(x) * -0.55, 0.13, -0.1); ph.rotation.y = -Math.sign(x) * 0.22; s.scene.add(ph); }
      lap = laptop(m); lap.scale.setScalar(1.15); lap.position.set(0, 0, -0.7); s.scene.add(lap);
      sold = [-1, 1].flatMap((k) => Array.from({ length: k < 0 ? 1 : 2 }, (_, i) => { const b = box(0.42, 0.42, 0.42, i ? m.clay : m.gold); b.castShadow = true; b.userData = { k, i }; s.scene.add(b); return b; }));
      arcs = [-1, 1].map((k) => new CatmullRomCurve3([new Vector3(k * 3.15, 2.05, -0.1), new Vector3(k * 1.7, 2.65, -0.4), new Vector3(k * 0.35, 1.35, -0.7)])); tubes = arcs.map((c) => { const t = new Mesh(new TubeGeometry(c, 50, 0.026, 8), new MeshBasicMaterial({ color: 0x7fd0b4, transparent: true })); s.scene.add(t); return t; }); dots = Array.from({ length: 12 }, () => { const d = glow(0.075); s.scene.add(d); return d; });
      L = { a: s.label("a", "100", "num"), b: s.label("b", "100", "num"), an: s.label("an", "Owner's phone", "floor"), bn: s.label("bn", "Helper's phone", "floor"), c: s.label("c", "Shop computer", "floor"), say: s.label("say", "", "say") }; void std;
      s.resized = () => { const v = Math.tan((22 * Math.PI) / 360); s.z = Math.max(12.9 / 2 / (v * s.camera.aspect), 5 / 2 / v); };
    },
    pose(s, u) {
      const cut = pulse(u, 0.12, 0.17, 0.56, 0.61), sync = u > 0.62 && u < 0.8, back = u >= 0.79 && u < 0.985, A = back ? 70 : u >= 0.28 && u < 0.985 ? 90 : 100, B = back ? 70 : u >= 0.42 && u < 0.985 ? 80 : 100;
      const say = u < 0.13 || u >= 0.985 ? "Both phones show 100 packets" : u < 0.26 ? "The network is gone" : u < 0.41 ? "Offline, the owner sells 10" : u < 0.57 ? "Offline, the helper sells 20" : u < 0.79 ? "Connected again: entries are exchanged" : "Both show 70. Nothing is counted twice";
      const set = (l, t) => { if (l.e.textContent !== String(t)) l.e.textContent = t; }; set(L.a, A); set(L.b, B); set(L.say, say); for (const [l, n] of [[L.a, A], [L.b, B]]) { l.e.classList.toggle("lit", n === 70); l.e.classList.toggle("warn", n === 90 || n === 80); }
      sold.forEach((b) => { const { k, i } = b.userData, t0 = k < 0 ? 0.24 : 0.37 + i * 0.04, f = ramp(u, t0, t0 + 0.09), here = pulse(u, 0.0, 0.03, t0 + 0.07, t0 + 0.1) + ramp(u, 0.985, 1) * 0; b.position.set(k * (3.55 + i * 0.48 + f * 1.7), 0.35 + Math.sin(f * Math.PI) * 0.9, 0.75 + f * 0.5); b.rotation.y = 0.3 + f * 2.5; b.scale.setScalar(Math.max(0.001, here)); });
      tubes.forEach((t) => { t.material.color.set(cut > 0.5 ? 0xe0705a : 0x7fd0b4); t.material.opacity = cut > 0.5 ? 0.35 : 0.9; }); lap.userData.lid.emissive.set(0x2fbf94); lap.userData.lid.emissiveIntensity = sync ? 0.5 : 0.12;
      dots.forEach((d, i) => { const w = i % 2, first = i < 6, st = (first ? 0.62 : 0.7) + Math.floor((i % 6) / 2) * 0.016, k = clamp((u - st) / 0.08); d.visible = k > 0 && k < 1; arcs[w].getPoint(first ? ease(k) : 1 - ease(k), d.position); });
      L.a.at.set(-4.55, 1.3, 0.4); L.b.at.set(4.55, 1.3, 0.4); L.an.at.set(-3.7, -0.12, 1.5); L.bn.at.set(3.7, -0.12, 1.5); L.c.at.set(0, -0.1, 0.55); L.say.at.set(0, 3.15, 0);
      const a = s.steady ? 0 : Math.sin(u * Math.PI * 2) * 0.09; s.camera.position.set(Math.sin(a) * s.z * 0.95, 1.2 + s.z * 0.26, Math.cos(a) * s.z * 0.95); s.camera.lookAt(0, 1.15, 0);
    } });
}
