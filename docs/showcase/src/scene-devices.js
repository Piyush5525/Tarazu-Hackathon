// A phone and a computer drawn from primitives. The screens are the real screenshots, unchanged. Drag to turn; the page's scroll turns them a little too.
import { BoxGeometry, DirectionalLight, Group, Mesh, PlaneGeometry, ShadowMaterial } from "three";
import { makeStage, phone, screen, setScreen, slab, std } from "./three-kit.js";

export function devicesScene(host) {
  let kind = "phone", turn = 0, turnV = 0, tilt = 0, dragging = null, scroll = 0, slide = 0, ph, pc, pcScreen, mac;
  const st = makeStage(host, { fov: 26, label: "A phone and a computer showing real Tarazu screens. Drag to turn them.", build(s) {
    const sun = new DirectionalLight(0xffffff, 2.2); sun.position.set(-3, 6, 7); sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, { left: -5, right: 5, top: 4, bottom: -4 }); sun.shadow.radius = 8; sun.shadow.bias = -0.0005; s.scene.add(sun);
    ph = phone(1.5, 1.5 * 2.221); s.scene.add(ph); setScreen(ph.userData.screen, "assets/originals/phone-counter.webp", s);
    pc = new Group(); const shell = std(0xb9c4bf, { metalness: 0.8, roughness: 0.35 }), dark = std(0x14201b, { metalness: 0.5, roughness: 0.4 });
    const W = 5.2, make = (h) => { const g = new Group(), body = slab(W + 0.2, h + 0.2, 0.14, 0.14, dark, 0.02), sc = screen(W, h, 0.05); sc.position.z = 0.0715; g.add(body, sc); g.userData.screen = sc; return g; };
    pcScreen = make(W * 0.5625); mac = make(W * 0.625); mac.visible = false; const neck = new Mesh(new BoxGeometry(0.62, 1, 0.1), shell); neck.position.set(0, -1.95, -0.16); neck.castShadow = true; const foot = slab(1.9, 1.15, 0.07, 0.2, shell, 0.02); foot.rotation.x = -Math.PI / 2; foot.position.set(0, -2.42, 0.05); pc.add(pcScreen, mac, neck, foot); pc.position.y = 0.35; s.scene.add(pc);
    const floor = new Mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ opacity: 0.2 })); floor.rotation.x = -Math.PI / 2; floor.position.y = -2.12; floor.receiveShadow = true; s.scene.add(floor);
    s.resized = () => { const v = Math.tan((26 * Math.PI) / 360); s.zp = 4.5 / 2 / v; s.zc = Math.max(4.7 / 2 / v, 5.9 / 2 / (v * s.camera.aspect)); };
    host.addEventListener("pointerdown", (e) => { dragging = { x: e.clientX, y: e.clientY }; host.setPointerCapture(e.pointerId); });
    host.addEventListener("pointermove", (e) => { if (!dragging) return; turnV = (e.clientX - dragging.x) * 0.008; turn += turnV; tilt = Math.max(-0.35, Math.min(0.35, tilt + (e.clientY - dragging.y) * 0.003)); dragging = { x: e.clientX, y: e.clientY }; s.draw(300); });
    for (const t of ["pointerup", "pointercancel"]) host.addEventListener(t, () => { dragging = null; s.draw(1200); });
    addEventListener("scroll", () => { const r = host.getBoundingClientRect(); scroll = Math.max(-1, Math.min(1, (r.top + r.height / 2 - innerHeight / 2) / innerHeight)); }, { passive: true });
  } });
  st.tick = (dt, t, moving) => {
    const goal = kind === "phone" ? 0 : 1, k = moving ? Math.min(1, dt * 5) : 1; slide += (goal - slide) * k;
    if (!dragging) { turn += turnV; turnV *= Math.exp(-dt * 5); turn -= Math.sin(turn) * 0 + turn * Math.min(1, dt * 1.1); tilt -= tilt * Math.min(1, dt * 1.4); }
    const amb = moving ? scroll * 0.5 + Math.sin(t * 0.5) * 0.05 : 0;
    ph.position.x = -slide * 9; ph.position.y = moving ? Math.sin(t * 0.9) * 0.03 : 0; ph.rotation.set(tilt, turn + amb - 0.28, 0); ph.visible = slide < 0.98;
    pc.position.x = (1 - slide) * 11; pc.rotation.set(tilt * 0.4, turn * 0.7 + amb * 0.6 + 0.16, 0); pc.visible = slide > 0.02;
    const z = st.zp + (st.zc - st.zp) * slide; st.camera.position.set(0, 0.25, z); st.camera.lookAt(0, -0.06, 0);
    return Math.abs(goal - slide) > 0.002 || Math.abs(turn) > 0.004 || Math.abs(turnV) > 0.0005 || Math.abs(tilt) > 0.004;
  };
  return { stage: st, show(k, name) { kind = k === "phone" ? "phone" : "computer"; if (k === "phone") setScreen(ph.userData.screen, `assets/originals/phone-${name}.webp`, st); else { mac.visible = k === "mac"; pcScreen.visible = k !== "mac"; setScreen((k === "mac" ? mac : pcScreen).userData.screen, `assets/originals/${k}-${name}.webp`, st); } if (st) st.draw(1500); }, spin(d) { turnV += d; st.draw(1500); }, dispose: () => st.dispose() };
}
