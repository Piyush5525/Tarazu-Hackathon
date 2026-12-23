// Drives the device-test harness page in two real browsers against the real server, exactly as a tester would on two phones with internet.
// Scenario: both online -> offline edits that conflict -> reconnect -> both end identical with the conflict flagged. Browser only: NO native plugin, NO radio.
import { launch, phone, startServer, BASE, expectEq, sleep } from "./lib.mjs";
import { spawnSync } from "node:child_process";
const b = spawnSync(process.execPath, ["native/harness/build.mjs"], { stdio: "inherit" }); if (b.status) process.exit(1);
const srv = await startServer({ TARAZU_HARNESS: "1" }); const br = await launch();
try {
  const O = await phone(br, "owner"), H = await phone(br, "helper");
  for (const p of [O, H]) await p.page.goto(BASE + "/harness/", { waitUntil: "load" });
  const click = async (p, a) => { await p.page.locator(`button[data-a="${a}"]`).click(); await sleep(250); };
  const log = (p) => p.page.locator("#log").innerText();
  await O.page.fill("#base", BASE); await H.page.fill("#base", BASE);
  await click(O, "pairOwner");
  await click(O, "invite"); const lg = await log(O); const code = /log in as (\S+)/.exec(lg)?.[1]; if (!code) throw new Error("no helper login; log: " + lg); console.log("  helper login", code); // password login: the harness takes login/password in the code box
  await H.page.fill("#code", code); await click(H, "pairHelper");
  await click(O, "seedCatalog"); await click(O, "cloudSync"); await click(H, "cloudSync");
  expectEq("helper sees the catalogue", /events 2/.test(await H.page.locator("#book").innerText()), true);
  // both go "offline" = simply stop syncing; each edits the same stock item and the same balance
  await click(O, "count60"); await click(H, "count40"); await click(O, "balance1000"); await click(H, "balance500"); await click(H, "sell"); await click(O, "payment");
  await click(O, "cloudSync"); await click(H, "cloudSync"); await click(O, "cloudSync");
  const bo = await O.page.locator("#book").innerText(), bh = await H.page.locator("#book").innerText();
  expectEq("owner and helper show the same fingerprint", bo.split("fingerprint")[1], bh.split("fingerprint")[1]);
  expectEq("conflicts flagged on both", /open conflicts [1-9]/.test(bo) && /open conflicts [1-9]/.test(bh), true);
  expectEq("nothing lost: 8 entries each", /events 8/.test(bo) && /events 8/.test(bh), true);
  await click(H, "me"); expectEq("helper rights are reported", /"role":"helper"/.test(await log(H)), true);
  await click(O, "nearby"); expectEq("no native plugin in a browser: says so, does not pretend", /no native TarazuNearby plugin/.test(await log(O)), true);
  console.log("PASSED (browser harness, two phones' worth of state, real server)");
} finally { await br.close(); srv.stop(); }
