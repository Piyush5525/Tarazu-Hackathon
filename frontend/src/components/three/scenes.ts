// Product-shot 3D scenes for Tarazu, built from plain three.js primitives (no model files, nothing to download).
// Loaded on demand by Scene3D; never imported on the server.
import type * as Three from "three";

type T3 = typeof Three;
export type SceneKind = "scale" | "coins" | "book" | "boxes" | "phones" | "conflict" | "bars" | "paper" | "orb";
export type Built = { update?: (t: number) => void; groundY?: number; shadow?: number; spin?: number; baseY?: number; baseX?: number; still?: number; scrollTurn?: number };
type V2 = [number, number];

/** A soft-box studio baked into an environment map, so brass and lacquer reflect like product photos. */
export function studioEnv(T: T3, renderer: Three.WebGLRenderer): Three.Texture {
  const pm = new T.PMREMGenerator(renderer), s = new T.Scene();
  s.add(new T.Mesh(new T.BoxGeometry(14, 14, 14), new T.MeshBasicMaterial({ color: new T.Color(0x6e5c40), side: T.BackSide })));
  const box = (hex: number, k: number, x: number, y: number, z: number, w: number, h: number) => {
    const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ color: new T.Color(hex).multiplyScalar(k), side: T.DoubleSide }));
    m.position.set(x, y, z); m.lookAt(0, 0, 0); s.add(m);
  };
  box(0xffffff, 7, 0, 6.5, 0.5, 8, 4); box(0xfff0d2, 3.5, -6.5, 1.5, 2, 3, 7); box(0xffdc96, 2.6, 6.5, 1, -1.5, 3, 6);
  box(0xffffff, 1.8, 0, 1.2, 6.5, 7, 2.5); box(0x9fd3c2, 0.8, 0, -1.5, -6.5, 9, 2); box(0xf6e8c8, 1.6, 0, -6.5, 0, 10, 10); box(0xfff4dc, 2.2, 0, 3, -6.5, 8, 3);
  const tex = pm.fromScene(s, 0.04).texture; pm.dispose(); return tex;
}

function kit(T: T3) {
  const P = (o: Three.MeshPhysicalMaterialParameters) => new T.MeshPhysicalMaterial(o);
  const M = {
    brass: P({ color: 0xd8ac4f, metalness: 1, roughness: 0.2, envMapIntensity: 1.15 }),
    brassDeep: P({ color: 0x9a6f24, metalness: 1, roughness: 0.32 }),
    coin: P({ color: 0xe9c46a, metalness: 1, roughness: 0.16 }),
    ink: P({ color: 0x1b1813, metalness: 0.1, roughness: 0.38, clearcoat: 1, clearcoatRoughness: 0.18 }),
    alu: P({ color: 0xcfc8bb, metalness: 1, roughness: 0.34 }),
    ivory: P({ color: 0xf8f1e2, roughness: 0.92 }),
    verd: P({ color: 0x1f6f5c, roughness: 0.4, clearcoat: 1, clearcoatRoughness: 0.15 }),
    terra: P({ color: 0xc4553b, roughness: 0.45, clearcoat: 0.6, clearcoatRoughness: 0.3 }),
    cloth: P({ color: 0x8e1b1b, roughness: 0.82, sheen: 1, sheenColor: new T.Color(0xd06a50), sheenRoughness: 0.6 }),
    card: P({ color: 0xc9a273, roughness: 0.88 }),
    wood: P({ color: 0x7a5530, roughness: 0.6, clearcoat: 0.4, clearcoatRoughness: 0.4 }),
  };
  const mesh = (geo: Three.BufferGeometry, mat: Three.Material, parent: Three.Object3D, x = 0, y = 0, z = 0) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); parent.add(m); return m; };
  const flat = <O extends Three.Object3D>(o: O) => { o.userData.flat = true; return o; };
  const rbox = (w: number, h: number, d: number, r: number) => {
    r = Math.min(r, w / 2 - 0.002, h / 2 - 0.002, d / 2 - 0.002);
    const b = r * 0.6, rc = Math.max(0.001, r * 0.4), W = w - 2 * b, H = h - 2 * b, x = -W / 2, y = -H / 2;
    const s = new T.Shape();
    s.moveTo(x + rc, y); s.lineTo(x + W - rc, y); s.quadraticCurveTo(x + W, y, x + W, y + rc); s.lineTo(x + W, y + H - rc);
    s.quadraticCurveTo(x + W, y + H, x + W - rc, y + H); s.lineTo(x + rc, y + H); s.quadraticCurveTo(x, y + H, x, y + H - rc); s.lineTo(x, y + rc); s.quadraticCurveTo(x, y, x + rc, y);
    const g = new T.ExtrudeGeometry(s, { depth: Math.max(0.001, d - 2 * b), bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelSegments: 4, curveSegments: 6 });
    g.center(); g.computeVertexNormals(); return g;
  };
  const lathe = (pts: V2[], seg = 64) => new T.LatheGeometry(pts.map(([x, y]) => new T.Vector2(x, y)), seg);
  let cg: Three.BufferGeometry | null = null;
  const coinGeo = () => {
    if (cg) return cg;
    const R = 0.2, H = 0.05;
    cg = lathe([[0.0001, -H / 2], [R * 0.82, -H / 2], [R * 0.9, -H / 2 + 0.008], [R * 0.96, -H / 2 + 0.004], [R, -H / 2 + 0.014], [R, H / 2 - 0.014], [R * 0.96, H / 2 - 0.004], [R * 0.9, H / 2 - 0.008], [R * 0.82, H / 2], [0.0001, H / 2]], 48);
    return cg;
  };
  const rod = (a: Three.Vector3, b: Three.Vector3, r: number, mat: Three.Material, parent: Three.Object3D) => {
    const d = new T.Vector3().subVectors(b, a), len = d.length();
    const m = mesh(new T.CylinderGeometry(r, r, len, 10), mat, parent, (a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), d.normalize()); return m;
  };
  const rr = (g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
  const tex = (w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) => {
    const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d")!;
    draw(g, w, h); const tx = new T.CanvasTexture(cv); tx.colorSpace = T.SRGBColorSpace; tx.anisotropy = 8;
    document.fonts?.ready.then(() => { g.clearRect(0, 0, w, h); draw(g, w, h); tx.needsUpdate = true; });
    return tx;
  };
  const SANS = "'Plus Jakarta Sans', system-ui, sans-serif", MONO = "'JetBrains Mono', ui-monospace, monospace", SERIF = "Fraunces, Georgia, serif";
  const screen = (o: { role: string; accent: string; big: string; money: string; note: string }) => tex(360, 740, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h); bg.addColorStop(0, "#fbf8f1"); bg.addColorStop(1, "#efe7d6"); g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = o.accent; rr(g, 24, 34, 150, 46, 23); g.fill();
    g.fillStyle = "#fff"; g.font = `800 24px ${SANS}`; g.fillText(o.role, 44, 66);
    g.fillStyle = "#6f675a"; g.font = `700 24px ${SANS}`; g.fillText("Maggi left", 28, 170);
    g.fillStyle = "#15130f"; g.font = `700 108px ${MONO}`; g.fillText(o.big, 24, 280);
    g.fillStyle = "#6f675a"; g.font = `700 24px ${SANS}`; g.fillText("Ramesh owes", 28, 370);
    g.fillStyle = "#8e1b1b"; g.font = `700 70px ${MONO}`; g.fillText(o.money, 24, 450);
    g.fillStyle = "#6f675a"; g.font = `600 22px ${SANS}`; g.fillText(o.note, 28, 510);
    ["#1f6f5c", "#15130f", "#c9a24b", "#ffffff"].forEach((c, i) => { g.fillStyle = c; rr(g, 24 + (i % 2) * 162, 560 + Math.floor(i / 2) * 82, 150, 70, 18); g.fill(); });
  });
  const phone = (parent: Three.Object3D, map: Three.Texture, x: number, y: number, z: number, ry: number) => {
    const p = new T.Group(); p.position.set(x, y, z); p.rotation.y = ry; parent.add(p);
    mesh(rbox(0.84, 1.7, 0.09, 0.12), M.ink, p);
    flat(mesh(new T.PlaneGeometry(0.74, 1.54), new T.MeshBasicMaterial({ map, toneMapped: false }), p, 0, 0, 0.047));
    return p;
  };
  const balance = (parent: Three.Object3D, size = 1) => {
    const g = new T.Group(); g.scale.setScalar(size); parent.add(g);
    mesh(lathe([[0.0001, 0], [1.02, 0], [1.04, 0.05], [0.98, 0.1], [0.76, 0.14], [0.66, 0.22], [0.36, 0.27], [0.2, 0.34], [0.0001, 0.34]]), M.brassDeep, g);
    mesh(lathe([[0.0001, 0], [0.13, 0], [0.09, 0.18], [0.075, 1.45], [0.11, 1.55], [0.075, 1.65], [0.065, 2.32], [0.0001, 2.36]], 40), M.brass, g, 0, 0.34, 0);
    const beam = new T.Group(); beam.position.y = 2.62; g.add(beam);
    mesh(new T.CylinderGeometry(0.03, 0.05, 1.6, 24), M.brass, beam, -0.8, 0, 0).rotation.z = -Math.PI / 2;
    mesh(new T.CylinderGeometry(0.03, 0.05, 1.6, 24), M.brass, beam, 0.8, 0, 0).rotation.z = Math.PI / 2;
    mesh(new T.SphereGeometry(0.13, 32, 16), M.brass, beam);
    mesh(new T.ConeGeometry(0.035, 0.42, 16), M.brassDeep, beam, 0, 0.3, 0);
    mesh(new T.SphereGeometry(0.055, 16, 8), M.brass, beam, -1.6, 0, 0); mesh(new T.SphereGeometry(0.055, 16, 8), M.brass, beam, 1.6, 0, 0);
    const pan = () => {
      const hg = new T.Group(); g.add(hg);
      const bowlMat = M.brass.clone(); bowlMat.side = T.DoubleSide;
      mesh(lathe([[0.0001, 0], [0.3, 0], [0.47, 0.05], [0.6, 0.15], [0.64, 0.2]]), bowlMat, hg, 0, -1.32, 0);
      for (let i = 0; i < 3; i++) { const a = i * Math.PI * 2 / 3 + 0.5; rod(new T.Vector3(0, 0, 0), new T.Vector3(Math.cos(a) * 0.6, -1.13, Math.sin(a) * 0.6), 0.008, M.brassDeep, hg); }
      return hg;
    };
    const L = pan(), R = pan();
    for (let i = 0; i < 5; i++) mesh(coinGeo(), M.coin, L, (i % 2) * 0.03 - 0.06, -1.28 + i * 0.05, (i % 3) * 0.02).rotation.y = i;
    const pk = rbox(0.5, 0.15, 0.32, 0.05);
    mesh(pk, M.terra, R, -0.05, -1.24, 0.02).rotation.y = 0.35;
    mesh(pk, M.verd, R, 0.04, -1.09, -0.02).rotation.y = -0.25;
    return (t: number) => {
      const a = Math.sin(t * 0.8) * 0.085; beam.rotation.z = a;
      L.position.set(-1.6 * Math.cos(a), 2.62 - 1.6 * Math.sin(a), 0);
      R.position.set(1.6 * Math.cos(a), 2.62 + 1.6 * Math.sin(a), 0);
    };
  };
  return { M, mesh, flat, rbox, lathe, coinGeo, tex, rr, screen, phone, balance, SANS, MONO, SERIF };
}

export function buildScene(T: T3, kind: SceneKind, root: Three.Group, cam: Three.PerspectiveCamera): Built {
  const K = kit(T), { M, mesh, flat, rbox, lathe, coinGeo, tex, rr } = K;
  switch (kind) {
    case "scale": {
      cam.position.set(0, 1.1, 7.6); cam.lookAt(0, 0.05, 0);
      const g = new T.Group(); g.position.y = -1.55; root.add(g);
      return { groundY: -1.55, spin: 0.22, baseY: -0.2, update: K.balance(g) };
    }
    case "coins": {
      cam.position.set(0, 2.6, 6.2); cam.lookAt(0, -0.35, 0);
      const base = new T.Group(); base.position.y = -1.1; root.add(base);
      mesh(lathe([[0.0001, 0], [0.7, 0], [0.72, 0.04], [0.5, 0.1], [0.3, 0.16], [0.0001, 0.16]]), M.brassDeep, base);
      const dm = M.brass.clone(); dm.side = T.DoubleSide;
      mesh(lathe([[0.0001, 0.16], [0.7, 0.16], [1.05, 0.24], [1.3, 0.38], [1.36, 0.44]]), dm, base);
      const ringMat = new T.MeshBasicMaterial({ color: 0x2fae8e, toneMapped: false, transparent: true, opacity: 0.8 });
      const ring = flat(mesh(new T.TorusGeometry(1.75, 0.018, 12, 128), ringMat, base, 0, 0.02, 0)); ring.rotation.x = Math.PI / 2;
      const pk = rbox(0.56, 0.15, 0.38, 0.05);
      mesh(pk, M.terra, base, -0.5, 0.26, 0.05).rotation.y = 0.4; mesh(pk, M.terra, base, -0.45, 0.41, 0.02).rotation.y = -0.1; mesh(pk, M.terra, base, -0.52, 0.56, 0.08).rotation.y = 0.2;
      const coins = Array.from({ length: 8 }, (_, i) => mesh(coinGeo(), M.coin, base, 0.45 + (i % 2) * 0.03, 3, (i % 3) * 0.02 - 0.02));
      return { groundY: -1.1, spin: 0.35, still: 5.9, update: (t) => {
        const tt = t % 7;
        coins.forEach((c, i) => {
          const s = tt - i * 0.38, rest = 0.21 + i * 0.05, fall = Math.sqrt((3 - rest) / 7);
          if (s < 0) { c.visible = false; return; }
          c.visible = true;
          if (s < fall) { c.position.y = 3 - 7 * s * s; c.rotation.x = s * 7; c.rotation.z = s * 4; }
          else { const u = s - fall; c.position.y = rest + 0.1 * Math.exp(-7 * u) * Math.abs(Math.sin(u * 16)); c.rotation.x *= 0.8; c.rotation.z *= 0.8; }
        });
        ringMat.opacity = 0.45 + 0.35 * Math.sin(t * 2.2);
      } };
    }
    case "book": {
      cam.position.set(0, 3.6, 4.6); cam.lookAt(0, -0.15, 0);
      const page = (side: number) => tex(512, 680, (g, w, h) => {
        g.fillStyle = "#fbf6ea"; g.fillRect(0, 0, w, h);
        g.strokeStyle = "rgba(142,27,27,0.18)"; g.lineWidth = 2; for (let y = 120; y < h; y += 70) { g.beginPath(); g.moveTo(30, y); g.lineTo(w - 30, y); g.stroke(); }
        const x0 = side < 0 ? 110 : 90;
        g.strokeStyle = "rgba(142,27,27,0.45)"; g.beginPath(); g.moveTo(x0 - 20, 30); g.lineTo(x0 - 20, h - 30); g.stroke();
        g.fillStyle = "#8a6418"; g.font = `700 34px ${K.SERIF}`; g.fillText(side < 0 ? "Khata" : "Udhaar", x0, 88);
        for (let i = 0; i < 4; i++) { g.fillStyle = "rgba(21,19,15,0.55)"; rr(g, x0, 140 + i * 70, 150 + ((i * 37) % 60), 14, 7); g.fill(); g.fillStyle = "rgba(142,27,27,0.6)"; rr(g, 360, 140 + i * 70, 70, 14, 7); g.fill(); }
      });
      const book = new T.Group(); root.add(book);
      const half = (side: number) => {
        const hg = new T.Group(); book.add(hg);
        mesh(rbox(1.5, 0.07, 2.0, 0.03), M.cloth, hg, side * 0.76, 0, 0);
        mesh(rbox(1.42, 0.12, 1.9, 0.03), M.ivory, hg, side * 0.72, 0.09, 0);
        mesh(new T.PlaneGeometry(1.4, 1.86), new T.MeshStandardMaterial({ map: page(side), roughness: 0.95 }), hg, side * 0.72, 0.152, 0).rotation.x = -Math.PI / 2;
        for (const z of [-0.92, 0.92]) mesh(rbox(0.2, 0.08, 0.2, 0.02), M.brass, hg, side * 1.42, 0, z);
        return hg;
      };
      const L = half(-1), R = half(1);
      mesh(new T.CylinderGeometry(0.07, 0.07, 2.0, 24), M.cloth, book, 0, -0.01, 0).rotation.x = Math.PI / 2;
      const stack = new T.Group(); stack.position.set(1.95, -0.02, 0.85); root.add(stack);
      for (let i = 0; i < 4; i++) mesh(coinGeo(), M.coin, stack, (i % 2) * 0.02, i * 0.05, 0).rotation.y = i;
      return { groundY: -0.05, spin: 0.18, baseY: -0.15, update: (t) => { const a = 0.1 + Math.sin(t * 0.7) * 0.04; L.rotation.z = a; R.rotation.z = -a; book.position.y = 0.04 + Math.sin(t * 0.9) * 0.03; } };
    }
    case "boxes": {
      cam.position.set(0, 2.3, 8.0); cam.lookAt(0, 0.35, 0);
      mesh(rbox(4.9, 0.14, 1.3, 0.05), M.wood, root, 0, -0.67, 0);
      const cols: [number, boolean][] = [[5, false], [3, false], [1, true], [4, false], [1, true]];
      const cgeo = rbox(0.72, 0.4, 0.62, 0.05), tape = rbox(0.16, 0.012, 0.64, 0.004), tapeM = new T.MeshPhysicalMaterial({ color: 0xe6d3a8, roughness: 0.35, clearcoat: 0.6 });
      const groups = cols.map(([n, low], ci) => {
        const grp = new T.Group(); grp.position.set((ci - 2) * 0.92, -0.39, 0); root.add(grp);
        for (let k = 0; k < n; k++) { const b = mesh(cgeo, low ? M.terra : M.card, grp, 0, k * 0.41, 0); b.rotation.y = ((k * 7 + ci) % 3 - 1) * 0.05; mesh(tape, tapeM, b, 0, 0.205, 0); }
        return grp;
      });
      return { groundY: -0.74, spin: 0.2, update: (t) => groups.forEach((g, i) => { g.position.y = -0.39 + Math.max(0, Math.sin(t * 1.6 - i * 0.7)) * 0.035; }) };
    }
    case "phones":
    case "conflict": {
      const sync = kind === "phones";
      cam.position.set(0, sync ? 1.9 : 1.4, sync ? 7.2 : 7.0); cam.lookAt(0, sync ? -0.05 : 0.05, 0);
      const A = K.phone(root, K.screen(sync ? { role: "Owner", accent: "#1f6f5c", big: "70", money: "₹800", note: "in step" } : { role: "Owner", accent: "#1f6f5c", big: "68", money: "₹750", note: "counted 4:10" }), sync ? -2.05 : -1.75, sync ? -0.1 : 0.05, sync ? 0.35 : 0.2, sync ? 0.42 : 0.38);
      const B = K.phone(root, K.screen(sync ? { role: "Helper", accent: "#a67c26", big: "70", money: "₹800", note: "in step" } : { role: "Helper", accent: "#c4553b", big: "69", money: "₹780", note: "counted 4:12" }), sync ? 2.05 : 1.75, sync ? -0.1 : 0.05, sync ? 0.35 : 0.2, sync ? -0.42 : -0.38);
      if (!sync) {
        const g = new T.Group(); g.position.set(0, -0.95, 0); root.add(g);
        const up = K.balance(g, 0.42);
        return { groundY: -0.95, spin: 0.1, update: (t) => { up(t * 1.3); A.rotation.y = 0.38 + Math.sin(t * 0.8) * 0.05; B.rotation.y = -0.38 - Math.sin(t * 0.8) * 0.05; } };
      }
      const lap = new T.Group(); lap.position.set(0, -0.98, -0.9); root.add(lap);
      mesh(rbox(2.1, 0.07, 1.4, 0.04), M.alu, lap, 0, 0.035, 0);
      const lid = new T.Group(); lid.position.set(0, 0.07, -0.68); lid.rotation.x = -0.22; lap.add(lid);
      mesh(rbox(2.1, 1.32, 0.05, 0.05), M.alu, lid, 0, 0.66, 0);
      const lt = tex(640, 400, (g, w, h) => { const gr = g.createLinearGradient(0, 0, w, h); gr.addColorStop(0, "#221e18"); gr.addColorStop(1, "#15130f"); g.fillStyle = gr; g.fillRect(0, 0, w, h); g.fillStyle = "#e6c56e"; g.font = `700 64px ${K.SERIF}`; g.fillText("Tarazu", 50, 130); g.fillStyle = "#9fd3c2"; g.font = `700 30px ${K.MONO}`; g.fillText("shop computer", 54, 200); g.fillText("2 phones · in step", 54, 250); });
      flat(mesh(new T.PlaneGeometry(1.96, 1.2), new T.MeshBasicMaterial({ map: lt, toneMapped: false }), lid, 0, 0.66, 0.027));
      const pathA = new T.CatmullRomCurve3([new T.Vector3(-1.75, 0.35, 0.45), new T.Vector3(-1.0, 1.05, 0.1), new T.Vector3(-0.25, 0.25, -0.75)]);
      const pathB = new T.CatmullRomCurve3([new T.Vector3(1.75, 0.35, 0.45), new T.Vector3(1.0, 1.05, 0.1), new T.Vector3(0.25, 0.25, -0.75)]);
      const tubeM = new T.MeshBasicMaterial({ color: 0xe6c56e, transparent: true, opacity: 0.35, toneMapped: false });
      for (const p of [pathA, pathB]) flat(mesh(new T.TubeGeometry(p, 64, 0.008, 8), tubeM, root));
      const pg = new T.SphereGeometry(0.035, 12, 8), ma = new T.MeshBasicMaterial({ color: 0x2fae8e, toneMapped: false }), mb = new T.MeshBasicMaterial({ color: 0xf0d587, toneMapped: false });
      const pa = Array.from({ length: 6 }, () => flat(mesh(pg, ma, root))), pb = Array.from({ length: 6 }, () => flat(mesh(pg, mb, root)));
      return { groundY: -0.98, shadow: 0.16, spin: 0.12, update: (t) => {
        pa.forEach((m, i) => { const u = (t * 0.32 + i / 6) % 1; m.position.copy(pathA.getPoint(i % 2 ? 1 - u : u)); });
        pb.forEach((m, i) => { const u = (t * 0.32 + i / 6 + 0.08) % 1; m.position.copy(pathB.getPoint(i % 2 ? 1 - u : u)); });
        A.position.y = -0.1 + Math.sin(t * 1.1) * 0.05; B.position.y = -0.1 + Math.sin(t * 1.1 + 1.6) * 0.05;
      } };
    }
    case "bars": {
      cam.position.set(1.4, 2.3, 7.0); cam.lookAt(0, 0.15, 0);
      const top = -0.86;
      mesh(rbox(5.3, 0.22, 1.25, 0.08), M.ink, root, 0, top - 0.11, 0);
      const clip = [new T.Plane(new T.Vector3(0, 1, 0), -top)];
      const gold = M.brass.clone(), verd = M.verd.clone(); gold.clippingPlanes = clip; verd.clippingPlanes = clip; gold.clipShadows = true; verd.clipShadows = true;
      const bars = [0.55, 0.42, 0.7, 0.62, 0.86, 0.74, 1.0].map((v, i) => { const hh = v * 2.3; const b = mesh(rbox(0.5, hh, 0.5, 0.09), i === 6 ? verd : gold, root, (i - 3) * 0.7, top - hh / 2, 0); b.userData.h = hh; return b; });
      return { groundY: top - 0.22, spin: 0.15, still: 3, update: (t) => bars.forEach((b, i) => { const k = Math.min(1, Math.max(0, (t - 0.2 - i * 0.1) / 1.1)); const e = 1 - Math.pow(1 - k, 3); b.position.y = top - b.userData.h / 2 + b.userData.h * e; }) };
    }
    case "paper": {
      cam.position.set(0, 4.2, 3.6); cam.lookAt(0, -0.2, 0.15);
      const board = new T.Group(); board.rotation.x = -Math.PI / 2 + 0.08; root.add(board);
      mesh(rbox(2.5, 3.3, 0.08, 0.14), M.ink, board);
      const tx = tex(600, 820, (g, w, h) => {
        g.fillStyle = "#fbf6ea"; g.fillRect(0, 0, w, h);
        g.strokeStyle = "rgba(31,111,92,0.2)"; g.lineWidth = 2; for (let y = 120; y < h; y += 96) { g.beginPath(); g.moveTo(40, y); g.lineTo(w - 40, y); g.stroke(); }
        g.fillStyle = "#23306e"; g.font = "italic 600 58px 'Segoe Print', 'Bradley Hand', 'Comic Sans MS', cursive";
        ["Maggi  3", "Sugar  2 kg", "Atta  5 kg", "Dal  1 kg", "Parle-G  6"].forEach((s, i) => { g.save(); g.translate(56, 196 + i * 120); g.rotate((i % 2 ? -1 : 1) * 0.012); g.fillText(s, 0, 0); g.restore(); });
      });
      const pgeo = new T.PlaneGeometry(2.24, 3.02, 8, 24), pos = pgeo.attributes.position;
      for (let i = 0; i < pos.count; i++) pos.setZ(i, 0.06 + 0.04 * Math.pow((pos.getY(i) + 1.51) / 3.02, 3));
      pgeo.computeVertexNormals();
      mesh(pgeo, new T.MeshStandardMaterial({ map: tx, roughness: 0.95 }), board, 0, -0.08, 0);
      mesh(rbox(0.9, 0.28, 0.14, 0.05), M.brass, board, 0, 1.55, 0.09);
      const beam = flat(mesh(new T.BoxGeometry(2.4, 0.022, 0.012), new T.MeshBasicMaterial({ color: 0x3fd1aa, toneMapped: false }), board, 0, 0, 0.16));
      const glow = flat(mesh(new T.PlaneGeometry(2.3, 0.42), new T.MeshBasicMaterial({ color: 0x2fae8e, transparent: true, opacity: 0.1, depthWrite: false, toneMapped: false, blending: T.AdditiveBlending }), board, 0, 0, 0.15));
      for (const [sx, sy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) { const c = new T.Group(); c.position.set(sx * 1.2, sy * 1.5, 0.16); board.add(c); mesh(rbox(0.3, 0.045, 0.03, 0.012), M.brass, c, -sx * 0.13, 0, 0); mesh(rbox(0.045, 0.3, 0.03, 0.012), M.brass, c, 0, -sy * 0.13, 0); }
      return { groundY: -0.06, spin: 0.08, scrollTurn: 0.25, update: (t) => { const y = Math.sin(t) * 1.35; beam.position.y = y; glow.position.y = y - 0.2 * Math.sign(Math.cos(t)); } };
    }
    case "orb": {
      cam.position.set(0, 0.2, 6.0); cam.lookAt(0, 0, 0);
      const core = mesh(new T.SphereGeometry(0.52, 64, 32), M.coin, root);
      const shell = mesh(new T.SphereGeometry(1.0, 64, 32), new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.06, transmission: 1, thickness: 0.9, ior: 1.42, attenuationColor: new T.Color(0xf3dfa3), attenuationDistance: 2.5, clearcoat: 1, clearcoatRoughness: 0.05 }), root);
      shell.userData.noShadow = true;
      const r1 = mesh(new T.TorusGeometry(1.32, 0.018, 16, 160), M.brass, root); r1.rotation.x = 1.25;
      const r2 = mesh(new T.TorusGeometry(1.48, 0.01, 16, 160), M.verd, root); r2.rotation.set(1.9, 0.4, 0);
      const waves = Array.from({ length: 3 }, () => flat(mesh(new T.TorusGeometry(1.0, 0.012, 8, 128), new T.MeshBasicMaterial({ color: 0x3fd1aa, transparent: true, opacity: 0, toneMapped: false }), root, 0, 0, -0.2)));
      return { groundY: -1.75, shadow: 0.14, spin: 0, update: (t) => {
        const amp = Math.abs(Math.sin(t * 5.2)) * (0.5 + 0.5 * Math.sin(t * 1.3));
        core.scale.setScalar(1 + amp * 0.08); r1.rotation.z = t * 0.35; r2.rotation.z = -t * 0.25;
        waves.forEach((m, i) => { const u = (t * 0.45 + i / 3) % 1; m.scale.setScalar(1.05 + u * 0.9); (m.material as Three.MeshBasicMaterial).opacity = (1 - u) * 0.5; });
      } };
    }
  }
}
