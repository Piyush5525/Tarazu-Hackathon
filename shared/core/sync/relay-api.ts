// The contract between a phone and the internet relay (cloud/relay). Plain constants and types: no crypto, no storage, so both sides can import it.
// The relay is a post box. It sees who a sealed message is for and how big it is; it cannot read it, change it or approve anything.

export const RELAY_VERSION = 1;
export const LIMITS = {
  /** one sealed message */ mailBytes: 256_000,
  /** one request */ requestBytes: 600_000,
  /** messages in one upload / one download */ batch: 10, page: 20,
  /** ids in one confirm or status question */ ids: 100,
  /** how long a new phone may use an invitation */ inviteMs: 15 * 60_000,
  /** phones that may ask to join with one invitation (the owner accepts one) */ inviteUses: 3,
  /** backup: one locked part, and parts in one version */ partBytes: 400_000, parts: 400,
  /** how far a phone's clock may be off before the relay answers with its own time */ clockMs: 5 * 60_000,
} as const;

/** A sealed letter. `from` and `to` are the phones' public keys; `body` can be opened only by `to`; `sig` is made by `from`. */
export type Mail = { id: string; from: string; to: string; body: string; sig: string };
export type StoredMail = Mail & { seq: number; at: number };
export type Receipt = { id: string; status: "stored" | "already" | "refused"; reason?: string };
export type MailState = "waiting" | "taken" | "unknown";
export type RelayError = { error: string; now?: number };

/** What a phone signs for every request, so the relay needs no password or token for it. */
export const requestText = (method: string, path: string, room: string, time: number, bodyHash: string, holder?: string) => [method, path, room, time, bodyHash, ...(holder ? [holder] : [])].join("\n");
/** A finished backup, as the relay knows it: it cannot see inside. */
export type BackupVersion = { version: number; hash: string; bytes: number; at: number };
export const HEAD = { key: "x-tz-key", room: "x-tz-room", time: "x-tz-time", sig: "x-tz-sig", /** the owner's side only: which phone is speaking, so that a replaced phone is noticed */ holder: "x-tz-holder" } as const;
/** The text hashed to make a shop's room name from the owner phone's public key: nobody else can claim it. */
export const roomText = (ownerPub: string) => `tarazu/room/1\n${ownerPub}`;
/** The same tagged digest crypto.ts signText() uses, spelled out for the relay, which uses the platform's own Ed25519. */
export const digestText = (tag: string, text: string) => `tarazu/${tag}/1\n${text}`;
