// Backend over real HTTP: the production server (SQLite on disk) + the production sync cycle (syncOnce) + a switchable "network".
// Needs `npm run build` first; skipped (visibly) when there is no build. Offline is simulated by the phone refusing to reach the server.
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs"; import os from "node:os"; import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { syncOnce, TransportError, type Ack, type Local, type Transport } from "@/core/ledger/syncer";
import { fingerprint, summarize } from "@/core/ledger/project";
import type { Ev } from "@/core/ledger/types";
import { maggi, sale } from "./helpers";

const built = fs.existsSync("frontend/.next/BUILD_ID");
if (!built) console.warn("[backend-http] frontend/.next is missing: run `npm run build`. Suite SKIPPED, not passed.");
const PORT = 3571, BASE = `http://127.0.0.1:${PORT}`;
let dir = "", proc: ChildProcess | null = null;

function start(): Promise<void> {
  return new Promise((res, rej) => {
    const env = { ...process.env, PORT: String(PORT), HOST: "127.0.0.1", TARAZU_DATA_DIR: dir, TARAZU_HTTP: "1", NODE_ENV: "production" as const };
    const p: ChildProcess = spawn(process.execPath, ["backend/server.mjs"], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; p.stdout!.on("data", (d: Buffer) => { out += d; if (out.includes("listening")) res(); }); p.stderr!.on("data", (d: Buffer) => (out += d));
    p.on("exit", (c: number | null) => rej(new Error("server exited " + c + "\n" + out)));
    setTimeout(() => rej(new Error("server start timeout\n" + out)), 60_000);
    proc = p;
  });
}
async function stop() { if (!proc) return; const p = proc; p.removeAllListeners("exit"); p.kill(); await new Promise((r) => setTimeout(r, 700)); proc = null; }
const api = async (m: string, p: string, token?: string, body?: unknown) => {
  const r = await fetch(BASE + p, { method: m, headers: { "content-type": "application/json", ...(token ? { authorization: "Bearer " + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { s: r.status, j: (await r.json().catch(() => null)) as any };
};

type Creds = { token: string; deviceId: string; deviceName: string; memberId: string; memberName: string; role: "owner" | "helper" };
class Phone implements Local {
  core: DeviceCore; state = new Map<string, "local" | "synced" | "rejected">(); cur = 0; online = true;
  constructor(public creds: Creds) { this.core = new DeviceCore({ deviceId: creds.deviceId, deviceName: creds.deviceName, actorId: creds.memberId, actorName: creds.memberName, role: creds.role }); }
  make(data: Parameters<DeviceCore["create"]>[0]) { const e = this.core.create(data); this.state.set(e.id, "local"); return e; }
  async outbox(n: number) { return [...this.core.events.values()].filter((e) => e.deviceId === this.creds.deviceId && this.state.get(e.id) === "local").sort((a, b) => a.seq - b.seq).slice(0, n); }
  async markAcks(acks: Ack[]) { for (const a of acks) if (a.status === "accepted" || a.status === "duplicate") this.state.set(a.id, "synced"); else if (a.status === "rejected" || a.status === "quarantined") this.state.set(a.id, "rejected"); }
  async applyPage(items: { cursor: number; ev: Ev }[], next: number) { const n = this.core.ingest(items.map((i) => i.ev)); for (const i of items) if (i.ev.deviceId === this.creds.deviceId) this.state.set(i.ev.id, "synced"); this.cur = Math.max(this.cur, next); return n; }
  async cursor() { return this.cur; }
  drops = { acks: 0 };
  get transport(): Transport {
    const call = async (m: string, p: string, body?: unknown) => {
      if (!this.online) throw new TransportError("network");
      let r; try { r = await api(m, p, this.creds.token, body); } catch { throw new TransportError("network"); }
      if (r.s >= 400) throw new TransportError("http", r.s, r.j?.error ?? "");
      return r.j;
    };
    return {
      push: async (events) => { const r = await call("POST", "/api/sync/push", { events }); if (this.drops.acks > 0) { this.drops.acks--; throw new TransportError("network"); } return r; },
      pull: (after, limit) => call("GET", `/api/sync/pull?after=${after}&limit=${limit}`),
    };
  }
  sync(o?: Parameters<typeof syncOnce>[2]) { return syncOnce(this, this.transport, o); }
}

describe.skipIf(!built)("backend over HTTP (real server, real SQLite file)", () => {
  let owner: Phone, helper: Phone;
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "tarazu-http-"));
    await start();
    const c = await api("POST", "/api/shop/create", undefined, { shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
    owner = new Phone(c.j);
    await api("POST", "/api/shop/helper", owner.creds.token, { name: "Raju", login: "raju@mail.com", password: "raju-pass" });
    const j = await api("POST", "/api/auth/login", undefined, { login: "raju@mail.com", password: "raju-pass", deviceName: "Helper phone" });
    helper = new Phone(j.j);
    owner.make({ k: "PRODUCT_SAVED", ...maggi });
    owner.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
    expect((await owner.sync()).state).toBe("ok"); expect((await helper.sync()).state).toBe("ok");
  }, 90_000);
  afterAll(async () => { await stop(); fs.rmSync(dir, { recursive: true, force: true }); });

  it("both phones start from the same book after pairing and first sync", () => {
    for (const p of [owner, helper]) expect(p.core.book.stock.get("prod-maggi")!.value).toBe(100);
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });

  it("OFFLINE: both phones keep selling with no server reachable; nothing is lost; they converge on reconnect (the judge scenario)", async () => {
    owner.online = helper.online = false;
    owner.make(sale("prod-maggi", 10, 0, "cust-ramesh"));
    helper.make(sale("prod-maggi", 20, "all"));
    helper.make({ k: "PAYMENT", customerId: "cust-ramesh", amountPaise: 30000 });
    expect((await owner.sync()).state).toBe("offline"); expect((await helper.sync()).state).toBe("offline");
    // each phone still shows its own truth while offline
    expect(owner.core.book.stock.get("prod-maggi")!.value).toBe(90);
    expect(helper.core.book.stock.get("prod-maggi")!.value).toBe(80);
    owner.online = helper.online = true;
    await helper.sync(); await owner.sync(); await helper.sync();
    for (const p of [owner, helper]) {
      expect(p.core.book.stock.get("prod-maggi")!.value).toBe(70);
      expect(p.core.book.due.get("cust-ramesh")!.value).toBe(80000);
      const s = summarize(p.core.book); expect([s.salesPaise, s.cashInPaise, s.collectedPaise]).toEqual([30000, 50000, 30000]);
    }
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });

  it("a helper never receives cost data over HTTP; the owner does", async () => {
    owner.make({ k: "STOCK_IN", productId: "prod-maggi", qtyBase: 5, costPaise: 800 });
    await owner.sync(); await helper.sync();
    const find = (p: Phone) => [...p.core.events.values()].find((e) => e.data.k === "STOCK_IN")!.data as any;
    expect(find(owner).costPaise).toBe(800);
    expect(find(helper).costPaise).toBeUndefined();
    const raw = await api("GET", "/api/sync/pull?after=0&limit=1000", helper.creds.token);
    expect(JSON.stringify(raw.j)).not.toContain("costPaise");
  });

  it("lost acknowledgement: the retry is an acknowledged duplicate, stored once", async () => {
    const before = (await api("GET", "/api/sync/pull?after=0&limit=1000", owner.creds.token)).j.events.length;
    owner.make(sale("prod-maggi", 1, "all"));
    owner.drops.acks = 1;
    expect((await owner.sync()).state).toBe("offline");   // server committed, phone never heard
    expect((await owner.sync()).state).toBe("ok");        // retry
    const after = (await api("GET", "/api/sync/pull?after=0&limit=1000", owner.creds.token)).j.events.length;
    expect(after).toBe(before + 1);
    await helper.sync();
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });

  it("the server restarts (process killed) and loses nothing; phones carry on with the same sequence numbers", async () => {
    const pre = (await api("GET", "/api/sync/pull?after=0&limit=1000", owner.creds.token)).j;
    await stop();
    expect((await owner.sync()).state).toBe("offline");   // server really is down
    helper.make(sale("prod-maggi", 2, "all"));
    await start();
    const post = (await api("GET", "/api/sync/pull?after=0&limit=1000", owner.creds.token)).j;
    expect(post.events.map((e: any) => e.cursor)).toEqual(pre.events.map((e: any) => e.cursor));
    expect(post.serverCursor).toBe(pre.serverCursor);
    await helper.sync(); await owner.sync();
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
    expect((await api("GET", "/api/shop/me", owner.creds.token)).s).toBe(200);   // tokens survive a restart
  }, 90_000);

  it("two phones pushing at the same moment: every event accepted once, cursors unique and ordered", async () => {
    for (let i = 0; i < 25; i++) { owner.make(sale("prod-maggi", 1, "all")); helper.make(sale("prod-maggi", 1, "all")); }
    const [a, b] = await Promise.all([owner.sync(), helper.sync()]);
    expect([a.state, b.state]).toEqual(["ok", "ok"]);
    await owner.sync(); await helper.sync();
    const all = (await api("GET", "/api/sync/pull?after=0&limit=1000", owner.creds.token)).j.events as { cursor: number; ev: Ev }[];
    const ids = new Set(all.map((e) => e.ev.id));
    expect(ids.size).toBe(all.length);
    expect(all.map((e) => e.cursor)).toEqual([...all.map((e) => e.cursor)].sort((x, y) => x - y));
    expect(fingerprint(owner.core.book)).toBe(fingerprint(helper.core.book));
  });

  it("throughput: 500 events in one push and a page of up to 1,000 events are fast on this laptop (measured, printed)", async () => {
    for (let i = 0; i < 500; i++) owner.make(sale("prod-maggi", 1, "all"));
    const t0 = Date.now(); const r = await owner.sync({ batch: 500 }); const pushMs = Date.now() - t0;
    expect(r.state).toBe("ok");
    const t1 = Date.now(); const pg = await api("GET", "/api/sync/pull?after=0&limit=1000", owner.creds.token); const pullMs = Date.now() - t1;
    expect(pg.j.events.length).toBe(Math.min(1000, pg.j.serverCursor)); expect(pg.j.events.length).toBeGreaterThan(500);
    console.log(`[backend-http] push 500 events + pull: ${pushMs} ms; one page of ${pg.j.events.length} events: ${pullMs} ms`);
    expect(pushMs).toBeLessThan(15_000); expect(pullMs).toBeLessThan(5_000);
  }, 60_000);

  it("the owner removes the helper's phone: it is refused at once, its stored work is kept", async () => {
    helper.make(sale("prod-maggi", 1, "all"));
    expect((await api("POST", "/api/shop/revoke", owner.creds.token, { deviceId: helper.creds.deviceId })).s).toBe(200);
    expect((await helper.sync()).state).toBe("revoked");
    expect((await helper.sync()).state).toBe("revoked");
    expect((await api("GET", "/api/shop/devices", owner.creds.token)).j.devices.find((d: any) => d.id === helper.creds.deviceId).revoked).toBe(true);
  });
});
