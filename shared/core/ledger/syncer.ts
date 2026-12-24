// The sync cycle, independent of where events are stored or how bytes travel, so tests drive the exact production logic.
import type { Ev } from "./types";

export type Ack =
  | { id: string; status: "accepted" | "duplicate"; cursor: number }
  | { id: string; status: "rejected" | "quarantined"; reason: string }
  | { id: string; status: "gap"; expectedSeq: number };
export type PullPage = { events: { cursor: number; ev: Ev }[]; nextCursor: number; hasMore: boolean; serverCursor: number };

export class TransportError extends Error {
  constructor(public kind: "network" | "http", public status = 0, public code = "", /** what else the answer said */ public info?: Record<string, unknown>) { super(`${kind}:${status}:${code}`); }
}
export interface Transport {
  push(events: Ev[]): Promise<{ acks: Ack[] }>;
  pull(after: number, limit: number): Promise<PullPage>;
}
export interface Local {
  outbox(limit: number): Promise<Ev[]>;
  markAcks(acks: Ack[]): Promise<void>;
  /** Commit events AND the new cursor in one transaction. */
  applyPage(items: { cursor: number; ev: Ev }[], nextCursor: number): Promise<number>;
  cursor(): Promise<number>;
}
export type SyncResult = { pushed: number; pulled: number; rejected: number; state: "ok" | "offline" | "revoked" | "auth" | "error"; detail?: string };

export async function syncOnce(local: Local, tr: Transport, opts: { batch?: number; page?: number; maxRounds?: number } = {}): Promise<SyncResult> {
  const batch = opts.batch ?? 100, page = opts.page ?? 300;
  const out: SyncResult = { pushed: 0, pulled: 0, rejected: 0, state: "ok" };
  try {
    for (let round = 0; round < (opts.maxRounds ?? 20); round++) {
      const ob = await local.outbox(batch);
      if (ob.length) {
        const { acks } = await tr.push(ob);
        await local.markAcks(acks);
        for (const a of acks) { if (a.status === "accepted" || a.status === "duplicate") out.pushed++; else if (a.status === "rejected" || a.status === "quarantined") out.rejected++; }
        if (acks.every((a) => a.status === "gap")) { out.state = "error"; out.detail = "server is missing earlier entries from this phone"; return out; }
      }
      // pull ALL pages from the committed cursor; a push never advances the pull cursor
      let more = true;
      while (more) {
        const after = await local.cursor();
        const p = await tr.pull(after, page);
        out.pulled += await local.applyPage(p.events, p.nextCursor);
        more = p.hasMore && p.nextCursor > after;
      }
      if ((await local.outbox(1)).length === 0) break;
    }
    return out;
  } catch (e) {
    if (e instanceof TransportError) {
      if (e.kind === "network") return { ...out, state: "offline" };
      if (e.status === 403 && e.code === "revoked") return { ...out, state: "revoked" };
      if (e.status === 401) return { ...out, state: "auth", detail: e.code };
      return { ...out, state: "error", detail: e.code || String(e.status) };
    }
    return { ...out, state: "error", detail: e instanceof Error ? e.message : String(e) };
  }
}
