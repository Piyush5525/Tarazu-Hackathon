// Test shop: a real durable server Store (in memory SQLite), two phones with the real DeviceCore, the real sync cycle and a switchable network.
import fs from "node:fs";
import path from "node:path";
import { ApiError, Store } from "@/backend/store";
import { DeviceCore } from "@/core/ledger/device";
import type { Projection } from "@/core/ledger/project";
import { syncOnce, TransportError, type Ack, type Local, type Transport } from "@/core/ledger/syncer";
import type { Ev, EventData } from "@/core/ledger/types";
import { MemoryCatalogue } from "@/core/shop/catalogue";
import { coreSink, ShopCommands, type Sink } from "@/core/shop/commands";

export const CATALOGUE_GZ = path.resolve(import.meta.dirname, "../../Tarazu_ML/System_C/C3_Product_Catalogue/extracted/india_catalogue.json.gz");
export const catalogueBytes = () => new Uint8Array(fs.readFileSync(CATALOGUE_GZ));
export const KURKURE = "8901491002905";
export const clock = { now: Date.UTC(2025, 0, 10, 6, 30) }; // 2025-01-10 12:00 in India

export class Phone implements Local {
  core: DeviceCore; state = new Map<string, "local" | "synced" | "rejected">(); cur = 0; online = true; drops = { acks: 0 };
  cmd: ShopCommands;
  constructor(public store: Store, public creds: { token: string; deviceId: string; deviceName: string; memberId: string; memberName: string; role: "owner" | "helper" }, cat = MemoryCatalogue.from(catalogueBytes())) {
    this.core = new DeviceCore({ deviceId: creds.deviceId, deviceName: creds.deviceName, actorId: creds.memberId, actorName: creds.memberName, role: creds.role }, () => clock.now);
    this.cmd = new ShopCommands(this.sink, cat, { now: () => clock.now, tzOffsetMin: 330 });
  }
  get sink(): Sink { const base = coreSink(this.core); return { get role() { return base.role; }, get book() { return base.book; }, create: (d, o) => { const e = base.create(d, o) as Ev; if (!this.state.has(e.id)) this.state.set(e.id, "local"); return e; } }; }
  get book(): Projection { return this.core.book; }
  make(data: EventData, o?: Parameters<DeviceCore["create"]>[1]) { const e = this.core.create(data, o); if (!this.state.has(e.id)) this.state.set(e.id, "local"); return e; }
  async outbox(n: number) { return [...this.core.events.values()].filter((e) => e.deviceId === this.creds.deviceId && this.state.get(e.id) === "local").sort((a, b) => a.seq - b.seq).slice(0, n); }
  async markAcks(acks: Ack[]) { for (const a of acks) if (a.status === "accepted" || a.status === "duplicate") this.state.set(a.id, "synced"); else if (a.status === "rejected" || a.status === "quarantined") this.state.set(a.id, "rejected"); }
  async applyPage(items: { cursor: number; ev: Ev }[], next: number) { const n = this.core.ingest(items.map((i) => i.ev)); for (const i of items) if (i.ev.deviceId === this.creds.deviceId) this.state.set(i.ev.id, "synced"); this.cur = next; return n; }
  async cursor() { return this.cur; }
  get transport(): Transport {
    const auth = () => { try { return this.store.auth(this.creds.token); } catch (e) { if (e instanceof ApiError) throw new TransportError("http", e.status, e.code); throw e; } };
    const net = () => { if (!this.online) throw new TransportError("network"); };
    return {
      push: async (events) => { net(); const r = this.store.push(auth(), JSON.parse(JSON.stringify(events))); if (this.drops.acks > 0) { this.drops.acks--; throw new TransportError("network"); } return { acks: r.acks }; },
      pull: async (after, limit) => { net(); return this.store.pull(auth(), after, limit); },
    };
  }
  sync(o?: Parameters<typeof syncOnce>[2]) { return syncOnce(this, this.transport, o); }
  /** simulate closing the app and reopening it: only what was durably written survives (the event set), not memory */
  restart(): Phone {
    const p = new Phone(this.store, this.creds, undefined); p.core.ingest(this.core.events.values()); p.state = new Map(this.state); p.cur = this.cur; p.online = this.online; return p;
  }
}

export async function makeShop() {
  const store = new Store(":memory:");
  const c = store.createShop({ shopName: "Gupta Kirana", ownerName: "Meena", deviceName: "Owner phone" });
  const owner = new Phone(store, c);
  store.addHelper(store.auth(c.token), { name: "Raju", login: "raju@mail.com", password: "raju-pass" });
  const helper = new Phone(store, store.login({ login: "raju@mail.com", password: "raju-pass", deviceName: "Helper phone" }));
  return { store, owner, helper, shopId: c.shopId };
}
export const D = (i: number) => `draft${String(i).padStart(4, "0")}x`; // valid draft / operation ids
export const ok = <T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> => { if (!r.ok) throw new Error("command failed: " + JSON.stringify(r)); return r as Extract<T, { ok: true }>; };
