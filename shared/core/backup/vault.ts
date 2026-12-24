// The locked form of a shop's backup. Pure functions.
// No new cryptography: keys come from the recovery code through HKDF-SHA256, content is locked with XChaCha20-Poly1305 (the same audited
// @noble libraries as crypto.ts). The code is 26 random letters (about 128 bits), not a password somebody made up, so it cannot be guessed.
import { xchacha20poly1305 } from "@noble/ciphers/chacha";
import { hkdf } from "@noble/hashes/hkdf";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, hexToBytes, randomBytes, utf8ToBytes } from "@noble/hashes/utils";
import { deflateSync, strToU8 } from "fflate";
import type { HubState } from "../ledger/hub";
import type { Ev } from "../ledger/types";
import { pubOf, type Identity } from "../sync/crypto";
import { b64u, unb64u, unpack } from "../sync/letters";

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I/L
const CODE = 26, CHECK = 2;
const letter = (b: number) => ALPHABET[b % ALPHABET.length];
const checkOf = (body: string) => Array.from(sha256(utf8ToBytes("tarazu/recovery-check/1\n" + body)).subarray(0, CHECK), letter).join("");

export function newRecoveryCode(): string {
  let s = "";
  while (s.length < CODE) for (const b of randomBytes(32)) if (b < 248 && s.length < CODE) s += letter(b); // 248 = 8 x 31: every letter equally likely
  return showCode(s + checkOf(s));
}
export const showCode = (c: string) => c.match(/.{1,4}/g)!.join("-");
/** Spaces, dashes and small letters do not matter. null = not a recovery code, or a letter is wrong. */
export function readCode(text: string): string | null {
  const c = String(text ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === CODE + CHECK && [...c].every((x) => ALPHABET.includes(x)) && checkOf(c.slice(0, CODE)) === c.slice(CODE) ? c : null;
}

/** What stays on the owner's phone: enough to make backups, not enough to move the shop to another phone. */
export type VaultKeys = { enc: string; claim: string };
export type FullKeys = VaultKeys & { claimId: Identity };
export function keysOf(code: string): FullKeys {
  const c = readCode(code); if (!c) throw new Error("bad_recovery_code");
  const k = (what: string) => hkdf(sha256, utf8ToBytes(c), utf8ToBytes("tarazu/backup/1"), utf8ToBytes(what), 32), seed = bytesToHex(k("claim")), pub = pubOf(seed);
  return { enc: bytesToHex(k("content")), claim: pub, claimId: { seed, pub } };
}

/** `name` says what this is and where it belongs. It is checked when opening, so one locked thing can never be passed off as another. */
export function lock(keys: VaultKeys, name: string, content: unknown): string {
  const nonce = randomBytes(24), z = deflateSync(strToU8(JSON.stringify(content)), { level: 6 });
  return `${bytesToHex(nonce)}.${b64u(xchacha20poly1305(hexToBytes(keys.enc), nonce, utf8ToBytes(`tarazu/backup/1|${keys.claim}|${name}`)).encrypt(z))}`;
}
/** Throws when the code is wrong or anything was changed. */
export function unlock<T>(keys: VaultKeys, name: string, body: string): T {
  const [n, c] = body.split(".");
  return JSON.parse(unpack(xchacha20poly1305(hexToBytes(keys.enc), hexToBytes(n), utf8ToBytes(`tarazu/backup/1|${keys.claim}|${name}`)).decrypt(unb64u(c)), 60_000_000)) as T;
}
export const hashOf = (body: string) => bytesToHex(sha256(utf8ToBytes(body)));

/** Entries `from` < n <= `to` of the owner's book, in the order they arrived. */
export type PartRef = { id: string; from: number; to: number; count: number; bytes: number };
export type PartBody = { from: number; to: number; rows: { n: number; ev: Ev }[] };
export type Manifest = {
  format: 1; version: number; at: number; app?: string; shopId: string; shopName: string;
  /** arrival number of the last entry in this backup */ to: number; count: number; parts: PartRef[];
  gen: number; hub: HubState; owner: { memberId: string; memberName: string; deviceId: string };
  /** the shop's internet identity: the same key means helpers need not be connected again */ remote?: { url: string; id: Identity; on: boolean };
  /** the phone's own settings; backups made before 24 Dec 2026 have none */ prefs?: Record<string, string>;
};
export type BackupFile = { format: "tarazu-locked-backup-1"; shopName: string; at: number; claim: string; version: number; manifest: string; parts: { id: string; body: string }[] };
export const partName = (from: number, to: number) => `part|${from}|${to}`;
export const manifestName = (version: number) => `manifest|${version}`;
