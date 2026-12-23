"use client";
/*
  Login Animation v5 by CodeXr UI (https://codexrui.com), (c) 2026 CodeXr UI. All rights reserved.
  Used in Tarazu under the CodeXr UI License: do not resell, share or publish this source.
  The motion is unchanged; only types and translated labels were added.
*/
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type InputHTMLAttributes, type Ref } from 'react'

export type Phase = 'idle' | 'break' | 'creating' | 'merge' | 'done'
export type Ch = { id: number; ch: string }
type Spring = { x: number; v: number }
type Pt = { x: number; y: number }
type Ball = Pt & { x0: number; y0: number; vx: number; vy: number; wait: number; alive: boolean; o: number; landed: number; squash: number; free?: boolean; hit?: boolean }
type Props = {
  chars: Ch[]; revealId: number | null; level: string; phase: Phase; show: boolean; focused: boolean
  inputProps: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }
  onToggleShow: () => void; onBreakDone: () => void; onMergeDone: () => void
  eyeLabel: string
}
const css = (o: Record<string, string>) => o as CSSProperties

/*
  The password field. Its bottom edge is an SVG line driven by two springs:
  - sag: how far the middle hangs down while the password is weak. Every letter adds weight:
    the line is pulled down a little further, dips past it and settles, like a rope taking a load;
  - drop: how far the right end falls when a weak password is submitted.
  When it breaks, the dots become little balls that fall onto the ramp, roll off the end and drop away.
  When a strong password is accepted, the dots slide together into one and turn into a check.
*/

const H = 46 // height of the box, the line sits on its bottom edge
const RAMP = 38 // how far the right end falls when the field breaks
const G = 2100 // gravity for the falling dots, px/s²
const R = 4 // dot radius

function spring(s: Spring, target: number, k: number, c: number, dt: number) {
  const a = k * (target - s.x) - c * s.v
  s.v += a * dt
  s.x += s.v * dt
}

export default function PasswordField({ chars, revealId, level, phase, show, focused, inputProps, onToggleShow, onBreakDone, onMergeDone, eyeLabel }: Props) {
  const wrap = useRef<HTMLDivElement>(null)
  const path = useRef<SVGPathElement>(null)
  const fill = useRef<SVGPathElement>(null)
  const shiftRef = useRef(0)
  const text = useRef<HTMLDivElement>(null)
  const sag = useRef({ x: 0, v: 0 })
  const drop = useRef({ x: 0, v: 0 })
  const target = useRef({ sag: 0, drop: 0 })
  const count = useRef(0)
  const [parts, setParts] = useState<Ball[]>([])
  const partEls = useRef<(HTMLElement | null)[]>([])
  const [shift, setShift] = useState(0)
  const [merge, setMerge] = useState<number[] | null>(null)

  const weak = level === 'weak' || level === 'common'
  const sagTo = weak && phase === 'idle' ? Math.min(15, 2.5 + chars.length * 0.95) : 0
  const dropTo = phase === 'break' ? RAMP : 0
  useEffect(() => {
    target.current = { sag: sagTo, drop: dropTo }
  }, [sagTo, dropTo])

  // each new letter lands on the line: a downward tug, so it dips past its new depth and bounces back
  useEffect(() => {
    const added = chars.length - count.current
    count.current = chars.length
    if (phase !== 'idle' || !weak) return
    if (added === 1) sag.current.v += 75
    else if (added === -1) sag.current.v -= 35
  }, [chars, phase, weak])

  // the line: one spring loop for the life of the field
  useEffect(() => {
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000)
      last = now
      const t = target.current
      spring(sag.current, t.sag, 190, 11, dt) // a soft, heavy rope: it swings a little before it settles
      // the snap is fast and bouncy, the climb back is slower
      if (t.drop > drop.current.x) spring(drop.current, t.drop, 420, 15, dt)
      else spring(drop.current, t.drop, 110, 15, dt)
      const W = wrap.current?.clientWidth || 300
      const c = 2 * sag.current.x + drop.current.x / 2
      path.current?.setAttribute('d', `M1 ${H} Q ${W / 2} ${H + c} ${W - 1} ${H + drop.current.x}`)
      // the field's floor stretches with the line like a hammock (but never follows the ramp: there it tears off)
      const s = sag.current.x
      fill.current?.setAttribute('d', `M0 ${H} L0 10 Q0 0 10 0 L${W - 10} 0 Q${W} 0 ${W} 10 L${W} ${H} Q ${W / 2} ${H + 2 * s} 0 ${H} Z`)
      // the dots sink with it: most in the middle, where the line hangs lowest
      const row = text.current
      if (row && s > 0.05) {
        for (const el of Array.from(row.children) as HTMLElement[]) {
          const x = 14 - shiftRef.current + el.offsetLeft + el.offsetWidth / 2
          const u = Math.max(0, Math.min(1, x / W))
          el.style.translate = `0 ${(4 * u * (1 - u) * s * 0.8).toFixed(2)}px`
        }
      } else if (row) {
        for (const el of Array.from(row.children) as HTMLElement[]) if (el.style.translate) el.style.translate = ''
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  // keep the caret in view when the dots run past the right edge
  useLayoutEffect(() => {
    const el = text.current
    if (!el) return
    const room = el.parentElement!.clientWidth - 58
    const next = Math.max(0, el.scrollWidth - room)
    shiftRef.current = next
    setShift(next)
  }, [chars, show])

  // where every visible dot sits, relative to the field
  const measure = () => {
    const box = wrap.current!.getBoundingClientRect()
    return [...text.current!.querySelectorAll<HTMLElement>('.pw-dot')]
      .map((d) => {
        const r = d.getBoundingClientRect()
        return { x: r.left + r.width / 2 - box.left, y: r.top + r.height / 2 - box.top }
      })
      .filter((p) => p.x > 4 && p.x < box.width - 4)
  }

  // break: the dots fall onto the ramp, roll off the end and drop away
  useEffect(() => {
    if (phase !== 'break') return
    const pts = measure()
    // a short shiver while the edge strains, then they let go from the right end first, like a chain
    const start: Ball[] = pts.map((p, i) => ({ ...p, x0: p.x, y0: p.y, vx: 0, vy: 0, wait: 0.17 + (pts.length - 1 - i) * 0.026, alive: true, o: 1, landed: -1, squash: 0 }))
    // the card's right wall and the button's top, in the field's own coordinates
    const box = wrap.current!.getBoundingClientRect()
    const card = wrap.current!.closest('form')?.getBoundingClientRect()
    const btn = wrap.current!.closest('form')?.querySelector('[type="submit"]')?.getBoundingClientRect()
    const wall = card ? card.right - box.left - 3 : box.width + 20
    const top = btn ? btn.top - box.top : H + 52
    const btnL = btn ? btn.left - box.left : 0
    const btnR = btn ? btn.right - box.left : box.width
    const kick = requestAnimationFrame(() => setParts(start))
    let raf = 0
    let last = performance.now()
    const t0 = last
    const sim = (now: number) => {
      const dt = Math.min(0.032, (now - last) / 1000)
      last = now
      const W = wrap.current!.clientWidth
      const c = 2 * sag.current.x + drop.current.x / 2
      const d = drop.current.x
      let live = 0
      let onRamp = 0
      start.forEach((p, i) => {
        if (!p.alive) return
        live++
        if (p.wait > 0) {
          p.wait -= dt
          const shake = Math.min(1, (now - t0) / 170) * 1.3
          const el = partEls.current[i]
          if (el) el.style.transform = `translate(${p.x0 - R + (Math.random() - 0.5) * shake}px, ${p.y0 - R + (Math.random() - 0.5) * shake}px)`
          return
        }
        p.vy += G * dt
        p.x += p.vx * dt
        p.y += p.vy * dt
        if (p.x > W) p.free = true // off the end of the ramp for good
        if (!p.free && p.x >= 0 && p.x <= W) {
          const u = p.x / W
          const floor = H + 2 * (1 - u) * u * c + u * u * d - R - 1
          if (p.y >= floor) {
            if (p.vy > 160 && !p.hit) p.squash = Math.min(0.42, p.vy / 1400) // squashes when it lands
            p.hit = true
            p.y = floor
            // slide along the ramp: keep only the speed along its slope
            const slope = (2 * c * (1 - 2 * u) + 2 * u * d) / W
            const len = Math.hypot(1, slope)
            const tx = 1 / len
            const ty = slope / len
            const along = (p.vx * tx + p.vy * ty) * 0.996
            p.vx = along * tx
            p.vy = along * ty
          }
        }
        // off the ramp: hit the card's right wall and hop back onto the button
        if (p.x > wall - R) {
          p.x = wall - R
          p.vx = -Math.max(Math.abs(p.vx) * 0.55, 190 + Math.random() * 60)
          p.vy = -Math.min(Math.abs(p.vy) * 0.25, 40) - 25 - Math.random() * 30
        }
        const overBtn = p.x < btnR + R && p.x > btnL
        if (overBtn && p.free && p.landed < 0 && p.y > top - R + 16) p.alive = false // never draw a dot over the button's face
        if (overBtn && p.y >= top - R && p.y <= top - R + 16) {
          p.y = top - R
          p.vy = Math.abs(p.vy) > 70 ? -Math.abs(p.vy) * 0.34 : 0
          p.vx *= 0.82
          if (p.landed < 0) p.landed = now
        }
        if (p.landed >= 0) {
          p.vx *= Math.pow(0.3, dt) // rolls along the button and slows down
          p.o = Math.max(0, 1 - (now - p.landed - 380) / 450)
          if (p.o <= 0) p.alive = false
        }
        if (p.y > top + 60) p.alive = false // never seen: safety net
        if (!p.free) onRamp++
        const el = partEls.current[i]
        if (el) {
          // stretched along its path when fast, squashed for a moment when it lands
          p.squash *= Math.pow(0.0004, dt)
          const speed = Math.hypot(p.vx, p.vy)
          const ang = Math.atan2(p.vy, p.vx)
          const squashing = p.squash > 0.02
          const s = Math.min(1.6, 1 + speed / 1300)
          const sx = squashing ? 1 + p.squash : s
          const sy = squashing ? 1 - p.squash : 1 / Math.sqrt(s)
          const rot = squashing ? 0 : ang
          el.style.transform = `translate(${p.x - R}px, ${p.y - R}px) rotate(${rot}rad) scale(${sx}, ${sy})`
          el.style.opacity = String(p.o)
        }
      })
      // once every dot has rolled off the end, the line climbs back up
      if (onRamp === 0 && now - t0 > 300) target.current = { ...target.current, drop: 0, sag: 0 }
      else if (now - t0 > 260) target.current = { ...target.current, sag: Math.min(6, onRamp * 0.45) }
      if (live === 0 || now - t0 > 2600) {
        setParts([])
        onBreakDone()
        return
      }
      raf = requestAnimationFrame(sim)
    }
    raf = requestAnimationFrame(sim)
    return () => {
      cancelAnimationFrame(kick)
      cancelAnimationFrame(raf)
    }
  }, [phase]) // eslint-disable-line react-hooks/exhaustive-deps

  // merge: every dot slides to the middle, then they become one check
  useEffect(() => {
    if (phase !== 'merge') return
    const W = wrap.current!.clientWidth
    const box = wrap.current!.getBoundingClientRect()
    const dx = [...text.current!.querySelectorAll<HTMLElement>('.pw-ch')].map((el) => {
      const r = el.getBoundingClientRect()
      return W / 2 - (r.left + r.width / 2 - box.left)
    })
    const id = requestAnimationFrame(() => setMerge(dx))
    const done = setTimeout(onMergeDone, 1120)
    return () => {
      cancelAnimationFrame(id)
      clearTimeout(done)
    }
  }, [phase]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (phase === 'idle') {
      const id = requestAnimationFrame(() => setMerge(null))
      return () => cancelAnimationFrame(id)
    }
  }, [phase])

  const tone = phase === 'break' ? 'bad' : level === 'strong' ? 'good' : weak ? 'bad' : 'plain'
  return (
    <div className="pw" ref={wrap} data-tone={tone} data-phase={phase} data-show={show} data-focus={focused}>
      <svg className="pw-fill" width="100%" height={H + 30} aria-hidden="true">
        <path ref={fill} d={`M0 ${H} L0 0 L300 0 L300 ${H} Z`} />
      </svg>
      <div className="pw-box">
        <div className="pw-clip">
          <div className="pw-text" ref={text} style={{ transform: `translateX(${-shift}px)` }} aria-hidden="true">
            {chars.map((c, i) => (
              <span
                key={c.id}
                className={'pw-ch' + (show || c.id === revealId ? ' open' : '') + (merge ? ' gather' : '')}
                style={merge ? css({ '--dx': `${merge[i]}px`, '--d': `${Math.min(i * 14, 210)}ms` }) : undefined}
              >
                <b className="pw-letter">{c.ch === ' ' ? ' ' : c.ch}</b>
                <i className="pw-dot" />
              </span>
            ))}
            <span className="pw-caret" />
          </div>
        </div>
        <input {...inputProps} />
        <button type="button" className="pw-eye" onClick={onToggleShow} aria-label={eyeLabel} aria-pressed={show} disabled={phase !== 'idle'}>
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
            <circle cx="12" cy="12" r="2.8" />
            {!show && <path d="M4 20 20 4" />}
          </svg>
        </button>
        {(phase === 'merge' || phase === 'done') && <span className="pw-core" aria-hidden="true" />}
        {phase === 'done' && (
          <span className="pw-burst" aria-hidden="true">
            <span className="pw-ring" />
            <span className="pw-ring two" />
            {Array.from({ length: 10 }, (_, k) => (
              <i key={k} style={css({ '--a': `${k * 36 + 18}deg`, '--r': `${k % 2 ? 26 : 34}px` })} />
            ))}
          </span>
        )}
        {phase === 'done' && <span className="pw-sweep" aria-hidden="true" />}
        {phase === 'done' && (
          <span className="pw-check" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24">
              <circle cx="12" cy="12" r="11" />
              <path d="M7.2 12.4l3.1 3.1 6.5-6.7" />
            </svg>
          </span>
        )}
      </div>
      <svg className="pw-line" width="100%" height={H + 160} aria-hidden="true">
        <path ref={path} d={`M1 ${H} L 300 ${H}`} />
      </svg>
      {phase === 'break' && (
        <span className="pw-snap" aria-hidden="true">
          {Array.from({ length: 7 }, (_, k) => (
            <i key={k} style={css({ '--a': `${-70 + k * 24}deg`, '--r': `${14 + (k % 3) * 6}px` })} />
          ))}
        </span>
      )}
      <div className="pw-fx" aria-hidden="true">
        {parts.map((p, i) => (
          <i key={i} ref={(el) => { partEls.current[i] = el }} style={{ transform: `translate(${p.x - R}px, ${p.y - R}px)` }} />
        ))}
      </div>
    </div>
  )
}
