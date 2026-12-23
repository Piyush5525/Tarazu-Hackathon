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
export type Member = { id: string; name: string; role: Role; revoked: boolean; denied: string[]; granted: string[]; createdAt: number };
export type Me = { shopId: string; shopName: string; role: Role; memberId: string; deviceId: string; denied: string[]; granted: string[]; view: { customers: boolean; balances: boolean; inventory: boolean; costs: boolean; profit: boolean; export: boolean } };
export type RelayAck = Ack & { proof: string };

export class TarazuApi {
  constructor(private base: string, public token: string | null = null, private f: typeof fetch = (...a) => fetch(...a)) {}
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
  /** `denied`: write/view abilities switched OFF. `granted`: opt-in abilities switched ON (view_costs, view_profit, export_records). */
  setPermissions(memberId: string, denied: string[], granted: string[] = []) { return this.call<{ memberId: string; denied: string[]; granted: string[] }>("POST", "/api/v1/members/permissions", { memberId, denied, granted }); }
  /** What I may do and see (hide the controls; the server enforces it anyway). */
  me() { return this.call<Me>("GET", "/api/v1/me"); }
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
  // read models (each one respects what this person may see)
  summary(fromDay?: string, toDay?: string) { const q = [fromDay ? `from=${fromDay}` : "", toDay ? `to=${toDay}` : ""].filter(Boolean).join("&"); return this.call<{ cursor: number; days: Record<string, number | string>[]; totals: { salesPaise: number; cashPaise: number; creditPaise: number; bills: number; paymentsPaise: number; paymentCount: number } }>("GET", "/api/v1/summary" + (q ? "?" + q : "")); }
  customers() { return this.call<{ customers: { customerId: string; name: string; phone?: string; duePaise: number | null; disputed: boolean | null }[] }>("GET", "/api/v1/customers"); }
  inventory() { return this.call<{ products: { productId: string; name: string; baseUnit: string; ratePaise: number; rateBase: number; stockBase: number; disputed: boolean; lowStockBase: number; categoryId?: string; variantOf?: string; barcodes: string[]; costPaise: number | null }[] }>("GET", "/api/v1/inventory"); }
  catalog() { return this.call<import("../core/ledger/catalog").Catalog>("GET", "/api/v1/catalog"); }
  exportRecords() { return this.call<{ shopId: string; count: number; cursor: number; events: Ev[] }>("GET", "/api/v1/export"); }
  // real time
  /** Long-poll: resolves as soon as the shop's cursor passes `after`, or after `timeoutSec` with changed=false. Works through any proxy. */
  wait(after: number, timeoutSec = 25) { return this.call<{ cursor: number; changed: boolean }>("GET", `/api/v1/wait?after=${after}&timeout=${timeoutSec}`); }
  /** Keep a live connection (SSE over fetch) and call `onCursor` whenever the shop has something new. Reconnects with backoff; falls back to long-poll, then to plain polling.
   *  Returns a stop function. The notice carries only a number: the phone then pulls its own incremental page. */
  watch(after: number, onCursor: (cursor: number) => void, o: { onState?: (s: "live" | "long-poll" | "polling" | "offline" | "revoked") => void; pollMs?: number } = {}): () => void {
    let stopped = false, cur = after, ctl: AbortController | null = null, fails = 0;
    const state = o.onState ?? (() => {});
    const bump = (c: number) => { if (c > cur) { cur = c; onCursor(c); } };
    const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
    (async () => {
      while (!stopped) {
        try {
          ctl = new AbortController();
          const r = await this.f(this.base.replace(/\/$/, "") + `/api/v1/stream?after=${cur}`, { headers: { authorization: "Bearer " + this.token, accept: "text/event-stream" }, signal: ctl.signal, cache: "no-store" });
          if (r.status === 401 || r.status === 403) { state("revoked"); return; }
          if (!r.ok || !r.body) throw new Error("no stream");
          state("live"); fails = 0;
          const rd = r.body.getReader(), dec = new TextDecoder(); let buf = "";
          for (;;) {
            const { done, value } = await rd.read(); if (done) break;
            buf += dec.decode(value, { stream: true });
            let i; while ((i = buf.indexOf("\n\n")) >= 0) {
              const block = buf.slice(0, i); buf = buf.slice(i + 2);
              if (block.includes("event: revoked")) { state("revoked"); return; }
              const m = /data: (\{.*\})/.exec(block); if (m && /event: (hello|cursor)/.test(block)) { const c = (JSON.parse(m[1]) as { cursor: number }).cursor; if (block.includes("event: cursor") || (JSON.parse(m[1]) as { changed?: boolean }).changed) bump(c); }
            }
          }
        } catch {
          if (stopped) return;
          fails++;
          try { state("long-poll"); const w = await this.wait(cur, 20); bump(w.cursor); fails = 0; continue; } catch (e) { if (e instanceof ApiFailure && (e.status === 401 || e.status === 403)) { state("revoked"); return; } state(fails > 2 ? "offline" : "polling"); }
        }
        await sleep(Math.min(o.pollMs ?? 15_000, 500 * 2 ** Math.min(fails, 5)));
      }
    })();
    return () => { stopped = true; ctl?.abort(); };
  }
}
