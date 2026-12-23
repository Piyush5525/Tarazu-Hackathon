// The opening scene: a weighing balance drawn from primitives, with one phone in each pan. It is level when both phones hold the same book.
import { BoxGeometry, CatmullRomCurve3, DirectionalLight, Group, LatheGeometry, Mesh, PlaneGeometry, ShadowMaterial, SphereGeometry, TorusGeometry, TubeGeometry, Vector2, Vector3 } from "three";
import { C, goldMat, makeStage, phone, rod, setScreen, small, std } from "./three-kit.js";

const ARM = 1.95, DROP = 2.62, TOP = 3.1;
export function balanceScene(host) {
  let offline = false, angle = 0.17, vel = 0, sway = 0, swayV = 0, fly = null, px = 0, py = 0, cx = 0, cy = 0;
  let beam, pans, blocks;
  const st = makeStage(host, { fov: 27, label: "A golden weighing balance with a phone in each pan. Each phone shows a real Tarazu screen.", build(s) {
    const gold = goldMat(), dark = std(C.green, { roughness: 0.4, metalness: 0.25 }), g = new Group(); s.scene.add(g);
    const sun = new DirectionalLight(0xfff3d8, 2.4); sun.position.set(-4, 8, 6); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); sun.shadow.camera.left = -5; sun.shadow.camera.right = 5; sun.shadow.camera.top = 6; sun.shadow.camera.bottom = -3; sun.shadow.radius = 6; sun.shadow.bias = -0.0006; s.scene.add(sun);
    const lathe = (pts, m) => { const x = new Mesh(new LatheGeometry(pts.map((p) => new Vector2(...p)), 56), m); x.castShadow = x.receiveShadow = true; return x; };
    g.add(lathe([[0, -0.52], [1.02, -0.52], [1.06, -0.47], [1.02, -0.38], [0.8, -0.34], [0.76, -0.28], [0.34, -0.2], [0.17, -0.06], [0.13, 0.1], [0, 0.1]], gold));
    g.add(lathe([[0.075, 0.05], [0.12, 0.16], [0.075, 0.3], [0.062, 1.2], [0.1, 1.28], [0.1, 1.36], [0.058, 1.46], [0.05, 2.7], [0.11, 2.8], [0.11, 2.9], [0.05, 3], [0, 3.02]], gold));
    beam = new Group(); beam.position.y = TOP; g.add(beam);
    const arc = new CatmullRomCurve3([-ARM, -1.35, -0.66, 0, 0.66, 1.35, ARM].map((x) => new Vector3(x, Math.cos((x / ARM) * Math.PI * 1.5) * 0.09 + 0.02, 0))), bar = new Mesh(new TubeGeometry(arc, 90, 0.058, 12), gold); bar.castShadow = true; beam.add(bar);
    const hub = new Mesh(new SphereGeometry(0.15, 28, 20), gold), pin = new Mesh(new SphereGeometry(0.075, 20, 16), gold); pin.position.y = 0.27; beam.add(hub, pin, Object.assign(rod(0.025, 0.2, gold), {})); beam.children.at(-1).position.y = 0.17;
    const needle = rod(0.014, 0.8, gold); needle.position.y = -0.45; beam.add(needle);
    pans = [-1, 1].map((side, i) => {
      const h = new Group(); s.scene.add(h); const ring = new Mesh(new TorusGeometry(0.085, 0.02, 10, 28), gold); h.add(ring);
      const rim = 0.93, y = -DROP; for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2 + Math.PI / 2 + Math.PI / 3, x = Math.cos(a) * rim, z = Math.sin(a) * rim, len = Math.hypot(rim, DROP - 0.1), c = rod(0.011, len, gold, 8); c.position.set(x / 2, (y - 0.08) / 2, z / 2); c.lookAt(x, y, z); c.rotateX(Math.PI / 2); h.add(c); }
      const pan = lathe([[0, -0.2], [0.42, -0.18], [0.76, -0.1], [0.95, 0.02], [0.97, 0.03], [0.95, 0.045], [0.75, -0.065], [0.4, -0.13], [0, -0.15]], gold); pan.position.y = y; h.add(pan);
      const foot = new Mesh(new BoxGeometry(0.86, 0.09, 0.34), dark); foot.position.set(0, y - 0.07, 0.1); foot.castShadow = true; h.add(foot);
      const p = phone(0.8, 0.8 * 2.221); p.position.set(0, y + 0.88, 0.08); p.rotation.x = -0.09; h.add(p); setScreen(p.userData.screen, `assets/originals/phone-${i ? "report" : "counter"}.webp`, s); h.userData = { side, phone: p }; return h;
    });
    blocks = [0, 1].map((i) => { const b = new Mesh(new BoxGeometry(0.2, 0.12, 0.2), std(C.clay, { roughness: 0.4 })); b.castShadow = true; b.visible = false; b.userData.i = i; s.scene.add(b); return b; });
    const floor = new Mesh(new PlaneGeometry(30, 30), new ShadowMaterial({ opacity: 0.32 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -0.525; floor.receiveShadow = true; s.scene.add(floor);
    s.resized = () => { const need = small() ? 5.95 : 6.1, v = Math.tan((s.camera.fov * Math.PI) / 360); s.userZ = Math.max(need / 2 / (v * s.camera.aspect), 4.9 / 2 / v) + 0.6; };
    host.addEventListener("pointermove", (e) => { const r = host.getBoundingClientRect(); px = (e.clientX - r.left) / r.width - 0.5; py = (e.clientY - r.top) / r.height - 0.5; }); host.addEventListener("pointerleave", () => { px = py = 0; });
  } });
  const rest = (b) => { const p = pans[1], u = b.userData.i; return new Vector3(p.position.x + 0.62, p.position.y - DROP + 0.05 + u * 0.13, 0.42); };
  st.tick = (dt, t, moving) => {
    const target = offline ? -0.13 : 0, f = (target - angle) * 26 - vel * 2.6; vel += f * dt; angle += vel * dt; const s2 = -swayV * 1.6 - sway * 14 - vel * 1.4; swayV += s2 * dt; sway += swayV * dt;
    if (!moving) { angle = target; vel = sway = swayV = 0; }
    beam.rotation.z = angle; for (const p of pans) { const a = angle, x = p.userData.side * ARM; p.position.set(Math.cos(a) * x, TOP + Math.sin(a) * x - 0.02, 0); p.rotation.z = sway * 0.35; }
    cx += (px - cx) * Math.min(1, dt * 4); cy += (py - cy) * Math.min(1, dt * 4); if (!moving) cx = cy = 0;
    const z = st.userZ ?? 12, a = cx * 0.5 + (moving ? Math.sin(t * 0.25) * 0.05 : 0); st.camera.position.set(Math.sin(a) * z, 2.05 - cy * 1.3, Math.cos(a) * z); st.camera.lookAt(0, 1.5, 0);
    for (const b of blocks) {
      if (offline) { b.visible = true; b.userData.y = Math.max(0, (b.userData.y ?? 0) - dt * 5); const r = rest(b); b.position.set(r.x, r.y + (moving ? b.userData.y : 0), r.z); }
      else if (fly) { fly.t += dt / 2; const k = Math.min(1, Math.max(0, fly.t - b.userData.i * 0.14)), e = k * k * (3 - 2 * k), q = fly.from[b.userData.i]; b.position.set(q.x + (-1.95 - q.x) * e, q.y + Math.sin(e * Math.PI) * 1.9 + (pans[0].position.y - DROP - q.y) * e, q.z + 0.35); b.rotation.set(e * 5, e * 4, 0); b.visible = k < 1; if (fly.t > 1.3) fly = null; }
      else b.visible = false;
    }
    return Math.abs(vel) > 0.001 || Math.abs(target - angle) > 0.001 || !!fly;
  };
  return { stage: st, setOffline(v) { if (v === offline) return; if (!v) fly = { t: 0, from: blocks.map((b) => b.position.clone()) }; else blocks.forEach((b) => { b.userData.y = 2.4 + b.userData.i * 1.3; b.rotation.set(0, 0.3 * b.userData.i, 0); }); offline = v; vel += v ? -0.35 : 0.1; st.draw(1500); }, dispose: () => st.dispose() };
}
