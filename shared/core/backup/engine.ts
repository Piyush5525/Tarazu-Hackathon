// Backing up the owner's phone, and moving the shop to a new phone.
//
// A backup is a list of locked parts (entries in the order they arrived) and one locked table of contents. A finished part never changes, so
// each backup sends only what is new. A version counts only when the relay holds every part of it, so a backup that was cut off never
// replaces a good one.
//
// Moving: 1) fetch and check everything, 2) the relay makes this phone the main phone, 3) everything is stored in one step. If the app stops
// between 2 and 3, the backup is still there and the owner simply starts again. The old phone finds out at its next contact, writes nothing
// more, and hands over what it still has; the owner decides about those entries.
import { getMeta, openHub, putMeta, type RetailDb, type Row } from "../ledger/db";
import type { Creds, HubState } from "../ledger/hub";
import { kinds } from "../ledger/schema";
import { TransportError } from "../ledger/syncer";
import type { Ev } from "../ledger/types";
import { call, patch, remoteCfg, steppedDown, type RemoteCfg, type RemoteCtx } from "../sync/remote";
import { relayUrl, roomOf } from "../sync/letters";
import { LIMITS, type BackupVersion } from "../sync/relay-api";
import { hashOf, keysOf, lock, manifestName, newRecoveryCode, partName, unlock, type BackupFile, type FullKeys, type Manifest, type PartBody, type PartRef, type VaultKeys } from "./vault";
import { sha256 } from "@noble/hashes/sha256";
import { bytesToHex, randomBytes, utf8ToBytes } from "@noble/hashes/utils";

export type BackupMeta = {
  on: boolean; keys: VaultKeys; /** the relay knows the code's public key and this phone */ ready: boolean;
  version: number; parts: PartRef[]; /** parts of the next version that the relay already has: a cut-off backup goes on from here */ next?: PartRef[];
  /** the last finished backup: when, how many entries, up to which one, how large, and the shop's people and rights in it */ okAt?: number; count?: number; to?: number; bytes?: number; view?: string;
  problem?: string; triedAt?: number;
};
export const backupMeta = (db: RetailDb) => getMeta<BackupMeta>(db, "backup");
export type BackupResult = { state: "ok" | "off" | "nothing_new" | "offline" | "moved" | "problem"; detail?: string; sent: number };
/** A part is closed at this size (before packing); smaller ones at the end are written again together with what is new. */
export const PART = { rows: 1500, chars: 600_000, small: 60_000 };

const now = (c: RemoteCtx) => (c.now ?? Date.now)();
const save = (c: RemoteCtx, p: Partial<BackupMeta>) => c.db.transaction("rw", c.db.meta, async () => { const b = await backupMeta(c.db); if (b) await putMeta(c.db, "backup", { ...b, ...p }); });
/** People, phones and rights: a change here is backed up even when no entry is new. */
const viewOf = (h: HubState) => hashOf(JSON.stringify([h.shopName, h.members, h.devices.map((d) => [d.id, d.memberId, d.revoked, d.replaced, d.pubkey, d.tokenHash]), h.leftOut?.length ?? 0, h.held?.length ?? 0]));
const newHolder = () => "h_" + bytesToHex(randomBytes(16));

/** Step 1 of switching on: a new code to write down. Nothing is stored and nothing is sent yet. */
export const makeCode = newRecoveryCode;
/** Step 2, after the owner typed the code back. Also used to replace a lost code: the old one stops working once the next backup is complete. */
export async function backupOn(c: RemoteCtx, code: string): Promise<BackupResult> {
  const { enc, claim } = keysOf(code);
  await c.lock(() => c.db.transaction("rw", c.db.meta, async () => {
    const cfg = await remoteCfg(c.db), old = await backupMeta(c.db); if (!cfg || cfg.role !== "owner" || cfg.status === "moved") throw new Error("remote_off");
    // the holder number is stored before the relay hears of it: if the answer is lost, this phone is still recognised
    if (!cfg.holder) await putMeta(c.db, "remote", { ...cfg, holder: newHolder() });
    await putMeta(c.db, "backup", { on: true, keys: { enc, claim }, ready: false, version: old?.version ?? 0, parts: [], ...(old?.keys.claim === claim ? { parts: old.parts } : {}) } satisfies BackupMeta);
  }));
  return backupRun(c, true);
}
/** Stop, and have every stored copy deleted. */
export async function backupOff(c: RemoteCtx) {
  const cfg = await remoteCfg(c.db); if (!cfg || !(await backupMeta(c.db))) return;
  try { await call(c, cfg, "POST", "/v1/backup/delete", {}); } catch (e) { if (!(e instanceof TransportError && ["unknown_phone", "backup_off"].includes(e.code))) throw e; }
  await c.lock(() => c.db.meta.delete("backup"));
}

type Snap = { hub: HubState; to: number; count: number; creds: Creds; cfg: RemoteCfg; at: number; prefs?: Record<string, string> };
const snapshot = (c: RemoteCtx): Promise<Snap> => c.lock(() => c.db.transaction("r", c.db.events, c.db.meta, async () => ({
  hub: (await getMeta<HubState>(c.db, "hub"))!, creds: (await getMeta<Creds>(c.db, "creds"))!, cfg: (await remoteCfg(c.db))!,
  to: (await c.db.events.orderBy("n").last())?.n ?? 0, count: await c.db.events.count(), at: now(c), prefs: c.prefs?.get(),
})));
const withoutSmallTail = (l: PartRef[]) => { const p = l.slice(); while (p.length && p[p.length - 1].bytes < PART.small) p.pop(); return p; };
/** The next rows that fit into one part, locked. Entries never change once written, so reading them later than the snapshot is safe. */
async function makePart(db: RetailDb, keys: VaultKeys, from: number, to: number): Promise<{ ref: PartRef; body: string } | null> {
  const rows: Row[] = []; let size = 0;
  for (const r of await db.events.where("n").between(from, to, false, true).limit(PART.rows).toArray()) { const n = JSON.stringify(r.ev).length; if (rows.length && size + n > PART.chars) break; rows.push(r); size += n; }
  for (let k = rows.length; k > 0; k = k >> 1) {
    const last = rows[k - 1].n!, body = lock(keys, partName(from, last), { from, to: last, rows: rows.slice(0, k).map((r) => ({ n: r.n!, ev: r.ev })) } satisfies PartBody);
    if (body.length <= LIMITS.partBytes) return { ref: { id: hashOf(body), from, to: last, count: k, bytes: body.length }, body };
  }
  if (rows.length) throw new Error("entry_too_big"); return null;
}
const manifestOf = (s: Snap, version: number, parts: PartRef[]): Manifest => ({
  format: 1, version, at: s.at, shopId: s.hub.shopId, shopName: s.hub.shopName, to: s.to, count: s.count, parts, gen: s.hub.gen ?? 1,
  hub: { ...s.hub, invites: [] }, owner: { memberId: s.creds.memberId, memberName: s.creds.memberName, deviceId: s.creds.deviceId },
  remote: { url: s.cfg.url, id: s.cfg.id, on: s.cfg.status === "active" }, ...(s.prefs ? { prefs: s.prefs } : {}),
});

/** Make a backup now if there is anything new. Never throws for a network or relay problem. */
export async function backupRun(c: RemoteCtx, force = false): Promise<BackupResult> {
  let b = await backupMeta(c.db), cfg = await remoteCfg(c.db), sent = 0;
  if (!b?.on || !cfg || cfg.role !== "owner") return { state: "off", sent };
  if (cfg.status === "moved") return { state: "moved", sent };
  const s = await snapshot(c), view = viewOf(s.hub);
  if (b.ready && !force && b.okAt && b.to === s.to && b.count === s.count && b.view === view) return { state: "nothing_new", sent };
  try {
    for (let turn = 0; ; turn++) try {
      b = (await backupMeta(c.db))!; cfg = (await remoteCfg(c.db))!;
      if (!b.ready) {
        await call(c, cfg, "POST", "/v1/rooms", {}); await patch(c, { opened: true });
        await call(c, cfg, "POST", "/v1/backup/setup", { claim: b.keys.claim, holder: cfg.holder }); await save(c, { ready: true });
      }
      const next = b.next?.length ? b.next.slice() : withoutSmallTail(b.parts);
      for (;;) {
        const from = next.length ? next[next.length - 1].to : 0; if (from >= s.to) break;
        const p = await makePart(c.db, b.keys, from, s.to); if (!p) break;
        await call(c, cfg, "POST", "/v1/backup/part", { id: p.ref.id, body: p.body });
        next.push(p.ref); sent++; await save(c, { next }); c.crash?.("part_sent");
      }
      const count = next.reduce((n, p) => n + p.count, 0); if (count !== s.count || next.length > LIMITS.parts) throw new Error(next.length > LIMITS.parts ? "backup_too_big" : "count_differs");
      const m = manifestOf(s, b.version + 1, next), body = lock(b.keys, manifestName(m.version), m);
      if (body.length > LIMITS.partBytes) throw new Error("backup_too_big");
      const r = await call<{ latest: BackupVersion }>(c, cfg, "POST", "/v1/backup/commit", { version: m.version, body, hash: hashOf(body), parts: next.map((p) => p.id) }); c.crash?.("committed");
      await save(c, { version: r.latest.version, parts: next, next: undefined, okAt: now(c), count: s.count, to: s.to, bytes: r.latest.bytes, view, problem: undefined, triedAt: now(c) });
      return { state: "ok", sent };
    } catch (e) {
      if (!(e instanceof TransportError) || e.kind !== "http" || turn >= 3) throw e;
      // each of these has one clear repair; anything else is reported
      if (e.code === "version") { const l = e.info?.latest as BackupVersion | null; await save(c, { version: l?.version ?? 0 }); } // the answer to an earlier try was lost
      else if (e.code === "parts_missing") await save(c, { next: undefined, parts: [] });
      else if (e.code === "backup_not_set_up" || e.code === "unknown_phone") await save(c, { ready: false });
      else throw e;
    }
  } catch (e) {
    if (e instanceof TransportError && e.kind === "http" && e.code === "moved") { await steppedDown(c, Number(e.info?.base)); return { state: "moved", sent }; }
    if (!(e instanceof TransportError) && !["entry_too_big", "count_differs", "backup_too_big"].includes((e as Error).message)) throw e;
    const off = e instanceof TransportError && e.kind === "network", detail = off ? "offline" : e instanceof TransportError ? e.code || String(e.status) : (e as Error).message;
    await save(c, { triedAt: now(c), ...(off ? {} : { problem: detail }) }); return { state: off ? "offline" : "problem", detail, sent };
  }
}
/** The same locked content as one file, to keep somewhere else (another phone, a memory card). Works without internet. */
export async function backupFile(c: RemoteCtx): Promise<BackupFile> {
  const b = await backupMeta(c.db); if (!b?.on) throw new Error("backup_off");
  const s = await snapshot(c), parts: PartRef[] = [], bodies: BackupFile["parts"] = [];
  for (let from = 0; from < s.to;) { const p = await makePart(c.db, b.keys, from, s.to); if (!p) break; parts.push(p.ref); bodies.push({ id: p.ref.id, body: p.body }); from = p.ref.to; }
  // the version it follows: with it the relay can say that a newer backup exists
  const m = manifestOf(s, b.version, parts);
  return { format: "tarazu-locked-backup-1", shopName: m.shopName, at: m.at, claim: b.keys.claim, version: b.version, manifest: lock(b.keys, manifestName(b.version), m), parts: bodies };
}
export function readFile(text: string): BackupFile {
  let j: BackupFile; try { j = JSON.parse(text) as BackupFile; } catch { throw new Error("not_a_backup"); }
  if (j?.format !== "tarazu-locked-backup-1" || !Array.isArray(j.parts) || typeof j.manifest !== "string" || !Number.isSafeInteger(j.version)) throw new Error("not_a_backup"); return j;
}

// ---------- on the new phone ----------
export type Found = { url: string; keys: FullKeys; versions: BackupVersion[]; /** the newest version when we looked */ seen: number; file?: BackupFile };
export type Opened = { found: Found; manifest: Manifest; version: number };
const byCode = (f: Pick<Found, "url" | "keys">) => ({ url: f.url, room: roomOf(f.keys.claim), id: f.keys.claimId, skew: 0 });

/** Which backups does this code open? Changes nothing. A wrong letter is noticed at once ("bad_recovery_code"); a right-looking wrong code finds nothing ("no_backup"). */
export async function findBackup(c: RemoteCtx, code: string, url: string): Promise<Found> {
  const f = { url: relayUrl(url), keys: keysOf(code) }, { versions } = await call<{ versions: BackupVersion[] }>(c, byCode(f), "GET", "/v1/restore/versions");
  if (!versions.length) throw new TransportError("http", 404, "no_backup");
  return { ...f, versions, seen: versions[0].version };
}
/** The same from a file. The relay is still asked before anything happens, because it must tell the old phone. */
export function findInFile(code: string, text: string): Found {
  const file = readFile(text), keys = keysOf(code); if (keys.claim !== file.claim) throw new Error("wrong_code");
  const m = open<Manifest>(keys, manifestName(file.version), file.manifest);
  if (!m.remote) throw new Error("not_a_backup");
  return { url: relayUrl(m.remote.url), keys, versions: [{ version: file.version, hash: "", bytes: 0, at: file.at }], seen: file.version, file };
}
function open<T>(keys: VaultKeys, name: string, body: string): T { try { return unlock<T>(keys, name, body); } catch { throw new Error("damaged"); } }
/** The table of contents of one version, checked: enough to show the owner what will come back. Changes nothing. */
export async function openBackup(c: RemoteCtx, f: Found, version = f.seen): Promise<Opened> {
  let body = f.file?.manifest;
  if (!body) { const v = await call<{ body: string; hash: string }>(c, byCode(f), "GET", `/v1/restore/version?version=${version}`); if (hashOf(v.body) !== f.versions.find((x) => x.version === version)?.hash) throw new Error("damaged"); body = v.body; }
  const m = open<Manifest>(f.keys, manifestName(version), body);
  if (m.format !== 1) throw new Error("newer_app"); // made by a later app: update this one first
  if (m.version !== version || !m.remote || !m.hub?.devices?.length) throw new Error("damaged");
  return { found: f, manifest: m, version };
}
async function readParts(c: RemoteCtx, o: Opened, onStep?: (done: number, all: number) => void) {
  const { found: f, manifest: m } = o, rows: { n: number; ev: Ev }[] = []; let from = 0;
  for (let i = 0; i < m.parts.length; i++) {
    const p = m.parts[i]; if (p.from !== from) throw new Error("damaged");
    let body: string | undefined;
    if (f.file) body = f.file.parts.find((x) => x.id === p.id)?.body; else for (let turn = 0; body === undefined; turn++) try { body = (await call<{ body: string }>(c, byCode(f), "GET", `/v1/restore/part?id=${p.id}`)).body; } catch (e) { if (e instanceof TransportError && e.code === "part_missing") throw new Error("damaged"); if (!(e instanceof TransportError) || e.kind !== "network" || turn >= 2) throw e; }
    if (!body || hashOf(body) !== p.id) throw new Error("damaged");
    const b = open<PartBody>(f.keys, partName(p.from, p.to), body); if (b.rows.length !== p.count) throw new Error("damaged");
    // Entries come back exactly as they were: the lock already proves that nothing was changed, and one odd old entry must not make a whole
    // backup useless. Only a kind of entry that this version does not know is a reason to stop, because the totals would be wrong.
    for (const r of b.rows) { if (!r.ev?.id || !(r.n > from) || r.n > p.to) throw new Error("damaged"); if (!(kinds as readonly string[]).includes(r.ev.data?.k)) throw new Error("newer_app"); rows.push({ n: r.n, ev: r.ev }); from = r.n; }
    from = p.to; onStep?.(i + 1, m.parts.length);
  }
  if (rows.length !== m.count || from !== m.to) throw new Error("damaged"); return rows;
}
/** The owner said yes. Afterwards this phone is the shop's main phone and the old one is not. */
export async function moveHere(c: RemoteCtx, o: Opened, deviceName: string, onStep?: (done: number, all: number) => void): Promise<Creds> {
  if (await getMeta(c.db, "creds")) throw new Error("already_in_a_shop");
  const m = o.manifest, f = o.found, rows = await readParts(c, o, onStep), holder = newHolder();
  c.crash?.("fetched");
  let gen = m.gen + 1;
  const take = () => call<{ gen: number }>(c, byCode(f), "POST", "/v1/restore/take", { holder, base: m.to, seen: f.seen });
  try { gen = Math.max(gen, (await take().catch((e) => { if (e instanceof TransportError && e.kind === "network") return take(); throw e; })).gen); } // the same number again, so a lost answer does no harm
  catch (e) { if (!(f.file && e instanceof TransportError && e.code === "no_backup")) throw e; } // from a file, and the relay has forgotten this shop: there is nobody to tell
  c.crash?.("taken");
  const hex = (n: number) => bytesToHex(randomBytes(n)), token = hex(24), deviceId = "d_" + hex(8), at = now(c), heads = new Map<string, number>();
  for (const r of rows) heads.set(r.ev.deviceId, Math.max(heads.get(r.ev.deviceId) ?? 0, r.ev.seq));
  const owners = new Set(m.hub.members.filter((x) => x.role === "owner").map((x) => x.id)), { movedAway: _m, ...was } = m.hub;
  const room = roomOf(m.remote!.id.pub);
  const hub: HubState = { ...was, gen, base: Math.min(m.hub.base ?? Infinity, m.to), settle: true, invites: [], joins: m.hub.joins ?? [], ...(m.remote!.on ? { relay: { url: f.url, room, owner: m.remote!.id.pub } } : {}),
    devices: [
      // a new number series: the old phone may have written entries with the next numbers of its own series
      { id: deviceId, memberId: m.owner.memberId, name: deviceName, tokenHash: bytesToHex(sha256(utf8ToBytes(token))), revoked: false, lastSeq: 0, lastSyncAt: null, createdAt: at },
      ...m.hub.devices.map((d) => owners.has(d.memberId) ? { ...d, revoked: true, replaced: true, lastSeq: Math.max(d.lastSeq, heads.get(d.id) ?? 0) }
        : { ...d, ...(d.pubkey ? { remote: { sent: Math.min(d.remote?.have ?? 0, m.to), have: Math.min(d.remote?.have ?? 0, m.to), n: d.remote?.n ?? 0, view: "", open: 0 } } : {}) }),
    ] };
  const creds: Creds = { token, shopId: m.shopId, shopName: m.shopName, memberId: m.owner.memberId, memberName: m.owner.memberName, role: "owner", deviceId, deviceName };
  const full = { ...creds, mode: "hub" as const };
  await c.lock(() => c.db.transaction("rw", [c.db.events, c.db.meta, c.db.mailOut, c.db.mailIn], async () => {
    if (await getMeta(c.db, "creds")) throw new Error("already_in_a_shop"); // another tab was faster
    await c.db.events.clear(); await c.db.mailOut.clear(); await c.db.mailIn.clear();
    await c.db.events.bulkAdd(rows.map((r): Row => ({ n: r.n, id: r.ev.id, deviceId: r.ev.deviceId, seq: r.ev.seq, delivery: "synced", ev: r.ev })));
    await putMeta(c.db, "hub", hub); await putMeta(c.db, "gen", gen);
    await putMeta(c.db, "remote", { url: f.url, room, owner: m.remote!.id.pub, role: "owner", id: m.remote!.id, status: m.remote!.on ? "active" : "off", skew: 0, n: 0, out: 0, holder } satisfies RemoteCfg);
    await putMeta(c.db, "backup", { on: true, keys: { enc: f.keys.enc, claim: f.keys.claim }, ready: !f.file, version: f.seen, parts: f.file ? [] : m.parts, okAt: m.at, count: m.count, to: m.to } satisfies BackupMeta);
    await putMeta(c.db, "movedHere", { at, from: m.at, count: m.count });
    c.crash?.("storing");
    await putMeta(c.db, "creds", full);
  }));
  if (m.prefs) c.prefs?.put(m.prefs);
  return full;
}
