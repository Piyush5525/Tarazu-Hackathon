// The live-demo journey with Tara in English, Hindi and Bengali on an invented shop: real assistant, real ledger, no prepared answers.
// Also: opening and answering times, offline use, a half-filled form survives, keyboard use, unknown names, and that Bengali never writes money.
import { btn, expectEq, launch, phone, sleep, startServer, signup, waitText, BASE } from "./lib.mjs";
const server = await startServer(), browser = await launch(); let failed = false; const opens = [], answers = [];
const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)]; };
const L = {
  en: { hello: "Hello! How can I help with your shop?", start: "Today's sales", yes: /Yes, save/, no: /^No$/, saved: /Saved on this phone/, q: ["today's sales", "Maggi stock", "how much does Ramesh owe", "yesterday sales", "who owes the most", "cash sales today", "how is my shop doing"], dragon: "stock of Dragonfruit" },
  hi: { hello: "नमस्ते! मैं आपकी दुकान में क्या मदद कर सकती हूँ?", start: "आज की बिक्री", yes: /हाँ/, no: /^नहीं/, saved: /फ़ोन में सेव हो गया/, q: ["आज की बिक्री कितनी हुई", "Maggi का स्टॉक बताओ", "Ramesh का कितना बाकी है", "कल की बिक्री", "सबसे ज्यादा उधार किसका है"], dragon: "Dragonfruit का स्टॉक" },
  bn: { hello: "নমস্কার! তোমার দোকানে কীভাবে সাহায্য করতে পারি?", start: "আজকের বিক্রি", q: ["আজকের বিক্রি কত", "মোট বাকি কত", "কোন মাল কম"] },
};
try {
  const P = await phone(browser, "demo"), { page } = P; const model = []; page.on("request", (r) => { if (/\/api\/tara/.test(r.url())) model.push(r.url()); });
  let crashes = 0; page.on("pageerror", () => crashes++);
  await signup(page, { shop: "Test Kirana", name: "Meena" });
  await page.goto(BASE + "/stock"); await btn(page, /^Item/).click(); await page.getByLabel("Item name").fill("Maggi"); await page.getByLabel(/Selling price/).fill("10"); await page.getByLabel(/How many do you have now/).fill("100"); await btn(page, /Save item/).click(); await waitText(page, /100 packet/);
  await page.goto(BASE + "/customers"); await btn(page, /^New/).click(); await page.getByLabel("Name", { exact: true }).fill("Ramesh"); await btn(page, /Save customer/).click(); await waitText(page, /Ramesh/);
  const panel = page.locator(".tz-chat"), box = page.getByRole("textbox", { name: "Tara" }), last = page.locator(".tz-msg:not(.tz-me)").last();
  const open = async () => { if (await panel.count()) return; opens.push(await page.evaluate(() => new Promise((res) => { const b = [...document.querySelectorAll("button")].find((x) => x.getAttribute("aria-label") === "Tara" || x.textContent?.trim() === "Tara"), t = performance.now(); const o = new MutationObserver(() => { if (document.querySelector(".tz-chat")) { o.disconnect(); requestAnimationFrame(() => res(performance.now() - t)); } }); o.observe(document.body, { childList: true, subtree: true }); b.click(); }))); };
  const ask = async (q, twice = false) => {
    await open(); await box.fill(q);
    answers.push(await page.evaluate((twice) => new Promise((res, rej) => { const count = () => document.querySelectorAll(".tz-msg:not(.tz-me)").length, n = count(), t = performance.now(); const o = new MutationObserver(() => { if (count() > n) { o.disconnect(); res(performance.now() - t); } }); o.observe(document.body, { childList: true, subtree: true }); setTimeout(() => rej(new Error("no answer in 9 s")), 9000); const b = document.querySelector('.tz-chat button[aria-label="send"]'); b.click(); if (twice) b.click(); }), twice));
    return (await last.innerText()).replace(/\s+/g, " ");
  };
  for (const lang of ["en", "hi", "bn"]) {
    const x = L[lang]; console.log("== " + lang); await P.ctx.addInitScript((l) => localStorage.setItem("tarazu-lang", l), lang); await page.goto(BASE + "/counter"); await page.getByRole("button", { name: "Tara", exact: true }).waitFor(); await sleep(400);
    await open(); await panel.getByText(x.hello).waitFor({ timeout: 5000 }); await panel.getByRole("button", { name: x.start }).click(); await sleep(400);
    expectEq("the first button gets an answer", (await last.innerText()).length > 10, true);
    if (x.yes) {
      let p = await ask("Ramesh took 3 Maggi on udhaar", true); expectEq("two quick taps give one Yes", await panel.getByRole("button", { name: x.yes }).count(), 1); if (!/3/.test(p) || !/₹30/.test(p)) throw new Error("credit sale preview: " + p);
      await panel.getByRole("button", { name: x.yes }).click(); await panel.getByText(x.saved).last().waitFor({ timeout: 8000 });
      p = await ask("sold 5 Maggi for cash"); if (!/₹50/.test(p)) throw new Error("cash sale preview: " + p);
      p = await ask("no not 5, 15"); if (!/₹150/.test(p) || /₹50\b/.test(p)) throw new Error("corrected preview: " + p);
      await panel.getByRole("button", { name: x.no }).click(); await sleep(300);
      const u = await ask(x.dragon); if (!/Dragonfruit/i.test(u) || !(await panel.getByRole("button", { name: /Open stock|माल खोलो/ }).count())) throw new Error("unknown item: " + u);
    } else {
      const p = await ask("রমেশ ৩টা ম্যাগি বাকিতে নিল"); expectEq("Bengali never offers a money entry", await panel.getByRole("button", { name: /হ্যাঁ, সেভ/ }).count(), 0); console.log("  bn write: " + p.slice(0, 110));
    }
    for (const q of x.q) { const a = await ask(q); console.log(`  ${q} -> ${a.slice(0, 150)}`); if (/undefined|NaN|\[object|null/.test(a)) throw new Error("broken words: " + a); }
    await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" });
  }
  console.log("== form, keyboard, offline"); await P.ctx.addInitScript(() => localStorage.setItem("tarazu-lang", "en"));
  await page.goto(BASE + "/customers"); await waitText(page, /₹60/); console.log("  ok  Ramesh owes ₹60 on the Customers screen: two saved credit sales, nothing from the cancelled ones");
  await page.locator("input").first().fill("Ram"); await page.keyboard.press("Alt+t"); await panel.waitFor(); await ask("today's sales"); await page.keyboard.press("Alt+t"); await panel.waitFor({ state: "detached" }); expectEq("what was typed on the page is still there", await page.locator("input").first().inputValue(), "Ram");
  await page.goto(BASE + "/counter"); await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 }); await sleep(1500); await P.ctx.setOffline(true);
  const off = await ask("how much does Ramesh owe"); if (!/₹60/.test(off)) throw new Error("offline answer: " + off); console.log("  offline: " + off.slice(0, 100));
  for (let i = 0; i < 20; i++) { await page.keyboard.press("Escape"); await panel.waitFor({ state: "detached" }); await open(); await ask(i % 2 ? "Maggi stock" : "today's sales"); }
  expectEq("no page errors", crashes, 0); expectEq("no call to a model on the network", model.length, 0);
  console.log(`  open ms: median ${pct(opens, 0.5).toFixed(0)}, P95 ${pct(opens, 0.95).toFixed(0)} (n=${opens.length}); answer ms: median ${pct(answers, 0.5).toFixed(0)}, P95 ${pct(answers, 0.95).toFixed(0)}, max ${Math.max(...answers).toFixed(0)} (n=${answers.length})`);
  if (pct(opens, 0.95) > 200) throw new Error("Tara opens too slowly"); if (pct(answers, 0.95) > 500) throw new Error("Tara answers too slowly");
  console.log("\nTARA DEMO E2E PASSED");
} catch (e) { failed = true; console.error("\nTARA DEMO E2E FAILED:", e.message.slice(0, 500)); }
finally { await browser.close(); server.stop(); }
process.exit(failed ? 1 : 0);
