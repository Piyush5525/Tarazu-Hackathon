"use client";
import { useEffect, useRef, useState } from "react";
import type { SceneKind } from "./scenes";

/** A phone that is short on memory or cores gets one still, well-lit frame instead of an animation loop. */
const lowPower = () => {
  if (typeof navigator === "undefined") return false;
  const n = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };
  return (n.deviceMemory !== undefined && n.deviceMemory <= 2) || (n.hardwareConcurrency !== undefined && n.hardwareConcurrency <= 2) || !!n.connection?.saveData;
};

/** Decorative 3D. three.js is fetched only when a scene is on screen (it is precached with the app, so it works offline).
 *  Still frame under reduced motion or on weak phones; pauses when off screen; no WebGL leaves the gradient behind it. */
export default function Scene3D({ kind, height = 200, className = "", framing = "center", label }: { kind: SceneKind; height?: number; className?: string; framing?: "center" | "right" | "left"; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const c = ref.current; if (!c) return;
    let dead = false, raf = 0, cleanup = () => {};
    const pointer = { x: 0, y: 0 };
    const onMove = (e: PointerEvent) => { const r = c.getBoundingClientRect(); pointer.x = ((e.clientX - r.left) / r.width) * 2 - 1; pointer.y = ((e.clientY - r.top) / r.height) * 2 - 1; };
    const onLeave = () => { pointer.x = 0; pointer.y = 0; };
    (async () => {
      const [T, { buildScene, studioEnv }] = await Promise.all([import("three"), import("./scenes")]);
      if (dead) return;
      let renderer: import("three").WebGLRenderer;
      try { renderer = new T.WebGLRenderer({ canvas: c, antialias: true, alpha: true, powerPreference: "high-performance" }); }
      catch { setFailed(true); return; }
      const w = c.clientWidth || 360, h = c.clientHeight || height;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
      renderer.setSize(w, h, false);
      renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
      renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
      renderer.localClippingEnabled = true;
      const scene = new T.Scene(), env = studioEnv(T, renderer); scene.environment = env;
      const cam = new T.PerspectiveCamera(30, w / h, 0.1, 100);
      const key = new T.DirectionalLight(0xfff1dc, 2.0); key.position.set(2.5, 7, 4.5); key.castShadow = true;
      key.shadow.mapSize.set(1024, 1024); key.shadow.radius = 7; key.shadow.bias = -0.0005; key.shadow.normalBias = 0.02;
      Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 24 });
      scene.add(key, new T.HemisphereLight(0xfff8ec, 0x5a4420, 0.35));
      const root = new T.Group(); scene.add(root);
      const scn = buildScene(T, kind, root, cam);
      root.traverse((o) => { if ((o as import("three").Mesh).isMesh && !o.userData.flat) { o.castShadow = !o.userData.noShadow; o.receiveShadow = true; } });
      if (scn.groundY !== undefined) {
        const g = new T.Mesh(new T.PlaneGeometry(16, 16), new T.ShadowMaterial({ opacity: scn.shadow ?? 0.2 }));
        g.rotation.x = -Math.PI / 2; g.position.y = scn.groundY; g.receiveShadow = true; scene.add(g);
      }
      const view = (W: number, H: number) => {
        cam.aspect = W / H;
        if (framing === "center") cam.clearViewOffset(); else cam.setViewOffset(W, H, (framing === "right" ? -1 : 1) * W * 0.21, 0, W, H);
        cam.updateProjectionMatrix();
      };
      view(w, h);
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      const still = () => mq.matches || lowPower();
      let rx = 0, ry = 0, sp = 0, visible = true;
      const t0 = performance.now();
      const frame = (isStill: boolean) => {
        const t = isStill ? (scn.still ?? 2.2) : (performance.now() - t0) / 1000;
        ry += (pointer.x * 0.32 - ry) * 0.05; rx += (pointer.y * 0.1 - rx) * 0.05;
        if (!isStill) { const r = c.getBoundingClientRect(), vh = window.innerHeight || 800; sp += (Math.max(-1, Math.min(1, (r.top + r.height / 2 - vh / 2) / (vh / 2))) - sp) * 0.08; }
        root.rotation.y = (scn.baseY ?? 0) + ry + (isStill ? 0 : Math.sin(t * 0.22) * (scn.spin ?? 0.15)) + sp * (scn.scrollTurn ?? 0.4);
        root.rotation.x = (scn.baseX ?? 0) + rx;
        root.position.y = sp * -0.12;
        scn.update?.(t);
        renderer.render(scene, cam);
      };
      const loop = () => { if (dead) return; if (visible && !still()) frame(false); raf = requestAnimationFrame(loop); };
      const onMq = () => { if (still()) frame(true); };
      mq.addEventListener("change", onMq);
      if (still()) frame(true); else loop();
      const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; }, { threshold: 0.01 }); io.observe(c);
      const ro = new ResizeObserver(() => { const W = c.clientWidth, H = c.clientHeight; if (!W || !H) return; renderer.setSize(W, H, false); view(W, H); if (still()) frame(true); }); ro.observe(c);
      c.addEventListener("pointermove", onMove); c.addEventListener("pointerleave", onLeave);
      cleanup = () => {
        cancelAnimationFrame(raf); io.disconnect(); ro.disconnect(); mq.removeEventListener("change", onMq);
        c.removeEventListener("pointermove", onMove); c.removeEventListener("pointerleave", onLeave);
        scene.traverse((o) => { const m = o as import("three").Mesh; m.geometry?.dispose?.(); const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : []; for (const x of mats) { (x as import("three").MeshStandardMaterial).map?.dispose(); x.dispose(); } });
        env.dispose(); renderer.dispose();
      };
    })().catch(() => setFailed(true));
    return () => { dead = true; cleanup(); };
  }, [kind, framing, height]);
  return (
    <div className={`relative w-full min-w-0 overflow-hidden ${className}`} style={{ height }} aria-hidden={label ? undefined : true}>
      {!failed && <canvas ref={ref} role={label ? "img" : undefined} aria-label={label} className="block h-full w-full max-w-full touch-pan-y" />}
    </div>
  );
}
