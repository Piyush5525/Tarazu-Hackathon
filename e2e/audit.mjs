// UI sweep: every route + every counter flow, en/hi/bn, 390px (or each width in AUDIT_WIDTHS, e.g. "320,360,390,412,768,1366,1920"). Reports overflow, tiny targets, clipped text, glitch strings, console errors, untranslated text.
// AUDIT_PHONE=1: the screens of a shop without a computer instead (start, connect, bring the shop back, internet connection, recovery code, backup).
import fs from "node:fs";
import { btn, launch, phone, sleep, startAlone, startServer, BASE, signup, login } from "./lib.mjs"; import { RELAY, startRelay } from "./far.mjs";
const OUT = process.env.AUDIT_OUT || "docs/screenshots/audit"; fs.mkdirSync(OUT, { recursive: true });
const PHONE = !!process.env.AUDIT_PHONE, relay = PHONE ? await startRelay() : null, server = await startServer(), browser = await launch();
const issues = []; const note = (k, m) => { if (!issues.some((i) => i.k === k && i.m === m)) issues.push({ k, m }); };
let ctxName = "";
try {
  const { page, ctx } = await phone(browser, "audit");
  await ctx.addInitScript(() => { try { const f = sessionStorage.getItem("force-lang"); if (f) localStorage.setItem("tarazu-lang", f); } catch {} });
  page.on("console", (m) => { if (m.type() === "error") note("console", `${ctxName}: ${m.text().slice(0, 160)}`); });
  page.on("pageerror", (e) => note("pageerror", `${ctxName}: ${e.message.slice(0, 160)}`));
  page.on("requestfailed", (r) => { if (/ERR_ABORTED/.test(r.failure()?.errorText || "")) return; if (!/fonts|_rsc|favicon/.test(r.url())) note("reqfail", `${ctxName}: ${r.url().slice(0, 100)}`); });
  page.on("response", (r) => { if (r.status() >= 400 && !/favicon/.test(r.url())) note("http" + r.status(), `${ctxName}: ${r.url().slice(0, 100)}`); });
  // seed
  ctxName = "setup";
  if (!PHONE) {
  await signup(page, { shop: "Test Kirana", name: "Meena" });
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click();
  await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await page.getByText(/100 packet/).first().waitFor();
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await page.getByText(/Ramesh/).first().waitFor();

  // one item with a dated batch, one UPI sale of it: so the batch, return and UPI sheets have something real to show
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click(); await page.getByLabel("Item name").fill("Milk"); await page.getByLabel(/Selling price/).fill("30"); await page.getByRole("switch", { name: /expiry date/ }).click(); await btn(page, /Save item/).click(); await sleep(600);
  const dlg = page.locator('[role="dialog"]').last(), pickItem = (n) => dlg.getByRole("button", { name: new RegExp(n) }).first().click();
  await page.goto(BASE + "/counter"); await page.locator('[data-tara="stockin"]').click(); await pickItem("Milk"); await page.locator('button[aria-label="9"]').click(); await btn(page, /^Add$/).click(); await page.getByLabel(/Batch number/).fill("A1");
  await page.getByLabel(/Expiry date: year/).selectOption(String(new Date().getFullYear() + 1)); await page.getByLabel(/Expiry date: month/).selectOption("06"); await btn(page, /Use this batch/).click(); await page.locator('button[aria-label="9"]').click(); await btn(page, /^Next/).click(); await btn(page, /^Yes, save/).click(); await sleep(700);
  await page.goto(BASE + "/counter"); await page.locator('[data-tara="sale"]').click(); await btn(page, /Add item/).click(); await pickItem("Milk"); await page.locator('button[aria-label="2"]').click(); await btn(page, /^Add$/).click(); await btn(page, /Next: payment/).click(); await btn(page, /^UPI$/).click(); await btn(page, /Yes, it came/).click(); await btn(page, /Next: check/).click(); await btn(page, /^Yes, save/).click(); await sleep(700);

  // a helper, so the owner's permission switch on the Phones screen has a real row
  await page.goto(BASE + "/devices"); await page.getByLabel("Helper's name").fill("Raju"); await page.getByLabel(/Helper's email or mobile/).fill("raju-audit@mail.com"); await page.getByLabel(/Password for the helper/).fill("raju-audit-pass"); await btn(page, /Save helper/).click(); await page.getByText(/can now log in/).first().waitFor();
  }

  const check = async (label) => {
    const r = await page.evaluate(() => {
      const out = { over: document.documentElement.scrollWidth - innerWidth, small: [], clip: [], bad: [], latin: [] };
      const vis = (e) => { const s = getComputedStyle(e), b = e.getBoundingClientRect(); return s.visibility !== "hidden" && s.display !== "none" && b.width > 0 && b.height > 0 && b.bottom > 0 && b.top < innerHeight * 3; };
      for (const e of document.querySelectorAll("button,a[href],input,select,textarea,[role=button]")) {
        if (!vis(e)) continue; const b = e.getBoundingClientRect(); const txt = (e.innerText || e.getAttribute("aria-label") || e.placeholder || "").trim().slice(0, 30);
        if (e.type === "checkbox" || e.type === "radio" || e.classList.contains("sr-only")) continue;
        if (b.height < 40 || b.width < 40) out.small.push(`${txt || e.tagName} ${Math.round(b.width)}x${Math.round(b.height)}`);
      }
      for (const e of document.querySelectorAll("body *")) {
        if (!vis(e)) continue; const s = getComputedStyle(e);
        if (e.children.length === 0 && e.scrollWidth > e.clientWidth + 2 && s.textOverflow !== "ellipsis" && (s.overflow !== "visible") ) out.clip.push((e.innerText || "").slice(0, 40));
        const b = e.getBoundingClientRect(); if (e.children.length === 0 && (e.innerText || "").trim() && (b.right > innerWidth + 1 || b.left < -1)) out.clip.push("offscreen: " + e.innerText.slice(0, 40));
      }
      for (const e of document.querySelectorAll("body *")) { if (!vis(e)) continue; const b = e.getBoundingClientRect(); if (b.right > innerWidth + 0.5 && getComputedStyle(e).position !== "fixed" && !e.closest(".scroll-x")) out.clip.push("wide: " + e.tagName + "." + String(e.className).slice(0, 50) + " r=" + Math.round(b.right)); }
      const body = document.body.innerText;
      for (const re of [/undefined/, /NaN/, /\[object/, /\bnull\b/, /\{\{|\}\}/, /Infinity/]) { const m = body.match(re); if (m) out.bad.push(m[0]); }
      const lang = localStorage.getItem("tarazu-lang");
      if (lang !== "en") {
        const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n; while ((n = w.nextNode())) { const t = n.textContent.trim(); if (t.length > 3 && /[A-Za-z]{4,}/.test(t) && !/[\u0900-\u097F\u0980-\u09FF]/.test(t) && n.parentElement && vis(n.parentElement) && !n.parentElement.closest("script,style")) out.latin.push(t.slice(0, 50)); }
      }
      return out;
    });
    label = tag(label); ctxName = label;
    if (r.over > 1) note("overflow-x", `${label}: ${r.over}px`);
    for (const s of new Set(r.small)) note("small-target", `${label}: ${s}`);
    for (const s of new Set(r.clip)) note("clipped", `${label}: ${s}`);
    for (const s of new Set(r.bad)) note("glitch-text", `${label}: ${s}`);
    for (const s of new Set(r.latin)) note("untranslated", `${label}: ${s}`);
    await page.screenshot({ path: `${OUT}/${label.replace(/[^a-z0-9]+/gi, "_")}.png` });
  };
  const flows = [/^Sale/, /^Stock in/, /^Gave credit/, /^Payment received/];
  const widths = (process.env.AUDIT_WIDTHS || "390").split(",").map(Number), tag = (l) => (widths.length > 1 ? `${W}px:` : "") + l;
  let W = 390;
  const each = async (f) => { for (W of widths) { await page.setViewportSize({ width: W, height: W >= 1024 ? 900 : 800 }); for (const lang of ["en", "hi", "bn"]) { await page.evaluate((l) => { sessionStorage.setItem("force-lang", l); localStorage.setItem("tarazu-lang", l); }, lang); await f(lang); } } };
  if (PHONE) {
    const id = (x) => page.getByTestId(x), at = async (u) => { await page.goto(BASE + u); await sleep(800); }, english = () => page.evaluate(() => { sessionStorage.setItem("force-lang", "en"); localStorage.setItem("tarazu-lang", "en"); });
    await page.goto(BASE + "/"); await sleep(800);
    await each(async (l) => { // before there is a shop
      await at("/"); await check(`${l}_start`); await id("go-restore").click(); await sleep(400); await check(`${l}_restore`); await page.locator("details summary").first().click(); await id("restore-url").fill(RELAY); await id("restore-code").fill("ABCD-EFGH-JKMN-PQRS-TUVW-XYZ2-3456"); await id("restore-find").click(); await page.getByRole("alert").first().waitFor(); await check(`${l}_restore_wrong_code`);
    });
    await english(); await at("/"); await startAlone(page);
    await each(async (l) => { await at("/devices"); await check(`${l}_devices_phone`); await id("remote-on").click(); await sleep(400); await check(`${l}_internet_ask`); });
    await english(); await at("/devices"); await id("remote-on").click(); await page.locator("details summary", { hasText: "another address" }).click(); await id("remote-url").fill(RELAY); await btn(page, /Yes, switch on/).click(); await id("remote-add").waitFor({ timeout: 30000 });
    await each(async (l) => {
      await at("/devices"); await check(`${l}_internet_on`); await id("remote-add").click(); await sleep(300); await check(`${l}_invite_ask`);
      await at("/devices"); await id("backup-on").click(); await id("recovery-code").waitFor(); await check(`${l}_recovery_code`);
    });
    await english(); await at("/devices"); await id("remote-add").click(); await id("remote-invite").click(); await id("code-invite").waitFor({ timeout: 20000 }); await check("en_invite_code");
    await at("/devices"); await id("backup-on").click(); const code = await id("recovery-code").getAttribute("data-code"); await btn(page, /I wrote it down/).click(); await check("en_recovery_check"); await id("recovery-check").fill(code.split("-").slice(-2).join("")); await btn(page, /Yes, back up/).click(); await id("backup-now").waitFor({ timeout: 30000 });
    await each(async (l) => { await at("/devices"); await page.evaluate(() => { for (const d of document.querySelectorAll("details")) d.open = true; }); await sleep(300); await check(`${l}_backup_on`); await at("/counter"); await check(`${l}_counter_phone`); });
  } else
  for (W of widths) { await page.setViewportSize({ width: W, height: W >= 1024 ? 900 : 800 });
  for (const lang of ["en", "hi", "bn"]) {
    await page.evaluate((l) => { sessionStorage.setItem("force-lang", l); localStorage.setItem("tarazu-lang", l); }, lang);
    for (const route of ["/", "/counter", "/stock", "/customers", "/history", "/review", "/owner", "/devices", "/insights", "/scan", "/import", "/stock/batches", "/owner/upi"]) {
      ctxName = `${lang}${route}`; await page.goto(BASE + route); await sleep(900); await check(`${lang}${route === "/" ? "/home" : route}`);
    }
    // counter flows
    await page.goto(BASE + "/counter"); await sleep(700);
    const tiles = page.locator("main button, main a").filter({ hasText: /./ });
    for (let i = 0; i < 4; i++) {
      await page.goto(BASE + "/counter"); await sleep(500);
      const big = page.locator("main button").filter({ has: page.locator("svg") });
      const n = await big.count(); if (i >= n) { note("flow", `${lang}: counter has only ${n} action buttons`); break; }
      await big.nth(i).click().catch(() => note("flow", `${lang}: action ${i} not clickable`)); await sleep(600); await check(`${lang}_flow${i}_a`);
      const first = page.locator('[class*="z-[70]"] button').filter({ hasText: /Maggi|मैगी|ম্যাগি|Ramesh|रमेश|রমেশ/ }).first();
      if (await first.count()) { await first.click().catch(() => {}); await sleep(500); await check(`${lang}_flow${i}_b`); }
      await page.keyboard.press("Escape");
    }
    // batch, return, UPI and item sheets, reached without depending on any language
    const sheetAt = async (route, sel, label, then) => { await page.goto(BASE + route); await sleep(900); await page.locator(sel).first().click().then(async () => { await sleep(600); await check(`${lang}_${label}`); if (then) await then(); }).catch(() => note("flow", `${lang}: ${label} did not open`)); await page.keyboard.press("Escape"); };
    await page.goto(BASE + "/stock/batches"); await sleep(600);
    await sheetAt("/stock/batches?show=all", "[data-batch]", "batch", async () => { await page.locator('[role="dialog"] .btn-gold').first().click(); await sleep(400); await check(`${lang}_batch_date`); });
    await sheetAt("/history?show=bills", "article .btn-gold", "return", async () => { await page.locator('[role="dialog"] [data-line] button').nth(1).click(); await page.locator('[role="dialog"] .btn-gold').last().click(); await sleep(600); await check(`${lang}_return_check`); });
    await sheetAt("/owner/upi", "[data-upi]", "upi_one", async () => { await page.locator('[role="dialog"] .btn-yes').first().click(); await sleep(500); await check(`${lang}_upi_found`); });
    await sheetAt("/stock", "main button.card", "item");
    // customer editing: the edit form, then its before -> after review with a long mixed-script name; the name is put back so nothing is left unsaved
    await sheetAt("/customers", "main button.card", "customer", async () => {
      await page.locator("[data-edit-customer]").click(); await sleep(500); await check(`${lang}_customer_edit`);
      const name = page.locator('[role="dialog"] form input').first(), was = await name.inputValue();
      await name.fill("Ramesh रमेश রমেশ Kumar Prasad Chaurasia General Store"); await sleep(200); await page.locator("[data-save-edit]").click(); await sleep(500); await check(`${lang}_customer_edit_review`);
      await page.locator('[role="dialog"] .btn-no').last().click(); await sleep(300); await name.fill(was); await sleep(200);
    });
    // the owner's helper switch and its read-back; answered No, so nothing changes
    await page.goto(BASE + "/devices"); await page.locator("[data-perm]").first().waitFor({ timeout: 15000 }); await page.locator("[data-perm]").first().click(); await sleep(500);
    const permCard = page.locator('section[aria-labelledby="perm-h"]'); await permCard.scrollIntoViewIfNeeded(); await check(`${lang}_helper_permission_check`); await permCard.locator(".btn-no").click(); await sleep(300); await check(`${lang}_helper_permission`);
    // new item / customer forms and Tara panel
    await page.goto(BASE + "/stock"); await sleep(500); await page.getByRole("button").filter({ hasText: /./ }).first().waitFor();
    await page.goto(BASE + "/counter"); await sleep(500);
    await page.getByRole("button", { name: "Tara", exact: true }).click().catch(() => note("flow", `${lang}: Tara button`)); await sleep(500); await check(`${lang}_tara`);
    await page.keyboard.press("Escape");
  }
  }
  console.log(`\nAUDIT: ${issues.length} issues`);
  const by = {}; for (const i of issues) (by[i.k] ||= []).push(i.m);
  for (const [k, v] of Object.entries(by)) { console.log(`\n## ${k} (${v.length})`); for (const m of v.slice(0, 40)) console.log("  - " + m); }
  fs.writeFileSync(`${OUT}/report.json`, JSON.stringify(issues, null, 1));
} catch (e) { console.error("AUDIT CRASH:", e.message); process.exitCode = 1; } finally { await browser.close(); server.stop(); relay?.stop(); }
