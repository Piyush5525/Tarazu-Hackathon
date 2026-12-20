// Non-visual API client for the Tarazu server: typed, no UI, no framework, works in a browser, Node or a Capacitor app (needs only fetch).
// Each method returns data or throws ApiFailure(status, code). It does not store tokens; the caller does.
import type { Ack, PullPage } from "../core/ledger/syncer";
import type { Report } from "../core/ledger/reports";
import type { Conflict } from "../core/ledger/project";
import type { Ev, Role } from "../core/ledger/types";
import type { Sealed } from "../core/sync/crypto";
import type { Envelope } from "../core/sync/nearby";

export class ApiFailure extends Error { constructor(public status: number, public code: string, message?: string) { super(message ?? code); } }
export type Creds = { token: string; shopId: string; shopName: string; memberId: string; memberName: string; role: Role; deviceId: string; deviceName: string };
export type Member = { id: string; name: string; role: Role; revoked: boolean; denied: string[]; createdAt: number };
export type RelayAck = Ack & { proof: string };

export class TarazuApi {
  constructor(private base: string, public token: string | null = null, private f: typeof fetch = fetch) {}
  private async call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
    let r: Response;
    try { r = await this.f(this.base.replace(/\/$/, "") + path, { method, cache: "no-store", headers: { "content-type": "application/json", ...(this.token ? { authorization: "Bearer " + this.token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
    catch { throw new ApiFailure(0, "network", "cannot reach the server"); }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new ApiFailure(r.status, (j as { error?: string }).error ?? "error", (j as { message?: string }).message);
    return j as T;
  }
  // shop and people
  createShop(p: { shopName: string; ownerName: string; deviceName: string; login?: string; password?: string }) { return this.call<Creds>("POST", "/api/shop/create", p); }
  /** Owner: make a helper's account (the same login again sets a new password). */
  addHelper(p: { name: string; login: string; password: string }) { return this.call<{ ok: boolean; memberId: string; name: string; login: string }>("POST", "/api/shop/helper", p); }
  /** Email or mobile number + password: this phone becomes a new device of that person. */
  login(p: { login: string; password: string; deviceName: string }) { return this.call<Creds>("POST", "/api/auth/login", p); }
  devices() { return this.call<{ devices: { id: string; name: string; member: string; role: Role; revoked: boolean; lastSeq: number; lastSyncAt: number | null }[] }>("GET", "/api/shop/devices"); }
  revoke(deviceId: string) { return this.call<{ ok: true }>("POST", "/api/shop/revoke", { deviceId }); }
  members() { return this.call<{ members: Member[] }>("GET", "/api/v1/members"); }
  setPermissions(memberId: string, denied: string[]) { return this.call<{ memberId: string; denied: string[] }>("POST", "/api/v1/members/permissions", { memberId, denied }); }
  activity(limit = 100, before = 0) { return this.call<{ items: { id: number; action: string; detail: string | null; at: number; memberId: string; deviceId: string }[] }>("GET", `/api/v1/activity?limit=${limit}&before=${before}`); }
  // device keys and directory (needed for nearby and relayed sync)
  registerKey(publicKey: string) { return this.call<{ ok: true; deviceId: string }>("POST", "/api/v1/devices/key", { publicKey }); }
  serverKey() { return this.call<{ publicKey: string; algorithm: "ed25519" }>("GET", "/api/v1/server-key"); }
  directory() { return this.call<{ serverKey: string; devices: { deviceId: string; memberId: string; role: Role; pubkey: string | null; revoked: boolean; denied: string[] }[] }>("GET", "/api/v1/directory"); }
  // sync
  push(events: Ev[]) { return this.call<{ acks: Ack[]; cursor: number }>("POST", "/api/sync/push", { events }); }
  pull(after: number, limit = 300) { return this.call<PullPage>("GET", `/api/sync/pull?after=${after}&limit=${limit}`); }
  relayPush(events: (Envelope | Ev)[]) { return this.call<{ acks: RelayAck[]; cursor: number; serverKey: string }>("POST", "/api/v1/relay/push", { events }); }
  relayPull(forDeviceId: string, after: number, limit = 300) { return this.call<{ forDeviceId: string; sealed: Sealed; serverSig: string; nextCursor: number; hasMore: boolean; serverKey: string }>("POST", "/api/v1/relay/pull", { forDeviceId, after, limit }); }
  // reports, conflicts, backups
  report(from?: number, to?: number) { const q = [from !== undefined ? `from=${from}` : "", to !== undefined ? `to=${to}` : ""].filter(Boolean).join("&"); return this.call<Report>("GET", "/api/v1/reports" + (q ? "?" + q : "")); }
  conflicts() { return this.call<{ conflicts: Conflict[]; openCount: number }>("GET", "/api/v1/conflicts"); }
  backups() { return this.call<{ items: { id: number; file: string; bytes: number; events: number; at: number }[] }>("GET", "/api/v1/backups"); }
  createBackup() { return this.call<{ file: string; bytes: number; events: number }>("POST", "/api/v1/backups", {}); }
}
