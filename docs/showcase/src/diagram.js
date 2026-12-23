// The architecture map: SVG, no library. Pan, zoom, drag, collapse, highlight, inspect; mouse, touch and keyboard.
import { byId, EDGES, LAYERS, NODES, srcUrl, STATUS } from "./architecture.js";
import { $, el, icon, motion, onMotion, watchView } from "./motion.js";

const W = 160, H = 62, GX = 16;
const reach = (id, dir) => EDGES.filter((e) => e[dir] === id);

export function mountDiagram(host, panel) {
  const pos = new Map(), closed = new Set(), view = { x: 0, y: 0, k: 1 };
  let sel = null, mode = "both", full = false;
  // wide: groups of up to six boxes to a row with the name at the left. Narrow: two boxes to a row with the name above.
  const narrow = innerWidth < 760, COLS = narrow ? 2 : 6, LEFT = narrow ? 12 : 176, SPAN = COLS * (W + GX) - GX, FULLW = LEFT + SPAN + (narrow ? 12 : GX), HEAD = narrow ? 48 : 30;
  const svg = el("svg", { class: "map", role: "application", "aria-label": "Map of the Tarazu architecture. Use the arrow keys to move between parts and Enter to read about one." });
  const world = el("g"), gBands = el("g"), gEdges = el("g"), gNodes = el("g"), gPk = el("g");
  svg.append(el("defs", {}, ...["#7d9a8f", "#b87a00", "#12594a"].map((c, i) => el("marker", { id: "ar" + i, viewBox: "0 0 8 8", refX: 7, refY: 4, markerWidth: 7, markerHeight: 7, orient: "auto-start-reverse" }, el("path", { d: "M0 0 8 4 0 8z", fill: c })))), world);
  world.append(gBands, gEdges, gPk, gNodes);
  const tools = el("div", { class: "maptools" });
  const tb = (k, t, f) => el("button", { type: "button", class: "btn", onclick: f, "aria-label": t, title: t }, icon(k));
  const fullB = el("button", { type: "button", class: "btn", onclick: () => toggleFull() }, "Full screen"), foldB = el("button", { type: "button", class: "btn", onclick: () => { const all = closed.size < LAYERS.length; LAYERS.forEach((l) => (all ? closed.add(l.id) : closed.delete(l.id))); layout(); fit(); } }, "Close all groups");
  tools.append(tb("plus", "Zoom in", () => zoom(1.25)), tb("minus", "Zoom out", () => zoom(0.8)), tb("fit", "Fit to screen", () => fit()), foldB, el("button", { type: "button", class: "btn", onclick: () => { pos.clear(); closed.clear(); layout(); fit(); } }, "Reset layout"), fullB);
  host.append(tools, svg);

  const layerOf = (id) => byId.get(id).layer, vis = (id) => (closed.has(layerOf(id)) ? "layer:" + layerOf(id) : id);
  const nodeEl = new Map(), edgeEl = [];
  const at = (id) => pos.get(id);
  function layout() {
    let y = 0;
    for (const l of LAYERS) {
      const list = NODES.filter((n) => n.layer === l.id); l.y = y;
      if (closed.has(l.id)) { l.h = narrow ? 64 : 80; pos.set("layer:" + l.id, narrow ? { x: LEFT, y: y + 6, w: SPAN, h: 52 } : { x: LEFT + SPAN / 2 - 170, y: y + 14, w: 340, h: 52 }); }
      else {
        const rows = Math.ceil(list.length / COLS);
        list.forEach((n, i) => { const row = Math.floor(i / COLS), inRow = Math.min(COLS, list.length - row * COLS), x = LEFT + (SPAN - (inRow * (W + GX) - GX)) / 2 + (i % COLS) * (W + GX), yy = y + HEAD + row * (H + 16); const p = pos.get(n.id); if (!p) pos.set(n.id, { x, y: yy, w: W, h: H }); else if (!p.moved) { p.x = x; p.y = yy; } });
        l.h = HEAD + rows * (H + 16) + (narrow ? 0 : 14);
      }
      y += l.h + (narrow ? 12 : 28);
    }
    foldB.textContent = closed.size < LAYERS.length ? "Close all groups" : "Open all groups";
    draw();
  }
  function box() { let a = 0, b = 0, c = FULLW, d = 0; for (const l of LAYERS) d = Math.max(d, l.y + l.h); for (const [id, p] of pos) if (nodeEl.has(id)) { a = Math.min(a, p.x); b = Math.min(b, p.y); c = Math.max(c, p.x + p.w); d = Math.max(d, p.y + p.h); } return [a, b, c - a, d - b]; }
  function apply() { world.setAttribute("transform", `translate(${view.x} ${view.y}) scale(${view.k})`); }
  function fit() { const r = svg.getBoundingClientRect(), [x, y, w, h] = box(); if (!r.width) return;
    if (narrow && !full) { view.k = r.width / w; svg.style.height = Math.ceil(h * view.k) + "px"; view.x = -x * view.k; view.y = -y * view.k; return apply(); }
    if (!full) svg.style.height = Math.ceil((h * (r.width - 24)) / w + 24) + "px"; else svg.style.height = "";
    const rr = svg.getBoundingClientRect(); view.k = Math.min(1.25, (rr.width - 24) / w, (rr.height - 24) / h); view.x = (r.width - w * view.k) / 2 - x * view.k; view.y = (rr.height - h * view.k) / 2 - y * view.k; apply(); }
  function zoom(f, cx, cy) { const r = svg.getBoundingClientRect(); cx ??= r.width / 2; cy ??= r.height / 2; const k = Math.max(0.2, Math.min(2.5, view.k * f)); f = k / view.k; view.x = cx - (cx - view.x) * f; view.y = cy - (cy - view.y) * f; view.k = k; apply(); }
  function wrap(t, max = 15) { const out = [""]; for (const w of t.split(" ")) { const l = out[out.length - 1]; if (l && (l + " " + w).length > max) out.push(w); else out[out.length - 1] = l ? l + " " + w : w; } return out.slice(0, 2); }

  function draw() {
    gBands.replaceChildren(); gNodes.replaceChildren(); nodeEl.clear();
    for (const l of LAYERS) {
      const shut = closed.has(l.id), g = el("g", { class: "band" + (shut ? " shut" : ""), tabindex: 0, role: "button", "aria-expanded": String(!shut), "aria-label": `${l.name}: ${shut ? "open" : "close"} this group` },
        el("rect", { x: 0, y: l.y, width: FULLW, height: l.h, rx: 18 }), el("text", { x: 20, y: narrow ? l.y + 30 : l.y + l.h / 2 - 2, class: "bandname" }, ...wrap(l.name, narrow ? 40 : 14).map((t, i, a) => el("tspan", { x: 20, dy: i ? 19 : a.length > 1 ? -10 : 0 }, t))), el("text", { x: narrow ? FULLW - 20 : 20, y: narrow ? l.y + 30 : l.y + l.h / 2 + 32, "text-anchor": narrow ? "end" : "start", class: "bandact" }, shut ? "Open" : "Close"));
      const flip = () => { closed.has(l.id) ? closed.delete(l.id) : closed.add(l.id); layout(); };
      let sx = 0, sy = 0; g.addEventListener("pointerdown", (e) => { sx = e.clientX; sy = e.clientY; });
      g.addEventListener("click", (e) => { if (Math.hypot(e.clientX - sx, e.clientY - sy) > 6) return; const p = local(e); if (shut || p.x < LEFT - 6 || (narrow && p.y < l.y + HEAD)) flip(); });
      g.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); flip(); $(`.band:nth-child(${LAYERS.indexOf(l) + 1})`, gBands)?.focus(); } });
      gBands.append(g);
      if (shut) { const p = pos.get("layer:" + l.id), c = NODES.filter((n) => n.layer === l.id).length; const m = el("g", { class: "node group", transform: `translate(${p.x} ${p.y})`, onclick: flip }, el("rect", { width: p.w, height: p.h, rx: 14 }), el("text", { x: p.w / 2, y: 32, "text-anchor": "middle" }, `${l.name}: ${c} parts`)); gNodes.append(m); nodeEl.set("layer:" + l.id, m); }
    }
    for (const n of NODES) {
      if (closed.has(n.layer)) continue;
      const p = at(n.id), lines = wrap(n.name), g = el("g", { class: "node", "data-status": n.status, "data-id": n.id, transform: `translate(${p.x} ${p.y})`, tabindex: n.id === (sel ?? "owner") ? 0 : -1, role: "button", "aria-label": `${n.name}. ${STATUS[n.status]}` },
        el("rect", { width: W, height: H, rx: 14 }), el("text", { x: W / 2, y: H / 2 + (lines.length > 1 ? -4 : 6), "text-anchor": "middle" }, ...lines.map((t, i) => el("tspan", { x: W / 2, dy: i ? 20 : 0 }, t))), n.status !== "working" && el("circle", { cx: W - 13, cy: 13, r: 5 }));
      gNodes.append(g); nodeEl.set(n.id, g); wireNode(g, n);
    }
    drawEdges(); mark();
  }
  function curve(a, b) {
    const ax = a.x + a.w / 2, ay = a.y + a.h / 2, bx = b.x + b.w / 2, by = b.y + b.h / 2;
    if (Math.abs(ay - by) < 46) { const s = bx > ax ? 1 : -1, far = Math.abs(bx - ax) > W + GX + 30, x1 = far ? ax : ax + (s * a.w) / 2, x2 = far ? bx : bx - (s * b.w) / 2; if (!far) return `M${x1} ${ay}L${x2 - s * 2} ${by}`; const top = Math.min(a.y, b.y) - 24; return `M${x1} ${a.y}C${x1} ${top} ${x2} ${top} ${x2} ${b.y - 2}`; }
    const d = by > ay ? 1 : -1, y1 = ay + (d * a.h) / 2, y2 = by - (d * b.h) / 2 - d * 2, m = Math.max(24, Math.abs(y2 - y1) / 2); return `M${ax} ${y1}C${ax} ${y1 + d * m} ${bx} ${y2 - d * m} ${bx} ${y2}`;
  }
  function drawEdges() {
    gEdges.replaceChildren(); edgeEl.length = 0; const seen = new Set();
    for (const e of EDGES) { const f = vis(e.from), t = vis(e.to); if (f === t || seen.has(f + t)) continue; if (f !== e.from || t !== e.to) seen.add(f + t); const p = el("path", { class: "edge", d: curve(at(f), at(t)), "data-from": f, "data-to": t }); gEdges.append(p); edgeEl.push({ e, f, t, p }); }
  }
  function mark() {
    gPk.replaceChildren(); const on = new Set();
    for (const x of edgeEl) { const out = sel && x.f === sel && mode !== "in", inn = sel && x.t === sel && mode !== "out"; x.p.classList.toggle("out", !!out); x.p.classList.toggle("in", !!(inn && !out)); x.p.classList.toggle("dim", !!sel && !out && !inn); if (out || inn) { on.add(x.f); on.add(x.t); gEdges.append(x.p); if (motion.on) gPk.append(packet(x.p, out)); } }
    for (const [id, g] of nodeEl) { g.classList.toggle("sel", id === sel); g.classList.toggle("dim", !!sel && id !== sel && !on.has(id)); if (g.dataset.id) g.setAttribute("tabindex", id === (sel && nodeEl.has(sel) ? sel : [...nodeEl.keys()].find((k) => !k.startsWith("layer:"))) ? 0 : -1); }
  }
  const packet = (p, out) => { const c = el("circle", { r: 5, class: "pk" + (out ? " out" : "") }), m = document.createElementNS("http://www.w3.org/2000/svg", "animateMotion"); m.setAttribute("dur", "1.8s"); m.setAttribute("repeatCount", "indefinite"); m.setAttribute("path", p.getAttribute("d")); c.append(m); return c; };
  onMotion(() => mark()); watchView(svg, (v) => (v ? svg.unpauseAnimations() : svg.pauseAnimations()));

  function choose(id, focus) { sel = id; mark(); inspect(); if (focus) nodeEl.get(id)?.focus({ preventScroll: true }); }
  function inspect() {
    if (!sel) { panel.replaceChildren(el("h3", {}, "Choose a part"), el("p", {}, "Select any box to see what it does, what goes in and out, and where its code is. Drag boxes to rearrange them.")); return; }
    const n = byId.get(sel), rel = (dir, other) => reach(sel, dir).map((e) => el("li", {}, el("button", { type: "button", class: "link", onclick: () => { if (closed.has(layerOf(e[other]))) { closed.delete(layerOf(e[other])); layout(); } choose(e[other]); } }, byId.get(e[other]).name), " ", el("span", {}, e.what)));
    const inn = rel("to", "from"), out = rel("from", "to");
    const seg = el("div", { class: "seg", role: "group", "aria-label": "Which connections to highlight" }, ...[["both", "All"], ["in", "Coming in"], ["out", "Going out"]].map(([m, t]) => el("button", { type: "button", "aria-pressed": String(mode === m), onclick: () => { mode = m; mark(); inspect(); } }, t)));
    panel.replaceChildren(el("h3", { tabindex: -1 }, n.name), el("p", { class: "status", "data-status": n.status }, STATUS[n.status]), el("p", {}, n.purpose),
      el("dl", {}, ...[["Takes in", n.inputs], ["Gives out", n.outputs], ["Built with", n.tech], ["Works offline", n.offline]].flatMap(([a, b]) => [el("dt", {}, a), el("dd", {}, b)])),
      seg, inn.length ? el("div", {}, el("h4", {}, "Coming in"), el("ul", {}, inn)) : null, out.length ? el("div", {}, el("h4", {}, "Going out"), el("ul", {}, out)) : null,
      el("h4", {}, "Source code"), el("ul", { class: "files" }, n.files.map((f) => el("li", {}, el("a", { href: srcUrl(f) }, f)))), el("button", { type: "button", class: "btn", onclick: () => choose(null) }, "Clear selection"));
  }
  const local = (e) => { const r = svg.getBoundingClientRect(); return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k }; };

  function wireNode(g, n) {
    let s = null;
    g.addEventListener("pointerdown", (e) => { if (e.button) return; if (e.pointerType === "touch" && !full) return; e.stopPropagation(); s = { x: e.clientX, y: e.clientY, p: at(n.id), px: at(n.id).x, py: at(n.id).y, moved: false }; g.setPointerCapture(e.pointerId); });
    g.addEventListener("pointermove", (e) => { if (!s) return; const dx = e.clientX - s.x, dy = e.clientY - s.y; if (!s.moved && Math.hypot(dx, dy) < 5) return; s.moved = s.p.moved = true; s.p.x = s.px + dx / view.k; s.p.y = s.py + dy / view.k; move(n.id); });
    const up = () => { if (s?.moved) g.addEventListener("click", (e) => e.stopImmediatePropagation(), { once: true, capture: true }); s = null; };
    g.addEventListener("pointerup", up); g.addEventListener("pointercancel", up);
    g.addEventListener("click", () => choose(sel === n.id ? null : n.id));
    g.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); choose(n.id, true); return; }
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!d) return; e.preventDefault(); const p = at(n.id);
      if (e.shiftKey) { p.moved = true; p.x += d[0] * 20; p.y += d[1] * 20; move(n.id); return; }
      let best = null, bd = 1e9; for (const [id, o] of nodeEl) { if (!o.dataset.id || id === n.id) continue; const q = at(id), dx = q.x - p.x, dy = q.y - p.y, along = dx * d[0] + dy * d[1], side = Math.abs(dx * d[1]) + Math.abs(dy * d[0]); if (along <= 4) continue; const s2 = along + side * 2; if (s2 < bd) { bd = s2; best = id; } }
      if (best) { g.setAttribute("tabindex", -1); const b = nodeEl.get(best); b.setAttribute("tabindex", 0); b.focus({ preventScroll: true }); }
    });
  }
  function move(id) { const p = at(id); nodeEl.get(id).setAttribute("transform", `translate(${p.x} ${p.y})`); for (const x of edgeEl) if (x.f === id || x.t === id) x.p.setAttribute("d", curve(at(x.f), at(x.t))); if (sel) mark(); }

  // pan and pinch. On a phone one finger scrolls the page up and down and moves the map sideways; full screen gives the whole map to the finger.
  const pts = new Map(); let pinch = 0;
  svg.addEventListener("pointerdown", (e) => { pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); pinch = 0; });
  svg.addEventListener("pointermove", (e) => { const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; if (pts.size === 1) { if (!svg.hasPointerCapture(e.pointerId) && Math.hypot(dx, dy) < 4) return; svg.setPointerCapture(e.pointerId); view.x += dx; view.y += dy; apply(); } p.x = e.clientX; p.y = e.clientY; if (pts.size === 2) { const [a, b] = [...pts.values()], d = Math.hypot(a.x - b.x, a.y - b.y), r = svg.getBoundingClientRect(); if (pinch) zoom(d / pinch, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); pinch = d; } });
  for (const t of ["pointerup", "pointercancel", "pointerleave"]) svg.addEventListener(t, (e) => { pts.delete(e.pointerId); pinch = 0; });
  svg.addEventListener("wheel", (e) => { if (!full && !e.ctrlKey && !e.metaKey) return; e.preventDefault(); const r = svg.getBoundingClientRect(); zoom(Math.exp(-e.deltaY * 0.0016), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const frame = host.closest(".mapframe");
  function toggleFull(v = !full) { full = v; frame.classList.toggle("full", full); document.body.classList.toggle("locked", full); fullB.textContent = full ? "Leave full screen" : "Full screen"; requestAnimationFrame(fit); }
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && full) toggleFull(false); });

  if (narrow) { for (const l of ["users", "screens", "logic", "brains", "storage", "sync"]) closed.add(l); }
  layout(); inspect(); fit();
  let lastW = 0; new ResizeObserver(() => { const w = svg.clientWidth; if (w !== lastW) { lastW = w; fit(); } }).observe(svg);
}
