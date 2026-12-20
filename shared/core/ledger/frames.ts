// Byte-pipe helpers for phone-to-phone links: the "connect code" (signalling blob, shown as text or QR) and message framing.
// Pure, so tests cover them without a browser. The WebRTC wrapper itself is frontend/src/lib/p2p.ts.
import { deflateSync, inflateSync, strFromU8, strToU8 } from "fflate";

export type Signal = { t: "offer" | "answer"; sdp: string; /** single-use invite code, only in an offer made for a NEW helper */ invite?: string; shop?: string; shopName?: string };
const PREFIX = "TZ1.";
const MAX_SIGNAL = 20_000;

const b64u = (u: Uint8Array) => { let s = ""; for (const b of u) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = (s: string) => { const t = atob(s.replace(/-/g, "+").replace(/_/g, "/")); const u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; };

export const encodeSignal = (s: Signal): string => PREFIX + b64u(deflateSync(strToU8(JSON.stringify(s)), { level: 9 }));
export function decodeSignal(text: string): Signal {
  const t = String(text ?? "").replace(/\s+/g, "");
  if (!t.startsWith(PREFIX) || t.length > MAX_SIGNAL) throw new Error("not a Tarazu connect code");
  let j: Partial<Signal>;
  try { j = JSON.parse(strFromU8(inflateSync(unb64u(t.slice(PREFIX.length))))); } catch { throw new Error("this connect code is damaged; scan it again"); }
  if ((j.t !== "offer" && j.t !== "answer") || typeof j.sdp !== "string" || !j.sdp.startsWith("v=0") || j.sdp.length > 16_000) throw new Error("not a Tarazu connect code");
  return { t: j.t, sdp: j.sdp, invite: typeof j.invite === "string" ? j.invite.slice(0, 20) : undefined, shop: typeof j.shop === "string" ? j.shop.slice(0, 64) : undefined, shopName: typeof j.shopName === "string" ? j.shopName.slice(0, 80) : undefined };
}

/** Data channels cap message size; one request may be hundreds of KB, so it travels in numbered frames. */
export type Frame = { m: string; i: number; n: number; d: string };
export function toFrames(msgId: string, text: string, size = 12_000): Frame[] {
  const n = Math.max(1, Math.ceil(text.length / size));
  return Array.from({ length: n }, (_, i) => ({ m: msgId, i, n, d: text.slice(i * size, (i + 1) * size) }));
}
export class Reassembler {
  private parts = new Map<string, { n: number; got: Map<number, string>; at: number }>();
  /** Returns the whole text when its last frame arrives, otherwise null. Frames may arrive in any order and may repeat. Incomplete messages are dropped after 60 s. */
  push(f: Frame, now = Date.now()): string | null {
    for (const [k, v] of this.parts) if (now - v.at > 60_000) this.parts.delete(k);
    if (!f || typeof f.m !== "string" || !Number.isInteger(f.i) || !Number.isInteger(f.n) || f.n < 1 || f.n > 400 || f.i < 0 || f.i >= f.n || typeof f.d !== "string") return null;
    const p = this.parts.get(f.m) ?? { n: f.n, got: new Map(), at: now };
    if (p.n !== f.n) return null;
    p.got.set(f.i, f.d); this.parts.set(f.m, p);
    if (p.got.size < p.n) return null;
    this.parts.delete(f.m);
    return Array.from({ length: p.n }, (_, i) => p.got.get(i)!).join("");
  }
}
