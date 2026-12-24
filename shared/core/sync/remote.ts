// Sync over the internet between phones that are never online at the same time.
//
// The relay (cloud/relay) only holds sealed letters. The OWNER'S PHONE stays the shop's book: it alone judges a helper's entries, with the
// same hub.ts rules the direct phone-to-phone link uses. An entry counts as synced only when the owner's phone says so, never because the
// relay took the letter.
//
// Every step is written to the phone's database before the next one starts, and every step may be repeated: letters may arrive twice, late or
// out of order, a phone may stop anywhere. The hub's entry ids and sequence numbers make sure each entry counts once.
import type { Creds } from "../ledger/client";
import { followMove, genOf, inParts, readMoved } from "../backup/moved";
import { getMeta, openHub, putMeta, type OutRow, type RetailDb, type Row } from "../ledger/db";
import type { Hub, HubJoin } from "../ledger/hub";
import { parseEv } from "../ledger/schema";
import { TransportError, type Ack } from "../ledger/syncer";
import type { Ev, Role } from "../ledger/types";
import { newIdentity, signEvent, signText, type Identity } from "./crypto";
import { checkNumber, fingerprint, invitationQr, invitationText, newId, newLookup, readInvitation, readLetter, relayUrl, roomOf, writeLetter, type Letter } from "./letters";
import { HEAD, LIMITS, requestText, type Mail, type MailState, type Receipt, type RelayError, type StoredMail } from "./relay-api";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

/** moved = this was the owner's phone, and the shop is on another one now */
export type RemoteStatus = "off" | "pending" | "active" | "refused" | "revoked" | "moved";
export type RemoteCfg = {
  url: string; room: string; owner: string; role: Role; id: Identity; status: RemoteStatus;
  /** relay's clock minus this phone's */ skew: number;
  /** last letter number seen from the owner */ n: number;
  /** order of my own letters */ out: number;
  /** ask the owner to start over from what I have */ again?: boolean;
  /** helper that joined over the direct link: the owner's phone has this phone's key */ keySent?: boolean;
  /** owner: the relay knows this shop */ opened?: boolean; /** owner: this phone's own random number at the relay, so that a copy of the shop on another phone is never mistaken for it */ holder?: string;
  join?: { lookup: string; code: string; name: string; deviceName: string; check: string; shopName?: string; sent?: boolean };
  why?: string; lastOkAt?: number; askedAt?: number;
};
export type RemoteCtx = {
  db: RetailDb; fetch?: typeof fetch; now?: () => number;
  /** the app's one write lock: nothing else writes entries or the shop record meanwhile */ lock: <T>(fn: () => Promise<T>) => Promise<T>;
  /** this phone's own settings (language, digits, reading aloud), kept outside the database: they go into the backup */ prefs?: { get(): Record<string, string>; put(p: Record<string, string>): void };
  /** tests only: stop here as if the phone died */ crash?: (at: string) => void;
};
export type RemoteResult = { state: "ok" | "offline" | "busy" | "off" | "pending" | "refused" | "revoked" | "moved" | "error"; detail?: string; got: number; sent: number; joined?: Creds };

/** Letters a phone may leave unread before the owner's phone waits for it, and how often to ask the relay about old letters. */
export const TUNE = { events: 100, eventBytes: 150_000, page: 300, pagesPerRun: 8, unread: 40, askMs: 10 * 60_000, repeatMs: 24 * 3_600_000, findAgainMs: 1500 };

const clock = (c: RemoteCtx) => (c.now ?? Date.now)();
export const remoteCfg = (db: RetailDb) => getMeta<RemoteCfg>(db, "remote");
export async function patch(c: RemoteCtx, p: Partial<RemoteCfg>) {
  return c.db.transaction("rw", c.db.meta, async () => { const now = await remoteCfg(c.db); if (now) await putMeta(c.db, "remote", { ...now, ...p }); });
}

// ---------- talking to the relay ----------
export async function call<T>(c: RemoteCtx, cfg: Pick<RemoteCfg, "url" | "room" | "id" | "skew" | "holder">, method: "GET" | "POST", path: string, body?: unknown): Promise<T> {
  const text = body === undefined ? "" : JSON.stringify(body), hash = bytesToHex(sha256(utf8ToBytes(text)));
  for (let turn = 0; ; turn++) {
    const time = Math.round(clock(c) + cfg.skew), stop = new AbortController(), t = setTimeout(() => stop.abort(), 20_000);
    let r: Response, j: RelayError & T;
    try {
      r = await (c.fetch ?? fetch)(cfg.url + path, { method, signal: stop.signal, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", ...(text ? { body: text } : {}),
        headers: { ...(text ? { "content-type": "application/json" } : {}), [HEAD.key]: cfg.id.pub, [HEAD.room]: cfg.room, [HEAD.time]: String(time), [HEAD.sig]: signText("relay", requestText(method, path, cfg.room, time, hash, cfg.holder), cfg.id.seed), ...(cfg.holder ? { [HEAD.holder]: cfg.holder } : {}) } });
      j = await r.json() as RelayError & T;
    } catch { throw new TransportError("network"); } finally { clearTimeout(t); }
    if (r.ok) return j;
    if (j?.error === "clock" && typeof j.now === "number" && turn === 0) { cfg.skew = j.now - clock(c); await patch(c, { skew: cfg.skew }); continue; } // this phone's clock is wrong: use the relay's, never the phone's date
    throw new TransportError("http", r.status, j?.error ?? "", j as Record<string, unknown>);
  }
}
export async function relayHealth(url: string, f: typeof fetch = fetch): Promise<boolean> {
  const stop = new AbortController(), t = setTimeout(() => stop.abort(), 8000);
  try { const r = await f(relayUrl(url) + "/health", { cache: "no-store", credentials: "omit", signal: stop.signal }); return r.ok && ((await r.json()) as { service?: string }).service === "tarazu-sync-relay"; } catch { return false; } finally { clearTimeout(t); }
}

async function fetchAll(c: RemoteCtx, cfg: RemoteCfg): Promise<StoredMail[]> {
  const out: StoredMail[] = [];
  for (let after = 0, turn = 0; turn < 15; turn++) {
    const p = await call<{ mails: StoredMail[]; more: boolean; next: number }>(c, cfg, "GET", `/v1/mail?after=${after}&limit=${LIMITS.page}`);
    out.push(...p.mails); after = p.next; if (!p.more) break;
  }
  return out;
}
const confirm = async (c: RemoteCtx, cfg: RemoteCfg, ids: string[]) => { for (let i = 0; i < ids.length; i += LIMITS.ids) await call(c, cfg, "POST", "/v1/mail/confirm", { ids: ids.slice(i, i + LIMITS.ids) }); };

/** Send every waiting letter, oldest first. What the relay answered is stored before the next batch goes. */
async function upload(c: RemoteCtx, cfg: RemoteCfg): Promise<{ sent: number; trouble?: string }> {
  let sent = 0;
  for (;;) {
    const rows = (await c.db.mailOut.where("state").equals("new").filter((r) => r.kind !== "join").sortBy("order")), batch: OutRow[] = []; let size = 0;
    for (const r of rows) { if (batch.length >= LIMITS.batch || (batch.length && size + r.body.length > LIMITS.requestBytes - 60_000)) break; batch.push(r); size += r.body.length + 500; }
    if (!batch.length) return { sent };
    const { receipts } = await call<{ receipts: Receipt[] }>(c, cfg, "POST", "/v1/mail", { mails: batch.map((r): Mail => ({ id: r.id, from: cfg.id.pub, to: r.to, body: r.body, sig: r.sig })) });
    c.crash?.("uploaded");
    const ok = new Set(receipts.filter((r) => r.status !== "refused").map((r) => r.id)), bad = receipts.filter((r) => r.status === "refused"), now = clock(c);
    await c.lock(() => c.db.transaction("rw", c.db.mailOut, c.db.events, c.db.meta, async () => {
      const last = new Map<string, string>();
      for (const r of batch) if (ok.has(r.id)) {
        if (r.kind === "push") await c.db.mailOut.update(r.id, { state: "sent", sentAt: now, body: "" }); else { await c.db.mailOut.delete(r.id); if (r.kind === "update") last.set(r.to, r.id); }
      }
      if (cfg.role === "helper") await c.db.events.where("delivery").equals("local").filter((r) => !!r.mail && ok.has(r.mail)).modify({ sentAt: now });
      else if (last.size || bad.length) {
        const hub = await openHub(c.db, c.now);
        for (const d of hub.state.devices) {
          if (d.remote && last.has(d.pubkey!)) d.remote.last = last.get(d.pubkey!);
          // the relay does not know this phone (any more): tell it again, unless it was removed
          if (d.remote && bad.some((x) => x.reason === "not_allowed" && batch.some((r) => r.id === x.id && r.to === d.pubkey))) d.remote.told = undefined;
        }
        await putMeta(c.db, "hub", hub.state);
        for (const x of bad) if (x.reason === "not_allowed" && !hub.state.devices.some((d) => !d.revoked && d.pubkey === batch.find((r) => r.id === x.id)?.to)) await c.db.mailOut.delete(x.id);
      }
    }));
    sent += ok.size;
    if (bad.length) return { sent, trouble: bad[0].reason };
  }
}

// ---------- helper's phone ----------
/** Put my waiting entries into letters. The letter and "this entry is in it" are stored together, so a repeat is the same letter. */
async function collect(c: RemoteCtx, me: string) {
  await c.lock(() => c.db.transaction("rw", c.db.events, c.db.mailOut, c.db.meta, async () => {
    const cfg = (await remoteCfg(c.db))!, have = (await getMeta<number>(c.db, "cursor")) ?? 0;
    const rows = (await c.db.events.where("delivery").equals("local").filter((r) => r.deviceId === me && !r.mail).toArray()).sort((a, b) => a.seq - b.seq);
    let again = !!cfg.again, out = cfg.out; const gen = await genOf(c.db), back = (await getMeta<Ev[]>(c.db, "giveBack")) ?? [];
    for (const events of inParts(back)) { const m = writeLetter(cfg.room, cfg.id, cfg.owner, newId(), { t: "return", events }); await c.db.mailOut.add({ id: m.id, to: m.to, body: m.body, sig: m.sig, state: "new", at: clock(c), order: ++out, kind: "note" }); }
    if (back.length) await putMeta(c.db, "giveBack", []);
    const put = async (part: Row[]) => {
      const events = part.map((r) => (r.ev.sig ? r.ev : signEvent(r.ev, cfg.id.seed)));
      const m = writeLetter(cfg.room, cfg.id, cfg.owner, newId(), { t: "push", events, have, ...(again ? { again: true } : {}), ...(gen > 1 ? { gen } : {}) });
      if (m.body.length > LIMITS.mailBytes && part.length > 1) { const h = part.length >> 1; await put(part.slice(0, h)); await put(part.slice(h)); return; }
      again = false;
      await c.db.mailOut.add({ id: m.id, to: m.to, body: m.body, sig: m.sig, state: "new", at: clock(c), order: ++out, kind: "push" });
      for (let i = 0; i < part.length; i++) await c.db.events.update(part[i].n!, { mail: m.id, sentAt: undefined, ev: events[i] });
    };
    let part: Row[] = [], size = 0;
    for (const r of rows) { const n = JSON.stringify(r.ev).length; if (part.length && (part.length >= TUNE.events || size + n > TUNE.eventBytes)) { await put(part); part = []; size = 0; } part.push(r); size += n; }
    if (part.length || again) await put(part);
    await putMeta(c.db, "remote", { ...cfg, again, out });
  }));
}
/** Entries whose letter is lost go into a new letter. */
async function requeue(c: RemoteCtx, ids: string[]) {
  const gone = new Set(ids);
  await c.lock(() => c.db.transaction("rw", c.db.events, c.db.mailOut, async () => {
    await c.db.events.where("delivery").equals("local").filter((r) => !!r.mail && gone.has(r.mail)).modify((r) => { delete r.mail; delete r.sentAt; });
    await c.db.mailOut.bulkDelete(ids);
  }));
}
async function applyUpdates(c: RemoteCtx, me: string, updates: Extract<Letter, { t: "update" }>[]): Promise<number> {
  let fresh = 0;
  await c.lock(() => c.db.transaction("rw", c.db.events, c.db.meta, c.db.mailOut, async () => {
    const cfg = (await remoteCfg(c.db))!; let cur = (await getMeta<number>(c.db, "cursor")) ?? 0, resend = Infinity, again = cfg.again, n = cfg.n, denied: string[] | null = null, gen = await genOf(c.db);
    for (const u of [...updates].sort((a, b) => (a.gen ?? 1) - (b.gen ?? 1) || a.n - b.n)) {
      if ((u.gen ?? 1) < gen) continue; // from a phone that is no longer the main phone: its answers do not count any more
      const mv = readMoved(u); if (mv && await followMove(c.db, me, mv)) { gen = mv.gen; cur = (await getMeta<number>(c.db, "cursor")) ?? 0; n = 0; resend = Infinity; again = true; }
      for (const a of u.acks) {
        if (a.status === "gap") { resend = Math.min(resend, a.expectedSeq); continue; }
        const row = await c.db.events.where("id").equals(a.id).first();
        if (!row || row.deviceId !== me) continue;
        if (a.status === "accepted" || a.status === "duplicate") await c.db.events.update(row.n!, { delivery: "synced", cursor: a.cursor, why: undefined, mail: undefined, sentAt: undefined });
        else if ("reason" in a && row.delivery === "local") await c.db.events.update(row.n!, { delivery: a.status, why: a.reason, mail: undefined, sentAt: undefined });
      }
      if (u.from > cur) again = true; // a letter in between is missing: keep nothing from this one, ask again from what I have
      else {
        for (const { cursor, ev } of u.events) {
          const have = await c.db.events.where("id").equals(ev.id).first();
          if (have) { if (have.delivery === "local" && ev.deviceId === me) await c.db.events.update(have.n!, { delivery: "synced", cursor, mail: undefined, sentAt: undefined }); else if (ev.deviceId !== me && have.cursor !== cursor) await c.db.events.update(have.n!, { cursor }); continue; }
          const p = parseEv(ev); if (!p.ok) continue;
          await c.db.events.add({ id: p.ev.id, deviceId: p.ev.deviceId, seq: p.ev.seq, delivery: "synced", cursor, ev: p.ev }); fresh++;
        }
        cur = Math.max(cur, u.to);
      }
      if (u.n > n) { n = u.n; denied = u.me.denied; } // an old letter that comes late cannot bring back old rights
    }
    if (resend < Infinity) await c.db.events.where("deviceId").equals(me).filter((r) => r.seq >= resend).modify((r) => { r.delivery = "local"; delete r.mail; delete r.sentAt; });
    await putMeta(c.db, "cursor", cur); if (denied) await putMeta(c.db, "denied", denied);
    await putMeta(c.db, "remote", { ...cfg, n, again });
    c.crash?.("applying");
    const open = new Set((await c.db.events.where("delivery").equals("local").toArray()).map((r) => r.mail));
    await c.db.mailOut.where("state").equals("sent").filter((r) => !open.has(r.id)).delete();
  }));
  return fresh;
}
/** Letters the owner has not answered: ask the relay where they are. Never assume. */
async function chase(c: RemoteCtx, cfg: RemoteCfg, force: boolean) {
  const now = clock(c); if (!force && now - (cfg.askedAt ?? 0) < TUNE.askMs) return false;
  const old = (await c.db.mailOut.where("state").equals("sent").toArray()).filter((r) => force || now - (r.sentAt ?? 0) >= TUNE.askMs).slice(0, 90);
  if (!old.length) return false;
  const { states } = await call<{ states: Record<string, MailState> }>(c, cfg, "POST", "/v1/mail/status", { ids: old.map((r) => r.id) });
  await patch(c, { askedAt: now });
  const lost = old.filter((r) => states[r.id] === "unknown" || (states[r.id] === "taken" && now - (r.sentAt ?? 0) > (force ? TUNE.askMs : TUNE.repeatMs)));
  if (lost.length) await requeue(c, lost.map((r) => r.id));
  return lost.length > 0;
}

async function helperRun(c: RemoteCtx, cfg: RemoteCfg, force: boolean): Promise<RemoteResult> {
  const out: RemoteResult = { state: "ok", got: 0, sent: 0 }, creds = (await getMeta<Creds>(c.db, "creds"))!;
  if (!cfg.keySent) return { ...out, state: "off", detail: "key_not_sent" };
  await collect(c, creds.deviceId); c.crash?.("collected");
  let up = await upload(c, cfg); out.sent += up.sent;
  const mails = await fetchAll(c, cfg), updates: Extract<Letter, { t: "update" }>[] = [];
  for (const m of mails) {
    const l = m.from === cfg.owner ? readLetter(cfg.room, cfg.id, m) : null; if (l?.t === "update") updates.push(l);
    // the shop was restored on a new phone from a backup older than my joining: tell it who I am, and wait for the owner's yes
    if (l?.t === "who") await c.lock(() => c.db.transaction("rw", c.db.mailOut, c.db.meta, async () => {
      const now = (await remoteCfg(c.db))!, a = writeLetter(now.room, now.id, now.owner, newId(), { t: "again", name: creds.memberName, deviceName: creds.deviceName, deviceId: creds.deviceId, memberId: creds.memberId, tokenHash: bytesToHex(sha256(utf8ToBytes(creds.token))), denied: (await getMeta<string[]>(c.db, "denied")) ?? [] });
      await c.db.mailOut.add({ id: a.id, to: a.to, body: a.body, sig: a.sig, state: "new", at: clock(c), order: now.out + 1, kind: "note" }); await putMeta(c.db, "remote", { ...now, out: now.out + 1 });
    }));
  }
  c.crash?.("downloaded");
  if (updates.length) out.got = await applyUpdates(c, creds.deviceId, updates);
  c.crash?.("applied");
  await confirm(c, cfg, mails.map((m) => m.id)); // also the unreadable ones: they can never become readable
  const lost = await chase(c, cfg, force), after = (await remoteCfg(c.db))!;
  if (lost || after.again || mails.length && await c.db.mailOut.where("state").equals("new").count() || (updates.length && await c.db.events.where("delivery").equals("local").filter((r) => !r.mail && r.deviceId === creds.deviceId).count())) { await collect(c, creds.deviceId); up = await upload(c, after); out.sent += up.sent; }
  if (up.trouble) return { ...out, state: "busy", detail: up.trouble };
  return out;
}
async function pendingRun(c: RemoteCtx, cfg: RemoteCfg): Promise<RemoteResult> {
  const row = await c.db.mailOut.where("state").equals("new").filter((r) => r.kind === "join").first();
  if (row) {
    await call(c, cfg, "POST", "/v1/join", { lookup: cfg.join!.lookup, mail: { id: row.id, from: cfg.id.pub, to: row.to, body: row.body, sig: row.sig } });
    c.crash?.("asked"); await c.db.mailOut.delete(row.id);
  }
  const mails = await fetchAll(c, cfg); let joined: Creds | undefined, why: string | undefined;
  for (const m of mails) { const l = m.from === cfg.owner ? readLetter(cfg.room, cfg.id, m) : null; if (l?.t === "joined") joined = { ...l.creds, mode: "peer" }; else if (l?.t === "refused") why = l.reason; }
  if (joined) {
    await c.lock(() => c.db.transaction("rw", c.db.meta, async () => { await putMeta(c.db, "creds", joined); await putMeta(c.db, "cursor", 0); await putMeta(c.db, "remote", { ...cfg, status: "active", keySent: true, join: undefined }); }));
    c.crash?.("joined"); await confirm(c, cfg, mails.filter((m) => readLetter(cfg.room, cfg.id, m)?.t === "joined").map((m) => m.id));
    return { state: "ok", got: 0, sent: 0, joined };
  }
  if (why) { await patch(c, { status: "refused", why }); await confirm(c, cfg, mails.map((m) => m.id)); return { state: "refused", detail: why, got: 0, sent: 0 }; }
  return { state: "pending", got: 0, sent: 0 };
}

// ---------- owner's phone ----------
const mine = (hub: Hub) => hub.state.devices.filter((d) => d.pubkey && d.id !== hub.state.devices[0].id);
const viewKey = (hub: Hub, memberId: string) => { const m = hub.state.members.find((x) => x.id === memberId)!; return JSON.stringify([m.denied ?? [], m.granted ?? []]); };
/** May this person see anything now that was hidden when `old` was used? Then the book is sent from the start. */
const widened = (old: string, now: string) => { if (!old) return false; const [d0, g0] = JSON.parse(old) as string[][], [d1, g1] = JSON.parse(now) as string[][]; return d0.some((x) => x.startsWith("view_") && !d1.includes(x)) || g1.some((x) => !g0.includes(x)); };

/** Write letters for one phone: the answers to its entries and whatever part of the book it has not been sent. Runs inside the write lock. */
async function publish(c: RemoteCtx, cfg: RemoteCfg, hub: Hub, pub: string, acks: Ack[]): Promise<{ add: OutRow[]; drop: string[] }> {
  const d = hub.state.devices.find((x) => x.pubkey === pub)!, r = d.remote!, view = viewKey(hub, d.memberId), add: OutRow[] = [], drop: string[] = [];
  let say = acks.length > 0;
  if (r.view !== view) {
    // letters made for the old rights that have not left this phone are thrown away and written again
    for (const o of (await c.db.mailOut.where("to").equals(pub).filter((o) => o.state === "new" && o.kind === "update").sortBy("order")).reverse()) { drop.push(o.id); r.sent = Math.min(r.sent, o.from ?? 0); acks = [...(o.acks ?? []), ...acks]; }
    if (widened(r.view, view)) r.sent = 0;
    r.view = view; say = true;
  }
  if (r.open >= TUNE.unread && !say) return { add, drop }; // it has not been heard from for a long time: do not pile up letters
  let limit = TUNE.page;
  for (let i = 0; i < TUNE.pagesPerRun; i++) {
    const p = await hub.pageFor(pub, r.sent, limit); if (!p) break;
    const events = p.events.filter((e) => e.ev.deviceId !== d.id); // its own entries are already there
    if (!events.length && !say) break;
    const m = writeLetter(cfg.room, cfg.id, pub, newId(), { t: "update", n: r.n + 1, acks, from: r.sent, to: p.nextCursor, events, me: { shopName: hub.state.shopName, denied: hub.state.members.find((x) => x.id === d.memberId)?.denied ?? [] }, ...((hub.state.gen ?? 1) > 1 ? { gen: hub.state.gen, base: hub.state.base ?? 0, head: d.lastSeq } : {}) });
    if (m.body.length > LIMITS.mailBytes && limit > 1) { limit = Math.max(1, limit >> 2); continue; }
    add.push({ id: m.id, to: pub, body: m.body, sig: m.sig, state: "new", at: clock(c), order: ++cfg.out, kind: "update", from: r.sent, acks });
    r.n++; r.open++; r.sent = p.nextCursor; acks = []; say = false;
    if (!p.hasMore) break;
  }
  return { add, drop };
}

async function ownerRun(c: RemoteCtx, cfg: RemoteCfg): Promise<RemoteResult> {
  const out: RemoteResult = { state: "ok", got: 0, sent: 0 };
  if (!cfg.opened) { await call(c, cfg, "POST", "/v1/rooms", {}); await patch(c, { opened: true }); cfg.opened = true; }
  if ((await openHub(c.db, c.now)).state.settle) await settle(c, cfg);
  // the relay learns who may use the room, and who no longer may
  for (const d of mine(await openHub(c.db, c.now))) {
    const want = d.revoked ? "revoked" as const : "active" as const; if (d.remote?.told === want) continue;
    await call(c, cfg, "POST", "/v1/devices", { pub: d.pubkey, status: want });
    await c.lock(async () => { const hub = await openHub(c.db, c.now), x = hub.state.devices.find((y) => y.id === d.id)!; if (x.revoked === d.revoked) { x.remote = { sent: -1, n: 0, view: "", open: 0, ...x.remote, told: want }; await putMeta(c.db, "hub", hub.state); } });
  }
  const mails = await fetchAll(c, cfg); c.crash?.("downloaded");
  // a phone that has many unread letters: has it fetched the last one meanwhile?
  const slow = mine(await openHub(c.db, c.now)).filter((d) => !d.revoked && d.remote?.last && d.remote.open >= TUNE.unread), read = new Set<string>();
  if (slow.length && clock(c) - (cfg.askedAt ?? 0) >= TUNE.askMs) {
    const { states } = await call<{ states: Record<string, MailState> }>(c, cfg, "POST", "/v1/mail/status", { ids: slow.map((d) => d.remote!.last!) });
    await patch(c, { askedAt: clock(c) }); for (const d of slow) if (states[d.remote!.last!] !== "waiting") read.add(d.pubkey!);
  }
  await c.lock(async () => {
    const hub = await openHub(c.db, c.now), now = clock(c), answers = new Map<string, Ack[]>(), notes: OutRow[] = [], fresh: string[] = [];
    cfg = { ...(await remoteCfg(c.db))!, skew: cfg.skew };
    for (const m of mails) {
      if (await c.db.mailIn.get(m.id)) continue; // dealt with already; only the "stored" message to the relay was lost
      fresh.push(m.id);
      const l = readLetter(cfg.room, cfg.id, m), d = hub.state.devices.find((x) => x.pubkey === m.from);
      if (!l) continue; // altered or forged: never reaches the book
      if (l.t === "join") {
        const why = await hub.askToJoin({ pub: m.from, lookup: String(l.lookup), code: String(l.code), name: l.name, deviceName: l.deviceName, check: checkNumber(cfg.owner, m.from, String(l.code)), relayAt: m.at });
        if (why) { const n = writeLetter(cfg.room, cfg.id, m.from, newId(), { t: "refused", reason: why }); notes.push({ id: n.id, to: n.to, body: n.body, sig: n.sig, state: "new", at: now, order: ++cfg.out, kind: "note" }); }
      } else if (l.t === "leftover" && m.from === cfg.owner) await hub.takeBack(Array.isArray(l.events) ? l.events : [], { ownerPub: cfg.owner, from: "old_phone", ask: true });
      else if (l.t === "return" && d && !d.revoked) { const r = await hub.takeBack(Array.isArray(l.events) ? l.events : [], { ownerPub: cfg.owner, from: hub.state.members.find((x) => x.id === d.memberId)?.name ?? d.name }); out.got += r.added; }
      else if (l.t === "again" && !d) await hub.askAgain({ ...l, pub: m.from, check: "" });
      else if (l.t === "push" && d && !d.revoked) {
        const list = Array.isArray(l.events) ? l.events.slice(0, 500) : [], have = Number.isSafeInteger(l.have) && l.have >= 0 ? l.have : 0;
        if (list.length) { const r = await hub.handleFrom(m.from, { op: "push", events: list }); if (r.status !== 200) throw new Error("hub: " + r.status); answers.set(m.from, [...(answers.get(m.from) ?? []), ...(r.body as { acks: Ack[] }).acks]); out.got += list.length; c.crash?.("judged"); }
        const r = (d.remote ??= { sent: -1, n: 0, view: "", open: 0, told: "active" });
        r.open = 0; r.heardAt = now;
        // before it knows that the shop moved here, its place in the book is counted in the old phone's numbers
        if ((l.gen ?? 1) !== (hub.state.gen ?? 1) && r.sent >= 0) { if (!answers.has(m.from)) answers.set(m.from, []); continue; }
        r.have = have;
        if (l.again || r.sent < 0) { r.sent = have; if (!answers.has(m.from)) answers.set(m.from, []); }
      }
    }
    for (const p of read) { const d = hub.state.devices.find((x) => x.pubkey === p); if (d?.remote) d.remote.open = 0; }
    const add = notes, drop: string[] = [];
    for (const d of mine(hub)) if (!d.revoked && d.remote && d.remote.sent >= 0) { const r = await publish(c, cfg, hub, d.pubkey!, answers.get(d.pubkey!) ?? []); add.push(...r.add); drop.push(...r.drop); }
    // the letters, "these are dealt with" and "sent up to here" are one write: a phone that stops before it simply does all of this again
    await c.db.transaction("rw", c.db.mailOut, c.db.mailIn, c.db.meta, async () => {
      await c.db.mailOut.bulkDelete(drop); await c.db.mailOut.bulkAdd(add); await c.db.mailIn.bulkPut(fresh.map((id) => ({ id, at: now })));
      await c.db.mailIn.where("at").below(now - 60 * 86_400_000).delete();
      await putMeta(c.db, "hub", hub.state); await patchOut(c.db, cfg.out);
    });
  });
  c.crash?.("answered");
  const up = await upload(c, cfg); out.sent = up.sent;
  await confirm(c, cfg, mails.map((m) => m.id));
  if (up.trouble && up.trouble !== "not_allowed") return { ...out, state: "busy", detail: up.trouble };
  return out;
}
async function patchOut(db: RetailDb, n: number) { const now = await remoteCfg(db); if (now) await putMeta(db, "remote", { ...now, out: n }); }

/** One round over the internet for this phone, whichever it is. Never throws for a network or relay problem. */
export async function remoteRun(c: RemoteCtx, opts: { force?: boolean } = {}): Promise<RemoteResult> {
  const cfg = await remoteCfg(c.db), none = { got: 0, sent: 0 };
  if (!cfg || cfg.status === "off") return { state: "off", ...none };
  if (cfg.status === "refused") return { state: "refused", detail: cfg.why, ...none };
  try {
    if (cfg.status === "moved") { const up = await upload(c, cfg); return { state: "moved", got: 0, sent: up.sent }; } // only hands over what it still has
    const r = cfg.role === "owner" ? await ownerRun(c, cfg) : cfg.status === "pending" ? await pendingRun(c, cfg) : await helperRun(c, cfg, !!opts.force);
    if (r.state === "ok") await patch(c, { lastOkAt: clock(c), ...(cfg.status === "revoked" ? { status: "active" as const } : {}) });
    return r;
  } catch (e) {
    if (!(e instanceof TransportError)) throw e;
    if (e.kind === "network") return { state: "offline", ...none };
    if (cfg.status === "pending" && ["bad_code", "code_expired", "code_used", "revoked"].includes(e.code)) { await patch(c, { status: "refused", why: e.code }); return { state: "refused", detail: e.code, ...none }; }
    if (cfg.role === "helper" && e.code === "revoked") { await patch(c, { status: "revoked" }); return { state: "revoked", ...none }; }
    if (cfg.role === "owner" && e.code === "moved") { await steppedDown(c, Number(e.info?.base)); return { state: "moved", got: 0, sent: await upload(c, (await remoteCfg(c.db))!).then((u) => u.sent, () => 0) }; }
    if (cfg.role === "owner" && e.code === "unknown_phone") {
      // the relay lost its data: open the room again and start each phone from what it last said it has
      await c.lock(async () => { const hub = await openHub(c.db, c.now); for (const d of hub.state.devices) if (d.remote) { d.remote.told = undefined; d.remote.open = 0; if (d.remote.have !== undefined && d.remote.sent > d.remote.have) d.remote.sent = d.remote.have; } await putMeta(c.db, "hub", hub.state); });
      await patch(c, { opened: false }); return { state: "busy", detail: e.code, ...none };
    }
    return { state: "busy", detail: e.code || String(e.status), ...none };
  }
}

/** The relay says the shop lives on another phone now. Write nothing more here, and hand over everything after the backup it was moved with. */
export async function steppedDown(c: RemoteCtx, base: number) {
  await c.lock(() => c.db.transaction("rw", c.db.meta, c.db.mailOut, c.db.events, async () => {
    const hub = await openHub(c.db, c.now), cfg = (await remoteCfg(c.db))!; if (hub.state.movedAway) return;
    const rest = (await c.db.events.where("n").above(Number.isSafeInteger(base) && base >= 0 ? base : 0).toArray()).map((r) => r.ev.sig || r.deviceId !== hub.state.devices[0].id ? r.ev : signEvent(r.ev, cfg.id.seed));
    await c.db.mailOut.clear(); let out = cfg.out; // letters to helpers from here no longer count
    for (const events of inParts(rest)) { const m = writeLetter(cfg.room, cfg.id, cfg.owner, newId(), { t: "leftover", events }); await c.db.mailOut.add({ id: m.id, to: m.to, body: m.body, sig: m.sig, state: "new", at: clock(c), order: ++out, kind: "note" }); }
    hub.state.movedAway = { at: clock(c), left: rest.length }; await putMeta(c.db, "hub", hub.state); await putMeta(c.db, "remote", { ...cfg, status: "moved", out });
  }));
}
/** First thing after a restore: a phone removed since the backup stays removed, and one let in since then is asked who it is. */
async function settle(c: RemoteCtx, cfg: RemoteCfg) {
  const { devices } = await call<{ devices: { pub: string; role: Role; status: string }[] }>(c, cfg, "GET", "/v1/devices");
  await c.lock(() => c.db.transaction("rw", c.db.meta, c.db.mailOut, async () => {
    const hub = await openHub(c.db, c.now), now = (await remoteCfg(c.db))!; if (!hub.state.settle) return;
    for (const r of devices) {
      if (r.role === "owner") continue; const d = hub.state.devices.find((x) => x.pubkey === r.pub);
      if (d) { if (r.status === "revoked") d.revoked = true; }
      else if (r.status === "active") {
        hub.state.joins = (hub.state.joins ?? []).filter((j) => j.pub !== r.pub);
        const m = writeLetter(now.room, now.id, r.pub, newId(), { t: "who" }); await c.db.mailOut.add({ id: m.id, to: r.pub, body: m.body, sig: m.sig, state: "new", at: clock(c), order: ++now.out, kind: "note" });
      }
    }
    delete hub.state.settle; await putMeta(c.db, "hub", hub.state); await putMeta(c.db, "remote", { ...(await remoteCfg(c.db))!, out: now.out });
  }));
}

// ---------- what a person does ----------
/** Owner: switch the internet connection on. Nothing is sent before this, and nobody is let in by it. */
export async function turnOn(c: RemoteCtx, url: string) {
  const at = relayUrl(url);
  await c.lock(async () => {
    const hub = await openHub(c.db, c.now), old = await remoteCfg(c.db), id = old?.id ?? newIdentity(), room = roomOf(id.pub);
    hub.state.relay = { url: at, room, owner: id.pub };
    if (old?.url !== at || old.status !== "active") for (const d of hub.state.devices) if (d.remote) { d.remote.told = undefined; d.remote.sent = Math.min(d.remote.sent, d.remote.have ?? 0); }
    await c.db.transaction("rw", c.db.meta, async () => { await putMeta(c.db, "hub", hub.state); await putMeta(c.db, "remote", { url: at, room, owner: id.pub, role: "owner", id, status: "active", skew: 0, n: 0, out: old?.out ?? 0, ...(old?.holder ? { holder: old.holder } : {}) } satisfies RemoteCfg); });
  });
  return remoteRun(c);
}
/** Owner: switch it off and have the relay forget this shop. Needs the relay once, so that it is really forgotten. */
export async function turnOff(c: RemoteCtx, keepBackup = false) {
  const cfg = await remoteCfg(c.db); if (!cfg || cfg.role !== "owner") return;
  try { await call(c, cfg, "POST", "/v1/rooms/close", keepBackup ? { keepBackup } : {}); } catch (e) { if (!(e instanceof TransportError && e.code === "unknown_phone")) throw e; }
  await c.lock(async () => { const hub = await openHub(c.db, c.now); delete hub.state.relay; hub.state.joins = []; await c.db.transaction("rw", c.db.meta, c.db.mailOut, async () => { await putMeta(c.db, "hub", hub.state); await putMeta(c.db, "remote", { ...cfg, status: "off", opened: false, ...(keepBackup ? {} : { holder: undefined }) }); await c.db.mailOut.clear(); }); });
}
/** Owner: a single-use invitation, good for 15 minutes. */
export async function invite(c: RemoteCtx, denied: string[] = []) {
  const cfg = await remoteCfg(c.db); if (!cfg || cfg.role !== "owner" || cfg.status !== "active") throw new Error("remote_off");
  if (!cfg.opened) { const r = await remoteRun(c); if (r.state !== "ok") throw new TransportError("network"); }
  for (let i = 0; ; i++) {
    const lookup = newLookup();
    let ends: number;
    try { ends = (await call<{ expiresAt: number }>(c, cfg, "POST", "/v1/invites", { lookup })).expiresAt; } catch (e) { if (e instanceof TransportError && e.code === "lookup_taken" && i < 5) continue; throw e; }
    const { code, expiresAt, shopName } = await c.lock(async () => { const hub = await openHub(c.db, c.now); return { ...(await hub.createInvite("helper", { denied, lookup, relayEnds: ends })), shopName: hub.state.shopName }; });
    return { qr: invitationQr({ url: cfg.url, owner: cfg.owner, shopName, lookup, code }), text: invitationText({ lookup, code, owner: cfg.owner }), expiresAt };
  }
}
/** Owner: yes or no to a phone that asked to join. */
export async function answerJoin(c: RemoteCtx, pub: string, yes: boolean) {
  await c.lock(() => c.db.transaction("rw", c.db.meta, c.db.mailOut, async () => {
    const hub = await openHub(c.db, c.now), cfg = (await remoteCfg(c.db))!; let l: Letter = { t: "refused", reason: "owner_said_no" };
    const known = !!hub.state.joins?.find((j) => j.pub === pub)?.known;
    if (yes) { const creds = await hub.allowJoin(pub); if (!creds && !known) return; hub.state.devices.find((d) => d.pubkey === pub)!.remote = { sent: 0, n: 0, view: "", open: 0 }; if (creds) l = { t: "joined", creds }; }
    else await hub.refuseJoin(pub);
    if (known) { await putMeta(c.db, "hub", hub.state); return; } // it still has its papers: the next letters, or the removal at the relay, tell it
    const m = writeLetter(cfg.room, cfg.id, pub, newId(), l);
    await c.db.mailOut.add({ id: m.id, to: pub, body: m.body, sig: m.sig, state: "new", at: clock(c), order: ++cfg.out, kind: "note" });
    await putMeta(c.db, "hub", hub.state); await putMeta(c.db, "remote", cfg);
  }));
}
/** New phone: use an invitation. The request is stored first, so closing the app here loses nothing. */
export async function askToJoin(c: RemoteCtx, p: { code: string; name: string; deviceName: string; url?: string }): Promise<{ check: string; shopName?: string }> {
  const i = readInvitation(p.code), url = i.url ?? relayUrl(p.url ?? ""), id = newIdentity();
  let owner = i.owner;
  if (!owner) {
    const find = () => call<{ owner: string }>(c, { url, room: roomOf(id.pub), id, skew: 0 }, "POST", "/v1/invites/find", { lookup: i.lookup });
    // the only step of joining that a person waits for with nothing saved yet. It reads and changes nothing, so a weak connection gets two more tries
    const lost = (e: unknown) => { if (!(e instanceof TransportError) || e.kind !== "network") throw e; return new Promise((ok) => setTimeout(ok, TUNE.findAgainMs)); };
    const found = await find().catch((e) => lost(e).then(find)).catch((e) => lost(e).then(find));
    if (fingerprint(found.owner) !== i.print) throw new Error("bad_code"); // the relay pointed to a key that is not the one in the typed code
    owner = found.owner;
  }
  const room = roomOf(owner), check = checkNumber(owner, id.pub, i.code);
  const m = writeLetter(room, id, owner, newId(), { t: "join", lookup: i.lookup, code: i.code, name: p.name, deviceName: p.deviceName });
  await c.db.transaction("rw", c.db.meta, c.db.mailOut, async () => {
    if (await getMeta(c.db, "creds")) throw new Error("already_in_a_shop");
    await c.db.mailOut.clear(); await c.db.mailOut.add({ id: m.id, to: owner!, body: m.body, sig: m.sig, state: "new", at: clock(c), order: 1, kind: "join" });
    await putMeta(c.db, "remote", { url, room, owner: owner!, role: "helper", id, status: "pending", skew: 0, n: 0, out: 1, join: { lookup: i.lookup, code: i.code, name: p.name, deviceName: p.deviceName, check, shopName: i.shopName } } satisfies RemoteCfg);
  });
  return { check, shopName: i.shopName };
}
export const forgetJoin = (c: RemoteCtx) => c.db.transaction("rw", c.db.meta, c.db.mailOut, async () => { if (await getMeta(c.db, "creds")) return; await c.db.mailOut.clear(); await c.db.meta.delete("remote"); });

/** Helper that joined over the direct link and now learns the shop also has a relay: make a key and sign what has not been sent. Returns the key to give the owner's phone, or null when there is nothing to do. */
export async function adoptRelay(c: RemoteCtx, me: string, relay: { url: string; room: string; owner: string }): Promise<{ pub: string; signed: Ev[] } | null> {
  const url = relayUrl(relay.url); if (roomOf(relay.owner) !== relay.room) return null;
  return c.lock(() => c.db.transaction("rw", c.db.meta, c.db.events, async () => {
    const old = await remoteCfg(c.db);
    if (old && old.owner === relay.owner) { if (old.url !== url) await putMeta(c.db, "remote", { ...old, url, again: true }); return old.keySent ? null : { pub: old.id.pub, signed: [] }; }
    const id = old?.id ?? newIdentity(), signed: Ev[] = [];
    await c.db.events.where("delivery").equals("local").filter((r) => r.deviceId === me).modify((r) => { r.ev = signEvent(r.ev, id.seed); signed.push(r.ev); });
    await putMeta(c.db, "remote", { url, room: relay.room, owner: relay.owner, role: "helper", id, status: "active", skew: 0, n: 0, out: 0, again: true, keySent: false } satisfies RemoteCfg);
    return { pub: id.pub, signed };
  }));
}
export const keyKnown = (c: RemoteCtx) => patch(c, { keySent: true });
export type { HubJoin };
