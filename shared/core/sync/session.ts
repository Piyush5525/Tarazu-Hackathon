// A complete, authenticated, encrypted phone-to-phone sync session over ANY byte link: Nearby Connections, Bluetooth, Wi-Fi Direct, a
// hotspot TCP socket, a WebRTC data channel. It adds what the radio cannot be trusted for:
//   1. mutual authentication: each side proves it holds the private key of a device in the shop directory (signed ephemeral key), so a
//      stranger in radio range, a removed phone, or a replayed handshake is refused;
//   2. a fresh end-to-end session key (X25519 + HKDF) and XChaCha20-Poly1305 frames with an in-order counter, so nothing is readable or
//      replayable by the radio layer;
//   3. incremental exchange by "what I already know" summaries, bounded batches, per-batch acknowledgements, and strict per-origin order, so an
//      interrupted transfer simply resumes from what arrived, duplicates are free, and nothing is applied twice.
// It reuses nearby.ts (signature, role, permission and sequence rules). The radio itself is NOT in this file: see docs/ NATIVE bridge.
import { x25519 } from "@noble/curves/ed25519";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils";
import type { DeviceCore } from "../ledger/device";
import type { Policy } from "../ledger/permissions";
import type { Role } from "../ledger/types";
import { signText, verifyText } from "./crypto";
import { acceptFromPeer, envelopesFor, makeSummary, type Directory, type Envelope, type Summary } from "./nearby";

/** The only thing a native radio module has to provide. Bytes in, bytes out, close. */
export interface Link {
  send(bytes: Uint8Array): void;
  onData(cb: (bytes: Uint8Array) => void): void;
  onClose(cb: () => void): void;
  close(): void;
}
export type SessionResult = {
  complete: boolean; peerDeviceId: string | null; peerRole: Role | null;
  sentEvents: number; receivedNew: number; rejected: { id: string; reason: string }[]; deferred: number; bytesOut: number; bytesIn: number; error?: string;
  /** entries received from the peer that this phone should upload to the cloud when it has internet (relay), unchanged and still signed */
  relayHeld: Envelope[];
};
export type SessionOptions = {
  core: DeviceCore; shopId: string; identity: { seed: string; pub: string }; directory: Directory; link: Link; initiator: boolean;
  /** events per batch (default 50): bounds memory and how much is lost when the link drops */
  batch?: number; timeoutMs?: number;
  /** the sync-visible rights of each directory member (from the directory: denied/granted) */
  policyOf?: (deviceId: string) => Policy; serverKey?: string;
};

const te = new TextEncoder(), td = new TextDecoder();
const helloText = (shopId: string, deviceId: string, eph: string, nonce: string) => `${shopId}|${deviceId}|${eph}|${nonce}`;
const kdf = (shared: Uint8Array, a: string, b: string) => hkdf(sha256, shared, utf8ToBytes([a, b].sort().join("|")), utf8ToBytes("tarazu/session/1"), 32);

class Framer {
  private buf = new Uint8Array(0);
  push(chunk: Uint8Array, out: (frame: Uint8Array) => void) {
    const n = new Uint8Array(this.buf.length + chunk.length); n.set(this.buf); n.set(chunk, this.buf.length); this.buf = n;
    for (;;) {
      if (this.buf.length < 4) return;
      const len = new DataView(this.buf.buffer, this.buf.byteOffset, 4).getUint32(0);
      if (len > 8_000_000) throw new Error("frame too large");
      if (this.buf.length < 4 + len) return;
      out(this.buf.slice(4, 4 + len)); this.buf = this.buf.slice(4 + len);
    }
  }
}
const frame = (body: Uint8Array) => { const o = new Uint8Array(4 + body.length); new DataView(o.buffer).setUint32(0, body.length); o.set(body, 4); return o; };

export function runSession(o: SessionOptions): Promise<SessionResult> {
  const { core, link } = o, batchSize = o.batch ?? 50;
  const res: SessionResult = { complete: false, peerDeviceId: null, peerRole: null, sentEvents: 0, receivedNew: 0, rejected: [], deferred: 0, bytesOut: 0, bytesIn: 0, relayHeld: [] };
  const eph = x25519.utils.randomPrivateKey(), ephPub = bytesToHex(x25519.getPublicKey(eph)), nonce = bytesToHex(randomBytes(16));
  const dirById = new Map(o.directory.devices.map((d) => [d.deviceId, d]));
  const framer = new Framer();
  let key: Uint8Array | null = null, sendCtr = 0, recvCtr = 0, done = false, peerDone = false, myDoneSent = false, peerSummary: Summary | null = null, closed = false;
  let peerPubMismatch = false; void peerPubMismatch;
  const pending: Envelope[][] = []; let outQueue: Envelope[] = [], awaitingAck = false, mySummarySent = false, started = false;

  return new Promise<SessionResult>((resolve) => {
    const timer = setTimeout(() => fail("timeout"), o.timeoutMs ?? 60_000);
    const finish = () => { if (closed) return; closed = true; clearTimeout(timer); res.complete = done && peerDone; try { link.close(); } catch { /* already closed */ } resolve(res); };
    const fail = (why: string) => { if (!res.error) res.error = why; finish(); };
    const raw = (b: Uint8Array) => { const f = frame(b); res.bytesOut += f.length; link.send(f); };
    const sendSecure = (msg: unknown) => {
      if (!key) throw new Error("no session key");
      const n = randomBytes(24), pt = te.encode(JSON.stringify({ c: sendCtr++, m: msg })), ct = xchacha20poly1305(key, n).encrypt(pt);
      const b = new Uint8Array(1 + 24 + ct.length); b[0] = 2; b.set(n, 1); b.set(ct, 25); raw(b);
    };

    const sendHello = () => {
      const sig = signText("hello", helloText(o.shopId, core.ident.deviceId, ephPub, nonce), o.identity.seed);
      raw(concat([new Uint8Array([1]), te.encode(JSON.stringify({ shopId: o.shopId, deviceId: core.ident.deviceId, eph: ephPub, nonce, sig }))]));
    };
    const onHello = (body: Uint8Array) => {
      const h = JSON.parse(td.decode(body)) as { shopId: string; deviceId: string; eph: string; nonce: string; sig: string };
      const d = dirById.get(h.deviceId);
      if (h.shopId !== o.shopId) return fail("peer belongs to a different shop");
      if (!d) return fail("peer is not in this shop's directory");
      if (d.revoked) return fail("peer was removed by the owner");
      if (!d.pubkey) return fail("peer has no registered key");
      if (h.deviceId === core.ident.deviceId) return fail("peer claims to be this phone");
      if (!verifyText("hello", helloText(h.shopId, h.deviceId, h.eph, h.nonce), h.sig, d.pubkey)) return fail("peer could not prove its identity");
      if (!/^[0-9a-f]{64}$/.test(h.eph)) return fail("bad handshake");
      key = kdf(x25519.getSharedSecret(eph, hexToBytes(h.eph)), ephPub, h.eph);
      res.peerDeviceId = h.deviceId; res.peerRole = d.role;
      sendSecure({ t: "sum", s: makeSummary(core, o.shopId) }); mySummarySent = true;
    };

    const nextBatch = () => {
      if (awaitingAck || !peerSummary) return;
      if (!started) { started = true; outQueue = envelopesFor(core, peerSummary, { serverKey: o.serverKey, limit: 100_000, policy: o.policyOf?.(res.peerDeviceId!) }); }
      if (outQueue.length === 0) { if (!myDoneSent) { myDoneSent = true; done = true; sendSecure({ t: "done" }); check(); } return; }
      const b = outQueue.splice(0, batchSize); awaitingAck = true; pending.push(b); res.sentEvents += b.length;
      sendSecure({ t: "batch", e: b });
    };
    const check = () => { if (done && peerDone) finish(); };
    const onSecure = (body: Uint8Array) => {
      if (!key) return fail("data before handshake");
      let m: { c: number; m: { t: string; [k: string]: unknown } };
      try { m = JSON.parse(td.decode(xchacha20poly1305(key, body.slice(1, 25)).decrypt(body.slice(25)))); } catch { return fail("a frame could not be decrypted (tampered or wrong key)"); }
      if (m.c !== recvCtr++) return fail("frame out of order or replayed");
      const x = m.m;
      if (x.t === "sum") { peerSummary = x.s as Summary; if (peerSummary.shopId !== o.shopId || peerSummary.deviceId !== res.peerDeviceId) return fail("summary does not match the authenticated peer"); nextBatch(); }
      else if (x.t === "batch") {
        const r = acceptFromPeer(core, x.e as Envelope[], { directory: o.directory, senderRole: res.peerRole ?? undefined });
        res.receivedNew += r.accepted.length; res.rejected.push(...r.rejected); res.deferred += r.deferred; res.relayHeld.push(...r.accepted.filter((a) => a.ev.data.k !== "WITHHELD"));
        sendSecure({ t: "ack", n: (x.e as unknown[]).length, ok: r.accepted.length, bad: r.rejected.length });
      } else if (x.t === "ack") { awaitingAck = false; pending.shift(); nextBatch(); }
      else if (x.t === "done") { peerDone = true; check(); }
      else return fail("unknown message");
      void mySummarySent;
    };
    const onFrame = (f: Uint8Array) => {
      res.bytesIn += 4 + f.length;
      try { if (f[0] === 1) onHello(f.slice(1)); else if (f[0] === 2) onSecure(f); else fail("unknown frame"); } catch (e) { fail(e instanceof Error ? e.message : String(e)); }
    };
    link.onData((b) => { try { framer.push(b, onFrame); } catch (e) { fail(e instanceof Error ? e.message : "bad data"); } });
    link.onClose(() => { if (!closed) { res.error ??= "link closed"; finish(); } });
    sendHello(); void o.initiator;
  });
}
const concat = (a: Uint8Array[]) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };

/** Try again with backoff while the link keeps dropping; each attempt resumes from what the previous one delivered (summaries are recomputed from the stored log). */
export async function syncWithRetry(connect: () => Promise<Link>, make: (link: Link) => SessionOptions, opts: { attempts?: number; baseDelayMs?: number; sleep?: (ms: number) => Promise<void> } = {}) {
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last: SessionResult | null = null;
  for (let i = 0; i < (opts.attempts ?? 5); i++) {
    try { last = await runSession(make(await connect())); if (last.complete) return { ...last, attempts: i + 1 }; } catch (e) { last = { complete: false, peerDeviceId: null, peerRole: null, sentEvents: 0, receivedNew: 0, rejected: [], deferred: 0, bytesOut: 0, bytesIn: 0, relayHeld: [], error: e instanceof Error ? e.message : String(e) }; }
    await sleep(Math.min(30_000, (opts.baseDelayMs ?? 500) * 2 ** i));
  }
  return { ...(last as SessionResult), attempts: opts.attempts ?? 5 };
}
