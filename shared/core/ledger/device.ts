// The pure heart of one phone: what it knows, what it numbers next, and how a new event is stamped.
// IndexedDB (client) and the in-memory simulator (tests) both wrap this, so tests exercise the real rules.
import { extendProjection, project, type Projection } from "./project";
import type { Ev, EventData, Role, Vv } from "./types";

export type Ident = { deviceId: string; deviceName: string; actorId: string; actorName: string; role: Role };

export const uid = (): string => {
  const c = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID();
  const b = new Uint8Array(16);
  c.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
};

export class DeviceCore {
  events = new Map<string, Ev>();
  private opIds = new Map<string, string>();
  known: Vv = {};
  private memo: Projection | null = null;
  constructor(public ident: Ident, private clock: () => number = Date.now) {}

  get seq() { return this.known[this.ident.deviceId] ?? 0; }

  /** Stamp and keep a new local event. Same opId twice returns the first event (double-tap / retry safe). */
  create(data: EventData, opts: { reason?: string; opId?: string; at?: number } = {}): Ev {
    if (opts.opId) { const old = this.opIds.get(opts.opId); if (old) return this.events.get(old)!; }
    const seq = this.seq + 1;
    const id = uid();
    const ev: Ev = {
      v: 1, id, opId: opts.opId ?? id, deviceId: this.ident.deviceId, seq, actorId: this.ident.actorId, actorName: this.ident.actorName,
      actorRole: this.ident.role, deviceName: this.ident.deviceName, at: opts.at ?? this.clock(),
      vv: { ...this.known, [this.ident.deviceId]: seq }, reason: opts.reason, data,
    };
    const before = this.memo;
    this.add(ev);
    // keep the book current without replaying every event when this save is a plain movement (see extendProjection)
    if (before) this.memo = extendProjection(before, ev);
    return ev;
  }

  private add(ev: Ev): boolean {
    if (this.events.has(ev.id)) return false;
    this.events.set(ev.id, ev);
    this.opIds.set(ev.opId, ev.id);
    this.known[ev.deviceId] = Math.max(this.known[ev.deviceId] ?? 0, ev.seq);
    this.memo = null;
    return true;
  }

  /** Undo a create() whose durable write failed, so memory never claims more than the disk holds. */
  discard(ev: Ev) {
    this.events.delete(ev.id); this.opIds.delete(ev.opId);
    this.known[this.ident.deviceId] = ev.seq - 1;
    this.memo = null;
  }

  /** Merge events from the server or a peer. Returns how many were new. Idempotent. */
  ingest(evs: Iterable<Ev>): number {
    let n = 0;
    for (const e of evs) if (this.add(e)) n++;
    return n;
  }

  get book(): Projection { return (this.memo ??= project(this.events.values())); }
}
