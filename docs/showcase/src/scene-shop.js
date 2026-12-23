// The shop, built from primitives: the parts that run on a phone stand on that phone. Dots travel along connections that exist in the code.
import { BoxGeometry, CatmullRomCurve3, CylinderGeometry, DirectionalLight, ExtrudeGeometry, Group, Mesh, MeshBasicMaterial, PlaneGeometry, ShadowMaterial, Shape, SphereGeometry, TubeGeometry, Vector3 } from "three";
import { C, makeStage, screen, slab, small, std } from "./three-kit.js";

const P = { storage: [-3.15, -1.15], ledger: [-2.15, 0.15], inventory: [-3.15, 1.25], insight: [-1.1, 1.25], tara: [-1.1, -1.15], barcode: [-2.15, 2.35], server: [1.05, -2.7], hstorage: [2.75, -0.15], hledger: [3.75, 0.95] };
const LINKS = [["tara", "ledger"], ["barcode", "ledger"], ["ledger", "storage"], ["storage", "inventory"], ["storage", "insight"], ["insight", "tara"], ["storage", "server"], ["server", "hstorage"], ["hstorage", "hledger"], ["hstorage", "server"], ["server", "storage"]];
const NAMES = { owner: "Owner's phone", helper: "Helper's phone", server: "Shop computer", storage: "Local storage", ledger: "Ledger", inventory: "Inventory engine", insight: "Business intelligence", tara: "Tara assistant", barcode: "Barcode engine", hstorage: "Local storage", hledger: "Ledger" };
// camera target, direction, distance; which labels and which connections are shown at each stop
export const STOPS = [
  { at: [0.3, 0, 0.15], dir: [0.06, 0.74, 0.9], d: 12.4, show: ["owner", "helper", "server"], run: [6, 7, 9, 10] },
  { at: [-2.4, 0.3, 0.2], dir: [-0.35, 0.62, 0.8], d: 6.6, show: ["storage", "ledger", "inventory"], run: [2, 3] },
  { at: [-1.7, 0.35, 0.6], dir: [0.5, 0.52, 0.8], d: 6.7, show: ["insight", "tara", "barcode", "ledger"], run: [0, 1, 4, 5] },
  { at: [0.2, 0.45, -1.4], dir: [0.1, 0.42, 0.9], d: 7.6, show: ["server", "storage", "hstorage"], run: [6, 7, 9, 10] },
  { at: [2.7, 0.3, 0.1], dir: [0.42, 0.62, 0.8], d: 6.2, show: ["helper", "hstorage", "hledger", "server"], run: [7, 8, 9] },
];

export function shopScene(host) {
  let stop = 0, k = 0, dots = [], lines = []; const labels = new Map(), cur = { at: new Vector3(), pos: new Vector3() }, first = { v: true }, bob = [];
  const layer = document.createElement("div"); layer.className = "labels"; layer.setAttribute("aria-hidden", "true"); host.append(layer);
  const st = makeStage(host, { fov: 34, label: "A small model of the shop: the owner's phone with the ledger, storage and engines standing on it, the helper's phone, and the shop computer behind them.", build(s) {
    const gold = std(0xf0ae22, { roughness: 0.36, metalness: 0.15 }), green = std(0x2a8a6f, { roughness: 0.45 }), pale = std(0xe6f1eb), clay = std(C.clay), ink = std(0x14231d, { metalness: 0.4, roughness: 0.4 });
    const sun = new DirectionalLight(0xfff4dc, 2.6); sun.position.set(-5, 9, 5); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7 }); sun.shadow.radius = 5; sun.shadow.bias = -0.0005; s.scene.add(sun);
    const add = (id, y, ...m) => { const g = new Group(); g.position.set(P[id][0], y, P[id][1]); g.add(...m); g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; }); s.scene.add(g); return g; };
    const box = (w, h, d, m, x = 0, y = 0, z = 0) => { const b = new Mesh(new BoxGeometry(w, h, d), m); b.position.set(x, y, z); return b; };
    const flat = (w, d, x, z) => { const b = slab(w, d, 0.24, 0.34, ink, 0.05), f = screen(w - 0.2, d - 0.2, 0.26); b.rotation.x = f.rotation.x = -Math.PI / 2; b.position.set(x, 0, z); f.position.set(x, 0.123, z); f.material.dispose(); f.material = std(0x0c4537, { roughness: 0.7, envMapIntensity: 0.4 }); f.receiveShadow = true; s.scene.add(b, f); };
    flat(3.7, 5.5, -2.13, 0.45); flat(2.7, 3.9, 3.25, 0.45);
    const drum = (m) => [0, 1, 2].map((i) => { const c = new Mesh(new CylinderGeometry(0.36, 0.36, 0.17, 40), i === 1 ? gold : m); c.position.y = 0.1 + i * 0.21; return c; });
    const bookM = () => { const g = new Group(); for (let i = 0; i < 5; i++) { const p = box(0.92 - i * 0.012, 0.05, 0.68, i % 2 ? pale : std(0xf7f3e6), 0, 0.12 + i * 0.055, 0); p.rotation.y = (i - 2) * 0.012; g.add(p); } g.add(box(0.98, 0.06, 0.74, green, 0, 0.06, 0), box(0.98, 0.06, 0.74, green, 0, 0.42, 0), box(0.1, 0.075, 0.76, gold, -0.33, 0.421, 0)); return g; };
    add("storage", 0.13, ...drum(pale)); add("hstorage", 0.13, ...drum(pale)); add("ledger", 0.13, bookM()); add("hledger", 0.13, bookM());
    add("inventory", 0.13, box(0.46, 0.4, 0.46, gold, -0.2, 0.2, 0.05), box(0.4, 0.34, 0.4, clay, 0.27, 0.17, 0.12), box(0.36, 0.3, 0.36, green, -0.1, 0.55, 0.02), box(0.47, 0.41, 0.08, pale, -0.2, 0.2, 0.05), box(0.41, 0.35, 0.08, pale, 0.27, 0.17, 0.12));
    add("insight", 0.13, box(1.02, 0.06, 0.4, pale, 0, 0.03, 0), ...[0.3, 0.46, 0.38, 0.72].map((h, i) => box(0.17, h, 0.2, i === 3 ? green : gold, -0.36 + i * 0.24, 0.06 + h / 2, 0)));
    const sh = new Shape(), r = 0.14, w = 0.92, h = 0.6; sh.moveTo(-w / 2 + r, 0); sh.lineTo(-0.2, 0); sh.lineTo(-0.28, -0.2); sh.lineTo(-0.02, 0); sh.lineTo(w / 2 - r, 0); sh.absarc(w / 2 - r, r, r, -Math.PI / 2, 0); sh.absarc(w / 2 - r, h - r, r, 0, Math.PI / 2); sh.absarc(-w / 2 + r, h - r, r, Math.PI / 2, Math.PI); sh.absarc(-w / 2 + r, r, r, Math.PI, Math.PI * 1.5);
    const bub = new Mesh(new ExtrudeGeometry(sh, { depth: 0.12, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, curveSegments: 10 }), gold), tg = add("tara", 0.13, bub, ...[-0.22, 0, 0.22].map((x) => { const b = new Mesh(new SphereGeometry(0.055, 16, 12), ink); b.position.set(x, 0.6, 0.17); return b; })); bub.position.set(0, 0.3, -0.05); bob.push(tg);
    add("barcode", 0.13, box(1.1, 0.62, 0.07, std(0xfbfdfb), 0, 0.36, 0), ...[3, 1, 2, 1, 1, 3, 1, 2, 2, 1, 3, 1].map((b, i) => box(b * 0.018, 0.42, 0.02, ink, -0.44 + i * 0.08, 0.38, 0.045)), box(1.16, 0.025, 0.05, clay, 0, 0.38, 0.07)).rotation.x = -0.16;
    const srv = add("server", -0.12, box(1.5, 0.09, 1.05, ink, 0, 0.05, 0.42), box(1.5, 1, 0.08, ink, 0, 0.62, -0.12), box(1.38, 0.88, 0.02, std(0x1f7a64, { roughness: 0.4 }), 0, 0.62, -0.07), ...[0, 1, 2].map((i) => box(1.1 - i * 0.22, 0.07, 0.02, i ? pale : gold, -0.02 - i * 0.11, 0.84 - i * 0.2, -0.05)), ...[0, 1, 2].map((i) => box(1.2, 0.02, 0.1, std(0x3a5148), 0, 0.105, 0.3 + i * 0.17))); srv.rotation.y = 0;
    const top = (id) => new Vector3(P[id][0], id === "server" ? 0.75 : 0.62, P[id][1]);
    lines = LINKS.map(([a, b], i) => { const p = top(a), q = top(b), mid = p.clone().lerp(q, 0.5); mid.y += 0.45 + p.distanceTo(q) * 0.13; mid.x += i === 9 || i === 10 ? 0.3 : 0; mid.z += i === 9 || i === 10 ? 0.3 : 0; const c = new CatmullRomCurve3([p, mid, q]), t = new Mesh(new TubeGeometry(c, 48, 0.016, 6), new MeshBasicMaterial({ color: 0xffd98a, transparent: true, opacity: 0 })); s.scene.add(t); return { c, t }; });
    dots = LINKS.map(() => [0, 0.5].map((o) => { const d = new Mesh(new SphereGeometry(0.062, 14, 10), new MeshBasicMaterial({ color: 0xffc83d, transparent: true, opacity: 0 })); d.userData.o = o; s.scene.add(d); return d; }));
    const floor = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ opacity: 0.3 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -0.125; floor.receiveShadow = true; s.scene.add(floor);
    for (const [id, n] of Object.entries(NAMES)) { const e = document.createElement("span"); e.textContent = n; layer.append(e); const v = id === "owner" ? new Vector3(-2.13, 0.2, 3.35) : id === "helper" ? new Vector3(3.25, 0.2, 2.6) : new Vector3(P[id][0], id === "server" ? 1.2 : id.includes("ledger") ? 0.72 : 1.05, P[id][1]); labels.set(id, { e, v }); }
  } });
  const want = { at: new Vector3(), pos: new Vector3() };
  const pose = () => { const s = STOPS[stop], a = st.camera.aspect, zoom = Math.max(1, 1.45 / a) * (small() ? 1.1 : 1); want.at.set(...s.at); want.pos.set(...s.dir).normalize().multiplyScalar(s.d * zoom).add(want.at); };
  const v = new Vector3();
  st.tick = (dt, t, moving) => {
    pose(); const e = moving && !first.v ? 1 - Math.exp(-dt * 3.4) : 1; first.v = false; cur.at.lerp(want.at, e); cur.pos.lerp(want.pos, e); st.camera.position.copy(cur.pos); if (moving) st.camera.position.x += Math.sin(t * 0.3) * 0.16; st.camera.lookAt(cur.at);
    const s = STOPS[stop]; k = moving ? (k + dt * 0.42) % 1 : 0.35;
    lines.forEach((l, i) => { const on = s.run.includes(i), m = l.t.material; m.opacity += ((on ? 0.75 : 0) - m.opacity) * (moving ? Math.min(1, dt * 5) : 1); l.t.visible = m.opacity > 0.01; for (const d of dots[i]) { d.material.opacity = on ? 1 : 0; d.visible = on; if (on) l.c.getPoint((k + d.userData.o) % 1, d.position); } });
    for (const b of bob) b.position.y = 0.13 + (moving ? Math.sin(t * 1.4) * 0.035 + 0.03 : 0);
    st.camera.updateMatrixWorld(); const W = host.clientWidth, H = host.clientHeight; for (const [id, l] of labels) { v.copy(l.v).project(st.camera); const on = s.show.includes(id); l.e.classList.toggle("on", on); const hw = l.e.offsetWidth / 2 + 8; l.e.style.transform = `translate(${Math.max(hw, Math.min(W - hw, (v.x * 0.5 + 0.5) * W)).toFixed(1)}px, ${((0.5 - v.y * 0.5) * H).toFixed(1)}px) translate(-50%, -100%)`; }
    return cur.pos.distanceTo(want.pos) > 0.01;
  };
  return { stage: st, setStop(i) { if (i === stop) return; stop = i; st.draw(1600); }, dispose: () => { st.dispose(); layer.remove(); } };
}
