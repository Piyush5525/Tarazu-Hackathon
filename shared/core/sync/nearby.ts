// Phone-to-phone synchronisation that needs NO server and NO particular radio: it is a protocol over any byte pipe
// (Nearby Connections, Bluetooth, Wi-Fi Direct, a local socket, a WebRTC channel). Pure functions over a DeviceCore, so it is tested
// without hardware. Radio hardware is NOT verified by these tests (see docs/backend/BLUETOOTH_INTEGRATION.md).
//
// Trust rules:
//  - an entry is accepted from a nearby phone only if its ORIGIN phone is in the shop directory, not removed, and its signature checks
//  - the sender is never trusted for who wrote an entry; a phone that relays cannot alter or forge anything
//  - owner-only cost data is never given to a helper phone; when an owner's entry carrying it must travel through a helper to the server, it
//    goes sealed to the SERVER's key (the helper carries it without being able to read it)
//  - entries are accepted per origin phone in strict sequence, so a phone's "I have seen everything up to N" is never false
import { allowed, parseEv, redactFor, viewFor } from "../ledger/schema";
import { OPEN_POLICY, type Policy } from "../ledger/permissions";
import type { DeviceCore } from "../ledger/device";
import type { Ev, Role, Vv } from "../ledger/types";
import { ackText, open, seal, sealedText, verifyEvent, verifyText, type Sealed } from "./crypto";

export type DirEntry = { deviceId: string; deviceName?: string; memberId: string; memberName?: string; role: Role; pubkey: string | null; revoked: boolean; denied: string[]; granted?: string[] };
export type Directory = { serverKey: string; devices: DirEntry[] };
export type Envelope = { ev: Ev; /** the full entry sealed to the server, present when `ev` had owner-only data removed */ x?: Sealed; hops: number };
export type Summary = { shopId: string; deviceId: string; role: Role; known: Vv };

export const makeSummary = (core: DeviceCore, shopId: string): Summary => ({ shopId, deviceId: core.ident.deviceId, role: core.ident.role, known: { ...core.known } });

/** What the other phone is missing, oldest first, already stripped for its role. `serverKey` lets owner-only data ride along sealed. */
export function envelopesFor(core: DeviceCore, theirs: Summary, opts: { serverKey?: string; limit?: number; /** the receiving person's rights (from the directory); an entry they may not see travels as a content-free placeholder so their sequence stays gap-free */ policy?: Policy } = {}): Envelope[] {
  const out: Envelope[] = [];
  const evs = [...core.events.values()].filter((e) => e.seq > (theirs.known[e.deviceId] ?? 0)).sort((a, b) => (a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : a.seq - b.seq));
  for (const e of evs) {
    if (out.length >= (opts.limit ?? 500)) break;
    const pv = viewFor(theirs.role, opts.policy ?? OPEN_POLICY, e);
    if (!pv) { const { sig: _s, sigx: _x, ...bare } = e; out.push({ ev: { ...bare, data: { k: "WITHHELD", was: e.data.k } }, hops: 0 }); continue; }
    const view = pv;
    const restricted = JSON.stringify(view) !== JSON.stringify(e);
    out.push({ ev: view, hops: 0, ...(restricted && opts.serverKey ? { x: seal(JSON.stringify(e), opts.serverKey) } : {}) });
  }
  return out;
}

export type Rejection = { id: string; reason: string };
export type Accepted = { accepted: Envelope[]; rejected: Rejection[]; deferred: number };

/** Judge entries from a nearby phone and merge the good ones. Rejected entries are returned (never silently dropped) so they can be kept for review. */
export function acceptFromPeer(core: DeviceCore, envs: Envelope[], ctx: { directory: Directory; requireSignatures?: boolean; /** the authenticated role of the phone that SENT these entries (from the pairing session) */ senderRole?: Role }): Accepted {
  const dir = new Map(ctx.directory.devices.map((d) => [d.deviceId, d]));
  const rejected: Rejection[] = [], good: Envelope[] = [];
  let deferred = 0;
  const ordered = [...envs].sort((a, b) => (a.ev.deviceId < b.ev.deviceId ? -1 : a.ev.deviceId > b.ev.deviceId ? 1 : a.ev.seq - b.ev.seq));
  for (const env of ordered) {
    const p = parseEv(env.ev), id = String((env.ev as { id?: unknown })?.id ?? "?");
    if (!p.ok) { rejected.push({ id, reason: "invalid: " + p.error }); continue; }
    const ev = p.ev;
    if (core.events.has(ev.id)) continue;                                   // already have it: duplicates are free
    const d = dir.get(ev.deviceId);
    if (ev.data.k === "WITHHELD" && ctx.senderRole === "owner" && !ev.sig && d && !d.revoked) {           // the owner's phone hides entries this person may not see
      const have = core.known[ev.deviceId] ?? 0;
      if (ev.seq !== have + 1) deferred++; else { core.ingest([ev]); good.push({ ev, hops: env.hops + 1 }); }
      continue;
    }
    const why =
      !d ? "unknown origin phone" :
      d.revoked ? "the origin phone was removed by the owner" :
      ev.actorId !== d.memberId || ev.actorRole !== d.role ? "actor or role does not match the origin phone" :
      (ctx.requireSignatures ?? true) && !d.pubkey ? "the origin phone has no registered key" :
      d.pubkey && !verifyEvent(ev, d.pubkey) ? "signature does not match the origin phone (altered or forged)" :
      allowed(d.role, ev, d.denied);
    if (why) { rejected.push({ id: ev.id, reason: why }); continue; }
    const have = core.known[ev.deviceId] ?? 0;
    if (ev.seq !== have + 1) { deferred++; continue; }                      // a gap: wait until the earlier ones arrive
    core.ingest([ev]);
    good.push({ ev, x: env.x, hops: env.hops + 1 });
  }
  return { accepted: good, rejected, deferred };
}

/** What a gateway phone uploads on behalf of others: the entries it received from a nearby phone, unchanged. */
export const relayBatch = (held: Envelope[], selfDeviceId: string): Envelope[] => held.filter((e) => e.ev.deviceId !== selfDeviceId);

/** Which of the server's acknowledgements are genuine (the relay cannot invent them). */
export function verifyAcks(shopId: string, acks: { id: string; status: string; cursor?: number; proof?: string }[], serverKey: string): { id: string; status: string; cursor?: number }[] {
  return acks.filter((a) => a.proof && verifyText("ack", ackText(shopId, a.id, a.status, a.cursor), a.proof, serverKey));
}

/** Owner/helper side of a relayed pull: check the server signed this page for me, open it, merge what is in sequence. */
export function acceptRelayedPage(core: DeviceCore, page: { forDeviceId: string; sealed: Sealed; serverSig: string }, ctx: { seed: string; serverKey: string; shopId: string }):
  { merged: number; nextCursor: number; serverCursor: number } {
  if (page.forDeviceId !== core.ident.deviceId) throw new Error("this page is for another phone");
  if (!verifyText("page", sealedText(page.sealed, page.forDeviceId), page.serverSig, ctx.serverKey)) throw new Error("the server's signature on this page is missing or wrong");
  const body = JSON.parse(open(page.sealed, ctx.seed)) as { shopId: string; forDeviceId: string; events: { cursor: number; ev: Ev }[]; nextCursor: number; serverCursor: number };
  if (body.shopId !== ctx.shopId || body.forDeviceId !== core.ident.deviceId) throw new Error("page is not for this shop and phone");
  let merged = 0;
  for (const { ev } of body.events) {
    const p = parseEv(ev); if (!p.ok || core.events.has(p.ev.id)) continue;
    if (p.ev.seq !== (core.known[p.ev.deviceId] ?? 0) + 1) continue;
    merged += core.ingest([p.ev]);
  }
  return { merged, nextCursor: body.nextCursor, serverCursor: body.serverCursor };
}
