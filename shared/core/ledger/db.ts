// The phone's own database (IndexedDB through Dexie): the entries, small settings, and the post box used for the internet connection.
import Dexie, { type Table } from "dexie";
import { Hub, type HubLog, type HubState } from "./hub";
import type { Delivery, Ev } from "./types";
import type { Ack } from "./syncer";

export type Row = { n?: number; id: string; deviceId: string; seq: number; delivery: Delivery; cursor?: number; why?: string; ev: Ev;
  /** the sealed letter this entry was put into, while the owner's phone has not answered yet */ mail?: string;
  /** when the relay said it holds that letter. NOT the same as the owner having accepted it. */ sentAt?: number };
/** A sealed letter waiting to go, or gone and not answered yet. Kept so that a repeat after a lost answer is the very same letter. */
export type OutRow = { id: string; to: string; body: string; sig: string; state: "new" | "sent"; at: number; order: number; kind: "push" | "update" | "note" | "join"; sentAt?: number;
  /** owner's phone only: what is inside, so an unsent update can be made again when a helper's rights change */ from?: number; acks?: Ack[] };

export class RetailDb extends Dexie {
  events!: Table<Row, number>;
  meta!: Table<{ key: string; value: unknown }, string>;
  mailOut!: Table<OutRow, string>;
  mailIn!: Table<{ id: string; at: number }, string>;
  constructor(name = "tarazu-retail-v1") {
    super(name);
    // Later versions add .upgrade() steps; pending (delivery = local) rows must survive every migration.
    this.version(1).stores({ events: "++n,&id,deviceId,delivery,[deviceId+seq]", meta: "key" });
    this.version(2).stores({ events: "++n,&id,deviceId,delivery,[deviceId+seq],ev.opId", meta: "key" }); // the owner's phone checks operation ids when it acts as the shop server
    this.version(3).stores({ mailOut: "id,state,to", mailIn: "id,at" }); // internet connection: letters going out, and the ids of letters already dealt with
  }
}
export const getMeta = async <T,>(db: RetailDb, key: string) => (await db.meta.get(key))?.value as T | undefined;
export const putMeta = (db: RetailDb, key: string, value: unknown) => db.meta.put({ key, value: value === undefined ? undefined : JSON.parse(JSON.stringify(value)) });

export const dexLog = (db: RetailDb): HubLog => ({
  find: async (id) => { const r = await db.events.where("id").equals(id).first(); return r ? { cursor: r.n!, ev: r.ev } : undefined; },
  hasOp: async (op) => (await db.events.where("ev.opId").equals(op).count()) > 0,
  append: async (ev) => db.events.add({ id: ev.id, deviceId: ev.deviceId, seq: ev.seq, delivery: "synced", ev }),
  fill: async (ev) => { await db.events.where("id").equals(ev.id).modify({ ev }); },
  range: async (after, limit) => (await db.events.where("n").above(after).limit(limit).toArray()).map((r) => ({ cursor: r.n!, ev: r.ev })),
  latest: async () => (await db.events.orderBy("n").last())?.n ?? 0,
});
/** The hub with its state as it is on disk NOW. Two open tabs, or the direct link and the relay, must never work from an old copy: call this inside the write lock. */
export async function openHub(db: RetailDb, clock?: () => number): Promise<Hub> {
  const st = await getMeta<HubState>(db, "hub");
  if (!st) throw new Error("the shop record on this phone is missing");
  return new Hub(st, dexLog(db), async (s) => { await putMeta(db, "hub", s); }, clock);
}
