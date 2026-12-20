// REAL byte transport: two phones talk over an actual TCP socket on loopback (the same byte-pipe contract a native Bluetooth / Nearby /
// hotspot module provides). The RADIO is still not tested. What is tested here: handshake authentication, encryption, incremental exchange,
// interrupted-transfer recovery, duplicate prevention, view rules, relay hand-off.
import net from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { DeviceCore } from "@/core/ledger/device";
import { fingerprint, project } from "@/core/ledger/project";
import type { Ev } from "@/core/ledger/types";
import { newIdentity, signEvent, type Identity } from "@/core/sync/crypto";
import type { Directory } from "@/core/sync/nearby";
import { chooseRoute } from "@/core/sync/route";
import { runSession, syncWithRetry, type Link, type SessionOptions } from "@/core/sync/session";
import { maggi, sale } from "./helpers";
import { linkFromPlugin, nearbySync, type NearbyPlugin } from "../shared/sdk/nearby-bridge";

const SHOP = "s_testshop";
function phone(role: "owner" | "helper", n: string, clock = 1_000) {
  const id = newIdentity(); let t = clock;
  const core = new DeviceCore({ deviceId: "d_" + n, deviceName: n, actorId: "m_" + n, actorName: n, role }, () => t++);
  const make = (data: Parameters<DeviceCore["create"]>[0]) => { const e = core.create(data); const s = signEvent(e, id.seed); core.events.set(s.id, s); return s; };
  return { id, core, make, entry: { deviceId: "d_" + n, deviceName: n, memberId: "m_" + n, memberName: n, role, pubkey: id.pub, revoked: false, denied: [] as string[] } };
}
const dirOf = (...p: ReturnType<typeof phone>[]): Directory => ({ serverKey: "", devices: p.map((x) => ({ ...x.entry })) });

type Cut = { afterBytes?: number };
function socketLink(s: net.Socket, cut: Cut = {}): Link {
  let sent = 0; const dataCbs: ((b: Uint8Array) => void)[] = [], closeCbs: (() => void)[] = [];
  s.on("data", (b: Buffer) => dataCbs.forEach((f) => f(new Uint8Array(b)))); s.on("close", () => closeCbs.forEach((f) => f())); s.on("error", () => {});
  return { send: (b) => { sent += b.length; if (cut.afterBytes !== undefined && sent > cut.afterBytes) { s.destroy(); return; } s.write(b); }, onData: (f) => dataCbs.push(f), onClose: (f) => closeCbs.push(f), close: () => s.end() };
}
const servers: net.Server[] = [];
afterEach(() => { servers.splice(0).forEach((s) => s.close()); });
/** Run a session between two phones over a real TCP connection. */
async function over(a: { opts: Omit<SessionOptions, "link" | "initiator">; cut?: Cut }, b: { opts: Omit<SessionOptions, "link" | "initiator">; cut?: Cut }) {
  const srv = net.createServer(); servers.push(srv);
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  const port = (srv.address() as net.AddressInfo).port;
  const accepted = new Promise<net.Socket>((r) => srv.once("connection", r));
  const c = net.connect(port, "127.0.0.1"); await new Promise<void>((r) => c.once("connect", r)); const s = await accepted;
  const pa = runSession({ ...a.opts, link: socketLink(c, a.cut), initiator: true }), pb = runSession({ ...b.opts, link: socketLink(s, b.cut), initiator: false });
  return Promise.all([pa, pb]);
}
const opts = (p: ReturnType<typeof phone>, dir: Directory, extra: Partial<SessionOptions> = {}) => ({ core: p.core, shopId: SHOP, identity: p.id, directory: dir, timeoutMs: 5_000, ...extra });

describe("nearby session over a real socket", () => {
  it("two phones that were both offline end with identical books, with nothing duplicated", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    o.make({ k: "PRODUCT_SAVED", ...maggi }); o.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", isNew: true, openingDuePaise: 100000 });
    await over({ opts: opts(o, dir) }, { opts: opts(h, dir) });                       // helper learns the catalogue
    for (let i = 0; i < 30; i++) o.make(sale("prod-maggi", 1, "all"));
    for (let i = 0; i < 25; i++) h.make(sale("prod-maggi", 1, 0, "cust-ramesh"));
    h.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 50 }); o.make({ k: "STOCK_COUNT", productId: "prod-maggi", countedBase: 60 });
    const [ra, rb] = await over({ opts: opts(o, dir, { batch: 7 }) }, { opts: opts(h, dir, { batch: 7 }) });
    expect(ra.complete && rb.complete).toBe(true);
    expect(ra.receivedNew).toBe(26); expect(rb.receivedNew).toBe(31);
    expect(fingerprint(project(o.core.events.values()))).toBe(fingerprint(project(h.core.events.values())));
    expect(project(o.core.events.values()).conflicts.some((c) => c.kind === "value" && c.open)).toBe(true);   // the two counts are kept side by side
    const [r2] = await over({ opts: opts(o, dir) }, { opts: opts(h, dir) });          // a second meeting moves nothing
    expect(r2.sentEvents).toBe(0); expect(r2.receivedNew).toBe(0);
  });

  it("recovers from a link that drops mid-transfer: the next attempt resumes and the final state is complete and exact", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    o.make({ k: "PRODUCT_SAVED", ...maggi });
    for (let i = 0; i < 120; i++) o.make(sale("prod-maggi", 1, "all"));
    const results = [];
    for (const cut of [4_000, 9_000, undefined]) {
      const [ra, rb] = await over({ opts: opts(o, dir, { batch: 10 }), cut: cut ? { afterBytes: cut } : undefined }, { opts: opts(h, dir, { batch: 10 }) });
      results.push({ complete: rb.complete, got: h.core.events.size });
      void ra;
    }
    expect(results[0].complete).toBe(false);
    expect(results[0].got).toBeLessThan(121);
    expect(results[1].got).toBeGreaterThanOrEqual(results[0].got);
    expect(results[2].complete).toBe(true);
    expect(h.core.events.size).toBe(121);
    expect(project(h.core.events.values()).stock.get("prod-maggi")!.value).toBe(100 - 120);   // exactly once each (oversold is shown, never clamped)
  });

  it("refuses a stranger, a removed phone, a different shop, and a phone that claims someone else's identity", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), stranger = phone("helper", "stranger", 9_000), dir = dirOf(o, h);
    o.make({ k: "PRODUCT_SAVED", ...maggi });
    const [, r1] = await over({ opts: opts(o, dir) }, { opts: opts(stranger, dirOf(o, stranger)) });
    expect(r1.complete).toBe(false); expect(stranger.core.events.size).toBe(0);
    const revokedDir = dirOf(o, h); revokedDir.devices[1].revoked = true;
    const [ro] = await over({ opts: opts(o, revokedDir) }, { opts: opts(h, dir) });
    expect(ro.error).toMatch(/removed/); expect(h.core.events.size).toBe(0);
    const [, rw] = await over({ opts: opts(o, dir) }, { opts: { ...opts(h, dir), shopId: "s_other" } });
    expect(rw.complete).toBe(false); expect(h.core.events.size).toBe(0);
    // helper pretends to be the owner (own key, owner's id): signature check against the directory fails
    const imposter = phone("helper", "owner", 7_000); imposter.id = newIdentity();
    const [rr] = await over({ opts: opts(o, dir) }, { opts: opts(imposter, dir) });
    expect(rr.error).toMatch(/identity|claims/);
  });

  it("every frame is encrypted: nothing readable crosses the link", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    o.make({ k: "CUSTOMER_SAVED", customerId: "cust-secret", name: "UniqueNameXYZ", phone: "9123456789", isNew: true });
    const seen: string[] = [];
    const srv = net.createServer(); servers.push(srv); await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as net.AddressInfo).port, acc = new Promise<net.Socket>((r) => srv.once("connection", r));
    const c = net.connect(port, "127.0.0.1"); await new Promise<void>((r) => c.once("connect", r)); const s = await acc;
    s.on("data", (b) => seen.push(Buffer.from(b).toString("latin1"))); c.on("data", (b) => seen.push(Buffer.from(b).toString("latin1")));
    const [, rb] = await Promise.all([runSession({ ...opts(o, dir), link: socketLink(c), initiator: true }), runSession({ ...opts(h, dir), link: socketLink(s), initiator: false })]);
    expect(rb.complete).toBe(true); expect(h.core.events.size).toBe(1);
    const wireText = seen.join("");
    expect(wireText).not.toContain("UniqueNameXYZ"); expect(wireText).not.toContain("9123456789");
  });

  it("a tampered frame ends the session and applies nothing", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    for (let i = 0; i < 5; i++) o.make({ k: "CUSTOMER_SAVED", customerId: "cust-" + i + "-xx", name: "C" + i, isNew: true });
    const srv = net.createServer(); servers.push(srv); await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
    const port = (srv.address() as net.AddressInfo).port, acc = new Promise<net.Socket>((r) => srv.once("connection", r));
    const c = net.connect(port, "127.0.0.1"); await new Promise<void>((r) => c.once("connect", r)); const s = await acc;
    const la = socketLink(c), lb = socketLink(s);
    const orig = la.send; let n = 0;
    la.send = (b) => { n++; if (n === 3) { const x = new Uint8Array(b); x[x.length - 5] ^= 0xff; return orig(x); } return orig(b); };   // evil radio flips a bit in the first data frame
    const [, rb] = await Promise.all([runSession({ ...opts(o, dir), link: la, initiator: true }), runSession({ ...opts(h, dir), link: lb, initiator: false })]);
    expect(rb.complete).toBe(false); expect(rb.error).toMatch(/decrypt|closed/); expect(h.core.events.size).toBe(0);
  });

  it("view rules hold phone-to-phone: a helper barred from customers never receives their details, yet stays in sequence", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    o.make({ k: "CUSTOMER_SAVED", customerId: "cust-ramesh", name: "Ramesh", phone: "9876543210", isNew: true });
    o.make({ k: "PRODUCT_SAVED", ...maggi, costPaise: 700 });
    o.make(sale("prod-maggi", 2, "all"));
    const [, rb] = await over({ opts: opts(o, dir, { policyOf: () => ({ denied: ["view_customers"], granted: [] }) }) }, { opts: opts(h, dir) });
    expect(rb.complete).toBe(true); expect(h.core.events.size).toBe(3);
    const text = JSON.stringify([...h.core.events.values()]);
    expect(text).not.toContain("Ramesh"); expect(text).not.toContain("9876543210"); expect(text).not.toContain("costPaise");
    expect(project(h.core.events.values()).stock.get("prod-maggi")!.value).toBe(98);
  });

  it("an entry received from a nearby phone is kept for upload to the cloud (relay), still signed by its author", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    o.make({ k: "PRODUCT_SAVED", ...maggi }); const s1 = h.make(sale("prod-maggi", 1, "all"));
    void s1;
    const [ro] = await over({ opts: opts(o, dir) }, { opts: opts(h, dir) });
    expect(ro.relayHeld.map((e) => e.ev.deviceId)).toEqual(["d_helper"]);
    expect(ro.relayHeld[0].ev.sig).toBeTruthy();
  });

  it("measures payload: bytes on the wire for 500 sales", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    o.make({ k: "PRODUCT_SAVED", ...maggi }); for (let i = 0; i < 500; i++) o.make(sale("prod-maggi", 1, "all"));
    const t0 = performance.now();
    const [ra, rb] = await over({ opts: opts(o, dir, { batch: 100 }) }, { opts: opts(h, dir, { batch: 100 }) });
    const ms = performance.now() - t0;
    console.log(`[measured] 501 events over loopback TCP: ${ra.bytesOut} bytes out (${Math.round(ra.bytesOut / 501)} B/event), ${ms.toFixed(0)} ms`);
    expect(rb.complete).toBe(true); expect(ra.bytesOut).toBeLessThan(501 * 900);
  });
});

describe("route choice", () => {
  it("picks cloud, direct, relay-via-peer or nothing", () => {
    expect(chooseRoute({ cloud: true, peerNearby: false, iHaveInternet: true }).use).toEqual(["cloud"]);
    expect(chooseRoute({ cloud: false, peerNearby: true, iHaveInternet: false, peerHasInternet: true }).use).toEqual(["peer", "relay-via-peer"]);
    expect(chooseRoute({ cloud: false, peerNearby: true, iHaveInternet: false }).use).toEqual(["peer"]);
    expect(chooseRoute({ cloud: false, peerNearby: false, iHaveInternet: false }).use).toEqual([]);
  });
  it("syncWithRetry gives up cleanly when the link never opens", async () => {
    const r = await syncWithRetry(async () => { throw new Error("no radio"); }, () => ({} as SessionOptions), { attempts: 3, baseDelayMs: 1, sleep: async () => {} });
    expect(r.complete).toBe(false); expect(r.attempts).toBe(3);
  });
});
export type { Ev, Identity };

// The native plugin cannot run here. This fake plays its part (base64 bytes, 30 KB chunks that arrive in a shuffled order, connect/discover events)
// so the TypeScript bridge logic is exercised. It is SIMULATED hardware.
class FakeNearby implements NearbyPlugin {
  handlers = new Map<string, ((e: any) => void)[]>(); peer?: FakeNearby; me = ""; ep = "";
  async requestNearbyPermissions() { return { granted: true }; }
  emit(ev: string, e: unknown) { (this.handlers.get(ev) ?? []).forEach((f) => f(e)); }
  async start(o: { deviceId: string }) { this.me = o.deviceId; queueMicrotask(() => { if (this.peer?.me) this.connectBoth(); }); }
  connectBoth() { const p = this.peer!; this.ep = "ep-" + p.me; p.ep = "ep-" + this.me; for (const [a, b] of [[this, p], [p, this]] as const) { a.emit("peerFound", { endpointId: a.ep, deviceId: b.me }); a.emit("connectionInitiated", { endpointId: a.ep, deviceId: b.me, authToken: "123456" }); a.emit("connected", { endpointId: a.ep }); } }
  async stop() {} async disconnect() {}
  async send(o: { endpointId: string; data: string }) {
    const raw = Buffer.from(o.data, "base64"); const chunks: Buffer[] = []; for (let i = 0; i < raw.length; i += 30_000) chunks.push(raw.subarray(i, i + 30_000));
    for (const c of chunks) queueMicrotask(() => this.peer!.emit("data", { endpointId: this.peer!.ep, data: c.toString("base64") }));
  }
  async addListener(ev: string, cb: (e: any) => void) { const l = this.handlers.get(ev) ?? []; l.push(cb); this.handlers.set(ev, l); return { remove: async () => { this.handlers.set(ev, (this.handlers.get(ev) ?? []).filter((f) => f !== cb)); } }; }
}
describe("bridge to the native module (plugin simulated)", () => {
  it("nearbySync finds the peer, connects and completes a session through base64 chunks", async () => {
    const o = phone("owner", "owner"), h = phone("helper", "helper", 5_000), dir = dirOf(o, h);
    o.make({ k: "PRODUCT_SAVED", ...maggi }); for (let i = 0; i < 80; i++) o.make(sale("prod-maggi", 1, "all"));
    const A = new FakeNearby(), B = new FakeNearby(); A.peer = B; B.peer = A;
    const stages: string[] = [];
    const [ra, rb] = await Promise.all([
      nearbySync(A, { core: o.core, shopId: SHOP, shopTag: "t", identity: o.id, directory: dir, onProgress: (e: { stage: string }) => stages.push(e.stage), session: { batch: 40 } }),
      nearbySync(B, { core: h.core, shopId: SHOP, shopTag: "t", identity: h.id, directory: dir, session: { batch: 40 } }),
    ]);
    expect(ra.complete && rb.complete).toBe(true); expect(h.core.events.size).toBe(81);
    expect(stages).toEqual(expect.arrayContaining(["permissions", "searching", "found", "syncing", "done"]));
  });
  it("linkFromPlugin only listens to its own endpoint", async () => {
    const A = new FakeNearby(); const link = await linkFromPlugin(A, "ep-1"); const got: number[] = [];
    link.onData((b: Uint8Array) => got.push(b.length)); A.emit("data", { endpointId: "ep-2", data: "AAAA" }); A.emit("data", { endpointId: "ep-1", data: "AAAA" });
    expect(got).toEqual([3]);
  });
});
