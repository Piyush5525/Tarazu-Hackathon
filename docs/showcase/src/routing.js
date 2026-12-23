// Routing explorer: choose a page, or an endpoint, and see the code, storage and calls that belong to it.
import { ENDPOINTS, PAGES } from "./routes-data.js";
import { srcUrl } from "./architecture.js";
import { $, el } from "./motion.js";

export function mountRoutes(root) {
  const list = $(".rlist", root), out = $(".rout", root), q = $("input", root), seg = $(".seg", root); let tab = "pages", sel = "/counter";
  const link = (f) => el("a", { href: srcUrl(f) }, f), key = (e) => e.method + " " + e.path;
  const col = (t, ...k) => el("section", {}, el("h4", {}, t), ...k), ul = (a) => (a.length ? el("ul", {}, a.map((x) => el("li", {}, x))) : el("p", {}, "None. This runs on the phone."));
  const go = (t, s) => { tab = t; sel = s; q.value = ""; draw(); };
  function detail() {
    if (tab === "pages") {
      const p = PAGES.find((x) => x.path === sel); if (!p) return;
      out.replaceChildren(el("h3", {}, p.name, " ", el("code", {}, p.path)), el("p", {}, p.does), el("dl", {}, el("dt", {}, "Who"), el("dd", {}, p.role), el("dt", {}, "Works offline"), el("dd", {}, p.offline)),
        el("div", { class: "chain" }, col("Page", link(p.file)), col("Handlers", ul(p.handlers.map(link))), col("Storage", ul(p.storage)), col("Shop computer calls", ul(p.api.map((a) => el("button", { type: "button", class: "link", onclick: () => go("api", a.includes("speech-packs") ? "GET /speech-packs/*" : a) }, a))))),
        el("p", {}, "Leads to: ", ...p.links.flatMap((l, i) => [i ? ", " : "", el("button", { type: "button", class: "link", onclick: () => go("pages", l) }, PAGES.find((x) => x.path === l).name)])));
    } else {
      const e = ENDPOINTS.find((x) => key(x) === sel); if (!e) return; const from = PAGES.filter((p) => p.api.some((a) => a === sel || (a.includes("speech-packs") && sel.includes("speech-packs"))));
      out.replaceChildren(el("h3", {}, el("code", {}, key(e))), el("p", {}, e.does + "."), el("dl", {}, el("dt", {}, "Who may call it"), el("dd", {}, e.who), el("dt", {}, "Used by"), el("dd", {}, e.used === "app" ? "The app" : "Tests and the client library. No screen calls it")),
        el("div", { class: "chain" }, col("Called from", from.length ? ul(from.map((p) => el("button", { type: "button", class: "link", onclick: () => go("pages", p.path) }, p.name))) : el("p", {}, e.path.startsWith("/api/sync") ? "The sync loop, on every page" : e.used === "app" ? "The app's startup" : "No page")), col("Route file", link(e.file)), col("Handler", el("code", {}, e.handler)), col("Shop database", el("p", {}, e.storage))));
    }
  }
  function draw() {
    for (const b of seg.children) b.setAttribute("aria-pressed", String(b.dataset.t === tab)); const s = q.value.trim().toLowerCase();
    const rows = tab === "pages" ? PAGES.map((p) => [p.path, p.name, p.path, p.name + p.path + p.does]) : ENDPOINTS.map((e) => [key(e), key(e), e.does, key(e) + e.does + e.handler]);
    const hit = rows.filter((r) => r[3].toLowerCase().includes(s)); if (hit.length && !hit.some((r) => r[0] === sel)) sel = hit[0][0];
    list.replaceChildren(...(hit.length ? hit.map(([k, a, b]) => el("button", { type: "button", "aria-pressed": String(k === sel), onclick: (e) => { sel = k; for (const x of list.children) x.setAttribute("aria-pressed", String(x === e.currentTarget)); detail(); if (innerWidth < 760) out.scrollIntoView({ block: "nearest" }); } }, el("span", {}, a), el("small", {}, b))) : [el("p", {}, "Nothing matches. Try a shorter word.")])); detail();
  }
  seg.append(...[["pages", `Pages (${PAGES.length})`, "/counter"], ["api", `Endpoints (${ENDPOINTS.length})`, "POST /api/sync/push"]].map(([t, n, s]) => el("button", { type: "button", "data-t": t, onclick: () => go(t, s) }, n)));
  q.addEventListener("input", draw); draw();
}
