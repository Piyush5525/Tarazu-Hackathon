// Runs the real phone code against a REAL relay address (a local `npm run dev`, or the deployed one) with a made-up shop, then has the relay
// forget it. From the project root:  npx tsx cloud/relay/tests/smoke.ts http://127.0.0.1:8799
import "fake-indexeddb/auto";
import * as remote from "../../../shared/core/sync/remote";
import { newIdentity } from "../../../shared/core/sync/crypto";
import { join, ownerPhone, Phone, type Relay } from "../../../tests/remote/world";
import { MAGGI, maggi, pay, raju, RAJU, sale, stockIn } from "../../../tests/remote/shop";

const url = process.argv[2]; if (!url) throw new Error("give the relay's address");
const cost: Record<string, { n: number; read: number; written: number; ms: number[] }> = {}, seen: string[] = [];
const relay = { fetch: async (u: string, i: RequestInit = {}) => {
  const t = performance.now(), r = await fetch(u, i), k = `${i.method} ${new URL(u).pathname}`, c = JSON.parse(r.headers.get("x-tz-cost") ?? '{"read":0,"written":0}'), x = (cost[k] ??= { n: 0, read: 0, written: 0, ms: [] });
  x.n++; x.read += c.read; x.written += c.written; x.ms.push(performance.now() - t); seen.push(String(i.body ?? "")); return r;
} } as unknown as Relay;
const eq = (what: string, got: unknown, want: unknown) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`FAIL ${what}: got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`); console.log(`  ok  ${what}: ${JSON.stringify(got)}`); };

const h = await (await fetch(url + "/health")).json(); eq("health", [h.ok, h.service], [true, "tarazu-sync-relay"]);
eq("an unsigned request is refused", (await fetch(url + "/v1/mail")).status, 401);
const O = await ownerPhone(relay, "Fictional Kirana", true, url);
try {
  await O.make(maggi()); await O.make(raju());
  const H = await join(O, "Sunil", { url }), T = await join(O, "Bina", { url, typed: true });
  eq("helpers got the first copy", [H, T].map((p) => p.book.stock.get(MAGGI)?.value), [100, 100]);
  for (const p of [O, H]) p.online = false;
  await O.make(sale(10, "cash")); await O.make(stockIn(50)); await O.make(pay(30_000)); await H.make(sale(20, "cash")); const last = await H.make(sale(5, "udhaar")); await O.restart(); await H.restart();
  H.online = true; await H.sync(); H.online = false; eq("the helper's entry is at the relay, not yet accepted", [(await H.state(last.id))?.delivery, !!(await H.state(last.id))?.sentAt], ["local", true]);
  O.online = true; await O.sync(); O.online = false; H.online = true; await H.sync(); await T.sync(); O.online = true;
  eq("accepted by the owner's phone", (await H.state(last.id))?.delivery, "synced");
  const n = O.core.events.size; for (let i = 0; i < 10; i++) { await H.sync(true); await O.sync(true); await T.sync(true); }
  for (const p of [O, H, T]) eq(`${p.name}: stock, Raju owes`, [p.book.stock.get(MAGGI)?.value, p.book.due.get(RAJU)?.value], [115, 80_000]); eq("ten repeats added nothing", [O, H, T].map((p) => p.core.events.size), [n, n, n]);
  const t0 = performance.now(); await H.make(sale(1, "cash")); await H.sync(); await O.sync(); await H.sync(); console.log(`  time for one sale to be accepted, both phones syncing at once: ${Math.round(performance.now() - t0)} ms`);
  await O.ctx.lock(async () => (await O.hub()).revoke(H.creds.deviceId)); await O.sync(); eq("a removed phone is refused", (await H.sync()).state, "revoked");
  const x = new Phone("stranger", relay).bind(); await x.db.meta.put({ key: "remote", value: { ...(await H.cfg())!, id: newIdentity(), status: "active" } }); await x.db.meta.put({ key: "creds", value: H.creds }); eq("a stranger is refused", await x.sync().then((r) => [r.state, r.detail]), ["busy", "unknown_phone"]);
  const wire = seen.join("\n"); eq("nothing readable went over the wire", ["Maggi", "Raju", "Sunil", "Bina", "Fictional", "SALE", O.creds.token].filter((w) => wire.includes(w)), []);
} finally { await remote.turnOff(O.ctx); }
eq("the relay forgot the shop", (await remote.remoteCfg(O.db))?.status, "off");
console.log("\n  request                       times  rows read  rows written  median ms"); for (const [k, c] of Object.entries(cost)) console.log(`  ${k.padEnd(28)} ${String(c.n).padStart(5)} ${(c.read / c.n).toFixed(1).padStart(10)} ${(c.written / c.n).toFixed(1).padStart(13)} ${c.ms.sort((a, b) => a - b)[c.ms.length >> 1].toFixed(0).padStart(10)}`);
console.log("\nRELAY SMOKE TEST PASSED"); process.exit(0);
