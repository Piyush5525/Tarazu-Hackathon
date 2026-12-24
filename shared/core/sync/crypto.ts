// Device identity, event signatures and sealed envelopes, for relayed and nearby (phone-to-phone) sync.
// Libraries: @noble/curves (Ed25519, X25519) and @noble/ciphers (XChaCha20-Poly1305), both audited, no native code.
// - Every device has an Ed25519 key. The server and peers learn its PUBLIC key once, at pairing (registerKey).
// - An event carries a signature of its author's device, so a phone that merely forwards it (a relay) cannot change or forge it.
// - A relay may carry data it must not read (owner-only cost data): that travels sealed to the target device's key.
import { ed25519, edwardsToMontgomeryPriv, edwardsToMontgomeryPub, x25519 } from "@noble/curves/ed25519";
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils";
import { redactFor } from "../ledger/schema";
import type { Ev } from "../ledger/types";

export type Identity = { seed: string; pub: string };
export const newIdentity = (): Identity => { const seed = ed25519.utils.randomPrivateKey(); return { seed: bytesToHex(seed), pub: bytesToHex(ed25519.getPublicKey(seed)) }; };
export const pubOf = (seedHex: string) => bytesToHex(ed25519.getPublicKey(hexToBytes(seedHex)));
export const isPub = (s: unknown): s is string => typeof s === "string" && /^[0-9a-f]{64}$/.test(s);

/** Stable text for signing: keys sorted, no whitespace. */
export function canonical(x: unknown): string {
  if (x === null || typeof x !== "object") return JSON.stringify(x);
  if (Array.isArray(x)) return "[" + x.map(canonical).join(",") + "]";
  const o = x as Record<string, unknown>;
  return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => JSON.stringify(k) + ":" + canonical(o[k])).join(",") + "}";
}
const stripSig = (ev: Ev): Ev => { const { sig: _a, sigx: _b, ...rest } = ev; return rest as Ev; };
const msg = (tag: string, ev: Ev) => utf8ToBytes(`tarazu/${tag}/1\n` + canonical(stripSig(ev)));
const hasRestricted = (ev: Ev) => canonical(stripSig(redactFor("helper", ev))) !== canonical(stripSig(ev));

export function signEvent(ev: Ev, seedHex: string): Ev {
  const seed = hexToBytes(seedHex), base = stripSig(ev), pub = redactFor("helper", base);
  const out: Ev = { ...base, sig: bytesToHex(ed25519.sign(msg("ev", pub), seed)) };
  if (hasRestricted(base)) out.sigx = bytesToHex(ed25519.sign(msg("evx", base), seed));
  return out;
}
/** true only if the event is signed by this key AND not altered since. Events holding owner-only data need the full signature. */
export function verifyEvent(ev: Ev, pubHex: string): boolean {
  try {
    const pub = hexToBytes(pubHex);
    if (hasRestricted(ev)) return !!ev.sigx && ed25519.verify(hexToBytes(ev.sigx), msg("evx", ev), pub) && !!ev.sig && ed25519.verify(hexToBytes(ev.sig), msg("ev", redactFor("helper", stripSig(ev))), pub);
    return !!ev.sig && ed25519.verify(hexToBytes(ev.sig), msg("ev", ev), pub);
  } catch { return false; }
}

// ---------- sealed envelopes (X25519 key agreement + XChaCha20-Poly1305), addressed to a device's Ed25519 public key ----------
export type Sealed = { e: string; n: string; c: string };
const kdf = (shared: Uint8Array, eph: Uint8Array, rcpt: Uint8Array) => hkdf(sha256, shared, new Uint8Array([...eph, ...rcpt]), utf8ToBytes("tarazu/seal/1"), 32);
export function seal(plain: string | Uint8Array, recipientPubHex: string): Sealed {
  const rcpt = edwardsToMontgomeryPub(hexToBytes(recipientPubHex)), es = x25519.utils.randomPrivateKey(), ep = x25519.getPublicKey(es);
  const key = kdf(x25519.getSharedSecret(es, rcpt), ep, rcpt), nonce = randomBytes(24);
  return { e: bytesToHex(ep), n: bytesToHex(nonce), c: bytesToHex(xchacha20poly1305(key, nonce).encrypt(typeof plain === "string" ? utf8ToBytes(plain) : plain)) };
}
/** Throws if it is not addressed to this device or was changed. */
export const open = (s: Sealed, seedHex: string): string => new TextDecoder().decode(openBytes(s, seedHex));
export function openBytes(s: Sealed, seedHex: string): Uint8Array {
  const priv = edwardsToMontgomeryPriv(hexToBytes(seedHex)), pubM = x25519.getPublicKey(priv), ep = hexToBytes(s.e);
  const key = kdf(x25519.getSharedSecret(priv, ep), ep, pubM);
  return xchacha20poly1305(key, hexToBytes(s.n)).decrypt(hexToBytes(s.c));
}

// ---------- the server's proofs: a relay cannot invent "accepted" or a pull page ----------
const sdig = (tag: string, text: string) => sha256(utf8ToBytes(`tarazu/${tag}/1\n${text}`));
export const ackText = (shopId: string, id: string, status: string, cursor?: number) => `${shopId}|${id}|${status}|${cursor ?? ""}`;
export const signText = (tag: string, text: string, seedHex: string) => bytesToHex(ed25519.sign(sdig(tag, text), hexToBytes(seedHex)));
export const verifyText = (tag: string, text: string, sigHex: string, pubHex: string) => { try { return ed25519.verify(hexToBytes(sigHex), sdig(tag, text), hexToBytes(pubHex)); } catch { return false; } };
export const sealedText = (s: Sealed, forDevice: string) => `${forDevice}|${s.e}|${s.n}|${s.c}`;
