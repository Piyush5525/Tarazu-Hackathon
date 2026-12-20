// The v1 API over real HTTP against the production server, through the non-visual SDK. Needs `npm run build`; skipped visibly otherwise.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { ApiFailure, TarazuApi, type Creds } from "../shared/sdk/tarazu-api";
import { newIdentity, signEvent } from "@/core/sync/crypto";
import { acceptFromPeer, acceptRelayedPage, envelopesFor, makeSummary, verifyAcks, type Directory } from "@/core/sync/nearby";
import { maggi, sale } from "./helpers";

const built = fs.existsSync("frontend/.next/BUILD_ID");
if (!built) console.warn("[backend-v1-http] frontend/.next is missing: run `npm run build`. Suite SKIPPED, not passed.");
const PORT = 3573, BASE = `http://127.0.0.1:${PORT}`;
let dir = "", proc: ChildProcess | null = null;
const start = () => new Promise<void>((res, rej) => {
  const p = spawn(process.execPath, ["backend/server.mjs"], { env: { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", TARAZU_DATA_DIR: dir, TARAZU_HTTP: "1", NODE_ENV: "production" as const, TARAZU_RATE_LIMIT: "120", TARAZU_NO_BACKUP: "1" }, stdio: ["ignore", "pipe", "pipe"] });
  let out = ""; p.stdout!.on("data", (d: Buffer) => { out += d; if (out.includes("listening")) res(); }); p.stderr!.on("data", (d: Buffer) => (out += d));
  p.on("exit", (c) => rej(new Error("server exited " + c + "\n" + out))); setTimeout(() => rej(new Error("start timeout\n" + out)), 60_000); proc = p;
});
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e) { return e instanceof ApiFailure ? `${e.status}:${e.code}` : String(e); } };

describe.skipIf(!built)("v1 API over HTTP (real server, real SQLite file)", () => {
  let o: TarazuApi, h: TarazuApi, oc: Creds, hc: Creds;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-v1-")); await start();
    const anon = new TarazuApi(BASE); oc = await anon.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" }); o = new TarazuApi(BASE, oc.token);
    await o.addHelper({ name: "Raju", login: "raju@mail.com", password: "raju-pass" }); hc = await anon.login({ login: "raju@mail.com", password: "raju-pass", deviceName: "Helper phone" }); h = new TarazuApi(BASE, hc.token);
  }, 90_000);
  afterAll(async () => { if (proc) { proc.removeAllListeners("exit"); proc.kill(); await new Promise((r) => setTimeout(r, 600)); } fs.rmSync(dir, { recursive: true, force: true }); });

  it("device keys: register once, never replace; directory shows both phones with keys; helper may read it", async () => {
    const oi = newIdentity(), hi = newIdentity();
    expect(await o.registerKey(oi.pub)).toMatchObject({ ok: true }); expect(await h.registerKey(hi.pub)).toMatchObject({ ok: true });
    expect(await code(h.registerKey(newIdentity().pub))).toBe("409:key_exists");
    expect(await code(h.registerKey("nothex"))).toBe("400:bad_input");
    const d = await h.directory(); expect(d.devices.map((x) => x.pubkey).sort()).toEqual([oi.pub, hi.pub].sort()); expect(d.serverKey).toMatch(/^[0-9a-f]{64}$/);
    (globalThis as Record<string, unknown>).__ids = { oi, hi };
  });
  it("owner offline, helper gateway: relay push/pull over HTTP, acks proven, sealed page, cost data kept from the helper", async () => {
    const { oi, hi } = (globalThis as Record<string, unknown>).__ids as Record<string, ReturnType<typeof newIdentity>>;
    const dir = (await h.directory()) as unknown as Directory;
    const ownerCore = new DeviceCore({ deviceId: oc.deviceId, deviceName: oc.deviceName, actorId: oc.memberId, actorName: oc.memberName, role: "owner" });
    const helperCore = new DeviceCore({ deviceId: hc.deviceId, deviceName: hc.deviceName, actorId: hc.memberId, actorName: hc.memberName, role: "helper" });
    const mk = (c: DeviceCore, seed: string, d: Parameters<DeviceCore["create"]>[0]) => { const e = c.create(d); const s = signEvent(e, seed); c.events.set(e.id, s); return s; };
    mk(ownerCore, oi.seed, { k: "PRODUCT_SAVED", ...maggi, costPaise: 700 }); mk(ownerCore, oi.seed, sale("prod-maggi", 10, "all"));
    mk(helperCore, hi.seed, sale("prod-maggi", 20, "all"));
    expect((await h.push([...helperCore.events.values()])).acks[0].status).toBe("accepted");   // helper has internet
    const envs = envelopesFor(ownerCore, makeSummary(helperCore, oc.shopId), { serverKey: dir.serverKey });
    const got = acceptFromPeer(helperCore, JSON.parse(JSON.stringify(envs)), { directory: dir });
    expect(got.rejected).toEqual([]); expect(got.accepted.length).toBe(2);
    expect(JSON.stringify([...helperCore.events.values()])).not.toContain("costPaise");
    const up = await h.relayPush(got.accepted);
    expect(up.acks.map((a) => a.status)).toEqual(["accepted", "accepted"]);
    expect(verifyAcks(oc.shopId, up.acks, up.serverKey).length).toBe(2);
    const page = await h.relayPull(oc.deviceId, 0, 300);
    expect(JSON.stringify(page)).not.toContain("Raju");
    const merged = acceptRelayedPage(ownerCore, page, { seed: oi.seed, serverKey: page.serverKey, shopId: oc.shopId });
    expect(merged.merged).toBe(1);
    expect(ownerCore.book.stock.get("prod-maggi")!.value).toBe(70);
    const full = (await o.pull(0, 100)).events.find((x) => x.ev.data.k === "PRODUCT_SAVED")!;
    expect((full.ev.data as { costPaise?: number }).costPaise).toBe(700);                        // owner's cloud copy is complete
    expect(JSON.stringify((await h.pull(0, 100)).events)).not.toContain("costPaise");            // helper pull stays redacted
    expect(await code(h.relayPull(hc.deviceId.replace(/.$/, "x"), 0))).toBe("404:no_such_device");
  });
  it("permissions, reports, conflicts, activity, backups behave by role", async () => {
    const members = (await o.members()).members, helperM = members.find((m) => m.role === "helper")!;
    expect(await code(h.members())).toBe("403:owner_only"); expect(await code(h.setPermissions(helperM.id, ["sell"]))).toBe("403:owner_only");
    expect((await o.setPermissions(helperM.id, ["sell"])).denied).toEqual(["sell"]);
    const rep = await o.report(), hr = await h.report();
    expect(rep.sales.totalPaise).toBe(30_000); expect(rep.profit).not.toBeNull(); expect(hr.profit).toBeNull();
    expect((await h.conflicts()).openCount).toBe(0);
    expect((await o.activity(50)).items.some((x) => x.action === "permissions_changed")).toBe(true);
    expect(await code(h.activity())).toBe("403:owner_only");
    const b = await o.createBackup(); expect(b.events).toBeGreaterThan(0); expect((await o.backups()).items[0].file).toBe(b.file);
    expect(await code(h.createBackup())).toBe("403:owner_only");
    expect(await code(new TarazuApi(BASE).members())).toBe("401:no_token");
    expect(await code(new TarazuApi(BASE, "wrong").directory())).toBe("401:bad_token");
  });
  it("rate limit: a client hammering the server gets 429 while others are unaffected", async () => {
    const noisy = new TarazuApi(BASE, "noisy-token-0000000000000000"); const results: string[] = [];
    for (let i = 0; i < 140; i++) results.push(await code(noisy.serverKey()));
    expect(results.filter((x) => x === "429:rate_limited").length).toBeGreaterThan(0);
    expect(results[0]).toBe("401:bad_token");
    expect(await code(o.serverKey())).toBe("ok");
  });
});
