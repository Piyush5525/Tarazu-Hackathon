// What travels through the relay: sealed, signed letters, and the invitation that lets a new phone in. Pure functions.
// No new cryptography: the seal (X25519 + XChaCha20-Poly1305) and the signature (Ed25519) are the ones in crypto.ts.
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes, utf8ToBytes } from "@noble/hashes/utils";
import { deflateSync, Inflate, strFromU8, strToU8 } from "fflate";
import type { Creds } from "../ledger/hub";
import type { Ack } from "../ledger/syncer";
import type { Ev } from "../ledger/types";
import { isPub, openBytes, seal, signText, verifyText, type Identity } from "./crypto";
import { roomText, type Mail } from "./relay-api";

export type Letter =
  /** helper -> owner: entries, and how far I have the book. `again`: something is missing here, start over from `have` */
  | { t: "push"; events: Ev[]; have: number; again?: boolean; gen?: number }
  | { t: "join"; lookup: string; code: string; name: string; deviceName: string }
  /** owner -> helper: the owner's answers, and the part of the book between `from` and `to` this person may see */
  | { t: "update"; n: number; acks: Ack[]; from: number; to: number; events: { cursor: number; ev: Ev }[]; me: { shopName: string; denied: string[] }; /** only after the shop moved to a new main phone, see backup/moved.ts */ gen?: number; base?: number; head?: number }
  /** helper -> new main phone: entries of other phones that the new main phone did not have in its backup */
  | { t: "return"; events: Ev[] }
  /** the replaced phone -> the main phone: what was written on it after the last backup. Never taken without the owner's yes */
  | { t: "leftover"; events: Ev[] }
  /** new main phone -> a phone it does not know (it joined after the last backup) */
  | { t: "who" }
  /** its answer. The owner has to say yes again */
  | { t: "again"; name: string; deviceName: string; deviceId: string; memberId: string; tokenHash: string; denied: string[] }
  | { t: "joined"; creds: Creds }
  | { t: "refused"; reason: string };

export const b64u = (u: Uint8Array) => { let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const unb64u = (s: string) => { const t = atob(s.replace(/-/g, "+").replace(/_/g, "/")), u = new Uint8Array(t.length); for (let i = 0; i < t.length; i++) u[i] = t.charCodeAt(i); return u; };
/** A small sealed letter could unpack to something huge; stop at 8 MB. */
export function unpack(z: Uint8Array, max = 8_000_000): string {
  const parts: Uint8Array[] = []; let n = 0;
  const inf = new Inflate((c) => { n += c.length; if (n > max) throw new Error("letter too large"); parts.push(c); });
  for (let i = 0; i < z.length; i += 2048) inf.push(z.subarray(i, i + 2048), i + 2048 >= z.length);
  const all = new Uint8Array(n); let at = 0; for (const p of parts) { all.set(p, at); at += p.length; }
  return strFromU8(all);
}
const signed = (room: string, m: Omit<Mail, "sig">) => [room, m.id, m.from, m.to, m.body].join("|");

export function writeLetter(room: string, me: Identity, to: string, id: string, p: Letter): Mail {
  // the addresses are inside the seal as well: a letter cannot be re-signed by somebody else or used in another shop
  const s = seal(deflateSync(strToU8(JSON.stringify({ id, room, from: me.pub, to, p })), { level: 6 }), to);
  const m = { id, from: me.pub, to, body: `${s.e}.${s.n}.${b64u(hexToBytes(s.c))}` };
  return { ...m, sig: signText("mail", signed(room, m), me.seed) };
}
/** null = not a genuine letter for me: altered, forged, from another shop, or not readable. */
export function readLetter(room: string, me: Identity, m: Mail): Letter | null {
  try {
    if (m.to !== me.pub || !isPub(m.from) || !verifyText("mail", signed(room, m), m.sig, m.from)) return null;
    const [e, n, c] = m.body.split(".");
    const j = JSON.parse(unpack(openBytes({ e, n, c: bytesToHex(unb64u(c)) }, me.seed))) as { id: string; room: string; from: string; to: string; p: Letter };
    return j.id === m.id && j.room === room && j.from === m.from && j.to === me.pub && j.p && typeof j.p === "object" ? j.p : null;
  } catch { return null; }
}

// ---------- invitations ----------
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const letters = (u: Uint8Array, n: number) => Array.from(u.subarray(0, n), (b) => ALPHABET[b % ALPHABET.length]).join("");
export const newLookup = () => letters(globalThis.crypto.getRandomValues(new Uint8Array(4)), 4);
export const newId = () => bytesToHex(globalThis.crypto.getRandomValues(new Uint8Array(16)));
/** Eight letters that stand for the owner's key, so a typed code still says which key to trust. */
export const fingerprint = (pub: string) => letters(sha256(utf8ToBytes(`tarazu/print/1\n${pub}`)), 8);
export const roomOf = (ownerPub: string) => "r_" + bytesToHex(sha256(utf8ToBytes(roomText(ownerPub)))).slice(0, 32);
/** Six digits shown on both phones. They match only if both hold the same two keys and the same code. */
export const checkNumber = (ownerPub: string, newPub: string, code: string) => String(new DataView(sha256(utf8ToBytes(`tarazu/check/1\n${ownerPub}|${newPub}|${code}`)).buffer).getUint32(0) % 1_000_000).padStart(6, "0");

export type Invitation = { url?: string; owner?: string; shopName?: string; lookup: string; code: string; print?: string };
const PREFIX = "TZR1.";
export const invitationQr = (i: Required<Pick<Invitation, "url" | "owner" | "shopName" | "lookup" | "code">>) => PREFIX + b64u(strToU8(JSON.stringify({ u: i.url, k: i.owner, s: i.shopName.slice(0, 60), l: i.lookup, c: i.code })));
export const invitationText = (i: { lookup: string; code: string; owner: string }) => (i.lookup + i.code + fingerprint(i.owner)).match(/.{4}/g)!.join("-");
export const isInvitation = (text: string) => { try { readInvitation(text); return true; } catch { return false; } };
export function readInvitation(text: string): Invitation {
  const t = String(text ?? "").replace(/\s+/g, "");
  if (t.startsWith(PREFIX) && t.length < 2000) {
    try {
      const j = JSON.parse(strFromU8(unb64u(t.slice(PREFIX.length)))) as Record<string, unknown>;
      if (isPub(j.k) && typeof j.u === "string" && /^[A-Z2-9]{4}$/.test(String(j.l)) && /^[A-Z2-9]{8}$/.test(String(j.c))) return { url: relayUrl(j.u), owner: j.k, shopName: String(j.s ?? "").slice(0, 60), lookup: String(j.l), code: String(j.c) };
    } catch { /* falls through */ }
    throw new Error("bad_code");
  }
  const c = t.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (!/^[A-Z2-9]{20}$/.test(c)) throw new Error("bad_code");
  return { lookup: c.slice(0, 4), code: c.slice(4, 12), print: c.slice(12) };
}
/** Only an encrypted address (or this same computer, for tests) may be a relay. */
export function relayUrl(s: string): string {
  let u: URL; try { u = new URL(s.trim()); } catch { throw new Error("bad_address"); }
  if (u.protocol !== "https:" && !(u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname))) throw new Error("bad_address");
  return u.origin;
}
