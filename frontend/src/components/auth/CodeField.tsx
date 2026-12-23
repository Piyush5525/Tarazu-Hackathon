/*
  The 6-digit login code field. Adapted from "Login Animation v5" by CodeXr UI (https://codexrui.com), © 2026 CodeXr UI.
  Licensed to the owner of this project under the CodeXr UI License: use in this app only;
  do not resell, share or publish this source (for example in a public repository).
  Changes: TypeScript, digits only, the box is sized for a code, the "waiting" sag is gold (red only for a wrong code),
  and a safety timer so a stalled clock can never leave the field stuck.

  Its bottom edge is an SVG line driven by two springs:
  - sag: how far the middle hangs while the code is not complete; every digit adds weight, like a rope taking a load;
  - drop: how far the right end falls when a wrong or short code is submitted.
  On a wrong code the dots fall onto the ramp, roll off the end and drop away.
  On the right code the dots slide together into one and turn into a check.
*/
import { useEffect, useLayoutEffect, useRef, useState, type InputHTMLAttributes, type Ref } from "react";

export type CodePhase = "idle" | "break" | "merge" | "done";
export type CodeChar = { id: number; ch: string };
type Part = { x: number; y: number; x0: number; y0: number; vx: number; vy: number; wait: number; alive: boolean; o: number; landed: number; squash: number; free?: boolean; hit?: boolean };

const H = 52;     // height of the box; the line sits on its bottom edge
const RAMP = 38;  // how far the right end falls when the field breaks
const G = 2100;   // gravity for the falling dots, px/s²
const R = 5;      // dot radius

function spring(s: { x: number; v: number }, target: number, k: number, c: number, dt: number) {
  const a = k * (target - s.x) - c * s.v;
  s.v += a * dt; s.x += s.v * dt;
}

export default function CodeField({ chars, revealId, full, phase, show, focused, inputProps, onToggleShow, onBreakDone, onMergeDone, showLabel, hideLabel }: {
  chars: CodeChar[]; revealId: number | null; full: boolean; phase: CodePhase; show: boolean; focused: boolean;
  inputProps: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> };
  onToggleShow: () => void; onBreakDone: () => void; onMergeDone: () => void; showLabel: string; hideLabel: string;
}) {
  const wrap = useRef<HTMLDivElement>(null), path = useRef<SVGPathElement>(null), fill = useRef<SVGPathElement>(null), text = useRef<HTMLDivElement>(null);
  const shiftRef = useRef(0);
  const sag = useRef({ x: 0, v: 0 }), drop = useRef({ x: 0, v: 0 }), target = useRef({ sag: 0, drop: 0 }), count = useRef(0);
  const [parts, setParts] = useState<Part[]>([]);
  const partEls = useRef<(HTMLElement | null)[]>([]);
  const [shift, setShift] = useState(0);
  const [merge, setMerge] = useState<number[] | null>(null);

  const waiting = !full && chars.length > 0;
  const sagTo = waiting && phase === "idle" ? Math.min(15, 2.5 + chars.length * 1.6) : 0;
  const dropTo = phase === "break" ? RAMP : 0;
  useEffect(() => { target.current = { sag: sagTo, drop: dropTo }; }, [sagTo, dropTo]);

  // each new digit lands on the line: a downward tug, so it dips past its new depth and bounces back
  useEffect(() => {
    const added = chars.length - count.current;
    count.current = chars.length;
    if (phase !== "idle" || !waiting) return;
    if (added === 1) sag.current.v += 75; else if (added === -1) sag.current.v -= 35;
  }, [chars, phase, waiting]);

  // the line: one spring loop for the life of the field
  useEffect(() => {
    let raf = 0, last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      const t = target.current;
      spring(sag.current, t.sag, 190, 11, dt);
      if (t.drop > drop.current.x) spring(drop.current, t.drop, 420, 15, dt); else spring(drop.current, t.drop, 110, 15, dt);
      const W = wrap.current?.clientWidth || 300;
      const c = 2 * sag.current.x + drop.current.x / 2;
      path.current?.setAttribute("d", `M1 ${H} Q ${W / 2} ${H + c} ${W - 1} ${H + drop.current.x}`);
      const s = sag.current.x;
      fill.current?.setAttribute("d", `M0 ${H} L0 10 Q0 0 10 0 L${W - 10} 0 Q${W} 0 ${W} 10 L${W} ${H} Q ${W / 2} ${H + 2 * s} 0 ${H} Z`);
      const row = text.current;
      if (row && s > 0.05) {
        for (const el of Array.from(row.children) as HTMLElement[]) {
          const x = 16 - shiftRef.current + el.offsetLeft + el.offsetWidth / 2;
          const u = Math.max(0, Math.min(1, x / W));
          el.style.translate = `0 ${(4 * u * (1 - u) * s * 0.8).toFixed(2)}px`;
        }
      } else if (row) for (const el of Array.from(row.children) as HTMLElement[]) if (el.style.translate) el.style.translate = "";
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  useLayoutEffect(() => {
    const el = text.current; if (!el?.parentElement) return;
    const next = Math.max(0, el.scrollWidth - (el.parentElement.clientWidth - 58));
    shiftRef.current = next; setShift(next);
  }, [chars, show]);

  const measure = () => {
    const box = wrap.current!.getBoundingClientRect();
    return Array.from(text.current!.querySelectorAll(".pw-dot")).map((d) => { const r = d.getBoundingClientRect(); return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top }; })
      .filter((p) => p.x > 4 && p.x < box.width - 4);
  };

  // break: the dots fall onto the ramp, roll off the end and drop away
  useEffect(() => {
    if (phase !== "break") return;
    const pts = measure();
    const start: Part[] = pts.map((p, i) => ({ ...p, x0: p.x, y0: p.y, vx: 0, vy: 0, wait: 0.17 + (pts.length - 1 - i) * 0.026, alive: true, o: 1, landed: -1, squash: 0 }));
    const box = wrap.current!.getBoundingClientRect();
    const form = wrap.current!.closest("form");
    const card = form?.getBoundingClientRect(), btn = form?.querySelector('[type="submit"]')?.getBoundingClientRect();
    const wall = card ? card.right - box.left - 3 : box.width + 20;
    const top = btn ? btn.top - box.top : H + 52, btnL = btn ? btn.left - box.left : 0, btnR = btn ? btn.right - box.left : box.width;
    const kick = requestAnimationFrame(() => setParts(start));
    let raf = 0, last = performance.now(), finished = false;
    const t0 = last;
    const finish = () => { if (finished) return; finished = true; setParts([]); onBreakDone(); };
    const safety = setTimeout(finish, 3000); // a stalled clock must never leave the field broken
    const sim = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000); last = now;
      const W = wrap.current?.clientWidth ?? 300, c = 2 * sag.current.x + drop.current.x / 2, d = drop.current.x;
      let live = 0, onRamp = 0;
      start.forEach((p, i) => {
        if (!p.alive) return;
        live++;
        const el = partEls.current[i];
        if (p.wait > 0) {
          p.wait -= dt;
          const shake = Math.min(1, (now - t0) / 170) * 1.3;
          if (el) el.style.transform = `translate(${p.x0 - R + (Math.random() - 0.5) * shake}px, ${p.y0 - R + (Math.random() - 0.5) * shake}px)`;
          return;
        }
        p.vy += G * dt; p.x += p.vx * dt; p.y += p.vy * dt;
        if (p.x > W) p.free = true;
        if (!p.free && p.x >= 0 && p.x <= W) {
          const u = p.x / W, floor = H + 2 * (1 - u) * u * c + u * u * d - R - 1;
          if (p.y >= floor) {
            if (p.vy > 160 && !p.hit) p.squash = Math.min(0.42, p.vy / 1400);
            p.hit = true; p.y = floor;
            const slope = (2 * c * (1 - 2 * u) + 2 * u * d) / W, len = Math.hypot(1, slope), tx = 1 / len, ty = slope / len;
            const along = (p.vx * tx + p.vy * ty) * 0.996;
            p.vx = along * tx; p.vy = along * ty;
          }
        }
        if (p.x > wall - R) { p.x = wall - R; p.vx = -Math.max(Math.abs(p.vx) * 0.55, 190 + Math.random() * 60); p.vy = -Math.min(Math.abs(p.vy) * 0.25, 40) - 25 - Math.random() * 30; }
        const overBtn = p.x < btnR + R && p.x > btnL;
        if (overBtn && p.free && p.landed < 0 && p.y > top - R + 16) p.alive = false;
        if (overBtn && p.y >= top - R && p.y <= top - R + 16) { p.y = top - R; p.vy = Math.abs(p.vy) > 70 ? -Math.abs(p.vy) * 0.34 : 0; p.vx *= 0.82; if (p.landed < 0) p.landed = now; }
        if (p.landed >= 0) { p.vx *= Math.pow(0.3, dt); p.o = Math.max(0, 1 - (now - p.landed - 380) / 450); if (p.o <= 0) p.alive = false; }
        if (p.y > top + 60) p.alive = false;
        if (!p.free) onRamp++;
        if (el) {
          p.squash *= Math.pow(0.0004, dt);
          const speed = Math.hypot(p.vx, p.vy), ang = Math.atan2(p.vy, p.vx), squashing = p.squash > 0.02, s = Math.min(1.6, 1 + speed / 1300);
          const sx = squashing ? 1 + p.squash : s, sy = squashing ? 1 - p.squash : 1 / Math.sqrt(s), rot = squashing ? 0 : ang;
          el.style.transform = `translate(${p.x - R}px, ${p.y - R}px) rotate(${rot}rad) scale(${sx}, ${sy})`;
          el.style.opacity = String(p.o);
        }
      });
      if (onRamp === 0 && now - t0 > 300) target.current = { ...target.current, drop: 0, sag: 0 };
      else if (now - t0 > 260) target.current = { ...target.current, sag: Math.min(6, onRamp * 0.45) };
      if (live === 0 || now - t0 > 2600) { finish(); return; }
      raf = requestAnimationFrame(sim);
    };
    raf = requestAnimationFrame(sim);
    return () => { cancelAnimationFrame(kick); cancelAnimationFrame(raf); clearTimeout(safety); };
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // merge: every dot slides to the middle, then they become one check
  useEffect(() => {
    if (phase !== "merge") return;
    const W = wrap.current!.clientWidth, box = wrap.current!.getBoundingClientRect();
    const dx = Array.from(text.current!.querySelectorAll(".pw-ch")).map((el) => { const r = el.getBoundingClientRect(); return W / 2 - (r.left + r.width / 2 - box.left); });
    const id = requestAnimationFrame(() => setMerge(dx));
    const done = setTimeout(onMergeDone, 1120);
    return () => { cancelAnimationFrame(id); clearTimeout(done); };
  }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (phase === "idle") { const id = requestAnimationFrame(() => setMerge(null)); return () => cancelAnimationFrame(id); } }, [phase]);

  const tone = phase === "break" ? "bad" : full ? "good" : waiting ? "wait" : "plain";
  return (
    <div className="pw" ref={wrap} data-tone={tone} data-phase={phase} data-show={show} data-focus={focused}>
      <svg className="pw-fill" width="100%" height={H + 30} aria-hidden="true"><path ref={fill} d={`M0 ${H} L0 0 L300 0 L300 ${H} Z`} /></svg>
      <div className="pw-box">
        <div className="pw-clip">
          <div className="pw-text" ref={text} style={{ transform: `translateX(${-shift}px)` }} aria-hidden="true">
            {chars.map((c, i) => (
              <span key={c.id} className={"pw-ch" + (show || c.id === revealId ? " open" : "") + (merge ? " gather" : "")}
                style={merge ? ({ "--dx": `${merge[i]}px`, "--d": `${Math.min(i * 14, 210)}ms` } as React.CSSProperties) : undefined}>
                <b className="pw-letter">{c.ch}</b><i className="pw-dot" />
              </span>
            ))}
            <span className="pw-caret" />
          </div>
        </div>
        <input {...inputProps} />
        <button type="button" className="pw-eye" onClick={onToggleShow} aria-label={show ? hideLabel : showLabel} aria-pressed={show} disabled={phase !== "idle"}>
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.8" />{!show && <path d="M4 20 20 4" />}
          </svg>
        </button>
        {(phase === "merge" || phase === "done") && <span className="pw-core" aria-hidden="true" />}
        {phase === "done" && (
          <span className="pw-burst" aria-hidden="true"><span className="pw-ring" /><span className="pw-ring two" />
            {Array.from({ length: 10 }, (_, k) => <i key={k} style={{ "--a": `${k * 36 + 18}deg`, "--r": `${k % 2 ? 26 : 34}px` } as React.CSSProperties} />)}
          </span>
        )}
        {phase === "done" && <span className="pw-sweep" aria-hidden="true" />}
        {phase === "done" && <span className="pw-check" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28"><circle cx="12" cy="12" r="11" /><path d="M7.2 12.4l3.1 3.1 6.5-6.7" /></svg></span>}
      </div>
      <svg className="pw-line" width="100%" height={H + 160} aria-hidden="true"><path ref={path} d={`M1 ${H} L 300 ${H}`} /></svg>
      {phase === "break" && <span className="pw-snap" aria-hidden="true">{Array.from({ length: 7 }, (_, k) => <i key={k} style={{ "--a": `${-70 + k * 24}deg`, "--r": `${14 + (k % 3) * 6}px` } as React.CSSProperties} />)}</span>}
      <div className="pw-fx" aria-hidden="true">
        {parts.map((p, i) => <i key={i} ref={(el) => { partEls.current[i] = el; }} style={{ transform: `translate(${p.x - R}px, ${p.y - R}px)` }} />)}
      </div>
    </div>
  );
}
