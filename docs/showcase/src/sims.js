// The four replays: follow a transaction, offline sync, Tara, and nearest date first. Figures come from demo-data.json, which the real code wrote.
import data from "./demo-data.json";
import { srcUrl } from "./architecture.js";
import { $, el, motion, onMotion, Player } from "./motion.js";

const rs = (n) => (n < 0 ? "-" : "") + "₹" + Math.abs(n).toLocaleString("en-IN"), WORD = { 2: "2 packets", 5: "5 packets" };

// ---------- follow a transaction ----------
const SPOTS = { person: ["Person", 0, 1], screen: ["Screen", 1, 1], tara: ["Tara", 1, 0], reader: ["Barcode reader", 1, 2], commands: ["Shop commands", 2, 1], batches: ["Batches", 2, 2], preview: ["Preview and Yes", 2, 0], rights: ["Permission rules", 3, 0], log: ["Entry log", 3, 1], book: ["The book", 4, 1], report: ["Report", 4, 2], sync: ["Sync loop", 4, 0], server: ["Shop computer", 5, 0], helper: ["Other phone", 5, 1] };
const WIRES = [["person", "screen"], ["person", "tara"], ["screen", "commands"], ["screen", "reader"], ["reader", "commands"], ["tara", "commands"], ["batches", "commands"], ["commands", "preview"], ["preview", "rights"], ["rights", "log"], ["log", "book"], ["book", "report"], ["log", "sync"], ["sync", "server"], ["server", "helper"], ["book", "batches"]];
const T = data.transactions, last = [
  ["log>book", "book", "The book is worked out again from all entries.", "after"], ["book>report", "report", "The report on this phone updates. No connection is needed.", "after"],
  ["log>sync", "sync", "The entry waits for the sync loop. If there is no network it keeps trying.", "after"], ["sync>server", "server", "The shop computer checks who wrote it, its number and the role, then stores it once.", "after"], ["server>helper", "helper", "The other phone pulls the entry and works out the same book.", "after"]];
const save = (what, kind) => [["commands>preview", "preview", `The person reads it back: ${what}. Nothing is saved yet.`, "before"], ["preview>rights", "rights", "The person presses Yes. The rules check that this role may do it.", "before"], ["rights>log", "log", `One ${kind} entry is numbered and stored on this phone.`, "before"], ...last];
const pick = (t) => ["person>screen", "screen", t, "before"], cmd = (t) => ["screen>commands", "commands", t, "before"];
export const OPS = {
  cash: ["Cash sale", [pick("The shopkeeper picks Maggi, 2 packets, and Cash."), cmd("Shop commands price it in whole paise: 2 at ₹10 is ₹20."), ...save("2 Maggi, ₹20, cash", "SALE")]],
  upi: ["UPI sale", [pick("The shopkeeper picks 5 packets and UPI."), ["screen>commands", "screen", "Tarazu asks: did the money arrive in your UPI app? No bank is contacted.", "before"], cmd("Yes is recorded as the shopkeeper's word: 5 at ₹10 is ₹50."), ...save("5 Maggi, ₹50, UPI", "SALE")]],
  udhaar: ["Udhaar sale", [pick("The shopkeeper picks 2 packets, Udhaar, and the customer Ramesh."), cmd("Udhaar needs a customer. The due will go from ₹1,000 to ₹1,020."), ...save("2 Maggi on udhaar for Ramesh, ₹20", "SALE")]],
  repayment: ["Repayment", [pick("Ramesh pays ₹300. The shopkeeper picks Payment received."), cmd("A repayment is not a sale. It moves no stock."), ...save("₹300 from Ramesh in cash", "PAYMENT")]],
  stock: ["Stock arrives", [pick("24 packets arrive, with a batch number and a date."), cmd("The date is checked. Stock and batch go into one entry, so they cannot disagree."), ...save("24 Maggi, batch M24, June 2027", "STOCK_IN")]],
  return: ["Return", [pick("A customer brings back 2 of the 5 packets from an earlier cash bill."), cmd("Never more than was sold. Money back is ₹20 at the original price."), ["commands>preview", "preview", "The person reads back: 2 returned, ₹20 to give back.", "before"], ["preview>rights", "rights", "A helper may give money back only if the owner allows it, up to the owner's limit.", "before"], ["rights>log", "log", "Two entries: a REVERSAL of the old bill and a new SALE for the 3 kept. The old bill stays in history.", "before"], ...last]],
  barcode: ["Barcode scan", [pick("The shopkeeper scans an unknown packet: 8901491002905."), ["screen>reader", "reader", "The reader finds an EAN-13 code and its check digit is right.", "before"], ["reader>commands", "commands", "The product list on the phone suggests a name: Kurkure. The person sets the price, ₹20, and 12 packets.", "before"], ["commands>preview", "preview", "The person confirms the item. A suggestion is never saved by itself.", "before"], ["preview>rights", "rights", "The rules check that this role may add items.", "before"], ["rights>log", "log", "Three entries: the item, its barcode link and the stock.", "before"], ...last]],
  tara: ["Tara command", [["person>tara", "tara", "The shopkeeper types: Ramesh ko 2 packet Maggi udhaar de do.", "before"], ["tara>commands", "commands", "Fixed rules find the customer, item, quantity and Udhaar. No language model is used.", "before"], ...save("2 Maggi on udhaar for Ramesh, ₹20", "SALE")]],
};
export function mountTransactions(root) {
  const stage = $(".stage", root), list = $(".choices", root), say = $(".say", root), figs = $(".figs", root), narrow = innerWidth < 760; let key = "udhaar";
  const CW = narrow ? 114 : 150, CH = 56, SX = narrow ? 124 : 186, SY = narrow ? 80 : 112, xy = (id) => { const [, a, b] = SPOTS[id]; return narrow ? [b * SX, a * SY] : [a * SX, b * SY]; };
  const w = narrow ? 2 * SX + CW : 5 * SX + CW, h = narrow ? 5 * SY + CH : 2 * SY + CH, svg = el("svg", { viewBox: `-8 -8 ${w + 16} ${h + 16}`, class: "flow", role: "img", "aria-label": "The parts a transaction passes through" }), gw = el("g"), gn = el("g"), gp = el("g"); svg.append(gw, gp, gn); stage.append(svg);
  const split = (t) => { const i = t.lastIndexOf(" "); return narrow && t.length > 11 && i > 0 ? [el("tspan", { x: CW / 2, dy: -9 }, t.slice(0, i)), el("tspan", { x: CW / 2, dy: 18 }, t.slice(i + 1))] : [t]; };
  const wires = new Map(), spots = new Map();
  for (const [a, b] of WIRES) { const [ax, ay] = xy(a), [bx, by] = xy(b), x1 = ax + CW / 2, y1 = ay + CH / 2, x2 = bx + CW / 2, y2 = by + CH / 2, p = el("path", { class: "wire", d: `M${x1} ${y1}L${x2} ${y2}` }); gw.append(p); wires.set(a + ">" + b, p); }
  for (const id in SPOTS) { const [x, y] = xy(id), g = el("g", { class: "spot", transform: `translate(${x} ${y})` }, el("rect", { width: CW, height: CH, rx: 14 }), el("text", { x: CW / 2, y: CH / 2 + 5, "text-anchor": "middle" }, ...split(SPOTS[id][0]))); gn.append(g); spots.set(id, g); }
  const pl = new Player($(".controls", root), { label: "Transaction controls", onStep(i, speed) {
    const steps = OPS[key][1], s = steps[i], used = new Set(steps.slice(0, i + 1).map((x) => x[1])), d = T[key === "tara" ? "udhaar" : key]; used.add("person");
    for (const [id, g] of spots) { g.classList.toggle("now", id === s[1]); g.classList.toggle("done", used.has(id) && id !== s[1]); }
    for (const [id, p] of wires) { p.classList.toggle("now", id === s[0]); p.classList.toggle("done", steps.slice(0, i).some((x) => x[0] === id)); }
    gp.replaceChildren(); const wp = wires.get(s[0]); if (wp && motion.on) { const c = el("circle", { r: 8, class: "pk" }); gp.append(c); const L = wp.getTotalLength(), t0 = performance.now(), run = (t) => { const k = Math.min(1, (t - t0) / (900 / speed)), q = wp.getPointAtLength(L * (1 - (1 - k) ** 3)); c.setAttribute("cx", q.x); c.setAttribute("cy", q.y); if (k < 1 && c.isConnected) requestAnimationFrame(run); }; requestAnimationFrame(run); }
    say.textContent = s[2]; const now = d[s[3]], was = d.before, other = i === steps.length - 1 ? d.helperAfter : d.helperBefore, wait = i < steps.findIndex((x) => x[1] === "log") ? 0 : i >= steps.findIndex((x) => x[1] === "server") ? 0 : d.events.length;
    const row = (n, a, b) => el("div", { class: a !== b ? "chg" : "" }, el("dt", {}, n), el("dd", {}, b));
    figs.replaceChildren(row("Maggi in stock", String(was.stock), String(now.stock)), row("Ramesh owes", rs(was.due), rs(now.due)), row("Sales today", rs(was.sales), rs(now.sales)), row("Waiting to sync", "0", String(wait)), row("Stock on the other phone", String(d.helperBefore.stock), String(other.stock)));
  } });
  const set = (k) => { key = k; for (const b of list.children) b.setAttribute("aria-pressed", String(b.dataset.k === k)); pl.load(OPS[k][1].length); };
  for (const k in OPS) list.append(el("button", { type: "button", "data-k": k, onclick: () => { set(k); if (motion.on) pl.play(); } }, OPS[k][0])); set(key);
}

// ---------- offline sync ----------
export const SCENES = { online: "Both phones online", helperOffline: "Owner online, helper offline", ownerOffline: "Owner offline, helper online", bothOffline: "Both phones offline", reconnect: "Phones reconnect", serverDown: "Shop computer off", conflict: "Two different counts" };
export function mountSync(root) {
  const stage = $(".stage", root), list = $(".choices", root), say = $(".say", root); let key = "reconnect";
  const card = (id, name) => { const c = el("div", { class: "peer", "data-id": id }, el("h4", {}, name), el("p", { class: "net" }), el("dl")); return c; };
  const own = card("owner", "Owner's phone"), hel = card("helper", "Helper's phone"), srv = card("server", "Shop computer"), svg = el("svg", { class: "links", viewBox: "0 0 100 100", preserveAspectRatio: "none", "aria-hidden": "true" }), dots = el("div", { class: "dots", "aria-hidden": "true" }); stage.append(svg, dots, own, srv, hel);
  const mid = (n) => { const a = stage.getBoundingClientRect(), b = n.getBoundingClientRect(); return [b.left - a.left + b.width / 2, b.top - a.top + b.height / 2]; };
  let rows = data.sync[key], cur = rows[0];
  const wires = () => { const a = stage.getBoundingClientRect(); svg.setAttribute("viewBox", `0 0 ${a.width} ${a.height}`); const s = mid(srv); svg.replaceChildren(...[[own, cur.owner], [hel, cur.helper]].map(([n, p]) => { const q = mid(n), ok = p.online && cur.server; return el("path", { d: `M${q[0]} ${q[1]}L${s[0]} ${s[1]}`, class: ok ? "ok" : "cut" }); })); };
  const fly = (path, speed) => { const [a, b] = path.split(">").map((k) => mid({ owner: own, helper: hel, server: srv }[k])); for (let i = 0; i < 3; i++) { const d = el("i"); dots.append(d); const an = d.animate([{ transform: `translate(${a[0]}px,${a[1]}px)`, opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.85 }, { transform: `translate(${b[0]}px,${b[1]}px)`, opacity: 0 }], { duration: 1000 / speed, delay: (i * 160) / speed, fill: "both", easing: "ease-in-out" }); an.onfinish = () => d.remove(); } };
  const fill = (n, p, wait) => { $(".net", n).textContent = p.online ? "Online" : "Offline"; n.dataset.net = p.online ? "on" : "off"; $("dl", n).replaceChildren(...[["Maggi in stock", p.stock], ["Ramesh owes", rs(p.due)], ["Sales today", rs(p.sales)], ["Waiting to sync", wait]].flatMap(([a, b]) => [el("dt", {}, a), el("dd", { class: a === "Waiting to sync" && b ? "hot" : "" }, String(b))])); };
  const pl = new Player($(".controls", root), { label: "Sync controls", onStep(i, speed) {
    cur = rows[i]; fill(own, cur.owner, cur.owner.pending); fill(hel, cur.helper, cur.helper.pending); srv.dataset.net = cur.server ? "on" : "off"; $(".net", srv).textContent = cur.server ? "Running" : "Switched off"; $("dl", srv).replaceChildren(el("dt", {}, "Entries stored"), el("dd", {}, String(cur.stored)));
    const same = ["stock", "due", "sales"].every((k) => cur.owner[k] === cur.helper[k]), c = cur.conflicts[0]; stage.dataset.state = c ? "conflict" : same ? "same" : "differ";
    say.replaceChildren(el("p", {}, cur.what), el("p", { class: "verdict" }, c ? `Waiting for the owner: ${c.proposals.map((p) => `${p.by} says ${p.value}`).join(", ")}.` : same ? "Both phones show the same book." : "The two phones differ for now.")); wires(); dots.replaceChildren(); if (motion.on) cur.packets.forEach((p, j) => setTimeout(() => fly(p, speed), (j * 350) / speed));
  } });
  const set = (k) => { key = k; rows = data.sync[k]; for (const b of list.children) b.setAttribute("aria-pressed", String(b.dataset.k === k)); pl.load(rows.length); };
  for (const k in SCENES) list.append(el("button", { type: "button", "data-k": k, onclick: () => { set(k); if (motion.on) pl.play(); } }, SCENES[k])); set(key); new ResizeObserver(wires).observe(stage);
}

// ---------- Tara ----------
const STAGES = ["Check the words", "Safety check", "Names, numbers and payment", "Ask if something is missing", "Preview from the ledger", "Person presses Yes", "Saved once"];
const EX = { complete: "A full sentence", missingQty: "No quantity", missingMode: "No payment mode", twoPeople: "Two people with one name", question: "A question", refused: "Do not sell", bengaliRead: "Bengali question", bengaliWrite: "Bengali sale" };
export function mountTara(root) {
  const list = $(".choices", root), chat = $(".chat", root), rail = $(".rail", root), spoken = $("input", root); let key = "complete", script = [];
  const lis = STAGES.map((s) => el("li", {}, s)); rail.append(...lis);
  const bubble = (who, ...k) => el("div", { class: "msg " + who }, ...k);
  function build() {
    const d = data.tara[key], out = []; const add = (stage, node, quiet) => out.push({ stage, node, quiet });
    d.turns.forEach((t, i) => {
      add(null, bubble("me", t.said)); if (spoken.checked) add(0, bubble("sys", "The recognised words are shown first. The person corrects them and presses Send."));
      add(1, null); if (t.kind === "refusal") return add(1, bubble("ta", t.text.en), true);
      add(2, null); if (t.kind === "question") return add(3, bubble("ta", t.text.en, t.options ? el("span", { class: "opts" }, t.options.map((o) => el("b", {}, o.label))) : null));
      if (t.kind === "answer") { const c = t.data.numbers.customer ?? t.data.numbers.owing[0]; return add(4, bubble("ta", `${c.name} owes ${rs(c.duePaise / 100)}. This is read from the book. Nothing is changed.`)); }
      const p = t.preview, n = p.numbers; add(4, bubble("ta card", el("strong", {}, "Is this right?"), ...p.lines.map((l) => el("span", {}, `${l.qtyBase} ${l.name}, ${rs(l.linePaise / 100)}`)), el("span", {}, n.payMethod === "udhaar" ? `Udhaar. Due goes from ${rs(n.dueBeforePaise / 100)} to ${rs(n.dueAfterPaise / 100)}` : `Paid in ${n.payMethod}`), el("em", {}, "Nothing is saved yet.")));
      void i;
    });
    if (d.saved) { add(5, bubble("me", "Yes, save")); add(6, bubble("ta", `Saved. Maggi in stock: ${d.saved.before.stock} to ${d.saved.after.stock}. Pressing Yes again saves nothing more.`)); }
    script = out; pl.load(out.length);
  }
  const pl = new Player($(".controls", root), { label: "Tara controls", onStep(i) {
    chat.replaceChildren(...script.slice(0, i + 1).map((s) => s.node).filter(Boolean)); chat.scrollTop = chat.scrollHeight; const done = new Set(script.slice(0, i).map((s) => s.stage)), now = script[i]?.stage;
    lis.forEach((l, j) => { l.classList.toggle("now", j === now); l.classList.toggle("done", done.has(j) && j !== now); l.hidden = j === 0 && !spoken.checked; if (j === now) l.setAttribute("aria-current", "step"); else l.removeAttribute("aria-current"); });
  } });
  spoken.addEventListener("change", () => { build(); if (motion.on) pl.play(); });
  const set = (k) => { key = k; for (const b of list.children) b.setAttribute("aria-pressed", String(b.dataset.k === k)); build(); };
  for (const k in EX) list.append(el("button", { type: "button", "data-k": k, onclick: () => { set(k); if (motion.on) pl.play(); } }, EX[k])); set(key); pl.go(script.length - 1);
}

// ---------- pipelines that draw themselves as they are scrolled to ----------
export function mountPipe(node, steps) {
  const ol = el("ol", { class: "pipe" }, steps.map(([t, d, f]) => el("li", {}, el("h4", {}, t), el("p", {}, d), f ? el("a", { href: srcUrl(f) }, f.split("/").pop()) : null))); node.append(ol);
  const upd = () => { const r = ol.getBoundingClientRect(), k = motion.on ? Math.max(0, Math.min(1, (innerHeight * 0.86 - r.top) / (r.height + innerHeight * 0.18))) : 1; ol.style.setProperty("--k", k.toFixed(3)); [...ol.children].forEach((c, i) => c.classList.toggle("on", k * steps.length > i + 0.15)); };
  addEventListener("scroll", upd, { passive: true }); addEventListener("resize", upd); onMotion(upd); upd();
}
export function mountFefo(node) {
  const f = data.fefo, d = (s) => new Date(s + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  node.append(el("p", { class: "lead" }, `Example: sell ${f.asked} milk packets on ${d(f.asOf)}.`), el("div", { class: "lots" }, [...f.lots].sort((a, b) => a.expiry.localeCompare(b.expiry)).map((l) => { const t = f.suggested.find((s) => s.lot === l.lot)?.qty ?? 0, bad = f.excluded.some((x) => x.lot === l.lot); return el("div", { class: "lot" + (bad ? " bad" : "") }, el("div", {}, el("strong", {}, `Batch ${l.lot}`), el("span", {}, `${bad ? "Passed" : "Good until"} ${d(l.expiry)}`)), el("div", { class: "packs", role: "img", "aria-label": `${t} of ${l.qty} taken` }, Array.from({ length: l.qty }, (_, i) => el("i", { class: i < t ? "take" : "" }))), el("p", {}, bad ? "Never suggested" : t ? `Take ${t} of ${l.qty}` : "Not needed")); })));
}
