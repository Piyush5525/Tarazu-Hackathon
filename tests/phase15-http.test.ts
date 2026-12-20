// Real server, real HTTP, real SQLite file: real-time delivery (SSE + long-poll), measured latency, missed-event recovery, view permissions over the wire.
// Needs `npm run build`; skipped visibly otherwise.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { newIdentity, signEvent, type Identity } from "@/core/sync/crypto";
import { ApiFailure, TarazuApi, type Creds } from "../shared/sdk/tarazu-api";
import { maggi, sale } from "./helpers";

const built = fs.existsSync("frontend/.next/BUILD_ID");
if (!built) console.warn("[phase15-http] frontend/.next is missing: run `npm run build`. Suite SKIPPED, not passed.");
const PORT = 3574, BASE = `http://127.0.0.1:${PORT}`;
let dir = "", proc: ChildProcess | null = null;
const start = () => new Promise<void>((res, rej) => {
  const p = spawn(process.execPath, ["backend/server.mjs"], { env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", TARAZU_DATA_DIR: dir, TARAZU_HTTP: "1", NODE_ENV: "production" as const, TARAZU_RATE_LIMIT: "5000", TARAZU_NO_BACKUP: "1", TARAZU_SSE_HEARTBEAT_MS: "400" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; p.stdout!.on("data", (d: Buffer) => { out += d; if (out.includes("listening")) res(); }); p.stderr!.on("data", (d: Buffer) => (out += d));
  p.on("exit", (c) => rej(new Error("server exited " + c + "\n" + out))); setTimeout(() => rej(new Error("start timeout\n" + out)), 60_000); proc = p;
});
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof ApiFailure ? `${e.status}:${e.code}` : String(e); } };
const until = async (f: () => boolean, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error("timeout waiting"); await new Promise((r) => setTimeout(r, 5)); } };

describe.skipIf(!built)("phase 1.5 over HTTP", () => {
  let o: TarazuApi, h: TarazuApi, oc: Creds, hc: Creds, oi: Identity, hi: Identity, oCore: DeviceCore, hCore: DeviceCore;
  const mk = (c: DeviceCore, id: Identity, d: Parameters<DeviceCore["create"]>[0]) => { const e = c.create(d); const s = signEvent(e, id.seed); c.events.set(e.id, s); return s; };
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-p15-")); await start();
    const anon = new TarazuApi(BASE); oc = await anon.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" }); o = new TarazuApi(BASE, oc.token);
    await o.addHelper({ name: "Raju", login: "raju@mail.com", password: "raju-pass" }); hc = await anon.login({ login: "raju@mail.com", password: "raju-pass", deviceName: "Helper phone" }); h = new TarazuApi(BASE, hc.token);
    oi = newIdentity(); hi = newIdentity(); await o.registerKey(oi.pub); await h.registerKey(hi.pub);
    oCore = new DeviceCore({ deviceId: oc.deviceId, deviceName: oc.deviceName, actorId: oc.memberId, actorName: oc.memberName, role: "owner" });
    hCore = new DeviceCore({ deviceId: hc.deviceId, deviceName: hc.deviceName, actorId: hc.memberId, actorName: hc.memberName, role: "helper" });
  }, 90_000);
  afterAll(async () => { if (proc) { proc.removeAllListeners("exit"); proc.kill(); await new Promise((r) => setTimeout(r, 600)); } fs.rmSync(dir, { recursive: true, force: true }); });

  it("seed: owner saves the catalogue", async () => {
    const e1 = mk(oCore, oi, { k: "PRODUCT_SAVED", ...maggi, costPaise: 700 }), e2 = mk(oCore, oi, { k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", phone: "9999999999", isNew: true, openingDuePaise: 100000 });
    expect((await o.push([e1, e2])).acks.map((a) => a.status)).toEqual(["accepted", "accepted"]);
  });

  it("live push both ways: measured latency from accepted-on-server to notice-on-the-other-phone", async () => {
    const lat: number[] = [], seen: number[] = []; let state = "", sentAt = 0;
    const stop = h.watch((await h.pull(0, 1)).serverCursor, (c) => seen.push(c) && lat.push(Date.now() - sentAt), { onState: (s) => (state = s) });
    await until(() => state === "live");
    for (let i = 0; i < 20; i++) { const n = seen.length; const e = mk(oCore, oi, sale("prod-maggi", 1, "all")); sentAt = Date.now(); await o.push([e]); await until(() => seen.length > n); }
    stop();
    lat.sort((a, b) => a - b);
    console.log(`[measured] owner->helper live notice latency over real HTTP/SSE (includes the push request itself): median ${lat[10]} ms, p90 ${lat[18]} ms, max ${lat[19]} ms, n=20`);
    expect(lat[10]).toBeLessThan(300);
    // and the other direction, with the owner watching
    const back: number[] = []; let t0 = 0; const seen2: number[] = []; let st2 = "";
    const stop2 = o.watch((await o.pull(0, 1)).serverCursor, (c) => { seen2.push(c); back.push(Date.now() - t0); }, { onState: (s) => (st2 = s) });
    await until(() => st2 === "live");
    for (let i = 0; i < 10; i++) { const n = seen2.length; const e = mk(hCore, hi, sale("prod-maggi", 1, "all")); t0 = Date.now(); await h.push([e]); await until(() => seen2.length > n); }
    stop2(); back.sort((a, b) => a - b);
    console.log(`[measured] helper->owner live notice latency: median ${back[5]} ms, max ${back[9]} ms, n=10`);
    expect(back[5]).toBeLessThan(300);
  }, 60_000);

  it("a phone that was away misses nothing: reconnect says 'changed' and an incremental pull returns exactly the missed entries", async () => {
    const before = (await h.pull(0, 1)).serverCursor;
    for (let i = 0; i < 3; i++) await o.push([mk(oCore, oi, sale("prod-maggi", 1, "all"))]);
    const got: number[] = []; const stop = h.watch(before, (c) => got.push(c));
    await until(() => got.length > 0); stop();
    const page = await h.pull(before, 100);
    expect(page.events.length).toBe(3); expect(page.hasMore).toBe(false);
    const bytes = JSON.stringify(page).length; console.log(`[measured] incremental catch-up of 3 entries: ${bytes} bytes of JSON`);
  });

  it("long-poll fallback works and times out quietly", async () => {
    const cur = (await h.pull(0, 1)).serverCursor;
    const w = h.wait(cur, 5); setTimeout(() => { void o.push([mk(oCore, oi, sale("prod-maggi", 1, "all"))]); }, 100);
    expect((await w).changed).toBe(true);
    const t0 = Date.now(); const idle = await h.wait((await h.pull(0, 1)).serverCursor, 1);
    expect(idle.changed).toBe(false); expect(Date.now() - t0).toBeGreaterThan(900);
  });

  it("a removed phone is cut off from the live stream and cannot re-open it", async () => {
    const states: string[] = []; const stop = h.watch((await h.pull(0, 1)).serverCursor, () => {}, { onState: (s) => states.push(s) });
    await until(() => states.includes("live"));
    await o.revoke(hc.deviceId);
    await until(() => states.includes("revoked"), 4000); stop();
    expect(await code(h.wait(0, 1))).toBe("403:revoked");
  });

  it("a helper cannot reach restricted data by calling the API directly", async () => {
    // a second shop in the same running server and database
    const anon = new TarazuApi(BASE), oc = await anon.createShop({ shopName: "Shop B", ownerName: "Sita", deviceName: "S phone" }), o = new TarazuApi(BASE, oc.token);
    await o.addHelper({ name: "Hari", login: "hari@mail.com", password: "hari-pass" }); const hc = await anon.login({ login: "hari@mail.com", password: "hari-pass", deviceName: "H phone" }), h = new TarazuApi(BASE, hc.token);
    const oi = newIdentity(); await o.registerKey(oi.pub);
    const oCore = new DeviceCore({ deviceId: oc.deviceId, deviceName: oc.deviceName, actorId: oc.memberId, actorName: oc.memberName, role: "owner" });
    const mk = (d: Parameters<DeviceCore["create"]>[0]) => { const e = oCore.create(d); return signEvent(e, oi.seed); };
    await o.push([mk({ k: "PRODUCT_SAVED", ...maggi, costPaise: 700 }), mk({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", phone: "9999999999", isNew: true, openingDuePaise: 5000 })]);
    expect(await code(h.exportRecords())).toBe("403:not_allowed");
    expect(await code(h.members())).toBe("403:owner_only"); expect(await code(h.activity())).toBe("403:owner_only"); expect(await code(h.createBackup())).toBe("403:owner_only");
    expect((await h.me()).view).toEqual({ customers: true, balances: true, inventory: true, costs: false, profit: false, export: false });
    expect(JSON.stringify(await h.pull(0, 100))).not.toContain("costPaise");
    expect((await h.report()).profit).toBeNull();
    await o.setPermissions(hc.memberId, ["view_customers", "view_balances"], ["view_costs"]);
    expect(await code(h.customers())).toBe("403:not_allowed");
    expect(JSON.stringify(await h.pull(0, 100))).not.toContain("Ramesh");
    expect((await h.inventory()).products[0].costPaise).toBe(700);
    expect((await h.report()).outstanding.byCustomer).toEqual([]);
    expect((await o.report()).outstanding.totalPaise).toBe(5000);
    expect((await o.summary()).totals.bills).toBe(0);
  });
});
