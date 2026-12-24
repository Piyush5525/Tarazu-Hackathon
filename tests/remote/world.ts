// A whole small world for the internet connection: the real relay code on a real SQLite, and phones that run the real mailbox engine over
// the real IndexedDB code (fake-indexeddb). There is NO other path between the phones here, so whatever arrives came through the relay.
import "fake-indexeddb/auto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import worker from "../../cloud/relay/src/index";
import type { D1, D1Statement, Env } from "../../cloud/relay/src/env";
import { DeviceCore } from "@/core/ledger/device";
import { getMeta, openHub, putMeta, RetailDb } from "@/core/ledger/db";
import { newHubState, type Creds, type HubState } from "@/core/ledger/hub";
import { uid } from "@/core/ledger/device";
import { signEvent } from "@/core/sync/crypto";
import * as remote from "@/core/sync/remote";
import type { RemoteCtx, RemoteResult } from "@/core/sync/remote";
import type { Ev, EventData } from "@/core/ledger/types";

export const URL_ = "https://relay.test";
const sqlOf = (dir: string) => fs.readdirSync(path.resolve(dir)).sort().map((f) => fs.readFileSync(path.resolve(dir, f), "utf8")).join("\n");

/** Cloudflare's D1 interface over node's SQLite: same SQL, same database engine. A batch is one transaction, as on D1. */
export function d1(db: DatabaseSync): D1 {
  type Raw = D1Statement & { go(): { results: never[]; meta: { changes: number } } };
  const make = (sql: string, args: unknown[]): Raw => {
    const go = () => { const st = db.prepare(sql); if (st.columns().length) return { results: st.all(...(args as never[])) as never[], meta: { changes: 0 } }; const r = st.run(...(args as never[])); return { results: [] as never[], meta: { changes: Number(r.changes) } }; };
    return { go, bind: (...v) => make(sql, v), all: async () => go(), run: async () => go(), first: async () => (go().results[0] ?? null) as never };
  };
  return { prepare: (s) => make(s, []), batch: async (l) => { db.exec("BEGIN"); try { const r = l.map((s) => (s as Raw).go()); db.exec("COMMIT"); return r as never; } catch (e) { db.exec("ROLLBACK"); throw e; } } };
}

export class Relay {
  sql = new DatabaseSync(":memory:"); vault = new DatabaseSync(":memory:"); env: Env; down = false; log: { path: string; body: string; status: number }[] = [];
  /** change what comes back or goes in, to play the network's tricks */ onReply?: (path: string, r: Response) => Promise<Response> | Response; onRequest?: (path: string, body: string) => string;
  constructor(env: Partial<Env> = {}) {
    this.sql.exec(sqlOf("cloud/relay/migrations")); this.vault.exec(sqlOf("cloud/relay/migrations-backup"));
    const free = { limit: async () => ({ success: true }) };
    this.env = { DB: d1(this.sql), VAULT: d1(this.vault), RL_OPEN: free, RL_PHONE: free, ...env };
  }
  fetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
    if (this.down) throw new TypeError("Failed to fetch");
    const p = new URL(url).pathname; let body = String(init.body ?? ""); if (this.onRequest) body = this.onRequest(p, body);
    const r = await worker.fetch(new Request(url, { method: init.method, headers: init.headers, ...(body ? { body } : {}) }), this.env);
    this.log.push({ path: p, body, status: r.status });
    return this.onReply ? this.onReply(p, r) : r;
  };
  /** everything the relay has on disk, as text */
  dump() { return ["rooms", "devices", "invites", "mail"].map((t) => JSON.stringify(this.sql.prepare(`SELECT * FROM ${t}`).all())).concat(["parts", "versions"].map((t) => JSON.stringify(this.vault.prepare(`SELECT * FROM ${t}`).all()))).join("\n"); }
  waiting(pub?: string) { return (this.sql.prepare(`SELECT COUNT(*) AS n FROM mail WHERE taken_at IS NULL ${pub ? "AND recipient = ?" : ""}`).get(...(pub ? [pub] : [])) as { n: number }).n; }
}

export class Phone {
  db: RetailDb; core!: DeviceCore; creds!: Creds; online = true; t = Date.now(); skew = 0; private busy: Promise<unknown> = Promise.resolve(); crashAt: string | null = null; lastResult?: RemoteResult;
  constructor(public name: string, public relay: Relay, private file = `${name}-${uid()}`) { this.db = new RetailDb(file); }
  ctx: RemoteCtx = {
    get db(): RetailDb { throw new Error("set below"); },
    fetch: (async (u: string, i: RequestInit) => { if (!this.online) throw new TypeError("Failed to fetch"); return this.relay.fetch(u, i); }) as typeof fetch,
    now: () => Date.now() + this.skew,
    lock: <T,>(fn: () => Promise<T>) => { const run = this.busy.then(fn); this.busy = run.catch(() => undefined); return run; },
    crash: (at: string) => { if (this.crashAt === at) { this.crashAt = null; throw new Error("the phone died at " + at); } },
  };
  /** Close the app and open it again: only what is on disk survives. */
  async restart() {
    this.db.close(); this.db = new RetailDb(this.file); this.busy = Promise.resolve(); this.bind();
    const c = await getMeta<Creds>(this.db, "creds"); if (c) await this.open(c); return this;
  }
  bind() { Object.defineProperty(this.ctx, "db", { configurable: true, get: () => this.db }); return this; }
  async open(c: Creds) {
    this.creds = c; this.core = new DeviceCore({ deviceId: c.deviceId, deviceName: c.deviceName, actorId: c.memberId, actorName: c.memberName, role: c.role });
    await this.load();
  }
  async load() { this.core.ingest((await this.db.events.toArray()).map((r) => r.ev)); }
  /** what client.ts command() does: stamp, sign when this phone has a key, and report success only once it is on disk */
  async make(data: EventData, o: { opId?: string; at?: number; reason?: string } = {}): Promise<Ev> {
    return this.ctx.lock(async () => {
      await this.load(); const n = this.core.events.size; let ev = this.core.create(data, o); if (this.core.events.size === n) return ev;
      const cfg = await remote.remoteCfg(this.db); if (cfg) { ev = signEvent(ev, cfg.id.seed); this.core.events.set(ev.id, ev); }
      await this.db.events.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: this.creds.role === "owner" ? "synced" : "local", ev }); return ev;
    });
  }
  async sync(force = false): Promise<RemoteResult> {
    const r = await remote.remoteRun(this.ctx, { force }); this.lastResult = r;
    if (r.joined) await this.open(r.joined); else if (this.core) await this.load();
    return r;
  }
  /** sync, but the phone dies at the given step; then the app is opened again */
  async dieAt(step: string) { this.crashAt = step; let died = false; try { await this.sync(); } catch (e) { died = /the phone died/.test((e as Error).message); if (!died) throw e; } this.crashAt = null; await this.restart(); return died; }
  get book() { return this.core.book; }
  hub() { return openHub(this.db, this.ctx.now); }
  async state(id: string) { return this.db.events.where("id").equals(id).first(); }
  async counts() { const c = { local: 0, synced: 0, rejected: 0, quarantined: 0, atRelay: 0 }; for (const r of await this.db.events.toArray()) { c[r.delivery]++; if (r.delivery === "local" && r.sentAt) c.atRelay++; } return c; }
  cfg() { return remote.remoteCfg(this.db); }
}
export async function ownerPhone(relay: Relay, shopName = "Fictional Kirana", on = true, url = URL_) {
  const p = new Phone("owner", relay).bind(), { state, owner } = newHubState({ shopName, ownerName: "Meena", deviceName: "Owner phone" });
  await putMeta(p.db, "hub", state satisfies HubState); const c = { ...owner, mode: "hub" } as Creds; await putMeta(p.db, "creds", c); await p.open(c);
  if (on) await remote.turnOn(p.ctx, url);
  return p;
}
/** The whole pairing: invitation, request, owner's yes, first copy of the book. */
export async function join(owner: Phone, name: string, opts: { denied?: string[]; typed?: boolean; url?: string } = {}) {
  const inv = await remote.invite(owner.ctx, opts.denied), h = new Phone(name, owner.relay).bind();
  await remote.askToJoin(h.ctx, { code: opts.typed ? inv.text : inv.qr, name, deviceName: name + "'s phone", url: opts.url ?? URL_ });
  await h.sync(); await owner.sync();
  const pub = (await h.cfg())!.id.pub; await remote.answerJoin(owner.ctx, pub, true);
  await owner.sync(); await h.sync(); await h.sync();
  if (!h.core) throw new Error(name + " did not join"); return h;
}
